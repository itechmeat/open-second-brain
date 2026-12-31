/**
 * The dream digest notice of `buildInstructions` reads the store under
 * the scoped trust of the verified-prefix memory (ticket o2b-89muo).
 *
 * `initialize.instructions` must stay byte-identical whether or not a
 * memory file of verified prefixes is there: the scope only lets the
 * handshake's digest lookup skip the envelope check of bytes an earlier
 * trusting read verified. It is off again once `buildInstructions`
 * returns, so no tool call runs under it.
 */
import { TOOL_SCOPE } from "../../src/core/serving/index.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { appendLogEvent, type BrainLogEntry } from "../../src/core/brain/log.ts";
import {
  resetVerifiedPrefixesForTests,
  trustVerifiedPrefixes,
  trustsVerifiedPrefixes,
  verifiedPrefixStats,
} from "../../src/core/store/verified-prefixes.ts";
import { workrunPath } from "../../src/core/dream/dream-workrun.ts";
import { logReadStats, storeLogDays, withWholeLogReadPass } from "../../src/core/audit/log-days.ts";
import { evaluateToolCapabilities } from "../../src/mcp/capabilities.ts";
import { buildInstructions } from "../../src/mcp/instructions.ts";
import { boardStoreWith } from "../../src/core/maintenance/board-store.ts";
import { BOARD_FOLD } from "../helpers/board-topics.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";

const ANNOUNCEMENT = "A dream digest is available: read o2b://digest/latest";

let env: StoreEnv | null = null;
// The counters and the trust flag are process-wide: in a full run an
// earlier file may have moved them, so this file starts from zero too.
beforeEach(() => {
  resetVerifiedPrefixesForTests();
});

afterEach(() => {
  resetVerifiedPrefixesForTests();
  env?.cleanup();
  env = null;
});

/** One vault on a machine switched to the store, holding a finalized dream run. */
const RUN = "dream-2026-11-28-100000";

function digestVault(): StoreEnv {
  env = makeStoreEnv("o2b-instructions-digest-trust-", { legacyTree: false });
  switchDevice(env.storeRoot);
  const runPath = workrunPath(env.vault, RUN);
  mkdirSync(dirname(runPath), { recursive: true });
  writeFileSync(runPath, '{"phase":"started"}\n{"phase":"finalized"}\n');
  const entry: BrainLogEntry = {
    timestamp: "2026-11-28T10:00:00Z",
    eventType: "dream",
    body: {
      run_id: "dream-2026-11-28-100000",
      new_unconfirmed: ["[[pref-release-notes|Keep them short]]"],
    },
  };
  const appended = appendLogEvent(env.vault, entry, {
    configPath: env.configPath,
    deviceId: "dev-a",
  });
  if (appended.stored !== "store")
    throw new Error(`the fixture event was not stored: ${appended.stored}`);
  return env;
}

function instructions(e: StoreEnv): string {
  return buildInstructions({
    agent: "digest-agent",
    vault: e.vault,
    configPath: e.configPath,
    boardSource: boardStoreWith(e.configPath, BOARD_FOLD),
    scope: TOOL_SCOPE.full,
    capabilities: evaluateToolCapabilities(buildToolTable(TOOL_SCOPE.full), {
      scope: TOOL_SCOPE.full,
      serverName: "open-second-brain-test",
    }).report,
  });
}

/** What a `buildInstructions` call verified and trusted, and that trust is off again once it returned. */
function call(e: StoreEnv): {
  readonly text: string;
  readonly trusted: number;
  readonly verified: number;
  readonly logReads: number;
} {
  const before = verifiedPrefixStats();
  const reads = logReadStats().storeReads;
  const text = instructions(e);
  expect(trustsVerifiedPrefixes()).toBe(false);
  const after = verifiedPrefixStats();
  return {
    text,
    trusted: after.trustedLines - before.trustedLines,
    verified: after.verifiedLines - before.verifiedLines,
    logReads: logReadStats().storeReads - reads,
  };
}

describe("buildInstructions under the scoped verified-prefix trust", () => {
  test("the cold call persists what it verified: the next call checks no line again, with no manual warm-up", () => {
    const e = digestVault();
    // Cold: this process loaded no memory, so every line is verified in
    // the scope, which writes what it verified when it returns.
    const cold = call(e);
    expect(cold.text).toContain(ANNOUNCEMENT);
    expect(cold.trusted).toBe(0);
    expect(cold.verified).toBeGreaterThan(0);
    // A new process over the same state base: the in-memory copy of the
    // memory is dropped (the file on disk is not), nothing warms it by hand.
    resetVerifiedPrefixesForTests();
    const warm = call(e);
    expect(warm.text).toBe(cold.text);
    // The line comes from what those verified prefixes yielded: the log
    // is not read as a whole, so no line is checked and none is trusted.
    expect(warm.verified).toBe(0);
    expect(warm.trusted).toBe(0);
    expect(warm.logReads).toBe(0);
  });

  test("the hook-written memory: the warm read trusts it, and trust is off after", async () => {
    const e = digestVault();
    // A hook's read pass warms the memory, as the session start hook does:
    // the store log read under the trust, flushed when the pass ends.
    trustVerifiedPrefixes();
    await withWholeLogReadPass(async () => storeLogDays(e.vault));
    const hook = verifiedPrefixStats();
    expect(hook.verifiedLines).toBeGreaterThan(0);
    expect(hook.trustedLines).toBe(0);
    resetVerifiedPrefixesForTests();
    const warm = call(e);
    expect(warm.text).toContain(ANNOUNCEMENT);
    expect(warm.trusted).toBeGreaterThan(0);
    expect(warm.verified).toBe(0);
  });
});
