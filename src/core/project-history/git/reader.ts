/**
 * Sanitized read-only git reader (Project History Suite, t_c812752c).
 *
 * Every entry point shells out to the `git` binary with a FIXED argv via
 * `execFileSync` - no shell, no user-controlled flags, `--` separators
 * where paths could be ambiguous - following the proven
 * `src/core/discipline/activity-git.ts` pattern. The reader never
 * modifies the repository or its index.
 *
 * Caller-supplied SHAs are validated against the full-40-hex grammar
 * BEFORE they reach argv (`isFullSha`); anything else throws, so an
 * injection-shaped watermark can never become a git argument.
 *
 * Fail-soft contract: a missing repo, a non-repo directory, or a git
 * failure returns `null` (callers report "no history available"); an
 * EMPTY repository returns `[]` - "git works, zero commits" is a real
 * state the ingest watermark logic must distinguish from breakage. The
 * reads of the work of a session throw instead ({@link GitUnansweredError}).
 *
 * Commit records are parsed from `git log` with control-character field
 * separators: %x01 starts a record, %x00 separates fields, %x02 ends the
 * body. Control bytes cannot survive into commit metadata via normal git
 * usage, and a hand-crafted collision degrades to a skipped record, not
 * a corrupted neighbour.
 */

import { existsSync, realpathSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";
import {
  gitFolderCall,
  repositoryFiltersOff,
  type RepositoryFiltersOff,
} from "../../paths/index.ts";
import { callerEnv, waitingForCommand } from "../../runtime/index.ts";
import {
  canonicalizeGitRemote,
  checkoutStateOf,
  type CheckoutState,
  type GitWorkspaceIdentity,
} from "../../audit/lineage/git-identity.ts";

export {
  canonicalizeGitRemote,
  checkoutStateOf,
  type CheckoutState,
  type GitWorkspaceIdentity,
} from "../../audit/lineage/git-identity.ts";

export interface GitCommit {
  readonly sha: string;
  readonly authorName: string;
  readonly authorEmail: string;
  /** Author date, ISO-8601 strict. */
  readonly committedAt: string;
  readonly subject: string;
  readonly body: string;
  /** Repo-relative touched paths; empty for merge commits. */
  readonly files: ReadonlyArray<string>;
}

export interface GitTag {
  readonly name: string;
  /** Peeled commit sha (annotated tags resolve through the tag object). */
  readonly targetSha: string;
  /** Tag creation date, ISO-8601 strict; null when git reports none. */
  readonly createdAt: string | null;
}

export interface ReadCommitsOptions {
  /** Only commits AFTER this sha (exclusive), i.e. `<sha>..HEAD`. */
  readonly sinceSha?: string;
  /** Bound the walk; git keeps the NEWEST `maxCount` commits. */
  readonly maxCount?: number;
  /**
   * Restrict the walk to commits that touched this repo-relative path
   * (a git pathspec). Passed after a `--` separator so it can never be
   * mistaken for a flag. Empty/whitespace is ignored (no restriction).
   */
  readonly path?: string;
}

// Output-side separators. argv strings cannot carry raw NUL bytes
// (Node rejects them), so the FORMAT strings below spell these as
// git-side hex escapes (`%x00` in pretty formats, `%00` in
// for-each-ref formats) and git emits the raw bytes in its OUTPUT,
// where they are safe to split on.
const RECORD_START = "\x01";
const FIELD_SEP = "\x00";
const BODY_END = "\x02";

/** Exactly 40 lowercase hex characters - a full git object sha. */
export function isFullSha(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
}

function isGitRepo(repoPath: string): boolean {
  try {
    if (!statSync(repoPath).isDirectory()) return false;
  } catch {
    return false;
  }
  return existsSync(join(resolve(repoPath), ".git"));
}

/**
 * How long a git run without a bound of its own may take: a history of a
 * million commits is read within it, and a git that hangs ends.
 */
export const GIT_COMMAND_TIMEOUT_MS = 10 * 60_000;

/** The most output taken from one git run. */
export const GIT_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

interface RunGitOptions {
  /**
   * Hard wall-clock bound for this invocation, {@link GIT_COMMAND_TIMEOUT_MS}
   * when absent. The shared MCP process allows less, what is left of its
   * stretch (`lock-wait-allowance.ts`). A bounded caller (the workspace probe
   * below, which runs inside a hook's process ceiling) passes the remaining slice of its budget.
   */
  readonly timeoutMs?: number;
  /** Discard git's stderr instead of inheriting the parent's. */
  readonly quiet?: boolean;
  /** Keep git's stderr for the error that is thrown, in the words git has without a language. */
  readonly englishErrors?: boolean;
  /** Text for git's standard input: a list, or a name git would take for an option. */
  readonly input?: string;
  /** The most output taken, in bytes; 64 MiB when absent. Past it the run fails. */
  readonly maxOutputBytes?: number;
  /**
   * The child's environment: the parent's (`inherit`, the default), or the
   * parent's without the variables that point git at another repository
   * (`without-repository`, {@link REPOSITORY_OVERRIDE_VARIABLES}), so a
   * session started from a git hook cannot aim a probe elsewhere.
   */
  readonly env?: "inherit" | "without-repository";
}

/** The variables that make git read another repository than the directory's own. */
const REPOSITORY_OVERRIDE_VARIABLES = Object.freeze([
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  // `git config` reads this file in place of the repository's.
  "GIT_CONFIG",
]);

function childEnv(mode: RunGitOptions["env"]): NodeJS.ProcessEnv {
  if (mode !== "without-repository") return callerEnv();
  const env = { ...process.env };
  for (const name of REPOSITORY_OVERRIDE_VARIABLES) delete env[name];
  // A question about an object never fetches it from a partial clone's remote.
  env["GIT_NO_LAZY_FETCH"] = "1";
  return env;
}

/** One run of git; throws what `execFileSync` throws. */
function startGit(repoPath: string, args: ReadonlyArray<string>, opts: RunGitOptions): string {
  const call = gitFolderCall(resolve(repoPath), args, childEnv(opts.env));
  const told = opts.englishErrors === true;
  return waitingForCommand(opts.timeoutMs ?? GIT_COMMAND_TIMEOUT_MS, (timeout) =>
    execFileSync("git", call.args, {
      env: told ? { ...call.env, LC_ALL: "C" } : call.env,
      encoding: "utf8",
      maxBuffer: opts.maxOutputBytes ?? GIT_MAX_OUTPUT_BYTES,
      ...(opts.input !== undefined ? { input: opts.input } : {}),
      // SIGKILL rather than SIGTERM: a git process wedged on a stalled
      // network filesystem is exactly the case the bound exists for, and
      // it is the case least likely to honour a polite signal.
      timeout,
      killSignal: "SIGKILL",
      ...(opts.quiet === true || told
        ? {
            stdio: [
              opts.input === undefined ? "ignore" : "pipe",
              "pipe",
              told ? "pipe" : "ignore",
            ] as const,
          }
        : {}),
    }),
  );
}

/** One git run a reading asks for. */
export interface GitQuestion {
  readonly args: ReadonlyArray<string>;
  readonly quiet?: boolean;
}

/**
 * The steps of a reading that stops at every git run and goes on with its
 * output, or with null when it failed. {@link readCommits} runs git where
 * it stands; `decomposeNoteHistoryAwaited` awaits it.
 */
export type GitSteps<T> = Generator<GitQuestion, T, string | null>;

/** The call a git run in a folder is made with. */
export function gitCallIn(repoPath: string, args: ReadonlyArray<string>) {
  return gitFolderCall(resolve(repoPath), args, childEnv(undefined));
}

/** Run the steps in this process. */
export function answeredByGit<T>(repoPath: string, steps: GitSteps<T>): T {
  let step = steps.next();
  while (step.done !== true) {
    step = steps.next(runGit(repoPath, step.value.args, { quiet: step.value.quiet === true }));
  }
  return step.value;
}

function runGit(
  repoPath: string,
  args: ReadonlyArray<string>,
  opts: RunGitOptions = {},
): string | null {
  try {
    return startGit(repoPath, args, opts);
  } catch {
    // Fail-soft: a broken repo / missing git binary reads as "no
    // history", mirroring activity-git.ts. Callers that need to
    // distinguish breakage from emptiness check isGitRepo first.
    return null;
  }
}

/** The `git log` run whose output {@link parseCommits} reads. */
const LOG_ARGS: ReadonlyArray<string> = Object.freeze([
  "log",
  "--name-only",
  "--pretty=format:%x01%H%x00%an%x00%ae%x00%aI%x00%s%x00%b%x02",
]);

/** What git's configuration says of a remote that still holds objects the clone lacks. */
const PARTIAL_CLONE_KEYS =
  "^(extensions\\.partialclone|remote\\..*\\.(promisor|partialclonefilter))$";

/**
 * {@link LOG_ARGS} for the repository at `repoPath`. Git compares the
 * contents of files to tell a renamed and edited file from a new one. A
 * clone made without them (`git clone --filter=blob:none`) would have to
 * fetch them, which no folder call may do, and the whole run would fail.
 * There only a rename that changed nothing is one, which the names of the
 * objects show, and a file renamed and edited is listed under both paths.
 */
function* logArgs(): GitSteps<string[]> {
  const partial = yield { args: ["config", "--get-regexp", PARTIAL_CLONE_KEYS], quiet: true };
  return partial === null ? [...LOG_ARGS] : [...LOG_ARGS, "--find-renames=100%"];
}

/**
 * Read commits oldest-first. `null` when the directory is not a git
 * repo or git fails; `[]` for a repo with no commits (yet).
 */
export function readCommits(
  repoPath: string,
  opts: ReadCommitsOptions,
): ReadonlyArray<GitCommit> | null {
  return answeredByGit(repoPath, readCommitsSteps(repoPath, opts));
}

/** The steps of {@link readCommits}. */
export function* readCommitsSteps(
  repoPath: string,
  opts: ReadCommitsOptions,
): GitSteps<ReadonlyArray<GitCommit> | null> {
  if (!isGitRepo(repoPath)) return null;
  if (opts.sinceSha !== undefined && !isFullSha(opts.sinceSha)) {
    throw new Error(`sinceSha must be a full 40-hex git sha, got: ${String(opts.sinceSha)}`);
  }
  const args = yield* logArgs();
  if (opts.maxCount !== undefined) {
    args.push(`--max-count=${Math.max(1, Math.floor(opts.maxCount))}`);
  }
  if (opts.sinceSha !== undefined) args.push(`${opts.sinceSha}..HEAD`);
  const pathspec = opts.path?.trim();
  if (pathspec !== undefined && pathspec.length > 0) args.push("--", pathspec);
  const raw = yield { args };
  if (raw === null) {
    // `git log` exits non-zero on a repo with zero commits; report that
    // as empty history rather than breakage when the repo itself is fine.
    return (yield { args: ["rev-parse", "--git-dir"] }) === null ? null : Object.freeze([]);
  }
  return Object.freeze(parseCommits(raw).toReversed());
}

/** The commits of a {@link LOG_ARGS} run, in the order git printed them. */
function parseCommits(raw: string): GitCommit[] {
  const commits: GitCommit[] = [];
  for (const record of raw.split(RECORD_START)) {
    if (record.trim() === "") continue;
    const bodyEnd = record.indexOf(BODY_END);
    if (bodyEnd === -1) continue; // collision-degraded record: skip
    const fields = record.slice(0, bodyEnd).split(FIELD_SEP);
    if (fields.length !== 6) continue;
    const [sha, authorName, authorEmail, committedAt, subject, body] = fields;
    if (!isFullSha(sha)) continue;
    const files = record
      .slice(bodyEnd + 1)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    commits.push(
      Object.freeze({
        sha,
        authorName: authorName ?? "",
        authorEmail: authorEmail ?? "",
        committedAt: committedAt ?? "",
        subject: subject ?? "",
        body: (body ?? "").trim(),
        files: Object.freeze(files),
      }),
    );
  }
  return commits;
}

/**
 * The named commits, in the order given. A record the parser cannot read
 * is left out, as in {@link readCommits}; `null` when git fails. The names
 * travel over standard input, since an argument list of them can pass what
 * a system allows, and a list whose output is too much for one run is read
 * in halves.
 */
export function readCommitsBySha(
  repoPath: string,
  shas: ReadonlyArray<string>,
): ReadonlyArray<GitCommit> | null {
  const odd = shas.find((sha) => !isFullSha(sha));
  if (odd !== undefined) throw new Error(`not a full 40-hex git sha: ${odd}`);
  if (shas.length === 0) return [];
  const raw = runGit(
    repoPath,
    [...answeredByGit(repoPath, logArgs()), "--no-walk=unsorted", "--stdin"],
    {
      input: `${shas.join("\n")}\n`,
    },
  );
  if (raw !== null) return parseCommits(raw);
  if (shas.length === 1) return null;
  const middle = Math.ceil(shas.length / 2);
  const first = readCommitsBySha(repoPath, shas.slice(0, middle));
  const second = first === null ? null : readCommitsBySha(repoPath, shas.slice(middle));
  return first === null || second === null ? null : [...first, ...second];
}

/** One commit of the history of `HEAD`: its name and its parents'. */
export interface GitHistoryEntry {
  readonly sha: string;
  readonly parents: ReadonlyArray<string>;
}

/**
 * Names and parents of every commit reachable from `HEAD`, each after all
 * of its parents, so `HEAD` is last. No commit is read, only the graph.
 * `[]` when `HEAD` names no commit yet; `null` when the directory is no
 * repository or git fails, a `HEAD` whose commit is damaged included.
 */
export function readHistoryGraph(repoPath: string): ReadonlyArray<GitHistoryEntry> | null {
  if (!isGitRepo(repoPath)) return null;
  if (readHeadSha(repoPath) === null) {
    // `HEAD` that names an object but gives no commit is damage, not a
    // repository without commits.
    const named = runGit(repoPath, ["rev-parse", "--verify", "-q", "HEAD"], { quiet: true });
    return named === null && isRepository(repoPath) ? [] : null;
  }
  const raw = runGit(repoPath, ["rev-list", "--topo-order", "--reverse", "--parents", "HEAD"], {
    maxOutputBytes: Number.POSITIVE_INFINITY,
  });
  if (raw === null) return null;
  return raw
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [sha, ...parents] = line.trim().split(" ");
      return { sha: sha!, parents };
    });
}

/** The commit `HEAD` names; `null` when it names none yet, or git fails. */
export function readHeadSha(repoPath: string): string | null {
  if (!isGitRepo(repoPath)) return null;
  const raw = runGit(repoPath, ["rev-parse", "--verify", "-q", "HEAD^{commit}"], { quiet: true });
  const sha = raw?.trim();
  return isFullSha(sha) ? sha : null;
}

/**
 * What can give a commit other parents than its own object names: the
 * replacement refs, as text. `null` when the history can change under an
 * unchanged `HEAD` in a way this does not show (a shallow clone, a grafts
 * file), or git fails.
 */
export function readParentOverrides(repoPath: string): string | null {
  const probe = runGit(repoPath, [
    "rev-parse",
    "--is-shallow-repository",
    "--git-path",
    "info/grafts",
  ]);
  const [shallow, grafts] = (probe ?? "").split("\n");
  if (shallow !== "false" || !grafts || existsSync(resolve(repoPath, grafts))) return null;
  return runGit(repoPath, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/replace"]);
}

/** Names of the commits reachable from `head`, newest first; `null` when git fails. */
export function readNewestShas(repoPath: string, head: string): ReadonlyArray<string> | null {
  if (!isFullSha(head)) throw new Error(`not a full 40-hex git sha: ${head}`);
  const raw = runGit(repoPath, ["rev-list", head], { maxOutputBytes: Number.POSITIVE_INFINITY });
  return raw === null ? null : raw.split("\n").filter((line) => isFullSha(line));
}

/** Whether git runs and takes the directory for a repository, whatever its history. */
export function isRepository(repoPath: string): boolean {
  return isGitRepo(repoPath) && runGit(repoPath, ["rev-parse", "--git-dir"]) !== null;
}

/**
 * List tags with peeled commit shas. `null` on non-repos / git failure,
 * `[]` on tagless repos.
 */
export function readTags(repoPath: string): ReadonlyArray<GitTag> | null {
  if (!isGitRepo(repoPath)) return null;
  const format =
    "%(refname:short)%00" +
    "%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)%00" +
    "%(creatordate:iso-strict)";
  const raw = runGit(repoPath, ["tag", "--list", `--format=${format}`]);
  if (raw === null) return null;
  const tags: GitTag[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    const [name, targetSha, createdAt] = line.split(FIELD_SEP);
    if (name === undefined || name === "" || !isFullSha(targetSha)) continue;
    tags.push(
      Object.freeze({
        name,
        targetSha,
        createdAt: createdAt !== undefined && createdAt !== "" ? createdAt : null,
      }),
    );
  }
  return Object.freeze(tags);
}

/**
 * Shas reachable from `to` but not from `from`, oldest-first - the
 * standard changelog range. `from === null` means "everything up to
 * `to`" (the first tag's range).
 */
export function revListRange(
  repoPath: string,
  from: string | null,
  to: string,
): ReadonlyArray<string> | null {
  if (!isGitRepo(repoPath)) return null;
  if (from !== null && !isFullSha(from)) {
    throw new Error(`revListRange 'from' must be a full 40-hex git sha, got: ${String(from)}`);
  }
  if (!isFullSha(to)) {
    throw new Error(`revListRange 'to' must be a full 40-hex git sha, got: ${String(to)}`);
  }
  const raw = runGit(repoPath, ["rev-list", "--reverse", from === null ? to : `${from}..${to}`]);
  if (raw === null) return null;
  return Object.freeze(raw.split("\n").filter((line) => isFullSha(line.trim())));
}

// ----- Workspace identity (context-integrity-gates, Unit C) ----------------
//
// Session continuation needs to know whether two lifecycle observations
// happened in the SAME working state, not merely under the same `cwd`
// string. Repo, branch and commit are that state.

/** Default wall-clock bound for the whole workspace probe. */
export const GIT_PROBE_TIMEOUT_MS = 2_000;

/** `HEAD` is what `--abbrev-ref` prints for a detached checkout. */
const DETACHED_HEAD_REF = "HEAD";

/**
 * Resolve the probe's wall-clock budget from an optional caller value.
 *
 * Three cases, each stated rather than approximated:
 *
 *   - absent: the module default, which is what every production caller
 *     takes today;
 *   - a finite number at or below zero: the budget is ALREADY spent, so
 *     no git runs at all. This is the only way to express an exhausted
 *     budget; passing a small positive number instead leaves the first
 *     invocation that much budget and so asserts something about how
 *     fast the host's git is, not about the probe.
 *   - anything else finite: floored to whole milliseconds.
 *
 * A non-finite value is a caller bug and raises. Substituting the
 * default there would hand a two-second probe to a caller who believes
 * it asked for something else, inside a lifecycle hook whose own
 * process ceiling this must never consume.
 */
function resolveProbeBudgetMs(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined) return GIT_PROBE_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs)) {
    throw new TypeError(
      `readGitWorkspaceIdentity: timeoutMs must be a finite number, got ${timeoutMs}`,
    );
  }
  return timeoutMs <= 0 ? 0 : Math.floor(timeoutMs);
}

/**
 * Probe `repoPath` for its workspace identity, or `null` when it is not
 * inside a git repository (or the probe's budget ran out).
 *
 * TWO git invocations, both through the hardened fixed-argv {@link
 * runGit}: `rev-parse HEAD --abbrev-ref HEAD` yields the commit and the
 * branch together, and `remote get-url origin` yields the remote. The
 * whole probe shares ONE wall-clock budget - each invocation gets only
 * what is left of it - because this runs inside a lifecycle hook whose
 * own process ceiling it must never consume.
 *
 * Deliberately NOT gated on {@link isGitRepo}: that helper looks for a
 * `.git` entry in the directory itself, so it reports `false` for every
 * SUBDIRECTORY of a repository, which is where a session's `cwd`
 * usually sits. git's own resolution walks upward and is the authority.
 */
export function readGitWorkspaceIdentity(
  repoPath: string,
  opts: { readonly timeoutMs?: number } = {},
): GitWorkspaceIdentity | null {
  const budgetMs = resolveProbeBudgetMs(opts.timeoutMs);
  const deadline = Date.now() + budgetMs;
  const probe = (args: ReadonlyArray<string>): string => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return "";
    return (
      runGit(repoPath, args, {
        timeoutMs: remaining,
        quiet: true,
        env: "without-repository",
      })?.trim() ?? ""
    );
  };

  const [shaLine, refLine] = probe(["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]).split("\n");
  const commit = isFullSha(shaLine?.trim()) ? shaLine!.trim() : null;
  const ref = refLine?.trim() ?? "";
  const branch = ref.length > 0 && ref !== DETACHED_HEAD_REF ? ref : null;
  const repo = canonicalizeGitRemote(probe(["remote", "get-url", "origin"]));

  if (repo === null && branch === null && commit === null) return null;
  return Object.freeze({ repo, branch, commit });
}

/**
 * The state of the checkout `dir` is in, as a record keeps it: one bounded
 * probe ({@link readGitWorkspaceIdentity}) and {@link checkoutStateOf}.
 */
export function readCheckoutState(
  dir: string,
  names: { readonly project: string | null; readonly device: string | null },
  opts: { readonly timeoutMs?: number } = {},
): CheckoutState | null {
  return checkoutStateOf(readGitWorkspaceIdentity(dir, opts), names);
}

// ----- What a session start tells of a checkout (change session-start-context) -----
//
// Each is one bounded run that leaves out the variables aiming git at another
// repository, so a session started from a git hook reads its own folder.

/** How one of the reads below is bounded. */
export interface BoundedGitRead {
  /** The most time the run may take; nothing runs with none left. */
  readonly timeoutMs: number;
}

function boundedRun(
  dir: string,
  args: ReadonlyArray<string>,
  opts: BoundedGitRead,
  input?: string,
): string | null {
  const timeoutMs = Math.floor(opts.timeoutMs);
  if (!(timeoutMs > 0)) return null;
  return runGit(dir, args, {
    timeoutMs,
    quiet: true,
    env: "without-repository",
    ...(input !== undefined ? { input } : {}),
  });
}

/** One of the newest commits: its short name, its date and its subject. */
export interface GitCommitSubject {
  readonly id: string;
  /** The committer's date, `YYYY-MM-DD`. */
  readonly date: string;
  readonly subject: string;
}

/**
 * The newest `limit` commits reachable from `HEAD`, newest first; none for a
 * folder in no repository, one without commits, or a run that failed or took
 * longer than its bound. `dir` may be any folder of the working tree. With
 * `folder`, a path from the top of the working tree, only commits that touch
 * something in that folder.
 */
export function readNewestCommitSubjects(
  dir: string,
  opts: BoundedGitRead & { readonly limit: number; readonly folder?: string },
): ReadonlyArray<GitCommitSubject> {
  const raw = boundedRun(
    dir,
    [
      "log",
      "--no-show-signature",
      "--no-color",
      `--max-count=${Math.max(1, Math.floor(opts.limit))}`,
      "--pretty=format:%x01%h%x00%cs%x00%s",
      ...(opts.folder === undefined ? [] : ["--", `:(top,literal)${opts.folder}`]),
    ],
    opts,
  );
  return (raw ?? "")
    .split(RECORD_START)
    .slice(1)
    .flatMap((record) => {
      const [id, date, subject] = record.trimEnd().split(FIELD_SEP);
      return id && date && subject !== undefined ? [{ id, date, subject }] : [];
    });
}

/** How many local branches are listed at most, the newest first. */
const LOCAL_BRANCHES_MAX = 2000;

/** The names of the local branches, those with the newest commits first; none when git fails. */
export function readLocalBranches(dir: string, opts: BoundedGitRead): ReadonlyArray<string> {
  const raw = boundedRun(
    dir,
    [
      "for-each-ref",
      "--format=%(refname:lstrip=2)",
      "--sort=-committerdate",
      `--count=${LOCAL_BRANCHES_MAX}`,
      "refs/heads",
    ],
    opts,
  );
  return (raw ?? "").split(/\r?\n/).filter((name) => name !== "");
}

/**
 * Whether the repository of `dir` holds the commit `sha`, `null` when git
 * did not answer. A missing object is only looked for here: a partial clone
 * fetches nothing for the question.
 */
export function holdsCommit(dir: string, sha: string, opts: BoundedGitRead): boolean | null {
  if (!isFullSha(sha)) return null;
  const answer = boundedRun(
    dir,
    ["cat-file", "--batch-check=%(objecttype)"],
    opts,
    `${sha}\n`,
  )?.trim();
  return answer === undefined || answer === "" ? null : answer === "commit";
}

// ----- Repository layout (change task-board, WP6, design D27.2) -------------
//
// The board names a repository by its verified main working tree. That needs
// where a directory's working tree, git directory and common directory are,
// and, for a linked worktree whose common directory is not a `.git` folder,
// whether the repository is bare and its `core.worktree`.

/** Where a directory's repository lies, as git reports it (design D27.2). */
export interface GitRepositoryLayout {
  /** The working tree of the directory (`--show-toplevel`). */
  readonly topLevel: string;
  /** The directory's git directory, resolved against the directory. */
  readonly gitDir: string;
  /** The repository's common git directory, resolved against the directory. */
  readonly commonDir: string;
  /** The superproject's working tree inside a submodule, else `null`. */
  readonly superproject: string | null;
  /** `core.bare`, read only when design D27.2 needs it, else `null`. */
  readonly bare: boolean | null;
  /** `core.worktree` resolved against the common directory, read only when needed, else `null`. */
  readonly worktree: string | null;
}

/** The first fixed run: the working tree, the git dir, the common dir and the superproject. */
const LAYOUT_ARGS = Object.freeze([
  "rev-parse",
  "--show-toplevel",
  "--git-dir",
  "--git-common-dir",
  "--show-superproject-working-tree",
]);

/** The second fixed run: whether the repository is bare, and its `core.worktree`. */
const LAYOUT_CONFIG_ARGS = Object.freeze(["config", "--get-regexp", "^core\\.(bare|worktree)$"]);

/** git's spellings of a true boolean. */
const GIT_TRUE = new Set(["true", "yes", "on", "1"]);

/** The real path, or the resolved path when it cannot be resolved. */
function realOrResolved(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/**
 * The repository layout of `dir`, or `null` when it is not inside a working
 * tree, `git` is absent, fails or answers anything else, or the budget runs
 * out (design D27.2).
 *
 * The first fixed run gives three lines, four inside a submodule. When the
 * directory is in a linked worktree (its git directory is not the common
 * directory, by real path), the common directory's own name is not `.git`
 * and there is no superproject, a second fixed run reads `core.bare` and
 * `core.worktree`; a relative `core.worktree` is resolved against the
 * common directory. Both runs leave out the variables that point git at
 * another repository and discard standard error, and they share ONE
 * wall-clock budget, as {@link readGitWorkspaceIdentity} does: the second
 * run gets what the first left, and when nothing is left, it fails or it
 * runs out, there is no layout.
 */
export function readGitRepositoryLayout(
  dir: string,
  opts: { readonly timeoutMs?: number } = {},
): GitRepositoryLayout | null {
  const budget = opts.timeoutMs ?? GIT_PROBE_TIMEOUT_MS;
  if (!Number.isFinite(budget)) {
    throw new TypeError(
      `readGitRepositoryLayout: timeoutMs must be a finite number, got ${budget}`,
    );
  }
  const deadline = Date.now() + Math.max(0, Math.floor(budget));
  const run = (args: ReadonlyArray<string>): string | null => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    return runGit(dir, args, { timeoutMs: remaining, quiet: true, env: "without-repository" });
  };
  const out = run(LAYOUT_ARGS);
  if (out === null) return null;
  const lines = out.replace(/\r?\n$/, "").split(/\r?\n/);
  if ((lines.length !== 3 && lines.length !== 4) || lines.some((line) => line === "")) return null;
  const [topLevel, gitDirLine, commonDirLine, superproject] = lines as [
    string,
    string,
    string,
    string | undefined,
  ];
  const gitDir = resolve(dir, gitDirLine);
  const commonDir = resolve(dir, commonDirLine);
  const layout = {
    topLevel: resolve(topLevel),
    gitDir,
    commonDir,
    superproject: superproject === undefined ? null : resolve(superproject),
  };
  const linked = realOrResolved(gitDir) !== realOrResolved(commonDir);
  const dotGit = basename(commonDir).toLowerCase() === ".git";
  if (!linked || dotGit || superproject !== undefined) {
    return Object.freeze({ ...layout, bare: null, worktree: null });
  }
  // A second run that fails or runs out of time gives no layout, never a guess
  // (D27.5); git writes `core.bare` into every repository it makes.
  const config = run(LAYOUT_CONFIG_ARGS);
  if (config === null) return null;
  let bare = false;
  let worktree: string | null = null;
  for (const line of config.split(/\r?\n/)) {
    const space = line.indexOf(" ");
    if (space < 0) continue;
    const key = line.slice(0, space).toLowerCase();
    const value = line.slice(space + 1);
    if (key === "core.bare") bare = GIT_TRUE.has(value.trim().toLowerCase());
    else if (key === "core.worktree" && value !== "") worktree = resolve(commonDir, value);
  }
  return Object.freeze({ ...layout, bare, worktree });
}

// ----- What git knows of the work of a session (change board-observed-work) -----
//
// The caller moves a card by these answers, so "no commits" and "nothing is
// uncommitted" are said only when git said so: a run that failed or took too
// long throws {@link GitUnansweredError}. `dir` may be any folder of the
// working tree, for the commits also the folder all trees of a repository
// share, and `null` means that it lies in none.

/** Why git gave no answer. */
export type GitUnansweredCode =
  /** The time the caller gave ran out. */
  | "git-timeout"
  /** The answer is longer than {@link WORK_OUTPUT_MAX_BYTES}. */
  | "git-too-much"
  /** The repository names a program git would run and that cannot be turned off. */
  | "git-filter"
  /** Git is missing, refused the repository or failed in it. */
  | "git-failed";

/** Git did not answer; `code` says why, and no text of the repository is in the message. */
export class GitUnansweredError extends Error {
  readonly code: GitUnansweredCode;
  constructor(code: GitUnansweredCode) {
    super(`git gave no answer (${code})`);
    this.name = "GitUnansweredError";
    this.code = code;
  }
}

/** The most output one of these runs may give; past it nothing is told, never a part. */
const WORK_OUTPUT_MAX_BYTES = 32 * 1024 * 1024;

/**
 * What git says, without a language set, of a folder no repository is found
 * from. A linked tree whose link leads nowhere counts as such a folder: it
 * never answers again. Newer releases of git have words of their own for it.
 */
const NO_REPOSITORY: ReadonlyArray<string> = [
  "not a git repository",
  "gitfile does not point to a valid repository",
];

/** What a failed run of `execFileSync` carries. */
interface FailedRun {
  readonly code?: string;
  readonly stdout?: string;
  readonly stderr?: string;
}

/** Runs of git that share one budget; each gives its output, `null` in no repository, or throws. */
function workRuns(dir: string, opts: BoundedGitRead): (...args: string[]) => string | null {
  const deadline = Date.now() + opts.timeoutMs;
  return (...args) => {
    const timeoutMs = Math.floor(deadline - Date.now());
    if (!(timeoutMs > 0)) throw new GitUnansweredError("git-timeout");
    try {
      return startGit(dir, args, {
        timeoutMs,
        env: "without-repository",
        englishErrors: true,
        maxOutputBytes: WORK_OUTPUT_MAX_BYTES,
      });
    } catch (error) {
      const failed = error as FailedRun;
      if (failed.code === "ETIMEDOUT") throw new GitUnansweredError("git-timeout");
      if (failed.code === "ENOBUFS") throw new GitUnansweredError("git-too-much");
      if (NO_REPOSITORY.some((words) => failed.stderr?.includes(words))) return null;
      // A bare repository and a git directory answer, and have no working tree.
      if (args[0] === "rev-parse" && failed.stdout?.trim() === "false") return null;
      throw new GitUnansweredError("git-failed");
    }
  };
}

/** What git's configuration says that these reads need. */
interface WorkSettings {
  readonly ignoreCase: boolean;
  /** What turns the repository's own content filters off, or why that cannot be done. */
  readonly filters: RepositoryFiltersOff;
}

function workSettings(run: (...args: string[]) => string | null): WorkSettings | null {
  // All of it in one run: a setting of one file can decide whether another is included.
  const listed = run("config", "--includes", "--show-scope", "-z", "--list")?.split("\0");
  if (listed === undefined) return null;
  let ignoreCase = false;
  const settings: Array<readonly [string, string]> = [];
  // Scope and setting in turn; a setting is its key and, after a line break, its value.
  for (let at = 0; at + 1 < listed.length; at += 2) {
    const setting = listed[at + 1]!;
    const end = setting.indexOf("\n");
    const key = end < 0 ? setting : setting.slice(0, end);
    settings.push([listed[at]!, key]);
    if (key === "core.ignorecase") {
      ignoreCase = end < 0 || GIT_TRUE.has(setting.slice(end + 1).toLowerCase());
    }
  }
  return { ignoreCase, filters: repositoryFiltersOff(settings) };
}

/** The working tree a folder lies in. */
export interface WorkCheckout {
  /** Its top as git names it: without links, also when `dir` was reached through one. */
  readonly topLevel: string;
  /**
   * The folder all working trees of the repository share. It outlives a
   * linked tree, and {@link commitsSince} answers there too.
   */
  readonly commonDir: string;
  /** Whether git takes two names that differ only in case for one (`core.ignorecase`). */
  readonly ignoreCase: boolean;
}

const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** The checkout of `dir`, or of the nearest folder above it when it is none by now. */
export function readWorkCheckout(dir: string, opts: BoundedGitRead): WorkCheckout | null {
  let folder = resolve(dir);
  while (!isFolder(folder) && dirname(folder) !== folder) folder = dirname(folder);
  const run = workRuns(folder, opts);
  const out = run("rev-parse", "--is-inside-work-tree", "--show-toplevel");
  // The top may hold a line break itself, so only the first and the last one end a line.
  const topLevel = out?.replace(/\r?\n$/, "").replace(/^true\r?\n/, "");
  if (topLevel === undefined) return null;
  // A run of its own: this path may hold a line break as well.
  const commonDir = run("rev-parse", "--git-common-dir")?.replace(/\r?\n$/, "");
  const settings = workSettings(run);
  if (commonDir === undefined || settings === null) return null;
  return {
    topLevel: resolve(topLevel),
    // Git's answer is relative to the folder without its links.
    commonDir: resolve(realOrResolved(folder), commonDir),
    ignoreCase: settings.ignoreCase,
  };
}

/** A commit with the files it touches. */
export interface WorkCommit {
  readonly id: string;
  readonly subject: string;
  /** When its change was first committed; a rebase and `--amend` keep it (ms). */
  readonly authorMs: number;
  /** When this commit was made (ms). */
  readonly committerMs: number;
  /**
   * From the top of the working tree, parted by `/`. A renamed file is there
   * by both names; a merge names only what differs from all of its parents.
   */
  readonly paths: ReadonlyArray<string>;
}

/** Where a commit begins in the output: its id and both dates, which no file name imitates by chance. */
// eslint-disable-next-line no-control-regex -- the byte this format starts a commit with
const WORK_COMMIT_START = /\x01(?=[0-9a-f]{40}(?:[0-9a-f]{24})?\0\d+\0\d+\0)/;

/**
 * The commits on any local branch whose committer's date is `sinceMs`, to
 * the second, or later, newest first. Which of them count is the caller's
 * question: a rebase gives work of any age a new committer's date. Git reads
 * a line of history down to the first older commit, so one below a commit
 * with an older date, as an import with kept dates makes, is not told.
 */
export function commitsSince(
  dir: string,
  sinceMs: number,
  opts: BoundedGitRead,
): ReadonlyArray<WorkCommit> | null {
  if (!Number.isFinite(sinceMs)) {
    throw new TypeError(`commitsSince: sinceMs must be a finite number, got ${sinceMs}`);
  }
  const raw = workRuns(dir, opts)(
    "-c",
    "diff.relative=false",
    "log",
    "--branches",
    `--max-age=${Math.max(0, Math.floor(sinceMs / 1000))}`,
    "--no-color",
    "--no-ext-diff",
    // Telling a rename needs the contents, which a partial clone may lack.
    "--no-renames",
    "--root",
    "-c",
    "--name-only",
    "-z",
    "--encoding=UTF-8",
    "--pretty=tformat:%x01%H%x00%at%x00%ct%x00%s",
  );
  if (raw === null) return null;
  return raw
    .split(WORK_COMMIT_START)
    .slice(1)
    .map((record) => {
      const [id, author, committer, subject, ...names] = record.split(FIELD_SEP);
      // Git parts the names of a commit that is no merge from its text by a line break.
      const paths = names.map((name, index) => (index === 0 ? name.replace(/^\n/, "") : name));
      return {
        id: id!,
        subject: subject!,
        authorMs: Number(author) * 1000,
        committerMs: Number(committer) * 1000,
        paths: paths.filter((path) => path !== ""),
      };
    });
}

/**
 * Which of `paths`, named from the top of the working tree with `/`, differ
 * from the last commit there: changed, staged, deleted or new. With `null`
 * every such path. An ignored file is never among them. The whole tree is
 * asked and the names are compared here, by the case rule of the checkout
 * and in one Unicode form: a name git does not find reads as unchanged. Of an
 * untracked repository inside this one git tells the folder alone, so every
 * path below it counts as changed.
 */
export function uncommittedPaths(
  dir: string,
  paths: ReadonlyArray<string> | null,
  opts: BoundedGitRead,
): ReadonlyArray<string> | null {
  const run = workRuns(dir, opts);
  const settings = workSettings(run);
  if (settings !== null && settings.filters.refused !== null) {
    throw new GitUnansweredError("git-filter");
  }
  const raw =
    settings === null
      ? null
      : run(
          ...settings.filters.options,
          "status",
          "--porcelain",
          "-z",
          "--no-renames",
          "--untracked-files=all",
          // A submodule has a configuration, and so programs, of its own.
          "--ignore-submodules=all",
        );
  if (settings === null || raw === null) return null;
  // Two letters and a space, then the name.
  const changed = raw
    .split(FIELD_SEP)
    .filter((row) => row !== "")
    .map((row) => row.slice(3));
  if (paths === null) return changed;
  const key = (path: string): string => {
    const whole = path.normalize("NFC");
    return settings.ignoreCase ? whole.toLowerCase() : whole;
  };
  const open = new Set(changed.map(key));
  const folders = [...open].filter((name) => name.endsWith("/"));
  return paths.filter((path) => {
    const name = key(path);
    return open.has(name) || folders.some((folder) => name.startsWith(folder));
  });
}

// ----- The state of a folder that is to stay out of git ---------------------

/** What git says about the derived store of a vault. */
export interface DerivedStoreGitState {
  /** Paths under the store in the git index, relative to the vault. */
  readonly tracked: ReadonlyArray<string>;
  /** Whether the store folder is covered by an ignore rule. */
  readonly ignored: boolean;
}

/**
 * Whether git tracks anything below `storeDir`, a folder of `vault` named
 * relative to it, and whether it ignores the folder. `null` when `vault` is
 * not inside a working tree or git cannot answer one of the questions.
 *
 * Tracking is asked of the index, never of `git status`, which leaves out
 * ignored files in a linked worktree. Whether the folder exists is the
 * caller's question.
 */
export function derivedStoreGitState(vault: string, storeDir: string): DerivedStoreGitState | null {
  const inside = runGit(vault, ["rev-parse", "--is-inside-work-tree"], { quiet: true });
  if (inside === null || inside.trim() !== "true") return null;
  const listed = runGit(vault, ["ls-files", "-z", "--", storeDir], { quiet: true });
  if (listed === null) return null;
  const ignored = isIgnored(vault, storeDir);
  if (ignored === null) return null;
  return { tracked: listed.split("\0").filter((path) => path.length > 0), ignored };
}

/** The exit code of `check-ignore`: 0 is ignored, 1 is not, anything else is no answer. */
function isIgnored(vault: string, path: string): boolean | null {
  const call = gitFolderCall(resolve(vault), ["check-ignore", "-q", "--", path], callerEnv());
  try {
    waitingForCommand(GIT_COMMAND_TIMEOUT_MS, (timeout) =>
      execFileSync("git", call.args, {
        env: call.env,
        stdio: ["ignore", "ignore", "ignore"],
        timeout,
        killSignal: "SIGKILL",
      }),
    );
    return true;
  } catch (error) {
    const status = (error as NodeJS.ErrnoException & { status?: number | null }).status;
    return status === 1 ? false : null;
  }
}

/** True when the (validated) sha resolves to a commit in this repo. */
export function shaExists(repoPath: string, sha: string): boolean {
  if (!isFullSha(sha)) return false;
  if (!isGitRepo(repoPath)) return false;
  return runGit(repoPath, ["cat-file", "-e", `${sha}^{commit}`]) !== null;
}
