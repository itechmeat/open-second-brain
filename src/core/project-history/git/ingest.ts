/**
 * Git history ingest orchestration (Project History Suite, t_c812752c).
 *
 * One run = read new commits + tags from a worktree, attribute carrying
 * releases via tag ranges, append records (store dedups), advance the
 * watermark, regenerate the digest note. Incremental by default: the
 * watermark sha bounds the walk to `<last>..HEAD`.
 *
 * A run reads at most `maxCount` commits, and the watermark never passes a
 * commit an incremental run left unread: while anything of `<last>..HEAD`
 * is left it stays where it is, the run says how many are left, and the
 * next one goes on with what the store does not hold. The store, not the
 * watermark, says what was read, so a history with merges needs no order
 * and an interrupted run nothing of its own. The same look at the store
 * finds the commits an earlier version passed over ({@link unreadCommits}).
 * That look lists the whole history, so a run that proves there are none
 * records the state of the store it proved it for ({@link storeCheck});
 * while the store still is in that state, only `<last>..HEAD` is listed.
 *
 * Two degraded paths both fall back to a FULL re-scan with a reported
 * warning instead of failing or duplicating:
 *
 *   - watermark sha no longer resolves in the repo (force-push,
 *     history rewrite) -> `mode: "rescan"`, store dedup absorbs overlap;
 *   - state.json malformed / tampered -> same, with the probe error
 *     surfaced as the warning.
 *
 * Release attribution uses the standard changelog rule: tags sorted by
 * creation date; `rev-list <prev>..<tag>` is exactly the commit set the
 * tag carried (one git call per tag, no per-commit ancestry walks).
 * Commits outside every range carry `release: null` - unreleased work.
 *
 * The ingest never modifies the repository: the reader is read-only by
 * construction, and the only writes land inside the vault.
 */

import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { atomicWriteFileSync } from "../../fs-atomic.ts";
import {
  assertEditable,
  HeldPageUnreadableError,
  keepHeldFieldsInText,
  readPageToReplace,
} from "../../vault.ts";
import { renderGitDigest } from "./digest.ts";
import { gitDigestPath, repoKey as deriveRepoKey } from "./identity.ts";
import {
  isRepository,
  readCommitsBySha,
  readHeadSha,
  readHistoryGraph,
  readNewestShas,
  readParentOverrides,
  readTags,
  revListRange,
  shaExists,
} from "./reader.ts";
import type { GitCommit, GitHistoryEntry, GitTag } from "./reader.ts";
import {
  appendGitRecords,
  gitStatePath,
  listGitCommits,
  listGitTags,
  readGitState,
  writeGitState,
} from "./store.ts";
import type { GitCommitRecord, GitRecord, GitTagRecord } from "./store.ts";
import { assertVaultIdentityForWrite } from "../../brain/vault-identity.ts";

export const DEFAULT_MAX_COUNT = 1000;

export type GitIngestMode = "initial" | "incremental" | "rescan";

export class GitIngestError extends Error {
  readonly code: "NOT_A_REPO" | "READ_FAILED";

  constructor(message: string, code: "NOT_A_REPO" | "READ_FAILED" = "NOT_A_REPO") {
    super(message);
    this.name = "GitIngestError";
    this.code = code;
  }
}

export interface IngestGitHistoryOptions {
  /**
   * The most commits this run reads. Default 1000. A first run and a
   * re-scan take the NEWEST; an incremental run takes the oldest unread
   * ones and leaves the rest to the next run. Named by the caller, it also
   * says how far back the history is wanted: after an incremental run the
   * store then holds the newest `maxCount` commits of the history, and only
   * the reads those did not need go to older unread ones.
   */
  readonly maxCount?: number;
  readonly now?: Date;
}

export interface IngestGitHistoryResult {
  readonly repoKey: string;
  readonly repoPath: string;
  readonly mode: GitIngestMode;
  readonly newCommits: number;
  readonly skippedCommits: number;
  readonly newTags: number;
  /** New watermark sha, or null when the repo has no commits. */
  readonly watermark: string | null;
  /** Commits this run left unread for the next one. */
  readonly remainingCommits: number;
  /** Absolute path of the regenerated digest note. */
  readonly digestPath: string;
  /** Degradation reason (re-scan cause), or null on a clean run. */
  readonly warning: string | null;
}

/**
 * Build sha -> carrying release name from chronologically ordered tag
 * ranges. First (oldest) containing tag wins, matching changelog
 * attribution.
 */
function attributeReleases(
  repoPath: string,
  tags: ReadonlyArray<GitTag>,
): ReadonlyMap<string, string> {
  const ordered = tags.toSorted((a, b) => {
    if (a.createdAt === null && b.createdAt === null) return a.name.localeCompare(b.name);
    if (a.createdAt === null) return 1;
    if (b.createdAt === null) return -1;
    return Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.name.localeCompare(b.name);
  });
  const bySha = new Map<string, string>();
  let prev: string | null = null;
  for (const tag of ordered) {
    const range = revListRange(repoPath, prev, tag.targetSha);
    if (range !== null) {
      for (const sha of range) {
        if (!bySha.has(sha)) bySha.set(sha, tag.name);
      }
    }
    prev = tag.targetSha;
  }
  return bySha;
}

/**
 * The commits of `history` still to be read, parents first: those of
 * `wanted` that are not in `known`, and every other one missing from
 * `known` although a commit below it is there. The second kind was passed
 * over: a bounded first run leaves out the oldest part of a history, which
 * has nothing known below it, while a bounded incremental run of an
 * earlier version left a hole above what it had.
 */
function unreadCommits(
  history: ReadonlyArray<GitHistoryEntry>,
  known: ReadonlySet<string>,
  wanted: ReadonlySet<string>,
): string[] {
  const aboveKnown = new Set<string>();
  const unread: string[] = [];
  for (const { sha, parents } of history) {
    const above = parents.some((parent) => known.has(parent) || aboveKnown.has(parent));
    if (above) aboveKnown.add(sha);
    if (!known.has(sha) && (above || wanted.has(sha))) unread.push(sha);
  }
  return unread;
}

/**
 * A digest of what the absence of a gap depends on besides the watermark:
 * the commits stored and the overrides of the history's own parents.
 * `null` when the history can change in a way this would not show, so that
 * nothing is taken as proven.
 */
function storeCheck(repo: string, known: ReadonlySet<string>): string | null {
  const overrides = readParentOverrides(repo);
  if (overrides === null) return null;
  const hash = createHash("sha256").update(overrides);
  for (const sha of [...known].toSorted()) hash.update(`\n${sha}`);
  return hash.digest("hex");
}

/** The names in `asked` that git gave in a form the reader cannot parse. */
function unparsedOf(
  asked: ReadonlyArray<string>,
  commits: ReadonlyArray<GitCommit>,
): ReadonlyArray<string> {
  const read = new Set(commits.map((commit) => commit.sha));
  return asked.filter((sha) => !read.has(sha));
}

/**
 * The first `maxCount` commits of `wanted` that can be parsed, the ones
 * passed over on the way, and the names not reached. A commit that cannot
 * be parsed takes no place in the bound: it is unread again on every run,
 * so enough of them would fill each batch and nothing behind them would
 * ever be read.
 */
function readBounded(
  repo: string,
  wanted: ReadonlyArray<string>,
  maxCount: number,
): { commits: GitCommit[]; unparsed: string[]; left: number } {
  const commits: GitCommit[] = [];
  const unparsed: string[] = [];
  let at = 0;
  while (at < wanted.length && commits.length < maxCount) {
    const part = wanted.slice(at, at + maxCount - commits.length);
    at += part.length;
    const read = readOrRefuse(readCommitsBySha(repo, part), repo);
    // One by one: a spread passes every commit as an argument, and a named
    // bound can ask for more of them than a call takes.
    for (const commit of read) commits.push(commit);
    for (const sha of unparsedOf(part, read)) unparsed.push(sha);
  }
  return { commits, unparsed, left: wanted.length - at };
}

/**
 * What is missing from `known` of the newest `maxCount` commits git can
 * give, out of `names`, newest first; `left` counts the names not reached.
 */
function readNewest(
  repo: string,
  names: ReadonlyArray<string>,
  known: ReadonlySet<string>,
  maxCount: number,
): { commits: GitCommit[]; unparsed: string[]; left: number } {
  const commits: GitCommit[] = [];
  const unparsed: string[] = [];
  let at = 0;
  let held = 0;
  while (at < names.length && held < maxCount) {
    const part = names.slice(at, at + maxCount - held);
    at += part.length;
    const asked = part.filter((sha) => !known.has(sha));
    const read = readBounded(repo, asked, asked.length);
    for (const commit of read.commits) commits.push(commit);
    for (const sha of read.unparsed) unparsed.push(sha);
    held += part.length - read.unparsed.length;
  }
  return { commits, unparsed, left: names.length - at };
}

/** `value`, or a refusal: a run that could not read git must not look like one that found nothing. */
function readOrRefuse<T>(value: T | null, repo: string): T {
  if (value !== null) return value;
  throw new GitIngestError(
    `git could not read the history of ${repo}; the watermark was not moved`,
    "READ_FAILED",
  );
}

/** Ingest one repo's history into the vault store + digest note. */
export function ingestGitHistory(
  vault: string,
  repoPath: string,
  opts: IngestGitHistoryOptions = {},
): IngestGitHistoryResult {
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertVaultIdentityForWrite(vault);
  const repo = resolve(repoPath);
  const key = deriveRepoKey(repo);
  // The records, the watermark and the digest lie in one folder.
  assertEditable(vault, gitDigestPath(vault, key));
  const maxCount = Math.max(1, Math.floor(opts.maxCount ?? DEFAULT_MAX_COUNT) || 1);
  const now = (opts.now ?? new Date()).toISOString();

  // Watermark probe decides the walk mode; degraded probes re-scan.
  const probe = readGitState(vault, key);
  let mode: GitIngestMode;
  let sinceSha: string | undefined;
  let warning: string | null = null;
  let remaining = 0;
  if (probe.error !== null) {
    mode = "rescan";
    warning = `watermark unreadable, falling back to full re-scan: ${probe.error}`;
  } else if (probe.state === null) {
    mode = "initial";
  } else if (!shaExists(repo, probe.state.lastSha)) {
    mode = "rescan";
    warning =
      `watermark ${probe.state.lastSha.slice(0, 7)} no longer resolves ` +
      "(history rewritten?), falling back to full re-scan";
  } else {
    mode = "incremental";
    sinceSha = probe.state.lastSha;
  }

  const known = new Set(listGitCommits(vault, key).map((commit) => commit.sha));
  // Nothing is missing up to the watermark, proven by an earlier run for the
  // very store there is now. Every commit of the head is then either below
  // the watermark, and stored or left out on purpose, or in the range.
  const proven = probe.state?.checkedStore;
  const provenHead =
    sinceSha !== undefined &&
    opts.maxCount === undefined &&
    proven !== undefined &&
    proven === storeCheck(repo, known)
      ? readHeadSha(repo)
      : null;
  const history = provenHead === null ? readHistoryGraph(repo) : [];
  if (history === null) {
    if (isRepository(repo)) readOrRefuse(null, repo);
    throw new GitIngestError(`not a git repository (or git unavailable): ${repo}`);
  }
  const head = provenHead ?? history.at(-1)?.sha ?? null;
  let commits: ReadonlyArray<GitCommit> = [];
  let unparsed: ReadonlyArray<string> = [];
  let bounded = false;
  let range: ReadonlySet<string> = new Set();
  if (head !== null && sinceSha !== undefined) {
    range = new Set(readOrRefuse(revListRange(repo, sinceSha, head), repo));
    // The newest ones first when they were asked for, then the oldest left.
    const newest =
      opts.maxCount === undefined
        ? { commits: [], unparsed: [] }
        : readNewest(repo, readOrRefuse(readNewestShas(repo, head), repo), known, maxCount);
    const done = new Set([...newest.commits.map((commit) => commit.sha), ...newest.unparsed]);
    const unread =
      provenHead === null
        ? unreadCommits(history, known, range)
        : [...range].filter((sha) => !known.has(sha));
    const rest = readBounded(
      repo,
      unread.filter((sha) => !done.has(sha)),
      maxCount - newest.commits.length,
    );
    const order = provenHead === null ? history.map((entry) => entry.sha) : [...range];
    const place = new Map(order.map((sha, index) => [sha, index]));
    commits = [...newest.commits, ...rest.commits].toSorted(
      (a, b) => place.get(a.sha)! - place.get(b.sha)!,
    );
    unparsed = [...newest.unparsed, ...rest.unparsed];
    remaining = rest.left;
  } else if (head !== null) {
    const names = readOrRefuse(readNewestShas(repo, head), repo);
    const newest = readNewest(repo, names, new Set(), maxCount);
    commits = newest.commits.toReversed();
    unparsed = newest.unparsed;
    bounded = newest.left > 0;
  }
  if (unparsed.length > 0) {
    warning =
      (warning === null ? "" : `${warning}; `) +
      `${unparsed.length} commit(s) could not be parsed and are not stored: ` +
      unparsed.map((sha) => sha.slice(0, 7)).join(", ");
  }
  for (const { sha } of commits) known.add(sha);
  // Gaps in the whole history as the store will be after this run.
  const named = new Set(unparsed);
  const gaps = unreadCommits(history, known, new Set()).filter((sha) => !named.has(sha));
  if (sinceSha === undefined) remaining = gaps.length;
  if (bounded) {
    // A bounded initial/rescan walk kept only the NEWEST maxCount
    // commits; older history is outside the watermark and will not
    // arrive on later incremental runs. Surface that instead of letting
    // the digest silently under-represent deep history.
    warning =
      (warning === null ? "" : `${warning}; `) +
      `walk bounded at ${maxCount} commit(s) - older history not ingested ` +
      "(re-run with a higher --max-count to backfill)";
  }
  if (remaining > 0) {
    warning =
      (warning === null ? "" : `${warning}; `) +
      `${remaining} commit(s) left unread, this run reads at most ${maxCount} ` +
      "(run the ingest again to read them)";
  }
  const tags = readTags(repo) ?? [];

  // Attribute releases only when there is anything new to attribute.
  const releaseBySha =
    commits.length > 0 ? attributeReleases(repo, tags) : new Map<string, string>();

  const newTagRecords: GitTagRecord[] = tags.map((tag) => ({
    kind: "tag" as const,
    name: tag.name,
    targetSha: tag.targetSha,
    createdAt: tag.createdAt,
  }));
  const newCommitRecords: GitCommitRecord[] = commits.map((commit: GitCommit) => ({
    kind: "commit" as const,
    sha: commit.sha,
    authorName: commit.authorName,
    authorEmail: commit.authorEmail,
    committedAt: commit.committedAt,
    subject: commit.subject,
    body: commit.body,
    files: commit.files,
    release: releaseBySha.get(commit.sha) ?? null,
  }));

  const batch: GitRecord[] = [...newTagRecords, ...newCommitRecords];
  const appendResult = appendGitRecords(vault, key, batch);

  // Advance the watermark to the head this run read. An INCREMENTAL run
  // that left commits unread keeps the previous one, so they stay inside
  // the next run's range, and so does one with no head to move to; on a
  // re-scan the prior watermark is the very sha that failed to resolve, so
  // writing it back would loop the repo through rescan warnings forever -
  // clear the state instead and let the next run start clean as an initial
  // walk.
  let watermark = head;
  if (sinceSha !== undefined && (remaining > 0 || head === null)) watermark = sinceSha;
  if (watermark !== null) {
    // Proven for the new watermark: no gap at all below the head, or, while
    // the watermark stays, none outside the range the next run lists again.
    let proves = unparsed.length === 0;
    if (proves && provenHead === null) {
      proves =
        watermark === head
          ? gaps.length === 0
          : history.some(({ sha }) => sha === watermark) && gaps.every((sha) => range.has(sha));
    }
    const checkedStore = proves ? storeCheck(repo, known) : null;
    writeGitState(vault, key, {
      repoPath: repo,
      lastSha: watermark,
      lastIngestedAt: now,
      ...(checkedStore === null ? {} : { checkedStore }),
    });
  } else if (mode === "rescan") {
    rmSync(gitStatePath(vault, key), { force: true });
  }

  // Regenerate the digest projection from the FULL store.
  const digestPath = gitDigestPath(vault, key);
  const digest = renderGitDigest({
    repoKey: key,
    repoPath: repo,
    commits: listGitCommits(vault, key),
    tags: listGitTags(vault, key),
  });
  mkdirSync(dirname(digestPath), { recursive: true });
  // The digest is generated, its reservation is not: a repository marked
  // private by hand stays private through every ingest. A digest page that
  // cannot be read stays as it is and is named; the commits are stored, and
  // the next ingest renders the page from all of them.
  try {
    const [held] = readPageToReplace(digestPath);
    atomicWriteFileSync(digestPath, keepHeldFieldsInText(held, digest));
  } catch (err) {
    if (!(err instanceof HeldPageUnreadableError)) throw err;
    warning = `${warning === null ? "" : `${warning}; `}digest not written: ${err.message}`;
  }

  return Object.freeze({
    repoKey: key,
    repoPath: repo,
    mode,
    newCommits: appendResult.appendedCommits,
    skippedCommits: appendResult.skipped,
    newTags: appendResult.appendedTags,
    watermark,
    remainingCommits: remaining,
    digestPath,
    warning,
  });
}
