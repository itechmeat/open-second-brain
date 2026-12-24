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
import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import {
  enumerateSessionLogs,
  readScanLedger,
  scanLedgerPath,
  writeScanLedger,
} from "../../../src/core/board/session-logs.ts";
import {
  clearSessionPaths,
  sessionPathsPath,
} from "../../../src/core/store/session-paths-clear.ts";
import { recordSessionTranscriptPath } from "../../../src/core/board/session-paths.ts";
import { readSessionTurns } from "../../../src/core/board/provenance.ts";
import { readBoardDreamLogs } from "../../../src/core/board/dream-reads.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import * as regularFile from "../../../src/core/fs/index.ts";
import * as dreamTranscript from "../../../src/core/brain/sessions/dream-transcript.ts";
import { writeVaultPointer } from "../../../src/core/brain/portability/pointer.ts";
import {
  readSessionLedger,
  recordSessionImports,
} from "../../../src/core/brain/sessions/discover.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import { gitSandbox, type GitSandbox } from "../brain/git/fixtures/layouts.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { seedSessions } from "./fixtures/capture-health.ts";
import { MARKER } from "./fixtures/capture-health.ts";
import { claudeLine, claudeLog, metadataLine, T0, writeLog } from "./fixtures/session-logs.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { VIEW_TARGET_HOST } from "../../../src/core/config.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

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
  const store = configuredBoardStore(OWN_STORE)!;
  return { e, sb, home, store, host: { home, env: {} } };
}

/** The index's home of `e` and `store`. */
const homeOf = (e: StoreEnv, store: { storeId: string; root: string }) => ({
  storeId: store.storeId,
  storeRoot: store.root,
  vault: e.vault,
  view: VIEW_TARGET_HOST,
});

/** This store's session lifecycle records of `ids`, as their hook events append them. */
function lifecycleRecords(e: StoreEnv, ...ids: string[]) {
  seedSessions(
    e,
    ids.map((id) => ({ id, hooks: true, ago: 0, summary: false })),
  );
}

/**
 * Keep `path` as session `id`'s transcript in the index, as a hook would while the board is
 * held: the hook appends the session's lifecycle record to the store first.
 */
function index(e: StoreEnv, store: { storeId: string; root: string }, id: string, path: string) {
  lifecycleRecords(e, id);
  expect(
    recordSessionTranscriptPath(homeOf(e, store), id, path, new Date("2026-11-15T10:00:00Z"), {
      held: () => true,
    }),
  ).toBe(true);
}

const AT = "2026-11-15T10:00:00Z";

/** A link to a folder: a junction on Windows, which needs no privilege and resolves below it. */
const FOLDER_LINK = process.platform === "win32" ? "junction" : "dir";

/** The index file as it is, past its reader. */
function readIndex(store: { storeId: string }): Record<string, { path: string; at: string }> {
  return (
    JSON.parse(readFileSync(sessionPathsPath(store.storeId), "utf8")) as {
      sessions: Record<string, { path: string; at: string }>;
    }
  ).sessions;
}

/** Write the index file as it is, past its writer; what the reader alone must refuse. */
function writeIndex(
  store: { storeId: string },
  sessions: Record<string, { path: string; at: string }>,
) {
  mkdirSync(join(sessionPathsPath(store.storeId), ".."), { recursive: true });
  writeFileSync(sessionPathsPath(store.storeId), JSON.stringify({ schema_version: 1, sessions }));
}

/** A Claude log of session `id` under a folder no root names; its path. */
function srvLog(e: StoreEnv, dir: string, id: string, cwd: string, sessionInHead = id): string {
  return writeLog(join(dir, `${id}.jsonl`), [claudeLine(sessionInHead, cwd, "a turn", 0)], 1);
}

describe("enumerateSessionLogs (12.1)", () => {
  test("an imported log and a new one of a linked folder: path, runtime, size, content hash and working directory", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-linked-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const imported = claudeLog(home, "s-imported", cafe, 1);
    const fresh = claudeLog(home, "s-new", cafe, 2);
    recordSessionImports(e.vault, [{ path: imported, runtime: "claude-code" }]);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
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

  test("a log under a pointer in the home folder names no project; a pointer's project field names the log's", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-home-pointer-");
    // The home folder is named after the account; its pointer admits the log but names nothing.
    writeVaultPointer(home, e.vault);
    const documents = join(home, "Documents");
    mkdirSync(documents, { recursive: true });
    claudeLog(home, "s-home", documents, 1);
    const web = sb.path("web-package", true);
    writeFileSync(
      join(web, ".o2b-vault.json"),
      JSON.stringify({ vault: e.vault, linked_at: null, project: "Atlas Web" }),
    );
    claudeLog(home, "s-web", web, 2);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs.map((log) => [log.session, log.project, log.projectVia])).toEqual([
      ["s-home", null, null],
      ["s-web", "atlas-web", "linked"],
    ]);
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
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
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
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs.map((log) => [log.path, log.session, log.project])).toEqual([
      [grok, session, "app"],
    ]);
  });

  test("a log of an unlinked repository this store never recorded is not admitted", async () => {
    const { sb, home, store, host, e } = setup("o2b-logs-unlinked-");
    const app = sb.repo("app");
    claudeLog(home, "s-app", app, 1);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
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
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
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
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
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
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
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
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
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
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs.map((log) => log.path)).toEqual([kept]);
  });

  test("at most twenty a call, oldest first", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-twenty-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const paths = Array.from({ length: 22 }, (_, i) =>
      claudeLog(home, `s-${String(i).padStart(2, "0")}`, cafe, 22 - i),
    );
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs.map((log) => log.path)).toEqual(paths.toReversed().slice(0, 20));
  });

  test("a session of a profile no root names: a log the index names is found once, admitted, with runtime claude-code", async () => {
    const { e, sb, store, host } = setup("o2b-logs-indexed-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    // A folder no root names: under a profile the operator keeps outside the home.
    const srv = join(e.parent, "srv", "claude", "projects", "p");
    const indexed = srvLog(e, srv, "s", cafe);
    index(e, store, "s", indexed);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.unreadable).toEqual([]);
    expect(found.withheld).toBe(0);
    expect(
      found.logs.map((log) => [log.path, log.runtime, log.session, log.cwd, log.project]),
    ).toEqual([[realpathSync(indexed), "claude-code", "s", cafe, "café"]]);
    // Without the index the same log is not found at all.
    clearSessionPaths(homeOf(e, store), { lockWaitMs: 0 });
    expect(
      (
        await enumerateSessionLogs({
          ...BOARD_FOLD,
          boardHost: BOARD_HOST,
          vault: e.vault,
          store,
          host,
        })
      ).logs,
    ).toEqual([]);
  });

  test("a machine config that cannot be read offers no log through the index: where the view folder lies is unknown", async () => {
    const { e, sb, store, host } = setup("o2b-logs-indexed-unread-config-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const srv = join(e.parent, "srv", "claude", "projects", "p");
    const indexed = srvLog(e, srv, "s", cafe);
    index(e, store, "s", indexed);
    expect(
      (
        await enumerateSessionLogs({
          ...BOARD_FOLD,
          boardHost: BOARD_HOST,
          vault: e.vault,
          store,
          host,
        })
      ).logs,
    ).toHaveLength(1);
    // The view folder the environment names holds the log; the machine config is a folder.
    const previous = process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"];
    process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"] = join(e.parent, "srv");
    restores.push(() => {
      if (previous === undefined) delete process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"];
      else process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"] = previous;
    });
    const configPath = join(e.parent, "config-folder");
    mkdirSync(configPath, { recursive: true });
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
      configPath,
    });
    expect(found.logs).toEqual([]);
    expect(found.unreadable).toEqual([]);
  });

  test("a log under a root and in the index is found once, under the root's spelling", async () => {
    const { e, sb, home, store, host } = setup("o2b-logs-indexed-root-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const underRoot = claudeLog(home, "s-both", cafe, 1);
    index(e, store, "s-both", underRoot);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs.map((log) => [log.path, log.runtime])).toEqual([[underRoot, "claude-code"]]);
    expect(found.withheld).toBe(0);
    expect(found.unreadable).toEqual([]);
  });

  test("an index entry for a missing file yields nothing and names nothing; one for a file whose head is not Claude's yields nothing", async () => {
    const { e, sb, store, host } = setup("o2b-logs-indexed-gone-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const srv = join(e.parent, "srv", "claude", "projects", "p");
    const at = new Date("2026-11-15T10:00:00Z");
    expect(
      recordSessionTranscriptPath(homeOf(e, store), "s-gone", join(srv, "s-gone.jsonl"), at, {
        held: () => true,
      }),
    ).toBe(true);
    // A Codex rollout copied there, named for its own session: a head no Claude adapter reads.
    const codexCopy = writeLog(
      join(srv, "codex-session-1.jsonl"),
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
    index(e, store, "codex-session-1", codexCopy);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs).toEqual([]);
    expect(found.unreadable).toEqual([]);
    expect(found.withheld).toBe(0);
  });

  test("the index is a hint: an entry is offered only when its file passes every check of it", async () => {
    const { e, sb, store, host } = setup("o2b-logs-index-refused-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const srv = join(e.parent, "srv", "claude", "projects", "p");
    // The one entry that passes: absolute, its own name `<id>.jsonl`, no link at the name, a
    // Claude head naming the id, outside the vault, the store and the view.
    const good = srvLog(e, srv, "good", cafe);
    index(e, store, "good", good);
    // A relative path (traversal by spelling: it would move with the reader's folder).
    writeIndex(store, {
      ...readIndex(store),
      rel: { path: "projects/p/good.jsonl", at: AT },
    });
    // A file name that is not `<id>.jsonl`.
    writeIndex(store, {
      ...readIndex(store),
      misnamed: { path: srvLog(e, srv, "other", cafe), at: AT },
    });
    // A head that names another session.
    writeIndex(store, {
      ...readIndex(store),
      swapped: { path: srvLog(e, srv, "swapped", cafe, "someone-else"), at: AT },
    });
    // A link at the file's own name, to the good file and to a file outside.
    const outside = srvLog(e, join(e.parent, "elsewhere"), "far", cafe);
    symlinkSync(good, join(srv, "link.jsonl"));
    symlinkSync(outside, join(srv, "far.jsonl"));
    writeIndex(store, {
      ...readIndex(store),
      link: { path: join(srv, "link.jsonl"), at: AT },
      far: { path: join(srv, "far.jsonl"), at: AT },
    });
    // A parent that is a link into the vault.
    srvLog(e, join(e.vault, "private", "projects"), "invault", cafe);
    symlinkSync(join(e.vault, "private", "projects"), join(srv, "..", "via-vault"));
    writeIndex(store, {
      ...readIndex(store),
      invault: {
        path: join(e.parent, "srv", "claude", "projects", "via-vault", "invault.jsonl"),
        at: AT,
      },
    });
    // A folder, and a FIFO, in a file's place (the FIFO where the platform has `mkfifo`).
    mkdirSync(join(srv, "folder.jsonl"));
    writeIndex(store, { ...readIndex(store), folder: { path: join(srv, "folder.jsonl"), at: AT } });
    let fifo = false;
    if (process.platform !== "win32" && Bun.which("mkfifo") !== null) {
      execFileSync("mkfifo", [join(srv, "fifo.jsonl")]);
      writeIndex(store, { ...readIndex(store), fifo: { path: join(srv, "fifo.jsonl"), at: AT } });
      fifo = true;
    }
    // This store recorded every one of these sessions: only the checks of the file reject.
    lifecycleRecords(e, "rel", "misnamed", "swapped", "link", "far", "invault", "folder", "fifo");
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs.map((log) => [log.path, log.session])).toEqual([
      [realpathSync(good), "good"],
    ]);
    expect(found.withheld).toBe(0);
    expect(found.unreadable).toEqual([]);
    expect(Object.keys(readIndex(store)).length).toBe(fifo ? 9 : 8);
    expect(existsSync(join(srv, "fifo.jsonl"))).toBe(fifo);
  });

  test("the index offers only a session this store recorded: a correctly named, correctly identified log of another workspace, and an unlinked log a root finds, are not offered by their entries alone (review round 2, finding 11)", async () => {
    const { e, home, store, host } = setup("o2b-logs-index-unrecorded-");
    // Another workspace's transcript under a folder no root names: named for its session, its
    // head naming that session, outside the vault, the store and the view. Every check of the
    // file passes.
    const other = join(e.parent, "other-workspace");
    const victim = srvLog(
      e,
      join(e.parent, "srv", "private-claude", "projects", "p"),
      "victim",
      other,
    );
    // An unlinked log a declared root finds.
    const underRoot = claudeLog(home, "s-root", join(home, "unlinked", "app"), 1);
    // Entries naming both, as a forged or misdirected hook event would leave them, with no
    // lifecycle record of either session in this store.
    for (const [id, path] of [
      ["victim", victim],
      ["s-root", underRoot],
    ] as const) {
      expect(
        recordSessionTranscriptPath(homeOf(e, store), id, path, new Date(AT), {
          held: () => true,
        }),
      ).toBe(true);
    }
    const before = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(before.logs).toEqual([]);
    // The root's log is withheld as any unlinked log; the other workspace's is not even found.
    expect(before.withheld).toBe(1);
    expect(before.unreadable).toEqual([]);
    // Once this store holds a lifecycle record of each session, both are offered.
    lifecycleRecords(e, "victim", "s-root");
    const after = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(after.logs.map((log) => [log.session, log.runtime]).toSorted()).toEqual([
      ["s-root", "claude-code"],
      ["victim", "claude-code"],
    ]);
    expect(after.withheld).toBe(0);
  });

  test("with no vault, an indexed log under the default root is admitted though its folder is linked nowhere, once the store recorded its session", async () => {
    const { e, home, store, host } = setup("o2b-logs-indexed-novault-");
    const underRoot = claudeLog(home, "s-novault", join(home, "unlinked", "app"), 1);
    expect(
      (
        await enumerateSessionLogs({
          ...BOARD_FOLD,
          boardHost: BOARD_HOST,
          vault: null,
          store,
          host,
        })
      ).withheld,
    ).toBe(1);
    index(e, store, "s-novault", underRoot);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: null,
      store,
      host,
    });
    expect(found.logs.map((log) => log.path)).toEqual([underRoot]);
    expect(found.withheld).toBe(0);
  });

  test("entries naming one file by the same path or by aliases offer it once and take one slot", async () => {
    const { e, sb, store, host } = setup("o2b-logs-indexed-alias-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const srv = join(e.parent, "srv", "claude", "projects", "p");
    // `twin` is a link to `srv`: the same files by a second spelling. The folder is made before
    // the link, and the link is a junction on Windows: a link made to a missing target there is
    // a file link, through which no path below it resolves.
    mkdirSync(srv, { recursive: true });
    const twin = join(e.parent, "srv", "claude-twin", "projects", "p");
    mkdirSync(join(e.parent, "srv", "claude-twin", "projects"), { recursive: true });
    symlinkSync(srv, twin, FOLDER_LINK);
    const one = srvLog(e, srv, "one", cafe);
    const two = writeLog(join(srv, "two.jsonl"), [claudeLine("two", cafe, "a turn")], 2);
    const underRoot = claudeLog(join(e.parent, "home"), "three", cafe, 3);
    symlinkSync(
      join(e.parent, "home", ".claude", "projects"),
      join(srv, "..", "root-alias"),
      FOLDER_LINK,
    );
    index(e, store, "one", one);
    index(e, store, "two", join(twin, "two.jsonl"));
    // An entry spelled through an alias to a file the default root also finds.
    index(
      e,
      store,
      "three",
      join(e.parent, "srv", "claude", "projects", "root-alias", "-p", "three.jsonl"),
    );
    writeIndex(store, {
      ...readIndex(store),
      // Two more entries naming `one`, by its own path and by the alias: another session's
      // name, so neither is offered, whatever the order the entries are read in.
      "one-again": { path: one, at: AT },
      "one-twin": { path: join(twin, "one.jsonl"), at: AT },
    });
    lifecycleRecords(e, "one-again", "one-twin");
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    // Each file once, under one spelling or the other.
    expect(found.logs.map((log) => realpathSync(log.path)).toSorted()).toEqual(
      [one, two, underRoot].map((path) => realpathSync(path)).toSorted(),
    );
    expect(found.logs).toHaveLength(3);
    expect(found.withheld).toBe(0);
    // The file the default root finds is taken under the root's spelling.
    expect(found.logs.map((log) => log.path)).toContain(underRoot);
    // One slot per file: the oldest two of three files, not two spellings of one.
    const limited = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
      limit: 2,
    });
    expect(limited.logs.map((log) => realpathSync(log.path)).toSorted()).toEqual(
      [realpathSync(one), realpathSync(two)].toSorted(),
    );
  });

  test("an absolute path that climbs out with `..` is judged by the file it reaches: another session's file, a secret, the store", async () => {
    const { e, sb, store, host } = setup("o2b-logs-index-traversal-");
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const srv = join(e.parent, "srv", "claude", "projects", "p");
    mkdirSync(srv, { recursive: true });
    // A file that is no session log at all, named as the entry's session.
    const secrets = join(e.parent, "elsewhere");
    mkdirSync(secrets, { recursive: true });
    writeFileSync(join(secrets, "secret.jsonl"), '{"password":"hunter2"}\n');
    // A Claude log of the right session, inside the store root.
    srvLog(e, join(store.root, "logs"), "stored", cafe);
    // A Claude log of the right session, reached through `..`, outside every refused place.
    const climbed = srvLog(e, join(e.parent, "other", "projects", "q"), "climbed", cafe);
    // The `..` stay in the entry as written (no `join`, which would fold them): from `srv`
    // four levels up is `e.parent`.
    const up = [srv, "..", "..", "..", ".."].join(sep);
    const climb = (...parts: string[]) => [up, ...parts].join(sep);
    writeIndex(store, {
      secret: { path: climb("elsewhere", "secret.jsonl"), at: AT },
      stored: {
        path: climb(...relative(e.parent, store.root).split(sep), "logs", "stored.jsonl"),
        at: AT,
      },
      climbed: { path: climb("other", "projects", "q", "climbed.jsonl"), at: AT },
    });
    expect(readIndex(store)["climbed"]!.path).toContain(`${sep}..${sep}`);
    // This store recorded the three sessions: only the checks of the file reject.
    lifecycleRecords(e, "secret", "stored", "climbed");
    // Of a file that fails the head's check nothing is read past the bounded detection head:
    // the reader of the first line up to a megabyte never opens the secret.
    const firstLines = spyOn(regularFile, "readRegularHead");
    restores.push(() => firstLines.mockRestore());
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    // The entry is the file its path reaches, and that file is judged.
    expect(found.logs.map((log) => [realpathSync(log.path), log.session])).toEqual([
      [realpathSync(climbed), "climbed"],
    ]);
    expect(found.withheld).toBe(0);
    expect(found.unreadable).toEqual([]);
    const secret = realpathSync(join(secrets, "secret.jsonl"));
    expect(firstLines.mock.calls.filter(([path]) => realpathSync(path) === secret)).toEqual([]);
    expect(
      firstLines.mock.calls.some(([path]) => realpathSync(path) === realpathSync(climbed)),
    ).toBe(true);
  });

  // The link is replaced in place, which Windows does not do for a folder link; the rule read
  // here is the same on every platform.
  test.skipIf(process.platform === "win32")(
    "an indexed log is read at the real path it was judged at: a parent link retargeted after the checks redirects neither its hash nor its turns (review round 2, finding 12)",
    async () => {
      const { e, sb, store, host } = setup("o2b-logs-index-retarget-");
      const cafe = sb.path("Café", true);
      writeVaultPointer(cafe, e.vault);
      const srv = join(e.parent, "srv");
      // Two profile folders, each with a log of session `s`: the one the checks judge, and
      // another a same-user process would swap in.
      const judged = writeLog(
        join(srv, "a", "p", "s.jsonl"),
        [claudeLine("s", cafe, "the judged transcript's turn", 0)],
        1,
      );
      const swapped = writeLog(
        join(srv, "b", "p", "s.jsonl"),
        [
          claudeLine("s", cafe, "another transcript's first turn", 0),
          claudeLine("s", cafe, "another transcript's second turn", 1),
        ],
        2,
      );
      // The hook was handed the path through a link to the first folder.
      const link = join(srv, "link");
      symlinkSync(join(srv, "a"), link);
      index(e, store, "s", join(link, "p", "s.jsonl"));
      // Right after the checks, before the log is hashed, the link is pointed at the other
      // folder.
      const realCheck = dreamTranscript.isDreamSessionTranscript;
      let retargeted = false;
      const check = spyOn(dreamTranscript, "isDreamSessionTranscript").mockImplementation(
        async (path, format) => {
          if (!retargeted) {
            fs.unlinkSync(link);
            symlinkSync(join(srv, "b"), link);
            retargeted = true;
          }
          return realCheck(path, format);
        },
      );
      restores.push(() => check.mockRestore());
      const found = await enumerateSessionLogs({
        ...BOARD_FOLD,
        boardHost: BOARD_HOST,
        vault: e.vault,
        store,
        host,
      });
      expect(retargeted).toBe(true);
      // The link now names the other log, and nothing read follows it there.
      expect(readFileSync(join(link, "p", "s.jsonl"), "utf8")).toBe(readFileSync(swapped, "utf8"));
      const bytes = readFileSync(judged);
      expect(found.logs.map((log) => [log.path, log.session, log.size, log.hash])).toEqual([
        [realpathSync(judged), "s", bytes.length, createHash("sha256").update(bytes).digest("hex")],
      ]);
      // The turns the dream reads for the log's offer are the judged file's.
      const turns = await readSessionTurns(found.logs[0]!.path, BOARD_HOST.sessions);
      expect(turns?.turns.map((turn) => turn.text)).toEqual(["the judged transcript's turn"]);
    },
  );

  test.skipIf(process.platform === "win32")(
    "an indexed log a sibling root also finds through the same profile link is offered under the root's spelling and read at the real path the checks judged: a link retargeted after the checks redirects neither its hash nor its turns",
    async () => {
      const { e, sb, home, store, host } = setup("o2b-logs-index-root-retarget-");
      const cafe = sb.path("Café", true);
      writeVaultPointer(cafe, e.vault);
      const srv = join(e.parent, "srv");
      const judged = writeLog(
        join(srv, "a", "projects", "p", "s.jsonl"),
        [claudeLine("s", cafe, "the judged transcript's turn", 0)],
        1,
      );
      writeLog(
        join(srv, "b", "projects", "p", "s.jsonl"),
        [
          claudeLine("s", cafe, "another transcript's first turn", 0),
          claudeLine("s", cafe, "another transcript's second turn", 1),
        ],
        2,
      );
      // A profile folder beside the home's `.claude`, a link to the first: a sibling root finds
      // the log through it, and the hook was handed the path through it too.
      const link = join(home, ".claude-work");
      symlinkSync(join(srv, "a"), link);
      const spelled = join(link, "projects", "p", "s.jsonl");
      index(e, store, "s", spelled);
      // Right after the checks, before the log is hashed, the link is pointed at the other one.
      const realCheck = dreamTranscript.isDreamSessionTranscript;
      let retargeted = false;
      const check = spyOn(dreamTranscript, "isDreamSessionTranscript").mockImplementation(
        async (path, format) => {
          if (!retargeted) {
            fs.unlinkSync(link);
            symlinkSync(join(srv, "b"), link);
            retargeted = true;
          }
          return realCheck(path, format);
        },
      );
      restores.push(() => check.mockRestore());
      const bytes = readFileSync(judged);
      const found = await enumerateSessionLogs({
        ...BOARD_FOLD,
        boardHost: BOARD_HOST,
        vault: e.vault,
        store,
        host,
      });
      expect(retargeted).toBe(true);
      expect(found.logs.map((log) => [log.path, log.session, log.size, log.hash])).toEqual([
        [spelled, "s", bytes.length, createHash("sha256").update(bytes).digest("hex")],
      ]);
      // The turns the dream reads for the log's offer are the judged file's too.
      fs.unlinkSync(link);
      symlinkSync(join(srv, "a"), link);
      retargeted = false;
      const reads = await readBoardDreamLogs(e.vault, {
        leftMs: null,
        ...BOARD_FOLD,
        host,
        store,
        configPath: undefined,
        boardHost: BOARD_HOST,
        dream: TEST_DREAM,
      });
      expect(retargeted).toBe(true);
      expect(
        reads?.logs?.map((log) => [log.path, log.size, log.turns.map((turn) => turn.text)]),
      ).toEqual([[spelled, bytes.length, ["the judged transcript's turn"]]]);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a log imported under the spelling of a root an operator declared is still admitted when a sibling profile folder now spells it, and nothing is rewritten (review round 2, finding 16)",
    async () => {
      const { e, home, store } = setup("o2b-logs-alias-import-");
      // 2.5.1 knew `/srv/claude/projects` through `claude_session_roots` alone; the log's
      // folder is linked nowhere and no lifecycle names it: its import is what admits it.
      const real = join(e.parent, "srv", "claude");
      const log = writeLog(
        join(real, "projects", "-p", "s-old.jsonl"),
        [claudeLine("s-old", join(home, "unlinked", "app"), "a turn", 0)],
        1,
      );
      const host = { home, env: {}, claudeSessionRoots: [join(real, "projects")] };
      recordSessionImports(e.vault, [{ path: log, runtime: "claude-code" }]);
      expect(
        (
          await enumerateSessionLogs({
            ...BOARD_FOLD,
            boardHost: BOARD_HOST,
            vault: e.vault,
            store,
            host,
          })
        ).logs.map((l) => l.path),
      ).toEqual([log]);
      // A sibling profile folder now names the same folder, and wins the spelling.
      symlinkSync(real, join(home, ".claude-work"));
      const found = await enumerateSessionLogs({
        ...BOARD_FOLD,
        boardHost: BOARD_HOST,
        vault: e.vault,
        store,
        host,
      });
      expect(found.logs.map((l) => l.path)).toEqual([
        join(home, ".claude-work", "projects", "-p", "s-old.jsonl"),
      ]);
      expect(found.withheld).toBe(0);
      // The import ledger keeps the spelling it was written with.
      expect(Object.keys(readSessionLedger(e.vault).entries)).toEqual([log]);
    },
  );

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
      const found = await enumerateSessionLogs({
        ...BOARD_FOLD,
        boardHost: BOARD_HOST,
        vault: e.vault,
        store,
        host,
      });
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

  test("a scan place keeps whether it lies before a log, and a place with another marker is dropped", () => {
    const { store } = setup("o2b-logs-ledger-place-");
    const after = {
      entries: { "/logs/a.jsonl": { completed: 4, outstanding: null } },
      scanAfter: { mtimeMs: 1_700_000_000_000, path: "/logs/b.jsonl" },
    };
    writeScanLedger(store.storeId, after);
    expect(readScanLedger(store.storeId)).toEqual(after);
    const before = {
      entries: after.entries,
      scanAfter: { mtimeMs: 1_700_000_000_000, path: "/logs/b.jsonl", before: true as const },
    };
    writeScanLedger(store.storeId, before);
    expect(readScanLedger(store.storeId)).toEqual(before);
    const path = scanLedgerPath(store.storeId);
    const raw = JSON.parse(readFileSync(path, "utf8")) as { scan_after: { before: unknown } };
    raw.scan_after.before = "yes";
    writeFileSync(path, JSON.stringify(raw));
    // Only the place is dropped: the ledger itself stays readable, with no warning.
    expect(readScanLedger(store.storeId)).toEqual({ entries: before.entries });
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
