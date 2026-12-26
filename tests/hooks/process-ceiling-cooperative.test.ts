/**
 * The hook ceiling reaches synchronous work (issue #195).
 *
 * `armProcessCeiling` is a timer, and a timer cannot fire while the event
 * loop is blocked by synchronous I/O - which is what the signal dedup walk
 * is. `ceilingSafeguard` hands that work the same deadline as a cooperative
 * checkpoint. These tests drive a synthetic slow walk (a clock that advances
 * one second per reading) through the real lifecycle capture and assert
 * that it stops at a file boundary without writing, and that under budget
 * the capture is unchanged.
 */

import { testRulePolicy } from "../helpers/rule-policy.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ceilingSafeguard, HOOK_CEILING_OPERATION } from "../../hooks/lib/process-ceiling.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { brainDirs } from "../../src/core/brain/paths.ts";
import { SafeguardTimeoutError } from "../../src/core/brain/policy/safeguard.ts";
import { captureSessionLifecycleEvent } from "../../src/core/brain/session-lifecycle.ts";
import { writeSignal } from "../../src/core/rules/signal.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { stampReads, searchOperations } from "../helpers/search-ports.ts";

const NOW = new Date("2026-06-02T10:00:00Z");
const MARKER_PROMPT =
  '@o2b feedback positive topic=ceiling-check principle="stop the walk before the host does"';

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-ceiling-coop-"));
  bootstrapBrain(vault);
  for (let i = 0; i < 40; i++) {
    writeSignal(
      vault,
      {
        topic: `history-${i}`,
        signal: "positive",
        agent: "claude",
        principle: `Historical principle ${i}`,
        created_at: "2026-05-01T10:00:00Z",
        date: "2026-05-01",
        slug: `history-${i}`,
        dedup_hash: `h-${i}`,
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
  }
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

/** A clock that advances one second per reading: every file costs a second. */
function slowClock(): () => number {
  let t = 0;
  return () => (t += 1000);
}

function inboxCount(): number {
  const dir = brainDirs(vault).inbox;
  if (!existsSync(dir)) return 0;
  return readdirSync(dir).filter((n) => n.startsWith("sig-")).length;
}

function markerEvent(): Record<string, unknown> {
  return { hook_event_name: "UserPromptSubmit", session_id: "s-1", prompt: MARKER_PROMPT };
}

describe("ceilingSafeguard", () => {
  test("is silent under budget and throws at the first checkpoint past it", async () => {
    let t = 0;
    const guard = await ceilingSafeguard(3_000, () => t);
    t = 2_999;
    guard.checkpoint();
    t = 3_001;
    expect(() => guard.checkpoint()).toThrow(SafeguardTimeoutError);
    expect(guard.operation).toBe(HOOK_CEILING_OPERATION);
  });
});

describe("the lifecycle capture under the cooperative ceiling", () => {
  test("a slow dedup walk stops at a file boundary and writes nothing", async () => {
    const before = inboxCount();
    await expect(
      captureSessionLifecycleEvent(vault, markerEvent(), {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "claude",
        now: NOW,
        safeguard: await ceilingSafeguard(8_000, slowClock()),
      }),
    ).rejects.toThrow(SafeguardTimeoutError);
    expect(inboxCount()).toBe(before);
  });

  test("under budget the capture is unchanged", async () => {
    const before = inboxCount();
    const result = await captureSessionLifecycleEvent(vault, markerEvent(), {
      searchOperations,
      stampReads,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      protectToOwner: restrictToOwner,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: "claude",
      now: NOW,
      safeguard: await ceilingSafeguard(60_000),
    });
    expect(result.signals_created).toBe(1);
    expect(inboxCount()).toBe(before + 1);
  });
});
