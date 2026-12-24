/**
 * What the session-log enumerator reads, and from which lines (task-board,
 * review of WP12, rulings 5, 7 and 13):
 *
 *  - only regular files: a FIFO, a socket, a device and a directory under a
 *    session root are skipped, a symlink is followed only to a regular file,
 *    and the content hash is read in bounded chunks; a log past
 *    `SESSION_LOG_HASH_MAX_BYTES` gets no hash and is not admitted;
 *  - the working directory and the session id come from the lines the
 *    runtime's own format defines, the adapter detected from the first line
 *    deciding; a log whose first line no shipped adapter detects is not
 *    admitted; a first line longer than the 16 KiB head is read whole;
 *  - a session id the vault recorded admits a log by itself.
 *
 * Each test has one store environment and one git sandbox; the host roots
 * live under the environment's home folder.
 */
import { OWN_STORE } from "../../helpers/own-store.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { configuredBoardStore } from "../../../src/core/board/read.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import {
  enumerateSessionLogs,
  SESSION_LOG_HASH_MAX_BYTES,
} from "../../../src/core/board/session-logs.ts";
import { writeVaultPointer } from "../../../src/core/brain/portability/pointer.ts";
import { gitSandbox, srcModule, type GitSandbox } from "../brain/git/fixtures/layouts.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { seedSessions } from "./fixtures/capture-health.ts";
import { claudeLine, claudeLog, writeLog } from "./fixtures/session-logs.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
afterEach(() => {
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
});

/** A store environment with a home folder for the host roots and a folder linked to its vault. */
function setup(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  const sb = (sandbox = gitSandbox(prefix));
  const home = join(e.parent, "home");
  mkdirSync(home, { recursive: true });
  const linked = sb.path("linked", true);
  writeVaultPointer(linked, e.vault);
  return { e, sb, home, linked, store: configuredBoardStore(OWN_STORE)!, host: { home, env: {} } };
}

const projects = (home: string): string => join(home, ".claude", "projects", "-p");

describe("regular files only (review of WP12, ruling 5)", () => {
  test.skipIf(IS_WINDOWS || Bun.which("mkfifo") === null)(
    "a FIFO under a session root, and symlinks, are not walked and the call returns; the intake's adapter check answers none for the FIFO at once and reads a symlink to a regular log (POSIX only, a child process)",
    () => {
      const { sb, home, linked, e } = setup("o2b-logs-fifo-");
      const regular = claudeLog(home, "s-regular", linked, 1);
      const fifo = join(projects(home), "s-fifo.jsonl");
      expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
      symlinkSync(fifo, join(projects(home), "s-fifo-link.jsonl"));
      const target = claudeLog(join(e.parent, "elsewhere"), "s-target", linked, 2);
      const followed = join(projects(home), "s-target.jsonl");
      symlinkSync(target, followed);
      const file = sb.path("fifo-child.ts");
      writeFileSync(
        file,
        `import { configuredBoardStore } from ${srcModule("core/board/read.ts")};
import { detectedSessionAdapter } from ${srcModule("core/board/provenance.ts")};
import { BOARD_HOST } from ${srcModule("core/install/board-host.ts")};
import { boardStoreSource } from ${srcModule("core/maintenance/board-store.ts")};
const source = await boardStoreSource(undefined);
import { enumerateSessionLogs } from ${srcModule("core/board/session-logs.ts")};
const found = await enumerateSessionLogs({ boardHost: BOARD_HOST,
  vault: ${JSON.stringify(e.vault)},
  store: configuredBoardStore(source)!,
  foldTopics: source.foldTopics,
  host: { home: ${JSON.stringify(home)}, env: {} },
});
console.log(JSON.stringify({
  logs: found.logs.map((log) => log.path),
  withheld: found.withheld,
  fifo: detectedSessionAdapter(${JSON.stringify(fifo)}, BOARD_HOST.sessions),
  link: detectedSessionAdapter(${JSON.stringify(followed)}, BOARD_HOST.sessions),
}));`,
      );
      // A read of the FIFO would wait for a writer that never comes: the child is ended at the bound.
      const result = spawnSync(process.execPath, [file], {
        cwd: sb.root,
        encoding: "utf8",
        env: { ...process.env },
        timeout: 15_000,
        killSignal: "SIGKILL",
      });
      expect({ status: result.status, signal: result.signal }).toEqual({ status: 0, signal: null });
      // The walk lists regular files only, as `discoverSessions` walks (no symlink is listed).
      expect(JSON.parse(result.stdout.trim())).toEqual({
        logs: [regular],
        withheld: 0,
        fifo: null,
        link: "claude",
      });
    },
  );

  test("a log past the hash bound gets no hash and is not admitted; it is reported, the others are not touched", async () => {
    const { home, linked, store, host, e } = setup("o2b-logs-bound-");
    const big = claudeLog(home, "s-big", linked, 1);
    // A sparse file: one byte past the bound, nothing written.
    truncateSync(big, SESSION_LOG_HASH_MAX_BYTES + 1);
    const small = claudeLog(home, "s-small", linked, 2);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs.map((log) => log.path)).toEqual([small]);
    expect(found.unreadable).toEqual([
      `${big}: larger than ${SESSION_LOG_HASH_MAX_BYTES} bytes, not read`,
    ]);
  });
});

describe("the lines the runtime's own format defines (review of WP12, ruling 7)", () => {
  test("a head whose second line names a linked folder's cwd while the format's own line names another: not admitted", async () => {
    const { sb, home, linked, store, host, e } = setup("o2b-logs-crafted-");
    const other = sb.path("other", true);
    writeLog(
      join(projects(home), "s-crafted.jsonl"),
      [
        { type: "queue-operation", operation: "enqueue", sessionId: "s-crafted" },
        { cwd: linked, sessionId: "s-crafted" },
        claudeLine("s-crafted", other, "please rename the button"),
      ],
      1,
    );
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect([found.logs, found.withheld]).toEqual([[], 1]);
  });

  test("a log whose first line no shipped adapter detects is not admitted, even when it names a linked folder", async () => {
    const { home, linked, store, host, e } = setup("o2b-logs-unknown-");
    writeLog(
      join(projects(home), "s-unknown.jsonl"),
      [{ cwd: linked, sessionId: "s-unknown", type: "user" }],
      1,
    );
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs).toEqual([]);
  });
});

describe("test gaps of the review (review of WP12, ruling 13)", () => {
  test("a first line longer than the 16 KiB head is read whole: its working directory and session id admit the log", async () => {
    const { home, linked, store, host, e } = setup("o2b-logs-long-line-");
    const path = writeLog(
      join(projects(home), "s-long.jsonl"),
      [claudeLine("s-long", linked, `please rename the button ${"x".repeat(20 * 1024)}`)],
      1,
    );
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs.map((log) => [log.path, log.session, log.cwd])).toEqual([
      [path, "s-long", linked],
    ]);
  });

  test("a log of another workspace whose session id the vault's session lifecycle recorded is admitted by the id alone; its working directory is not required, and a folder in no repository gives no project", async () => {
    const { sb, home, store, host, e } = setup("o2b-logs-same-id-");
    const elsewhere = sb.path("elsewhere", true);
    const path = claudeLog(home, "s-recorded", elsewhere, 1);
    seedSessions(e, [{ id: "s-recorded", hooks: true, ago: 0, summary: false }]);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(found.logs.map((log) => [log.path, log.cwd, log.project])).toEqual([
      [path, elsewhere, null],
    ]);
    expect(found.withheld).toBe(0);
  });
});

describe("the order the limit takes (WP14 14.1b: no log is left behind)", () => {
  test("logs the scan ledger never named come first, oldest first, then the logs it names, the most recently written first", async () => {
    const { home, linked, store, host, e } = setup("o2b-logs-seen-");
    const a = claudeLog(home, "s-a", linked, 1);
    const b = claudeLog(home, "s-b", linked, 2);
    const c = claudeLog(home, "s-c", linked, 3);
    const d = claudeLog(home, "s-d", linked, 4);
    const plain = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
      limit: 2,
    });
    expect(plain.logs.map((log) => log.path)).toEqual([a, b]);
    const ordered = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
      limit: 3,
      seen: new Set([a, b, d]),
    });
    expect(ordered.logs.map((log) => log.path)).toEqual([c, d, b]);
  });

  test("a seen log that reached no new turn comes behind its kind on the next pass, equal modification times included", async () => {
    const { home, linked, store, host, e } = setup("o2b-logs-stuck-same-mtime-");
    const a = claudeLog(home, "s-a", linked, 1);
    const b = claudeLog(home, "s-b", linked, 2);
    const at = new Date("2026-12-01T10:00:00Z");
    utimesSync(a, at, at);
    utimesSync(b, at, at);
    const seen = new Set([a, b]);
    const first = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
      limit: 2,
      seen,
    });
    expect(first.logs.map((log) => log.path)).toEqual([b, a]);
    const next = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
      limit: 2,
      seen,
      after: { mtimeMs: statSync(b).mtimeMs, path: b, before: true },
    });
    expect(next.logs.map((log) => log.path)).toEqual([a, b]);
  });
});
