/**
 * The session-log enumerator and the scan ledger (task-board WP12 12.1;
 * design D8 item 1 "board-candidates", D8.1; spec board-dream "The dream
 * finds candidates in this store's sessions").
 *
 * `enumerateSessionLogs` walks the host roots and adapters of
 * `discoverSessions` and admits a log to this store only when its working
 * directory resolves to a project of this store (a linked folder), or when
 * the vault this store serves recorded the session (its session import
 * ledger holds the log's path, or its session lifecycle names the log's
 * session id). Dream sessions are skipped; at most twenty logs a call,
 * oldest first; an unreadable root is reported, never fatal. The ledger
 * `<device state>/board/scanned.json` holds per path `{ completed,
 * outstanding }` and no text.
 *
 * Each test has one store environment and one git sandbox; the host roots
 * live under the environment's home folder.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
  enumerateSessionLogs,
  readScanLedger,
  scanLedgerPath,
  writeScanLedger,
} from "../../../src/core/board/session-logs.ts";
import {
  clearSessionPaths,
  recordSessionTranscriptPath,
} from "../../../src/core/board/session-paths.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import { writeVaultPointer } from "../../../src/core/brain/portability/pointer.ts";
import { recordSessionImports } from "../../../src/core/brain/sessions/discover.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import { gitSandbox, type GitSandbox } from "../brain/git/fixtures/layouts.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { seedSessions } from "./fixtures/capture-health.ts";
import { MARKER } from "./fixtures/capture-health.ts";
import { claudeLine, claudeLog, metadataLine, T0, writeLog } from "./fixtures/session-logs.ts";

const restores: Array<() => void> = [];
let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
let locked: string[] = [];
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  for (const path of locked) chmodSync(path, 0o755);
  locked = [];
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  const sb = (sandbox = gitSandbox(prefix));
  const home = join(e.parent, "home");
  mkdirSync(home, { recursive: true });
  const store = configuredBoardStore()!;
  return { e, sb, home, store, host: { home, env: {} } };
}

describe("enumerateSessionLogs (12.1)", () => {
  test("an imported log and a new one of a linked folder: path, runtime, size, content hash and working directory", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-linked-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const imported = claudeLog(home, "s-imported", cafe, 1);
    const fresh = claudeLog(home, "s-new", cafe, 2);
    recordSessionImports(e.vault, [{ path: imported, runtime: "claude-code" }]);
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect(found.unreadable).toEqual([]);
    expect(
      found.logs.map((log) => ({
        path: log.path,
        runtime: log.runtime,
        size: log.size,
        hash: /^[0-9a-f]{64}$/u.test(log.hash),
        cwd: log.cwd,
        project: log.project,
      })),
    ).toEqual([
      {
        path: imported,
        runtime: "claude-code",
        size: readFileSync(imported).length,
        hash: true,
        cwd: cafe,
        project: "café",
      },
      {
        path: fresh,
        runtime: "claude-code",
        size: readFileSync(fresh).length,
        hash: true,
        cwd: cafe,
        project: "café",
      },
    ]);
    expect(found.withheld).toBe(0);
  });

  test("a Codex log and a Grok log of the linked folder: the working directory and session id each records, in the fixtures' shape", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-hosts-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    // The shape of tests/fixtures/sessions/codex-minimal.jsonl: a session_meta line first.
    const codex = join(home, ".codex", "sessions", "2026", "11", "01", "rollout-c1.jsonl");
    const codexLines = [
      {
        timestamp: "2026-11-01T00:00:00.000Z",
        type: "session_meta",
        payload: {
          id: "codex-session-1",
          timestamp: "2026-11-01T00:00:00.000Z",
          cwd: cafe,
          originator: "codex_exec",
          cli_version: "0.129.0",
        },
      },
      {
        timestamp: "2026-11-01T00:00:00.200Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "please rename the button" }],
        },
      },
    ];
    // The shape of tests/fixtures/sessions/grok-minimal.jsonl, at
    // <grok home>/sessions/<url-encoded cwd>/<session id>/updates.jsonl.
    const grokSession = "019eb891-7ac5-7eb3-9c32-5c20695f8738";
    const grok = join(
      home,
      ".grok",
      "sessions",
      encodeURIComponent(cafe),
      grokSession,
      "updates.jsonl",
    );
    const grokLines = [
      {
        timestamp: 1781213003,
        method: "session/update",
        params: {
          sessionId: grokSession,
          update: {
            sessionUpdate: "user_message_chunk",
            content: { type: "text", text: "please rename the button" },
          },
        },
      },
    ];
    for (const [path, lines, minute] of [
      [codex, codexLines, 1],
      [grok, grokLines, 2],
    ] as const) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n", "utf8");
      const at = new Date(T0 + minute * 60_000);
      utimesSync(path, at, at);
    }
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect(found.unreadable).toEqual([]);
    expect(
      found.logs.map((log) => ({
        path: log.path,
        runtime: log.runtime,
        session: log.session,
        cwd: log.cwd,
        project: log.project,
      })),
    ).toEqual([
      { path: codex, runtime: "codex", session: "codex-session-1", cwd: cafe, project: "café" },
      { path: grok, runtime: "grok", session: grokSession, cwd: cafe, project: "café" },
    ]);
    expect(found.withheld).toBe(0);
  });

  test("a Grok log recorded only by the session lifecycle is admitted by the session id of its folder", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-grok-lifecycle-");
    const app = sb.repo("app");
    const session = "grok-session-lifecycle";
    const grok = join(home, ".grok", "sessions", encodeURIComponent(app), session, "updates.jsonl");
    mkdirSync(dirname(grok), { recursive: true });
    writeFileSync(
      grok,
      JSON.stringify({
        timestamp: 1781213003,
        method: "session/update",
        params: { update: { sessionUpdate: "user_message_chunk", content: { type: "text" } } },
      }) + "\n",
      "utf8",
    );
    seedSessions(e, [{ id: session, hooks: true, ago: 0, summary: false }]);
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect(found.logs.map((log) => [log.path, log.session, log.project])).toEqual([
      [grok, session, "app"],
    ]);
  });

  test("a log of an unlinked repository this store never recorded is not admitted", async () => {
    const { sb, home, store, host, e } = setup("o2b-logs-unlinked-");
    const app = sb.repo("app");
    claudeLog(home, "s-app", app, 1);
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect([found.logs, found.withheld]).toEqual([[], 1]);
  });

  test("admitted through the session lifecycle: a worktree of the unlinked repository app gives app; a worktree removed before the pass, no project", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-lifecycle-");
    sb.repo("app");
    sb.git("app", "worktree", "add", "-q", "../app-feature");
    sb.git("app", "worktree", "add", "-q", "-b", "gone", "../app-gone");
    const feature = claudeLog(home, "s-feature", sb.path("app-feature"), 1);
    const gone = claudeLog(home, "s-gone", sb.path("app-gone"), 2);
    seedSessions(e, [
      { id: "s-feature", hooks: true, ago: 0, summary: false },
      { id: "s-gone", hooks: true, ago: 0, summary: false },
    ]);
    sb.git("app", "worktree", "remove", "--force", "../app-gone");
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect(found.logs.map((log) => [log.path, log.project])).toEqual([
      [feature, "app"],
      [gone, null],
    ]);
  });

  test("an extra root the host names: an ordinary log is admitted, a dream session's is skipped", async () => {
    const { e, sb, home, store } = setup("o2b-logs-extra-root-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const extra = join(home, "claude-profile", "projects");
    const kept = writeLog(
      join(extra, "-p", "s-extra.jsonl"),
      [claudeLine("s-extra", cafe, `please ${MARKER} rename the button`)],
      1,
    );
    writeLog(
      join(extra, "-p", "s-extra-dream.jsonl"),
      [claudeLine("s-extra-dream", cafe, "open-second-brain-dream-session run-1 do the work")],
      2,
    );
    const found = await enumerateSessionLogs({
      vault: e.vault,
      store,
      host: { home, env: {}, claudeSessionRoots: [extra] },
    });
    expect(found.logs.map((log) => log.path)).toEqual([kept]);
    expect(found.unreadable).toEqual([]);
  });

  test("a log whose first line starts with a byte order mark records its session id and cwd, and is admitted", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-bom-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const path = join(home, ".claude", "projects", "-p", "s-bom.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    const body =
      [
        metadataLine("session-owner"),
        claudeLine("s-bom", cafe, `please ${MARKER} rename the button`),
      ]
        .map((line) => JSON.stringify(line))
        .join("\n") + "\n";
    writeFileSync(path, `\uFEFF${body}`, "utf8");
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    const row = found.logs.find((log) => log.path === path);
    expect(row?.runtime).toBe("claude-code");
    expect(row?.session).toBe("s-bom");
    expect(row?.cwd).toBe(cafe);
  });

  test("a log of one Claude message line with a byte order mark records its session id and cwd, and is admitted", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-bom-one-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const path = join(home, ".claude", "projects", "-p", "s-bom-one.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    const body = `${JSON.stringify(claudeLine("s-bom-one", cafe, `please ${MARKER} rename the button`))}\n`;
    writeFileSync(path, `\uFEFF${body}`, "utf8");
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    const row = found.logs.find((log) => log.path === path);
    expect(row?.runtime).toBe("claude-code");
    expect(row?.session).toBe("s-bom-one");
    expect(row?.cwd).toBe(cafe);
  });

  test("a dream session is skipped", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-dream-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    claudeLog(home, "s-dream", cafe, 1, "open-second-brain-dream-session run-1 do the work");
    const kept = claudeLog(home, "s-kept", cafe, 2);
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect(found.logs.map((log) => log.path)).toEqual([kept]);
  });

  test("at most twenty a call, oldest first", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-twenty-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const paths = Array.from({ length: 22 }, (_, i) =>
      claudeLog(home, `s-${String(i).padStart(2, "0")}`, cafe, 22 - i),
    );
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect(found.logs.map((log) => log.path)).toEqual(paths.toReversed().slice(0, 20));
  });

  test("a session of a profile no root names: a log the index names is found once, admitted, with runtime claude-code", async () => {
    const { e, sb, store, host } = setup("o2b-logs-indexed-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    // A folder no root names: under a profile the operator keeps outside the home.
    const srv = join(e.parent, "srv", "claude", "projects", "p");
    const indexed = writeLog(
      join(srv, "s.jsonl"),
      [claudeLine("s", cafe, "a turn of the session")],
      1,
    );
    recordSessionTranscriptPath(store.storeId, "s", indexed, new Date("2026-11-15T10:00:00Z"));
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect(found.unreadable).toEqual([]);
    expect(found.withheld).toBe(0);
    expect(
      found.logs.map((log) => [log.path, log.runtime, log.session, log.cwd, log.project]),
    ).toEqual([[indexed, "claude-code", "s", cafe, "café"]]);
    // Without the index the same log is not found at all.
    clearSessionPaths(store.storeId);
    expect((await enumerateSessionLogs({ vault: e.vault, store, host })).logs).toEqual([]);
  });

  test("a log under a root and in the index is found once, under the root's spelling", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-indexed-root-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const underRoot = claudeLog(home, "s-both", cafe, 1);
    // The same file, spelled through a path no root names: a symlink to it.
    const srv = join(e.parent, "srv", "claude", "projects", "p");
    mkdirSync(srv, { recursive: true });
    symlinkSync(underRoot, join(srv, "s.jsonl"));
    recordSessionTranscriptPath(
      store.storeId,
      "s-both",
      join(srv, "s.jsonl"),
      new Date("2026-11-15T10:00:00Z"),
    );
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect(found.logs.map((log) => log.path)).toEqual([underRoot]);
    expect(found.unreadable).toEqual([]);
  });

  test("an index entry for a missing file yields nothing and names nothing; one for a file whose head is not Claude's yields nothing", async () => {
    const { e, sb, store, host } = setup("o2b-logs-indexed-gone-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const srv = join(e.parent, "srv", "claude", "projects", "p");
    const at = new Date("2026-11-15T10:00:00Z");
    recordSessionTranscriptPath(store.storeId, "s-gone", join(srv, "gone.jsonl"), at);
    // A Codex rollout copied there: a head no Claude adapter reads.
    const codexCopy = writeLog(
      join(srv, "rollout-copy.jsonl"),
      [
        {
          timestamp: "2026-11-01T00:00:00.000Z",
          type: "session_meta",
          payload: {
            id: "codex-session-1",
            timestamp: "2026-11-01T00:00:00.000Z",
            cwd: cafe,
            originator: "codex_exec",
            cli_version: "0.129.0",
          },
        },
      ],
      2,
    );
    recordSessionTranscriptPath(store.storeId, "codex-session-1", codexCopy, at);
    const found = await enumerateSessionLogs({ vault: e.vault, store, host });
    expect(found.logs).toEqual([]);
    expect(found.unreadable).toEqual([]);
    expect(found.withheld).toBe(0);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an unreadable root is reported, not fatal (POSIX only)",
    async () => {
      const { e, sb, home, store, host } = setup("o2b-logs-unreadable-");
      const cafe = sb.path("Café", true);
      writeVaultPointer(cafe, e.vault);
      claudeLog(home, "s-1", cafe, 1);
      const root = join(home, ".claude", "projects");
      chmodSync(root, 0o000);
      locked.push(root);
      const found = await enumerateSessionLogs({ vault: e.vault, store, host });
      expect(found.logs).toEqual([]);
      expect(found.unreadable.length).toBe(1);
      expect(found.unreadable[0]).toStartWith(root);
    },
  );
});

describe("the scan ledger (12.1)", () => {
  test("no ledger reads empty; a write reads back per path; the file lies under the store's device state and holds no text", () => {
    const { store } = setup("o2b-logs-ledger-");
    expect(readScanLedger(store.storeId)).toEqual({ entries: {} });
    const ledger = {
      entries: {
        "/logs/a.jsonl": { completed: 12, outstanding: null },
        "/logs/b.jsonl": {
          completed: null,
          outstanding: { item: "dw-1", from: 0, to: 9, hash: "ab".repeat(32) },
        },
      },
    };
    writeScanLedger(store.storeId, ledger);
    expect(readScanLedger(store.storeId)).toEqual(ledger);
    const path = scanLedgerPath(store.storeId);
    expect(path).toBe(join(deviceStateDirFor(store.storeId), "board", "scanned.json"));
    expect(readFileSync(path, "utf8")).not.toContain(MARKER);
  });

  test("a crash while writing leaves the old file", () => {
    const { store } = setup("o2b-logs-ledger-crash-");
    const old = { entries: { "/logs/a.jsonl": { completed: 3, outstanding: null } } };
    writeScanLedger(store.storeId, old);
    const rename = spyOn(fs, "renameSync").mockImplementation(() => {
      throw new Error("crash");
    });
    restores.push(() => rename.mockRestore());
    expect(() =>
      writeScanLedger(store.storeId, {
        entries: { "/logs/a.jsonl": { completed: 9, outstanding: null } },
      }),
    ).toThrow();
    rename.mockRestore();
    expect(readScanLedger(store.storeId)).toEqual(old);
  });

  test("a ledger that cannot be parsed reads empty with a warning, is not rewritten by a read, and is kept beside the new one at the next write", () => {
    const { store } = setup("o2b-logs-ledger-torn-");
    const path = scanLedgerPath(store.storeId);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "{ torn", "utf8");
    const read = readScanLedger(store.storeId);
    expect(read.entries).toEqual({});
    expect(read.warning).toBe("the board's scan ledger cannot be read; it is treated as empty");
    expect(readFileSync(path, "utf8")).toBe("{ torn");
    writeScanLedger(store.storeId, {
      entries: { "/logs/a.jsonl": { completed: 1, outstanding: null } },
    });
    expect(readScanLedger(store.storeId).entries).toEqual({
      "/logs/a.jsonl": { completed: 1, outstanding: null },
    });
    const kept = readdirSync(dirname(path)).filter((name) => name !== "scanned.json");
    expect(kept).toEqual(["scanned.unreadable.json"]);
    expect(readFileSync(join(dirname(path), kept[0]!), "utf8")).toBe("{ torn");
    rmSync(dirname(path), { recursive: true, force: true });
    expect(existsSync(path)).toBe(false);
  });
});
