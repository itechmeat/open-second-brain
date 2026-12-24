/**
 * The device-local index of the transcript paths the session lifecycle was
 * handed (change session-log-profiles, design D5; spec board-dream "The
 * transcript path a hook was handed", "The index is a cache the hooks
 * learn again").
 *
 * `<device state>/board/session-paths.json` holds, per session id, an
 * absolute path and the time of the event that named it, and nothing else.
 * Device-local, never synced; written atomically, 0600 in a 0700 folder on
 * POSIX. A cache: an entry is written when the session has none, when its
 * path differs or when its stamp is older than a day; at a write, entries
 * older than thirty days are dropped and, past two thousand sessions, the
 * oldest go.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  clearSessionPaths,
  sessionPathsLockTarget,
  sessionPathsPath,
  type SessionPathsHome,
} from "../../../src/core/store/session-paths-clear.ts";
import {
  readSessionPaths,
  recordSessionTranscriptPath,
  SESSION_PATHS_FILE_MAX_BYTES,
  SESSION_PATHS_HOOK_BUDGET_MS,
  SESSION_PATHS_ID_MAX_BYTES,
  SESSION_PATHS_MAX,
  SESSION_PATHS_MAX_AGE_MS,
  SESSION_PATHS_PATH_MAX_BYTES,
  SESSION_PATHS_REFRESH_MS,
} from "../../../src/core/board/session-paths.ts";
import { acquireDirLock, LOCK_HOLDER_SUFFIX } from "../../../src/core/store/local-lock.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { VIEW_TARGET_HOST } from "../../../src/core/config.ts";

// One test here spawns processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const WRITER = join(import.meta.dir, "fixtures", "session-paths-writer.ts");

/** A ULID, as `deviceStateDirFor` demands. */
const STORE = "01KABCDEFGHJKMNPQRSTVWXYZ0";
const S = "/srv/claude/projects/p/s.jsonl";
const T0 = Date.parse("2026-11-15T10:00:00.000Z");
const HOUR = 60 * 60_000;
const at = (ms: number): Date => new Date(T0 + ms);

let parent: string | undefined;
/** The index's home: its store's root and vault, both beside the state folder and neither around it. */
let HOME: SessionPathsHome;
/** The vault of `HOME`, which the tests also place folders in. */
let VAULT: string;
/** The index is written only while the board is held; a test may say otherwise. */
const HELD = Object.freeze({ held: () => true });
/** The variables a test points elsewhere, as they were before it; put back after each test. */
const ENV_KEYS = ["XDG_STATE_HOME", "LOCALAPPDATA", "OPEN_SECOND_BRAIN_VIEW_TARGET"] as const;
let savedEnv: Map<string, string | undefined> | null = null;
function setup(): string {
  savedEnv ??= new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  parent = mkdtempSync(join(tmpdir(), "o2b-session-paths-"));
  mkdirSync(join(parent, "state"), { recursive: true });
  process.env["XDG_STATE_HOME"] = join(parent, "state");
  process.env["LOCALAPPDATA"] = join(parent, "state");
  HOME = {
    storeId: STORE,
    storeRoot: join(parent, "store"),
    vault: (VAULT = join(parent, "vault")),
    configPath: join(parent, "no-machine-config"),
    view: VIEW_TARGET_HOST,
  };
  return parent;
}
/** A named pipe (FIFO) at `path`, by the platform's own tool. */
function makeFifo(path: string): void {
  execFileSync("mkfifo", [path]);
}

/** Take the index's lock from outside, as another hook or the leave would; its release. */
function holdLock(): () => void {
  mkdirSync(join(sessionPathsPath(HOME.storeId), ".."), { recursive: true, mode: 0o700 });
  return acquireDirLock(sessionPathsLockTarget(STORE), {
    staleMs: 60_000,
    budgetMs: 0,
    label: "test lock",
    remedy: "none",
  });
}
afterEach(() => {
  // The state folder goes back before the temp folder goes: a later test file in the same
  // process must not write its device state under a folder this file removed.
  for (const [key, value] of savedEnv ?? []) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv = null;
  if (parent) rmSync(parent, { recursive: true, force: true });
  parent = undefined;
});

describe("the transcript path index (session-log-profiles D5)", () => {
  test("sessionPathsPath is <device state>/board/session-paths.json", () => {
    setup();
    expect(sessionPathsPath(HOME.storeId)).toBe(
      join(deviceStateDirFor(STORE), "board", "session-paths.json"),
    );
  });

  test("an absent file reads as an empty index, and one that is not schema 1 too, without a throw", () => {
    setup();
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
    const path = sessionPathsPath(HOME.storeId);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "not json at all", "utf8");
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
    writeFileSync(path, JSON.stringify({ schema_version: 2, sessions: {} }), "utf8");
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
    writeFileSync(path, JSON.stringify({ schema_version: 1, sessions: [] }), "utf8");
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
  });

  test("the first entry is written atomically: the file is whole, 0600 in a 0700 folder, and reads back", () => {
    setup();
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(true);
    expect(readSessionPaths(HOME)).toEqual({
      sessions: { s: { path: S, at: "2026-11-15T10:00:00Z" } },
    });
    expect(readFileSync(sessionPathsPath(HOME.storeId), "utf8")).toBe(
      `${JSON.stringify(
        {
          schema_version: 1,
          sessions: { s: { path: S, at: "2026-11-15T10:00:00Z" } },
        },
        null,
        2,
      )}\n`,
    );
    if (process.platform !== "win32" && !CHMOD_CANNOT_DENY) {
      expect(statSync(sessionPathsPath(HOME.storeId)).mode & 0o777).toBe(0o600);
      expect(statSync(join(sessionPathsPath(HOME.storeId), "..")).mode & 0o777).toBe(0o700);
    }
    // No temporary file of the atomic write is left beside it.
    expect(existsSync(join(sessionPathsPath(HOME.storeId), "..", ".."))).toBe(true);
  });

  test("the same path stamped an hour ago is not rewritten; a different path and a day-old stamp are", () => {
    setup();
    recordSessionTranscriptPath(HOME, "s", S, at(0), HELD);
    const path = sessionPathsPath(HOME.storeId);
    const before = readFileSync(path);
    expect(recordSessionTranscriptPath(HOME, "s", S, at(HOUR), HELD)).toBe(false);
    expect(readFileSync(path)).toEqual(before);
    const other = "/srv/claude/projects/p/s-2.jsonl";
    expect(recordSessionTranscriptPath(HOME, "s", other, at(2 * HOUR), HELD)).toBe(true);
    expect(readSessionPaths(HOME).sessions["s"]).toEqual({
      path: other,
      at: "2026-11-15T12:00:00Z",
    });
    expect(
      recordSessionTranscriptPath(
        HOME,
        "s",
        other,
        at(2 * HOUR + SESSION_PATHS_REFRESH_MS + 1),
        HELD,
      ),
    ).toBe(true);
    expect(readSessionPaths(HOME).sessions["s"]).toEqual({
      path: other,
      at: "2026-11-16T12:00:00Z",
    });
    expect(
      recordSessionTranscriptPath(HOME, "s", other, at(2 * HOUR + SESSION_PATHS_REFRESH_MS), HELD),
    ).toBe(false);
  });

  test("a write drops entries older than thirty days, and past the cap the oldest go first", () => {
    setup();
    expect(SESSION_PATHS_MAX).toBe(2000);
    // Two thousand writes, each given time enough that a slow disk never skips one.
    const bulk = { held: () => true, budgetMs: 60_000 };
    for (let i = 0; i < SESSION_PATHS_MAX; i += 1) {
      recordSessionTranscriptPath(
        HOME,
        `s-${String(i).padStart(5, "0")}`,
        `/p/${i}.jsonl`,
        at(i),
        bulk,
      );
    }
    expect(Object.keys(readSessionPaths(HOME).sessions)).toHaveLength(SESSION_PATHS_MAX);
    expect(recordSessionTranscriptPath(HOME, "s-new", "/p/new.jsonl", at(10_000), HELD)).toBe(true);
    const sessions = readSessionPaths(HOME).sessions;
    expect(Object.keys(sessions)).toHaveLength(SESSION_PATHS_MAX);
    expect(sessions["s-00000"]).toBeUndefined();
    expect(sessions["s-00001"]).toBeDefined();
    expect(sessions["s-new"]).toBeDefined();
    // An entry thirty days and a second old goes at the next write; one just inside stays.
    const old = at(-(SESSION_PATHS_MAX_AGE_MS + 1000));
    writeFileSync(
      sessionPathsPath(HOME.storeId),
      JSON.stringify({
        schema_version: 1,
        sessions: {
          fresh: { path: "/p/fresh.jsonl", at: at(0).toISOString() },
          stale: { path: "/p/stale.jsonl", at: old.toISOString() },
        },
      }),
      "utf8",
    );
    expect(recordSessionTranscriptPath(HOME, "another", "/p/another.jsonl", at(0), HELD)).toBe(
      true,
    );
    expect(Object.keys(readSessionPaths(HOME).sessions).toSorted()).toEqual(["another", "fresh"]);
  });

  test("a file that cannot be parsed is replaced by the next write", () => {
    setup();
    mkdirSync(join(sessionPathsPath(HOME.storeId), ".."), { recursive: true });
    writeFileSync(sessionPathsPath(HOME.storeId), "{ torn", "utf8");
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(true);
    expect(readSessionPaths(HOME)).toEqual({
      sessions: { s: { path: S, at: "2026-11-15T10:00:00Z" } },
    });
  });

  test("clearSessionPaths removes the file and never throws, with or without a file", () => {
    setup();
    expect(() => clearSessionPaths(HOME)).not.toThrow();
    recordSessionTranscriptPath(HOME, "s", S, at(0), HELD);
    clearSessionPaths(HOME);
    expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
  });

  test("a relative path is refused and nothing is written", () => {
    setup();
    expect(recordSessionTranscriptPath(HOME, "s", "projects/p/s.jsonl", at(0), HELD)).toBe(false);
    expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
  });
  test("a session id or a path past its bound is refused and nothing is written", () => {
    setup();
    expect(SESSION_PATHS_ID_MAX_BYTES).toBe(256);
    expect(SESSION_PATHS_PATH_MAX_BYTES).toBe(4096);
    expect(
      recordSessionTranscriptPath(HOME, "x".repeat(SESSION_PATHS_ID_MAX_BYTES + 1), S, at(0), HELD),
    ).toBe(false);
    expect(
      recordSessionTranscriptPath(
        HOME,
        "s",
        "/p/" + "x".repeat(SESSION_PATHS_PATH_MAX_BYTES),
        at(0),
        HELD,
      ),
    ).toBe(false);
    expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
    expect(
      recordSessionTranscriptPath(HOME, "x".repeat(SESSION_PATHS_ID_MAX_BYTES), S, at(0), HELD),
    ).toBe(true);
  });

  test("a file past its size bound reads as no index, and so does a file whose fields run past their bounds", () => {
    setup();
    expect(SESSION_PATHS_FILE_MAX_BYTES).toBe(1024 * 1024);
    const path = sessionPathsPath(HOME.storeId);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(
      path,
      JSON.stringify({
        schema_version: 1,
        sessions: {},
        padding: "x".repeat(SESSION_PATHS_FILE_MAX_BYTES),
      }),
    );
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
    // Replaced at the next write, as any file that reads as no index is.
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(true);
    expect(readSessionPaths(HOME).sessions).toEqual({ s: { path: S, at: "2026-11-15T10:00:00Z" } });
    writeFileSync(
      path,
      JSON.stringify({
        schema_version: 1,
        sessions: {
          longPath: {
            path: "/" + "x".repeat(SESSION_PATHS_PATH_MAX_BYTES),
            at: at(0).toISOString(),
          },
          longStamp: { path: S, at: "2026-11-15T10:00:00Z" + "0".repeat(100) },
          good: { path: S, at: at(0).toISOString() },
        },
      }),
    );
    expect(Object.keys(readSessionPaths(HOME).sessions)).toEqual(["good"]);
    writeFileSync(
      path,
      JSON.stringify({
        schema_version: 1,
        sessions: {
          ["i".repeat(SESSION_PATHS_ID_MAX_BYTES + 1)]: { path: S, at: at(0).toISOString() },
        },
      }),
    );
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
  });

  test("the cap holds on load: a file with more sessions than the cap yields the newest cap many", () => {
    setup();
    const sessions: Record<string, { path: string; at: string }> = {};
    for (let i = 0; i < SESSION_PATHS_MAX + 5; i += 1) {
      sessions[`s-${String(i).padStart(5, "0")}`] = {
        path: `/p/${i}.jsonl`,
        at: at(i).toISOString(),
      };
    }
    mkdirSync(join(sessionPathsPath(HOME.storeId), ".."), { recursive: true });
    writeFileSync(sessionPathsPath(HOME.storeId), JSON.stringify({ schema_version: 1, sessions }));
    const loaded = readSessionPaths(HOME).sessions;
    expect(Object.keys(loaded)).toHaveLength(SESSION_PATHS_MAX);
    expect(loaded["s-00000"]).toBeUndefined();
    expect(loaded["s-00004"]).toBeUndefined();
    expect(loaded["s-00005"]).toBeDefined();
    expect(loaded["s-02004"]).toBeDefined();
  });

  test("a FIFO or a directory in the index's place is no index: nothing blocks, nothing throws", () => {
    setup();
    const path = sessionPathsPath(HOME.storeId);
    mkdirSync(join(path, ".."), { recursive: true });
    mkdirSync(path);
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
    expect(clearSessionPaths(HOME, { lockWaitMs: 0 })).toBe(true);
    expect(existsSync(path)).toBe(false);
    if (process.platform !== "win32") {
      makeFifo(path);
      expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
      expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(true);
      expect(readSessionPaths(HOME).sessions["s"]).toEqual({ path: S, at: "2026-11-15T10:00:00Z" });
    }
  });

  test("an index whose folder lies in the vault, the store or the view is neither read nor written", () => {
    const dir = setup();
    // `XDG_STATE_HOME` inside the vault.
    process.env["XDG_STATE_HOME"] = join(VAULT, "state");
    process.env["LOCALAPPDATA"] = join(VAULT, "state");
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(false);
    expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
    // A file someone put there is not read either.
    mkdirSync(join(sessionPathsPath(HOME.storeId), ".."), { recursive: true });
    writeFileSync(
      sessionPathsPath(HOME.storeId),
      JSON.stringify({ schema_version: 1, sessions: { s: { path: S, at: at(0).toISOString() } } }),
    );
    expect(readSessionPaths(HOME)).toEqual({ sessions: {} });
    // The leave still removes it, and makes no lock folder beside it.
    expect(clearSessionPaths(HOME, { lockWaitMs: 0 })).toBe(true);
    expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
    expect(existsSync(`${sessionPathsLockTarget(HOME.storeId)}.lock`)).toBe(false);

    // The state folder beside them, but its `board/` a link into the vault.
    process.env["XDG_STATE_HOME"] = join(dir, "state");
    process.env["LOCALAPPDATA"] = join(dir, "state");
    mkdirSync(join(VAULT, "board"), { recursive: true });
    mkdirSync(deviceStateDirFor(HOME.storeId), { recursive: true });
    symlinkSync(join(VAULT, "board"), join(deviceStateDirFor(HOME.storeId), "board"));
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(false);
    expect(existsSync(join(VAULT, "board", "session-paths.json"))).toBe(false);
    expect(existsSync(join(VAULT, "board", "session-paths.lock"))).toBe(false);

    // The store root, by a plain configured state folder inside it.
    rmSync(deviceStateDirFor(HOME.storeId), { recursive: true, force: true });
    mkdirSync(join(HOME.storeRoot, "state"), { recursive: true });
    process.env["XDG_STATE_HOME"] = join(HOME.storeRoot, "state");
    process.env["LOCALAPPDATA"] = join(HOME.storeRoot, "state");
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(false);
    expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);

    // The view folder: the default view is the vault's `o2b-memory`.
    process.env["XDG_STATE_HOME"] = join(dir, "view-state");
    process.env["LOCALAPPDATA"] = join(dir, "view-state");
    mkdirSync(join(dir, "view-state"), { recursive: true });
    process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"] = join(dir, "view-state");
    try {
      expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(false);
      expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
      process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"] = "none";
      expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(true);
    } finally {
      delete process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"];
    }
  });

  test("a machine config that cannot be read leaves the view folder unknown: the index is neither read nor written there, and the leave still removes it", () => {
    const dir = setup();
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(true);
    // The view folder the environment names holds the state folder; the machine config is a
    // folder, which no reader can parse, so the setting a config could hold is unknown too.
    process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"] = join(dir, "state");
    const unread = { ...HOME, configPath: join(dir, "config-folder") };
    mkdirSync(unread.configPath, { recursive: true });
    try {
      const before = readFileSync(sessionPathsPath(HOME.storeId), "utf8");
      expect(recordSessionTranscriptPath(unread, "s2", S, at(0), HELD)).toBe(false);
      expect(readFileSync(sessionPathsPath(HOME.storeId), "utf8")).toBe(before);
      expect(readSessionPaths(unread)).toEqual({ sessions: {} });
      // Without the view the environment names, an unknown view still refuses.
      delete process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"];
      expect(recordSessionTranscriptPath(unread, "s2", S, at(0), HELD)).toBe(false);
      expect(readSessionPaths(unread)).toEqual({ sessions: {} });
      // The leave's clear still removes the file.
      expect(clearSessionPaths(unread, { lockWaitMs: 0 })).toBe(true);
      expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
    } finally {
      delete process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"];
    }
  });

  test("a lock another holder has: the write and the clear are skipped within their bound, never waited for", () => {
    setup();
    recordSessionTranscriptPath(HOME, "s", S, at(0), HELD);
    const before = readFileSync(sessionPathsPath(HOME.storeId));
    const release = holdLock();
    try {
      expect(SESSION_PATHS_HOOK_BUDGET_MS).toBeLessThanOrEqual(250);
      const started = Date.now();
      expect(
        recordSessionTranscriptPath(HOME, "s2", S, at(0), { held: () => true, budgetMs: 50 }),
      ).toBe(false);
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(readFileSync(sessionPathsPath(HOME.storeId))).toEqual(before);
      expect(clearSessionPaths(HOME, { lockWaitMs: 50 })).toBe(false);
      expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(true);
    } finally {
      release();
    }
    // With the lock free again both go through. The write's own deadline
    // is not what this step checks: it gets room for a slow disk (its two
    // flushes outlasted the hooks' 250 ms on a busy test runner).
    expect(
      recordSessionTranscriptPath(HOME, "s2", S, at(0), { held: () => true, budgetMs: 10_000 }),
    ).toBe(true);
    expect(clearSessionPaths(HOME, { lockWaitMs: 0 })).toBe(true);
    expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
    // The lock leaves no folder behind.
    expect(existsSync(`${sessionPathsLockTarget(HOME.storeId)}.lock`)).toBe(false);
  });

  test("writers in several processes at once lose no entry: each read-merge-rename runs under the lock", async () => {
    setup();
    const WRITERS = 4;
    const EACH = 15;
    // A barrier every writer waits on: each signals it is loaded, and the gate opens only when
    // all are, however slow their cold starts are, so the writes overlap.
    const barrier = join(parent!, "barrier");
    mkdirSync(barrier, { recursive: true });
    const labels = Array.from({ length: WRITERS }, (_, i) => `w${i}`);
    const procs = labels.map((label) =>
      Bun.spawn(
        [
          process.execPath,
          WRITER,
          HOME.storeId,
          HOME.storeRoot,
          VAULT,
          HOME.configPath!,
          barrier,
          label,
          String(EACH),
        ],
        { env: { ...process.env }, stdout: "pipe", stderr: "pipe" },
      ),
    );
    const outsP = Promise.all(procs.map((p) => new Response(p.stdout).text()));
    const errsP = Promise.all(procs.map((p) => new Response(p.stderr).text()));
    const deadline = Date.now() + 30_000;
    while (!labels.every((label) => existsSync(join(barrier, `${label}.ready`)))) {
      if (Date.now() > deadline) throw new Error("the writers never became ready");
      // oxlint-disable-next-line no-await-in-loop -- a poll of the barrier, one wait at a time
      await Bun.sleep(10);
    }
    writeFileSync(join(barrier, "go"), "");
    const [outs, errs] = await Promise.all([outsP, errsP]);
    await Promise.all(procs.map((p) => p.exited));
    // Every write of every writer went through, and every one of them is in the file.
    expect({ outs: outs.map((out) => out.trim()), errs }).toEqual({
      outs: labels.map(() => String(EACH)),
      errs: labels.map(() => ""),
    });
    const ids = Object.keys(readSessionPaths(HOME).sessions).toSorted();
    expect(ids).toEqual(
      labels.flatMap((label) => Array.from({ length: EACH }, (_, i) => `${label}-${i}`)).toSorted(),
    );
    expect(existsSync(`${sessionPathsLockTarget(HOME.storeId)}.lock`)).toBe(false);
  });

  test("the board is asked under the lock, before the rename: a board no longer held writes nothing", () => {
    setup();
    let asks = 0;
    const held = (): boolean => {
      asks += 1;
      return false;
    };
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), { held })).toBe(false);
    expect(asks).toBe(1);
    expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
  });
});

/** `date` as the ISO second the writer stamps. */
const isoOf = (date: Date): string => date.toISOString().replace(/\.\d{3}Z$/u, "Z");

/** `i` as five digits, so ids sort as numbers do. */
const pad = (i: number): string => String(i).padStart(5, "0");

/** The index file's text of `sessions`, as its writer lays it out. */
const textOf = (sessions: Record<string, { path: string; at: string }>): string =>
  `${JSON.stringify({ schema_version: 1, sessions }, null, 2)}\n`;

/**
 * Run `fn` with `Date.now` on a fake clock that runs with the real one and jumps when a test
 * says so; `jump(ms)` moves it on. What a hook's write spends is read on that clock.
 */
function withJumpingClock<T>(fn: (jump: (ms: number) => void) => T): T {
  const realNow = Date.now;
  let offset = 0;
  const clock = spyOn(Date, "now").mockImplementation(() => realNow() + offset);
  try {
    return fn((ms) => {
      offset += ms;
    });
  } finally {
    clock.mockRestore();
  }
}

describe("the index's writer and its clear (review round 2, findings 13, 14 and 15)", () => {
  test("the writer keeps the file within the reader's bound: past it the oldest entries go, the newest stay, and the file still reads", () => {
    setup();
    // Entries of long paths, written as the writer writes them, filling the file to just under
    // the reader's bound: the reader takes every one of them.
    const long = (i: number) => `/srv/${pad(i)}/${"x".repeat(4000)}.jsonl`;
    const entryOf = (i: number) => ({ path: long(i), at: isoOf(at(i * 1000)) });
    const one = Buffer.byteLength(textOf({ [`s-${pad(0)}`]: entryOf(0) }));
    const per =
      Buffer.byteLength(textOf({ [`s-${pad(0)}`]: entryOf(0), [`s-${pad(1)}`]: entryOf(1) })) - one;
    const count = Math.floor((SESSION_PATHS_FILE_MAX_BYTES - one) / per) + 1;
    const seeded: Record<string, { path: string; at: string }> = {};
    for (let i = 0; i < count; i += 1) seeded[`s-${pad(i)}`] = entryOf(i);
    const path = sessionPathsPath(HOME.storeId);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, textOf(seeded));
    expect(statSync(path).size).toBeLessThanOrEqual(SESSION_PATHS_FILE_MAX_BYTES);
    expect(statSync(path).size + per).toBeGreaterThan(SESSION_PATHS_FILE_MAX_BYTES);
    expect(Object.keys(readSessionPaths(HOME).sessions)).toHaveLength(count);
    // One more entry of the same length: written whole, the file would pass the bound and read
    // as no index, and the next write would keep only its own entry.
    const now = at(count * 1000 + HOUR);
    expect(recordSessionTranscriptPath(HOME, "s-later", long(99_999), now, HELD)).toBe(true);
    expect(statSync(path).size).toBeLessThanOrEqual(SESSION_PATHS_FILE_MAX_BYTES);
    const kept = Object.keys(readSessionPaths(HOME).sessions);
    const dropped = count + 1 - kept.length;
    expect(dropped).toBe(1);
    // The oldest went; the newest seeded ones and the new one stay.
    expect(kept).toEqual([
      ...Array.from({ length: count - dropped }, (_, i) => `s-${pad(dropped + i)}`),
      "s-later",
    ]);
  });

  test("one deadline for the whole write: a holder record that runs past it leaves the publication undone", () => {
    setup();
    const realRename = fs.renameSync;
    const renamed: string[] = [];
    withJumpingClock((jump) => {
      const rename = spyOn(fs, "renameSync").mockImplementation(((
        from: fs.PathLike,
        to: fs.PathLike,
      ) => {
        renamed.push(String(to));
        // The holder's record is slow to land (a scanner holds the folder): the clock passes
        // the write's deadline while it is renamed into place.
        if (String(to).endsWith(LOCK_HOLDER_SUFFIX)) jump(SESSION_PATHS_HOOK_BUDGET_MS + 50);
        realRename(from, to);
      }) as typeof fs.renameSync);
      try {
        expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(false);
      } finally {
        rename.mockRestore();
      }
    });
    // Nothing was published after the deadline, and the lock was let go.
    expect(renamed.map((to) => to.endsWith(LOCK_HOLDER_SUFFIX))).toEqual([true]);
    expect(existsSync(sessionPathsPath(HOME.storeId))).toBe(false);
    expect(existsSync(`${sessionPathsLockTarget(HOME.storeId)}.lock`)).toBe(false);
    // With the time it needs, the next event's write goes through.
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(true);
  });

  test("one deadline for the whole write: a temporary file whose write runs past it is never renamed into place, and none is left", () => {
    setup();
    const realFsync = fs.fsyncSync;
    withJumpingClock((jump) => {
      // The index's temporary file is slow to reach the disk.
      const fsync = spyOn(fs, "fsyncSync").mockImplementation((fd: number) => {
        jump(SESSION_PATHS_HOOK_BUDGET_MS + 50);
        realFsync(fd);
      });
      try {
        expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(false);
      } finally {
        fsync.mockRestore();
      }
    });
    const path = sessionPathsPath(HOME.storeId);
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(dirname(path)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect(existsSync(`${sessionPathsLockTarget(HOME.storeId)}.lock`)).toBe(false);
  });

  test.skipIf(process.platform !== "win32")(
    "one deadline for the whole write: sharing violations on the holder record and on the index end at it, not after each rename's own two seconds (Windows)",
    () => {
      setup();
      const realRename = fs.renameSync;
      const path = sessionPathsPath(HOME.storeId);
      // Every rename of the write meets a sharing violation, as a scanner holding both files
      // open would make it; the record of who holds the lock is only informational.
      const rename = spyOn(fs, "renameSync").mockImplementation(((
        from: fs.PathLike,
        to: fs.PathLike,
      ) => {
        if (String(to) === path || String(to).endsWith(LOCK_HOLDER_SUFFIX)) {
          throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${String(to)}'`), {
            code: "EBUSY",
          });
        }
        realRename(from, to);
      }) as typeof fs.renameSync);
      let spent: number;
      try {
        const started = Date.now();
        expect(recordSessionTranscriptPath(HOME, "s", S, at(0), HELD)).toBe(false);
        spent = Date.now() - started;
      } finally {
        rename.mockRestore();
      }
      // Each rename alone would retry for two seconds: four together. The write's one deadline
      // ends both well inside a second.
      expect(spent).toBeLessThan(1_000);
      expect(existsSync(path)).toBe(false);
    },
  );

  test("a clear while a first write holds the lock waits for it, even with no file yet: the write lands, then the clear removes it", () => {
    setup();
    const path = sessionPathsPath(HOME.storeId);
    const clear: { answer: boolean | null } = { answer: null };
    // The first write of the index takes the lock and passes its held check; the clear runs
    // right then, before the write's rename, and the file does not exist yet.
    const held = (): boolean => {
      expect(existsSync(path)).toBe(false);
      clear.answer = clearSessionPaths(HOME, { lockWaitMs: 50 });
      return true;
    };
    expect(recordSessionTranscriptPath(HOME, "s", S, at(0), { held, budgetMs: 60_000 })).toBe(true);
    // The clear could not take the lock: it answers that the file may stay, and the caller
    // tries again; it never reports a removal the write then undoes.
    expect(clear.answer).toBe(false);
    expect(existsSync(path)).toBe(true);
    expect(clearSessionPaths(HOME, { lockWaitMs: 0 })).toBe(true);
    expect(existsSync(path)).toBe(false);
    // A clear where no index folder was ever made makes none.
    rmSync(dirname(path), { recursive: true, force: true });
    expect(clearSessionPaths(HOME, { lockWaitMs: 0 })).toBe(true);
    expect(existsSync(dirname(path))).toBe(false);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a clear in an index folder that refuses new entries: with no file it answers cleared without the lock, since no writer can publish there; with a file it answers that the file stays",
    () => {
      setup();
      const path = sessionPathsPath(HOME.storeId);
      const dir = dirname(path);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      // Read-only folder, no index: the lock cannot be made, and no write can land either.
      chmodSync(dir, 0o500);
      try {
        expect(clearSessionPaths(HOME, { lockWaitMs: 0 })).toBe(true);
        expect(readdirSync(dir)).toEqual([]);
      } finally {
        chmodSync(dir, 0o700);
      }
      // Read-only folder holding an index: it cannot be removed, and the clear says so.
      writeFileSync(path, textOf({ s: { path: S, at: isoOf(at(0)) } }), { mode: 0o600 });
      chmodSync(dir, 0o500);
      try {
        expect(clearSessionPaths(HOME, { lockWaitMs: 0 })).toBe(false);
        expect(readdirSync(dir)).toEqual(["session-paths.json"]);
      } finally {
        chmodSync(dir, 0o700);
      }
    },
  );
});
