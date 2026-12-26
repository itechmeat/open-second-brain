import { OWN_STORE } from "../../helpers/own-store.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
/**
 * The session lifecycle keeps the transcript path its hook was handed
 * (change session-log-profiles, design D5): in the device-local index of
 * the configured store's board, only while that board is held, under the
 * index's lock, and never at the cost of the capture. Its own file, apart
 * from `session-lifecycle.test.ts`: these tests run on a store environment
 * of their own, which saves and puts back the device id, and that file
 * runs every test with the un-sharded legacy device id.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import * as boardRead from "../../../src/core/board/read.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import * as sessionPaths from "../../../src/core/board/session-paths.ts";
import { readSessionPaths } from "../../../src/core/board/session-paths.ts";
import {
  sessionPathsLockTarget,
  sessionPathsPath,
} from "../../../src/core/store/session-paths-clear.ts";
import { SESSION_LIFECYCLE_AUDIT_DIR } from "../../../src/core/brain/audit-dirs.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { DUAL_WRITE_LEDGERS } from "../../../src/core/store/dual-write-records.ts";
import { acquireDirLock } from "../../../src/core/store/local-lock.ts";
import { readLedgerRows } from "../../../src/core/store/read/ledger-rows.ts";
import { dropPrivateIdentity, handle } from "../board/fixtures/html-publish.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./store-only/fixtures.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { VIEW_TARGET_HOST } from "../../../src/core/config.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { stampReads, searchOperations } from "../../helpers/search-ports.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// A write may take its whole budget below, and a test still ends after it.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;

afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/**
 * Longer than any write takes: the hook's own budget of a quarter of a second
 * runs out on a slow machine, and a skipped write is right there. That budget
 * is held by `tests/core/board/session-paths.test.ts` under a clock of its own.
 */
const UNHURRIED_BUDGET_MS = CLI_SPAWN_BUDGET_MS / 2;

/** `run` with the budget of the path write widened, so that the machine's speed decides nothing. */
async function unhurried(run: () => Promise<void>): Promise<void> {
  const real = sessionPaths.recordSessionTranscriptPath;
  const write = spyOn(sessionPaths, "recordSessionTranscriptPath").mockImplementation(
    (home, id, path, now, options) =>
      real(home, id, path, now, { ...options, budgetMs: UNHURRIED_BUDGET_MS }),
  );
  try {
    await run();
  } finally {
    write.mockRestore();
  }
}

/** The payload a hook is handed with the transcript path of `session`. */
function handed(session: string, transcriptPath: string) {
  return {
    hook_event_name: "UserPromptSubmit",
    session_id: session,
    prompt: "a plain sentence with no marker in it",
    transcript_path: transcriptPath,
  };
}

/** A store environment this machine switched to, so its store holds `private`; its store id. */
function switchedEnv(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  switchDevice(e.storeRoot);
  const store = configuredBoardStore(OWN_STORE)!;
  return {
    e,
    store,
    storeId: store.storeId,
    home: { storeId: store.storeId, storeRoot: store.root, vault: e.vault, view: VIEW_TARGET_HOST },
  };
}

describe("the transcript path a hook was handed (session-log-profiles D5)", () => {
  const S = "/srv/claude/projects/p/s.jsonl";
  const NOW = new Date("2026-06-02T10:00:00Z");

  test("an event with a session id and an absolute transcript path writes the entry, stamped at the event", async () => {
    await unhurried(async () => {
      const { e, home } = switchedEnv("o2b-lifecycle-paths-");
      const result = await captureSessionLifecycleEvent(e.vault, handed("s", S), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: NOW,
      });
      expect(result.event).toBe("UserPromptSubmit");
      expect(result.signals_created).toBe(0);
      expect(readSessionPaths(home)).toEqual({
        sessions: { s: { path: S, at: "2026-06-02T10:00:00Z" } },
      });
    });
  });

  test("the same path an hour later writes nothing; a second absolute path replaces it", async () => {
    await unhurried(async () => {
      const { e, storeId, home } = switchedEnv("o2b-lifecycle-paths-hour-");
      await captureSessionLifecycleEvent(e.vault, handed("s", S), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: NOW,
      });
      const file = sessionPathsPath(storeId);
      const before = readFileSync(file);
      await captureSessionLifecycleEvent(e.vault, handed("s", S), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: new Date(NOW.getTime() + 60 * 60_000),
      });
      expect(readFileSync(file)).toEqual(before);
      const other = "/srv/claude/projects/p/s-2.jsonl";
      await captureSessionLifecycleEvent(e.vault, handed("s", other), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: new Date(NOW.getTime() + 2 * 60 * 60_000),
      });
      expect(readSessionPaths(home).sessions["s"]).toEqual({
        path: other,
        at: "2026-06-02T12:00:00Z",
      });
    });
  });

  test("a relative path, a dry run and a shared-only store write nothing", async () => {
    const { e, storeId } = switchedEnv("o2b-lifecycle-paths-none-");
    const plain = { ...handed("rel", "projects/p/rel.jsonl") };
    await captureSessionLifecycleEvent(e.vault, plain, {
      searchOperations,
      stampReads,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      protectToOwner: restrictToOwner,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: "tester",
      now: NOW,
    });
    await captureSessionLifecycleEvent(e.vault, handed("dry", S), {
      searchOperations,
      stampReads,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      protectToOwner: restrictToOwner,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: "tester",
      now: NOW,
      dryRun: true,
    });
    expect(existsSync(sessionPathsPath(storeId))).toBe(false);
    env!.cleanup();
    const shared = (env = makeStoreEnv("o2b-lifecycle-paths-shared-", { partitions: ["shared"] }));
    const result = await captureSessionLifecycleEvent(shared.vault, handed("shared", S), {
      searchOperations,
      stampReads,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      protectToOwner: restrictToOwner,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: "tester",
      now: NOW,
    });
    expect(result.event).toBe("UserPromptSubmit");
    expect(
      Object.keys(
        readSessionPaths({
          storeId: handle(shared.storeRoot).storeId,
          storeRoot: shared.storeRoot,
          vault: shared.vault,
          view: VIEW_TARGET_HOST,
        }).sessions,
      ),
    ).toEqual([]);
  });

  test("the store holds the session's lifecycle record before the index entry is written (review round 2, finding 11)", async () => {
    const { e, home } = switchedEnv("o2b-lifecycle-paths-order-");
    /** The session ids this store's session lifecycle records name now. */
    const recorded = (): string[] =>
      readLedgerRows<{ audit_dir?: string; record?: { details?: { session_id?: string } } }>(
        DUAL_WRITE_LEDGERS.reliabilityAudit,
        () => [],
        { vault: e.vault },
      )
        .filter((row) => row.audit_dir === SESSION_LIFECYCLE_AUDIT_DIR)
        .map((row) => row.record?.details?.session_id ?? "");
    const atWrite: string[][] = [];
    const real = sessionPaths.recordSessionTranscriptPath;
    const write = spyOn(sessionPaths, "recordSessionTranscriptPath").mockImplementation(
      (home, id, path, now, options) => {
        atWrite.push(recorded());
        return real(home, id, path, now, { ...options, budgetMs: UNHURRIED_BUDGET_MS });
      },
    );
    try {
      await captureSessionLifecycleEvent(e.vault, handed("s", S), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: NOW,
      });
    } finally {
      write.mockRestore();
    }
    // The dream offers an entry only for a session this store recorded: the record comes first.
    expect(atWrite).toEqual([["s"]]);
    expect(readSessionPaths(home).sessions["s"]?.path).toBe(S);
  });

  test("a dream session writes nothing", async () => {
    const { e, storeId } = switchedEnv("o2b-lifecycle-paths-dream-");
    const previous = process.env["OPEN_SECOND_BRAIN_DREAM_RUN"];
    process.env["OPEN_SECOND_BRAIN_DREAM_RUN"] = "1";
    try {
      const result = await captureSessionLifecycleEvent(e.vault, handed("dream", S), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: NOW,
      });
      expect(result.boundary_decision).toBe("ignore");
    } finally {
      if (previous === undefined) delete process.env["OPEN_SECOND_BRAIN_DREAM_RUN"];
      else process.env["OPEN_SECOND_BRAIN_DREAM_RUN"] = previous;
    }
    expect(existsSync(sessionPathsPath(storeId))).toBe(false);
  });

  test("a store whose private partition is lost still answers the event with its counters and writes nothing", async () => {
    const { e, storeId } = switchedEnv("o2b-lifecycle-paths-lost-");
    dropPrivateIdentity(e.storeRoot);
    const result = await captureSessionLifecycleEvent(e.vault, handed("lost", S), {
      searchOperations,
      stampReads,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      protectToOwner: restrictToOwner,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: "tester",
      now: NOW,
    });
    expect(result.event).toBe("UserPromptSubmit");
    expect(result.signals_created).toBe(0);
    expect(result.signals_deduped).toBe(0);
    expect(result.tool_replays).toBe(0);
    expect(existsSync(sessionPathsPath(storeId))).toBe(false);
  });
});

describe("the transcript path index under its lock (review round 1, findings 3 and 4)", () => {
  const S = "/srv/claude/projects/p/s.jsonl";
  const NOW = new Date("2026-06-02T10:00:00Z");

  test("a board lost between the hook's check and the rename writes nothing: the disk is asked again under the lock", async () => {
    const { e, storeId, home } = switchedEnv("o2b-lifecycle-paths-reheld-");
    // Held at the caller's check; the private partition is lost right after it, so the store
    // handle the hook made still names it while the disk no longer does.
    const held = spyOn(boardRead, "boardHeld").mockImplementationOnce((store) => {
      const answer = store?.partitions.has("private") === true;
      dropPrivateIdentity(e.storeRoot);
      return answer;
    });
    try {
      const result = await captureSessionLifecycleEvent(e.vault, handed("s", S), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: NOW,
      });
      expect(result.signals_created).toBe(0);
    } finally {
      held.mockRestore();
    }
    expect(existsSync(sessionPathsPath(storeId))).toBe(false);
    expect(readSessionPaths(home)).toEqual({ sessions: {} });
  });

  test("a lock another holder has: the write is skipped within its bound, the event is answered, and the next event writes", async () => {
    const { e, storeId, home } = switchedEnv("o2b-lifecycle-paths-busy-");
    mkdirSync(join(sessionPathsPath(storeId), ".."), { recursive: true, mode: 0o700 });
    const release = acquireDirLock(sessionPathsLockTarget(storeId), {
      staleMs: 60_000,
      budgetMs: 0,
      label: "test lock",
      remedy: "none",
    });
    let started: number;
    try {
      started = Date.now();
      const result = await captureSessionLifecycleEvent(e.vault, handed("s", S), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: NOW,
      });
      expect(result.signals_created).toBe(0);
      expect(existsSync(sessionPathsPath(storeId))).toBe(false);
    } finally {
      release();
    }
    // Skipped, not waited for: well under the hook's host timeout.
    expect(Date.now() - started).toBeLessThan(2_000);
    await unhurried(async () => {
      await captureSessionLifecycleEvent(e.vault, handed("s", S), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: new Date(NOW.getTime() + 60 * 60_000),
      });
    });
    expect(readSessionPaths(home).sessions["s"]).toEqual({ path: S, at: "2026-06-02T11:00:00Z" });
  });

  const named = (e: StoreEnv) =>
    captureSessionLifecycleEvent(e.vault, handed("s", S), {
      searchOperations,
      stampReads,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      protectToOwner: restrictToOwner,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: "tester",
      now: NOW,
      eventId: "e1",
    });

  test("an event of the outbox waits for a held lock, and only for that", async () => {
    const { e, storeId, home } = switchedEnv("o2b-lifecycle-paths-named-");
    mkdirSync(join(sessionPathsPath(storeId), ".."), { recursive: true, mode: 0o700 });
    const release = acquireDirLock(sessionPathsLockTarget(storeId), {
      staleMs: 60_000,
      budgetMs: 0,
      label: "test lock",
      remedy: "none",
    });
    expect(await named(e)).toMatchObject({ refused: true, line: "written" });
    release();
    expect(await named(e)).toMatchObject({ refused: false, recorded: "event" });
    expect(readSessionPaths(home).sessions["s"]?.path).toBe(S);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a folder that takes no index holds no event of the outbox: the index is a cache",
    async () => {
      const { e, storeId } = switchedEnv("o2b-lifecycle-paths-denied-");
      const folder = join(sessionPathsPath(storeId), "..");
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      chmodSync(folder, 0o500);
      try {
        expect(await named(e)).toMatchObject({ refused: false, line: "written" });
        expect(existsSync(sessionPathsPath(storeId))).toBe(false);
      } finally {
        chmodSync(folder, 0o700);
      }
    },
  );
});
