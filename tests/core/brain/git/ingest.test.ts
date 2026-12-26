/**
 * Git history ingest orchestration: full + incremental runs, release
 * attribution, watermark advance, digest rendering
 * (Project History Suite, t_c812752c).
 */

import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { repoKey } from "../../../../src/core/project-history/git/identity.ts";
import {
  GitIngestError,
  ingestGitHistory,
} from "../../../../src/core/project-history/git/ingest.ts";
import { renderGitDigest } from "../../../../src/core/project-history/git/digest.ts";
import * as reader from "../../../../src/core/project-history/git/reader.ts";
import * as store from "../../../../src/core/project-history/git/store.ts";
import {
  appendGitRecords,
  gitStoreDir,
  listGitCommits,
  listGitTags,
  readGitState,
  writeGitState,
} from "../../../../src/core/project-history/git/store.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../../../helpers/platform.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let repo: string;
let vault: string;

function git(...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-C",
      repo,
      "-c",
      "user.name=Fixture Author",
      "-c",
      "user.email=fixture@example.com",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgsign=false",
      ...args,
    ],
    { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } },
  ).trim();
}

function commitFile(relPath: string, content: string, message: string): string {
  const abs = join(repo, relPath);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content);
  git("add", "--", relPath);
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-git-ingest-"));
  repo = join(tmp, "fixture-repo");
  mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

test("a history is not ingested behind a link into a key folder", () => {
  commitFile("a.txt", "a\n", "feat: a");
  const folder = dirname(gitStoreDir(vault, repoKey(repo)));
  mkdirSync(join(vault, ".ssh"));
  mkdirSync(dirname(folder), { recursive: true });
  symlinkSync(join(vault, ".ssh"), folder, "junction");
  expect(() => ingestGitHistory(vault, repo)).toThrow("lies in a version control or key folder");
  expect(readdirSync(join(vault, ".ssh"))).toEqual([]);
});

test("no commit is appended through a shard that is a link into a key folder", () => {
  commitFile("a.txt", "a\n", "feat: a");
  ingestGitHistory(vault, repo);
  const folder = gitStoreDir(vault, repoKey(repo));
  const shard = readdirSync(folder).find((name) => name.startsWith("commits"))!;
  const key = join(vault, ".ssh", "key");
  mkdirSync(join(vault, ".ssh"));
  writeFileSync(key, readFileSync(join(folder, shard), "utf8"));
  const before = readFileSync(key, "utf8");
  rmSync(join(folder, shard));
  symlinkSync(key, join(folder, shard));
  commitFile("b.txt", "b\n", "feat: b");
  expect(() => ingestGitHistory(vault, repo)).toThrow("version control or key folder");
  expect(readFileSync(key, "utf8")).toBe(before);
});

test("initial ingest stores commits, tags, release edges, watermark, and digest", () => {
  commitFile("src/a.ts", "1", "feat: first");
  const second = commitFile("src/b.ts", "2", "fix: second");
  git("tag", "v1.0.0");
  const third = commitFile("src/a.ts", "3", "feat: post-release work");

  const res = ingestGitHistory(vault, repo);
  expect(res.mode).toBe("initial");
  expect(res.newCommits).toBe(3);
  expect(res.newTags).toBe(1);
  expect(res.warning).toBeNull();
  expect(res.repoKey).toBe(repoKey(repo));

  const key = res.repoKey;
  const commits = listGitCommits(vault, key);
  expect(commits).toHaveLength(3);
  // Release attribution: commits up to the tag carry v1.0.0, later ones null.
  expect(commits[0]!.release).toBe("v1.0.0");
  expect(commits[1]!.release).toBe("v1.0.0");
  expect(commits[2]!.release).toBeNull();
  expect(commits[1]!.sha).toBe(second);
  expect(listGitTags(vault, key)).toHaveLength(1);

  const state = readGitState(vault, key);
  expect(state.state!.lastSha).toBe(third);
  expect(state.state!.repoPath).toBe(repo);

  const digest = readFileSync(join(gitStoreDir(vault, key), "digest.md"), "utf8");
  expect(digest).toContain("kind: git-digest");
  expect(digest).toContain("v1.0.0");
  expect(digest).toContain("feat: post-release work");
  expect(digest).toContain("src/a.ts");
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a digest that cannot be read is named and left, and the commits are stored",
  () => {
    commitFile("a.txt", "1", "one");
    const { repoKey: key, digestPath } = ingestGitHistory(vault, repo);
    const before = "---\nvisibility: private\n---\n\nold\n";
    writeFileSync(digestPath, before);
    commitFile("b.txt", "2", "two");
    chmodSync(digestPath, 0o000);
    const res = ingestGitHistory(vault, repo);
    chmodSync(digestPath, 0o600);
    expect(res.newCommits).toBe(1);
    expect(res.warning).toContain("digest not written");
    expect(res.warning).toContain(digestPath);
    expect(readFileSync(digestPath, "utf8")).toBe(before);
    expect(listGitCommits(vault, key)).toHaveLength(2);
    // Readable again, the next ingest renders both commits.
    expect(ingestGitHistory(vault, repo).warning).toBeNull();
    expect(readFileSync(digestPath, "utf8")).toContain("two");
    expect(readFileSync(digestPath, "utf8")).toContain("visibility: private");
  },
);

test("a digest a person reserved stays reserved through the next ingest", () => {
  commitFile("a.txt", "1", "one");
  const { repoKey: key } = ingestGitHistory(vault, repo);
  const path = join(gitStoreDir(vault, key), "digest.md");
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace("---\n", "---\nvisibility: private\nhouse_key: kept\n"),
  );
  commitFile("b.txt", "2", "two");
  ingestGitHistory(vault, repo);
  const digest = readFileSync(path, "utf8");
  expect(digest).toContain("two");
  expect(digest).toContain("\nvisibility: private\n");
  expect(digest).toContain("\nhouse_key: kept\n");
});

test("incremental ingest appends only new commits and advances the watermark", () => {
  commitFile("a.txt", "1", "one");
  const first = ingestGitHistory(vault, repo);
  expect(first.newCommits).toBe(1);

  const second = commitFile("b.txt", "2", "two");
  git("tag", "v0.2.0");
  const res = ingestGitHistory(vault, repo);
  expect(res.mode).toBe("incremental");
  expect(res.newCommits).toBe(1);
  expect(res.newTags).toBe(1);
  expect(readGitState(vault, res.repoKey).state!.lastSha).toBe(second);
  expect(listGitCommits(vault, res.repoKey)).toHaveLength(2);

  // No-change re-run: zero new records, watermark untouched, no duplicates.
  const idle = ingestGitHistory(vault, repo);
  expect(idle.mode).toBe("incremental");
  expect(idle.newCommits).toBe(0);
  expect(listGitCommits(vault, idle.repoKey)).toHaveLength(2);
});

test("a watermark that no longer resolves triggers a clean full re-scan", () => {
  commitFile("a.txt", "1", "one");
  ingestGitHistory(vault, repo);
  // Simulate force-push: watermark sha not in object store anymore.
  writeGitState(vault, repoKey(repo), {
    repoPath: repo,
    lastSha: "0".repeat(40),
    lastIngestedAt: "2026-06-04T00:00:00Z",
  });
  commitFile("b.txt", "2", "two");
  const res = ingestGitHistory(vault, repo);
  expect(res.mode).toBe("rescan");
  expect(res.warning).toMatch(/watermark/i);
  // Dedup keeps the store duplicate-free across the re-scan.
  expect(listGitCommits(vault, res.repoKey)).toHaveLength(2);
});

test("a malformed watermark file triggers a re-scan with the probe error surfaced", () => {
  commitFile("a.txt", "1", "one");
  ingestGitHistory(vault, repo);
  writeFileSync(join(gitStoreDir(vault, repoKey(repo)), "state.json"), "{broken");
  const res = ingestGitHistory(vault, repo);
  expect(res.mode).toBe("rescan");
  expect(res.warning).toMatch(/not valid JSON/);
  expect(listGitCommits(vault, res.repoKey)).toHaveLength(1);
});

test("a zero-commit re-scan clears the stale watermark instead of looping", () => {
  // Watermark points at a sha that never existed; the repo has no
  // commits at all (orphaned after a force-push). Writing the stale sha
  // back would re-trigger rescan warnings on every later run.
  writeGitState(vault, repoKey(repo), {
    repoPath: repo,
    lastSha: "0".repeat(40),
    lastIngestedAt: "2026-06-04T00:00:00Z",
  });
  const res = ingestGitHistory(vault, repo);
  expect(res.mode).toBe("rescan");
  expect(res.watermark).toBeNull();
  // State cleared: the next run starts clean as an initial walk.
  expect(readGitState(vault, repoKey(repo))).toEqual({ state: null, error: null });
  expect(ingestGitHistory(vault, repo).mode).toBe("initial");
});

test("maxCount bounds the initial walk and surfaces the truncation", () => {
  for (let i = 0; i < 5; i += 1) commitFile(`f${i}.txt`, String(i), `commit ${i}`);
  const res = ingestGitHistory(vault, repo, { maxCount: 2 });
  expect(res.newCommits).toBe(2);
  const commits = listGitCommits(vault, res.repoKey);
  expect(commits.map((c) => c.subject)).toEqual(["commit 3", "commit 4"]);
  // A bounded initial walk must SAY it skipped older history.
  expect(res.warning).toMatch(/older history not ingested/);
});

// ----- nothing between two reads is lost ------------------------------------

/** Commit `n` numbered files in one go. */
function commitRange(from: number, to: number): string[] {
  const shas: string[] = [];
  for (let i = from; i <= to; i += 1) {
    git("commit", "-q", "--allow-empty", "-m", `c${i}`);
    shas.push(git("rev-parse", "HEAD"));
  }
  return shas;
}

const storedShas = () =>
  listGitCommits(vault, repoKey(repo))
    .map((c) => c.sha)
    .toSorted();
const reachable = () => git("rev-list", "HEAD").split("\n").toSorted();
const mark = () => readGitState(vault, repoKey(repo)).state?.lastSha;

test("an incremental run past its bound says what is left, and later runs read it", () => {
  const [first] = commitRange(1, 1);
  ingestGitHistory(vault, repo, { maxCount: 3 });
  commitRange(2, 9);

  const second = ingestGitHistory(vault, repo, { maxCount: 3 });
  expect(second.newCommits).toBe(3);
  expect(second.remainingCommits).toBe(5);
  expect(second.warning).toMatch(/5 commit\(s\) left unread.*run the ingest again/);
  expect(second.watermark).toBe(first!);
  expect(mark()).toBe(first!);

  // Commits made meanwhile join the queue.
  commitRange(10, 10);
  expect(ingestGitHistory(vault, repo, { maxCount: 3 }).remainingCommits).toBe(3);
  const last = ingestGitHistory(vault, repo, { maxCount: 3 });
  expect(last.remainingCommits).toBe(0);
  expect(last.warning).toBeNull();
  expect(storedShas()).toEqual(reachable());
  expect(mark()).toBe(git("rev-parse", "HEAD"));
});

test("a history with merges is read whole whatever the bound cuts", () => {
  commitRange(1, 2);
  ingestGitHistory(vault, repo);
  git("checkout", "-q", "-b", "side");
  commitRange(10, 14);
  git("checkout", "-q", "main");
  commitRange(20, 24);
  git("merge", "-q", "--no-ff", "-m", "merge side", "side");
  commitRange(30, 31);
  let runs = 0;
  while (ingestGitHistory(vault, repo, { maxCount: 2 }).remainingCommits > 0) {
    runs += 1;
    expect(runs).toBeLessThan(10);
  }
  expect(storedShas()).toEqual(reachable());
});

test("commits an earlier version passed over come back with an ordinary run", () => {
  const all = commitRange(1, 9);
  ingestGitHistory(vault, repo);
  const key = repoKey(repo);
  // What that version left: the oldest and the newest stored, the mark at the head.
  const kept = listGitCommits(vault, key).filter((c) => [all[0], all[7], all[8]].includes(c.sha));
  rmSync(gitStoreDir(vault, key), { recursive: true, force: true });
  appendGitRecords(vault, key, kept);
  writeGitState(vault, key, { repoPath: repo, lastSha: all[8]!, lastIngestedAt: "t" });

  const bounded = ingestGitHistory(vault, repo, { maxCount: 4 });
  expect([bounded.newCommits, bounded.remainingCommits]).toEqual([4, 2]);
  expect(ingestGitHistory(vault, repo).newCommits).toBe(2);
  expect(storedShas()).toEqual(all.toSorted());
});

test("bounded runs after one interrupted before its mark still read everything", () => {
  const all = commitRange(1, 1);
  ingestGitHistory(vault, repo);
  all.push(...commitRange(2, 6));
  // The records are stored, the mark is not: the process ends in between.
  const write = spyOn(store, "writeGitState").mockImplementationOnce(() => {
    throw new Error("interrupted");
  });
  try {
    expect(() => ingestGitHistory(vault, repo, { maxCount: 2 })).toThrow("interrupted");
  } finally {
    write.mockRestore();
  }
  expect(storedShas()).toHaveLength(3);
  for (let runs = 0; runs < 3; runs += 1) ingestGitHistory(vault, repo, { maxCount: 2 });
  expect(storedShas()).toEqual(all.toSorted());
});

test("a named bound gets the newest commits first, and the rest is not lost", () => {
  const all = commitRange(1, 1);
  ingestGitHistory(vault, repo);
  all.push(...commitRange(2, 9));
  const named = ingestGitHistory(vault, repo, { maxCount: 3 });
  expect([named.newCommits, named.remainingCommits]).toEqual([3, 5]);
  expect(storedShas()).toEqual([all[0]!, ...all.slice(-3)].toSorted());
  expect(ingestGitHistory(vault, repo).newCommits).toBe(5);
  expect(storedShas()).toEqual(all.toSorted());
});

test("a commit read late does not pass for the newest", () => {
  const record = (n: number) => ({
    kind: "commit" as const,
    sha: String(n).repeat(40),
    authorName: "a",
    authorEmail: "a@example.com",
    committedAt: `2026-01-0${n}T00:00:00Z`,
    subject: `c${n}`,
    body: "",
    files: [],
    release: null,
  });
  const digest = renderGitDigest({
    repoKey: "k",
    repoPath: "/r",
    commits: [record(1), record(4), record(2), record(3)],
    tags: [],
  });
  expect(digest.match(/\bc\d$/gm)).toEqual(["c4", "c3", "c2", "c1"]);
});

/** Whether a run listed the whole history. */
function listsWholeHistory(run: () => unknown): boolean {
  const graph = spyOn(reader, "readHistoryGraph");
  try {
    run();
    return graph.mock.calls.length > 0;
  } finally {
    graph.mockRestore();
  }
}

test("the whole history is listed only while a gap is possible", () => {
  const all = commitRange(1, 3);
  ingestGitHistory(vault, repo);
  const key = repoKey(repo);
  const plain = () => ingestGitHistory(vault, repo);
  expect(listsWholeHistory(plain)).toBe(false);
  // New commits, a merge among them, need the range alone.
  git("checkout", "-q", "-b", "side", "HEAD~1");
  all.push(...commitRange(10, 11));
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "merge side", "side");
  all.push(git("rev-parse", "HEAD"));
  expect(listsWholeHistory(plain)).toBe(false);
  expect(storedShas()).toEqual(all.toSorted());

  // The store changed under the mark: records gone, as after a restore or a late sync.
  const kept = listGitCommits(vault, key).filter((c) => c.sha !== all[1]);
  rmSync(gitStoreDir(vault, key), { recursive: true, force: true });
  const state = readGitState(vault, key).state;
  expect(state).toBeNull();
  appendGitRecords(vault, key, kept);
  writeGitState(vault, key, { repoPath: repo, lastSha: all.at(-1)!, lastIngestedAt: "t" });
  expect(listsWholeHistory(plain)).toBe(true);
  expect(storedShas()).toEqual(all.toSorted());
  expect(listsWholeHistory(plain)).toBe(false);
});

test("a proof for another store, or for a clone cut short, is not used", () => {
  const all = commitRange(1, 4);
  ingestGitHistory(vault, repo);
  const key = repoKey(repo);
  const proven = readGitState(vault, key).state!;
  expect(proven.checkedStore).toMatch(/^[0-9a-f]{64}$/);
  const kept = listGitCommits(vault, key).filter((c) => c.sha !== all[2]);
  rmSync(gitStoreDir(vault, key), { recursive: true, force: true });
  appendGitRecords(vault, key, kept);
  writeGitState(vault, key, proven);
  expect(ingestGitHistory(vault, repo).newCommits).toBe(1);

  const cut = `${repo}-cut`;
  git("clone", "-q", "--depth", "2", `file://${repo}`, cut);
  ingestGitHistory(vault, cut);
  expect(readGitState(vault, repoKey(cut)).state!.checkedStore).toBeUndefined();
});

test("a commit git gave in no readable form is named and tried again", () => {
  const all = commitRange(1, 1);
  ingestGitHistory(vault, repo);
  all.push(...commitRange(2, 4));
  const real = reader.readCommitsBySha;
  const read = spyOn(reader, "readCommitsBySha").mockImplementationOnce((path, shas) =>
    real(path, shas)!.filter((commit) => commit.sha !== all[2]),
  );
  try {
    expect(ingestGitHistory(vault, repo).warning).toContain(all[2]!.slice(0, 7));
  } finally {
    read.mockRestore();
  }
  expect(ingestGitHistory(vault, repo).newCommits).toBe(1);
  expect(storedShas()).toEqual(all.toSorted());
});

test("a run that leaves commits keeps the proof for the next one", () => {
  const all = commitRange(1, 1);
  ingestGitHistory(vault, repo);
  all.push(...commitRange(2, 6));
  // A named bound always looks at everything; the plain run after it need not.
  expect(listsWholeHistory(() => ingestGitHistory(vault, repo, { maxCount: 2 }))).toBe(true);
  expect(mark()).toBe(all[0]!);
  expect(listsWholeHistory(() => ingestGitHistory(vault, repo))).toBe(false);
  expect(storedShas()).toEqual(all.toSorted());
});

test("a rewritten history is read whole, with the old mark alive or gone", () => {
  commitRange(1, 3);
  ingestGitHistory(vault, repo);
  for (const gone of [false, true]) {
    git("reset", "-q", "--hard", "HEAD~1");
    commitRange(gone ? 40 : 20, gone ? 45 : 25);
    if (gone) {
      writeGitState(vault, repoKey(repo), {
        repoPath: repo,
        lastSha: "0".repeat(40),
        lastIngestedAt: "t",
      });
    }
    let res = ingestGitHistory(vault, repo, { maxCount: 2 });
    expect(res.mode).toBe(gone ? "rescan" : "incremental");
    expect(res.remainingCommits).toBeGreaterThan(0);
    for (let runs = 0; res.remainingCommits > 0 && runs < 10; runs += 1) {
      res = ingestGitHistory(vault, repo, { maxCount: 2 });
    }
    const stored = new Set(storedShas());
    expect(reachable().filter((sha) => !stored.has(sha))).toEqual([]);
  }
});

test("history before a bounded first run stays out until a larger bound asks for it", () => {
  commitRange(1, 6);
  const first = ingestGitHistory(vault, repo, { maxCount: 2 });
  expect(first.remainingCommits).toBe(0);
  const idle = ingestGitHistory(vault, repo);
  expect([idle.newCommits, idle.warning]).toEqual([0, null]);
  expect(ingestGitHistory(vault, repo, { maxCount: 5 }).newCommits).toBe(3);
  expect(storedShas()).toHaveLength(5);
});

test("a failing git leaves the mark alone and is reported", () => {
  const [first] = commitRange(1, 1);
  ingestGitHistory(vault, repo);
  commitRange(2, 3);
  const read = spyOn(reader, "readCommitsBySha").mockReturnValue(null);
  try {
    expect(() => ingestGitHistory(vault, repo)).toThrow(/watermark was not moved/);
  } finally {
    read.mockRestore();
  }
  expect(mark()).toBe(first!);
  expect(ingestGitHistory(vault, repo).newCommits).toBe(2);
});

/** A commit whose message holds the byte that starts a record in the log output. */
const oddCommit = (name: string) => commitFile(`odd/${name}`, name, `odd \u0001 ${name}`);

test("commits that cannot be parsed take no place in the bound and are all named", () => {
  const [first] = commitRange(1, 1);
  ingestGitHistory(vault, repo);
  const odd = ["a", "b", "c", "d"].map(oddCommit);
  const later = commitRange(2, 3);

  const one = ingestGitHistory(vault, repo, { maxCount: 1 });
  expect([one.newCommits, one.remainingCommits]).toEqual([1, 5]);
  const two = ingestGitHistory(vault, repo);
  expect([two.newCommits, two.remainingCommits]).toEqual([1, 0]);
  expect(two.warning).toContain("4 commit(s) could not be parsed");
  for (const sha of odd) expect(two.warning).toContain(sha.slice(0, 7));
  expect(storedShas()).toEqual([first!, ...later].toSorted());
  expect(mark()).toBe(git("rev-parse", "HEAD"));
});

test("a first run names what it cannot parse and does not call it left unread", () => {
  oddCommit("root");
  const [readable] = commitRange(1, 1);
  oddCommit("head");
  const res = ingestGitHistory(vault, repo);
  expect([res.mode, res.newCommits, res.remainingCommits]).toEqual(["initial", 1, 0]);
  expect(res.warning).toContain("2 commit(s) could not be parsed");
  expect(res.warning).not.toContain("left unread");
  expect(storedShas()).toEqual([readable!]);
});

test("a first run over nothing but such commits succeeds and says so", () => {
  const only = oddCommit("only");
  const res = ingestGitHistory(vault, repo);
  expect([res.newCommits, res.watermark]).toEqual([0, only]);
  expect(res.warning).toContain(only.slice(0, 7));
});

test("a bound counts only the commits git gives in a readable form, newest first", () => {
  const [older, newer] = commitRange(1, 2);
  const head = oddCommit("head");
  const first = ingestGitHistory(vault, repo, { maxCount: 1 });
  expect([first.mode, first.newCommits, mark()]).toEqual(["initial", 1, head]);
  expect(first.warning).toContain(head.slice(0, 7));
  expect(storedShas()).toEqual([newer!]);

  // The same for a bound named on a later run.
  const [, next] = commitRange(3, 4);
  oddCommit("again");
  expect(ingestGitHistory(vault, repo, { maxCount: 1 }).newCommits).toBe(1);
  expect(storedShas()).toEqual([newer!, next!].toSorted());
  expect(storedShas()).not.toContain(older!);
});

test("a bound that is no whole positive number is taken as the next one below, at least one", () => {
  commitRange(1, 4);
  expect(ingestGitHistory(vault, repo, { maxCount: 2.5 }).newCommits).toBe(2);
  rmSync(gitStoreDir(vault, repoKey(repo)), { recursive: true });
  expect(ingestGitHistory(vault, repo, { maxCount: Number.NaN }).newCommits).toBe(1);
});

test("a first run that git breaks off stores no mark", () => {
  commitFile("a/file.txt", "one", "first");
  commitFile("b/file.txt", "two", "second");
  // The names of the commits can still be listed, their files cannot.
  const tree = git("rev-parse", "HEAD^{tree}");
  rmSync(join(repo, ".git", "objects", tree.slice(0, 2), tree.slice(2)), { force: true });
  expect(() => ingestGitHistory(vault, repo)).toThrow(GitIngestError);
  expect(mark()).toBeUndefined();
});

test("a damaged history is reported as such, not as an empty or absent repository", () => {
  const [first, second] = commitRange(1, 2);
  ingestGitHistory(vault, repo);
  const [third] = commitRange(3, 3);
  for (const gone of [third!, second!]) {
    // The commit HEAD names, then one below it, each alone.
    const object = join(repo, ".git", "objects", gone.slice(0, 2), gone.slice(2));
    const bytes = readFileSync(object);
    rmSync(object, { force: true });
    let refusal: unknown;
    try {
      ingestGitHistory(vault, repo);
    } catch (err) {
      refusal = err;
    }
    expect((refusal as GitIngestError).code).toBe("READ_FAILED");
    expect(mark()).toBe(second!);
    writeFileSync(object, bytes);
  }
  expect(storedShas()).toEqual([first!, second!].toSorted());
});

test("non-repo paths raise a domain error; empty repos ingest cleanly", () => {
  const plain = join(tmp, "plain");
  mkdirSync(plain);
  expect(() => ingestGitHistory(vault, plain)).toThrow(GitIngestError);
  const res = ingestGitHistory(vault, repo); // zero commits yet
  expect(res.newCommits).toBe(0);
  expect(res.watermark).toBeNull();
});

test("digest is deterministic: same store, same bytes", () => {
  commitFile("src/a.ts", "1", "feat: first");
  git("tag", "v1.0.0");
  ingestGitHistory(vault, repo);
  const path = join(gitStoreDir(vault, repoKey(repo)), "digest.md");
  const first = readFileSync(path, "utf8");
  ingestGitHistory(vault, repo);
  expect(readFileSync(path, "utf8")).toBe(first);
});

test("the tag count of a digest written again is the new count alone", () => {
  commitFile("a.txt", "1", "one");
  const { digestPath } = ingestGitHistory(vault, repo);
  expect(readFileSync(digestPath, "utf8")).toContain("\ntags: 0\n");
  git("tag", "v1.0.0");
  commitFile("b.txt", "2", "two");
  ingestGitHistory(vault, repo);
  expect(readFileSync(digestPath, "utf8")).toContain("\ntags: 1\n");
});

test("a clone without file contents is ingested, a renamed and edited file under both its paths", () => {
  const lines = (last: string) => `${"a line that stays\n".repeat(40)}${last}`;
  commitFile("first.md", lines("one\n"), "feat: first");
  git("mv", "first.md", "second.md");
  const edited = commitFile("second.md", lines("two\n"), "refactor: rename and edit");
  git("mv", "second.md", "third.md");
  git("commit", "-q", "-m", "refactor: rename only");
  const renamed = git("rev-parse", "HEAD");
  git("config", "uploadpack.allowFilter", "true");
  const partial = join(tmp, "partial");
  const url = Bun.pathToFileURL(repo).href;
  git("clone", "-q", "--no-checkout", "--filter=blob:none", url, partial);

  /** The paths the ingest of `from` stores for the two renames. */
  const paths = (from: string) => {
    const { newCommits, repoKey: key } = ingestGitHistory(vault, from);
    const files = new Map(listGitCommits(vault, key).map((c) => [c.sha, c.files.toSorted()]));
    return { newCommits, edited: files.get(edited), renamed: files.get(renamed) };
  };
  expect(paths(partial)).toEqual({
    newCommits: 3,
    edited: ["first.md", "second.md"],
    renamed: ["third.md"],
  });
  // With the contents there, a rename is one path, as before.
  expect(paths(repo)).toEqual({ newCommits: 3, edited: ["second.md"], renamed: ["third.md"] });

  // The page history reads the same log.
  expect(reader.readCommits(partial, {})?.map((commit) => commit.files.length)).toEqual([1, 2, 1]);
});
