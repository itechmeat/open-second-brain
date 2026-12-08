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
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  clearSessionPaths,
  readSessionPaths,
  recordSessionTranscriptPath,
  SESSION_PATHS_MAX,
  SESSION_PATHS_MAX_AGE_MS,
  SESSION_PATHS_REFRESH_MS,
  sessionPathsPath,
} from "../../../src/core/board/session-paths.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";

/** A ULID, as `deviceStateDirFor` demands. */
const STORE = "01KABCDEFGHJKMNPQRSTVWXYZ0";
const S = "/srv/claude/projects/p/s.jsonl";
const T0 = Date.parse("2026-11-15T10:00:00.000Z");
const HOUR = 60 * 60_000;
const at = (ms: number): Date => new Date(T0 + ms);

let parent: string | undefined;
function setup(): string {
  parent = mkdtempSync(join(tmpdir(), "o2b-session-paths-"));
  mkdirSync(join(parent, "state"), { recursive: true });
  process.env["XDG_STATE_HOME"] = join(parent, "state");
  process.env["LOCALAPPDATA"] = join(parent, "state");
  return parent;
}
afterEach(() => {
  if (parent) rmSync(parent, { recursive: true, force: true });
  parent = undefined;
});

describe("the transcript path index (session-log-profiles D5)", () => {
  test("sessionPathsPath is <device state>/board/session-paths.json", () => {
    setup();
    expect(sessionPathsPath(STORE)).toBe(
      join(deviceStateDirFor(STORE), "board", "session-paths.json"),
    );
  });

  test("an absent file reads as an empty index, and one that is not schema 1 too, without a throw", () => {
    setup();
    expect(readSessionPaths(STORE)).toEqual({ sessions: {} });
    const path = sessionPathsPath(STORE);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "not json at all", "utf8");
    expect(readSessionPaths(STORE)).toEqual({ sessions: {} });
    writeFileSync(path, JSON.stringify({ schema_version: 2, sessions: {} }), "utf8");
    expect(readSessionPaths(STORE)).toEqual({ sessions: {} });
    writeFileSync(path, JSON.stringify({ schema_version: 1, sessions: [] }), "utf8");
    expect(readSessionPaths(STORE)).toEqual({ sessions: {} });
  });

  test("the first entry is written atomically: the file is whole, 0600 in a 0700 folder, and reads back", () => {
    setup();
    expect(recordSessionTranscriptPath(STORE, "s", S, at(0))).toBe(true);
    expect(readSessionPaths(STORE)).toEqual({
      sessions: { s: { path: S, at: "2026-11-15T10:00:00Z" } },
    });
    expect(readFileSync(sessionPathsPath(STORE), "utf8")).toBe(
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
      expect(statSync(sessionPathsPath(STORE)).mode & 0o777).toBe(0o600);
      expect(statSync(join(sessionPathsPath(STORE), "..")).mode & 0o777).toBe(0o700);
    }
    // No temporary file of the atomic write is left beside it.
    expect(existsSync(join(sessionPathsPath(STORE), "..", ".."))).toBe(true);
  });

  test("the same path stamped an hour ago is not rewritten; a different path and a day-old stamp are", () => {
    setup();
    recordSessionTranscriptPath(STORE, "s", S, at(0));
    const path = sessionPathsPath(STORE);
    const before = readFileSync(path);
    expect(recordSessionTranscriptPath(STORE, "s", S, at(HOUR))).toBe(false);
    expect(readFileSync(path)).toEqual(before);
    const other = "/srv/claude/projects/p/s-2.jsonl";
    expect(recordSessionTranscriptPath(STORE, "s", other, at(2 * HOUR))).toBe(true);
    expect(readSessionPaths(STORE).sessions["s"]).toEqual({
      path: other,
      at: "2026-11-15T12:00:00Z",
    });
    expect(
      recordSessionTranscriptPath(STORE, "s", other, at(2 * HOUR + SESSION_PATHS_REFRESH_MS + 1)),
    ).toBe(true);
    expect(readSessionPaths(STORE).sessions["s"]).toEqual({
      path: other,
      at: "2026-11-16T12:00:00Z",
    });
    expect(
      recordSessionTranscriptPath(STORE, "s", other, at(2 * HOUR + SESSION_PATHS_REFRESH_MS)),
    ).toBe(false);
  });

  test("a write drops entries older than thirty days, and past the cap the oldest go first", () => {
    setup();
    expect(SESSION_PATHS_MAX).toBe(2000);
    for (let i = 0; i < SESSION_PATHS_MAX; i += 1) {
      recordSessionTranscriptPath(STORE, `s-${String(i).padStart(5, "0")}`, `/p/${i}.jsonl`, at(i));
    }
    expect(Object.keys(readSessionPaths(STORE).sessions)).toHaveLength(SESSION_PATHS_MAX);
    expect(recordSessionTranscriptPath(STORE, "s-new", "/p/new.jsonl", at(10_000))).toBe(true);
    const sessions = readSessionPaths(STORE).sessions;
    expect(Object.keys(sessions)).toHaveLength(SESSION_PATHS_MAX);
    expect(sessions["s-00000"]).toBeUndefined();
    expect(sessions["s-00001"]).toBeDefined();
    expect(sessions["s-new"]).toBeDefined();
    // An entry thirty days and a second old goes at the next write; one just inside stays.
    const old = at(-(SESSION_PATHS_MAX_AGE_MS + 1000));
    writeFileSync(
      sessionPathsPath(STORE),
      JSON.stringify({
        schema_version: 1,
        sessions: {
          fresh: { path: "/p/fresh.jsonl", at: at(0).toISOString() },
          stale: { path: "/p/stale.jsonl", at: old.toISOString() },
        },
      }),
      "utf8",
    );
    expect(recordSessionTranscriptPath(STORE, "another", "/p/another.jsonl", at(0))).toBe(true);
    expect(Object.keys(readSessionPaths(STORE).sessions).toSorted()).toEqual(["another", "fresh"]);
  });

  test("a file that cannot be parsed is replaced by the next write", () => {
    setup();
    mkdirSync(join(sessionPathsPath(STORE), ".."), { recursive: true });
    writeFileSync(sessionPathsPath(STORE), "{ torn", "utf8");
    expect(recordSessionTranscriptPath(STORE, "s", S, at(0))).toBe(true);
    expect(readSessionPaths(STORE)).toEqual({
      sessions: { s: { path: S, at: "2026-11-15T10:00:00Z" } },
    });
  });

  test("clearSessionPaths removes the file and never throws, with or without a file", () => {
    setup();
    expect(() => clearSessionPaths(STORE)).not.toThrow();
    recordSessionTranscriptPath(STORE, "s", S, at(0));
    clearSessionPaths(STORE);
    expect(existsSync(sessionPathsPath(STORE))).toBe(false);
    expect(readSessionPaths(STORE)).toEqual({ sessions: {} });
  });

  test("a relative path is refused and nothing is written", () => {
    setup();
    expect(recordSessionTranscriptPath(STORE, "s", "projects/p/s.jsonl", at(0))).toBe(false);
    expect(existsSync(sessionPathsPath(STORE))).toBe(false);
    expect(readSessionPaths(STORE)).toEqual({ sessions: {} });
  });
});
