/**
 * Two brains served by one process do not affect each other: passes, staged
 * bundles, owner looks and claims taken in turn give each brain what it gets
 * alone, and a claim one of them failed to give back is given back for that
 * one only.
 */
import { RUNNING_PROCESS } from "../../src/core/runtime/process-alive.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { afterEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";

import { dreamOwnerStatus } from "../../src/core/dream/owner/status.ts";
import { replayStatus } from "../../src/core/dream/replay/status-view.ts";
import { DreamRunClaimHeldError, holdDreamRunClaim } from "../../src/core/dream/trigger/outcome.ts";
import {
  dreamTriggerClaimPath,
  dreamTriggerRecordPath,
} from "../../src/core/dream/trigger/record.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import * as localLock from "../../src/core/store/local-lock.ts";
import { dream } from "../helpers/dream.ts";
import { applyDreamBundle, stageDream } from "../helpers/dream-stage.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import {
  anyFileHolding,
  brainEntries,
  makeTwoBrains,
  type Brain,
  type TwoBrains,
} from "../helpers/two-brains.ts";
import { testDreamStatus } from "../helpers/dream-operations.ts";

setDefaultTimeout(30_000);

const FIRST = new Date("2026-05-14T20:00:00Z");
const SECOND = new Date("2026-05-15T20:00:00Z");

let brains: TwoBrains | null = null;

afterEach(() => {
  brains?.cleanup();
  brains = null;
});

function options(brain: Brain, now: Date) {
  return {
    now,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath: brain.configPath,
  };
}

/** What a pass of `brain` did, without the words that carry its name. */
function did(brain: Brain, now: Date) {
  const run = dream(brain.vault, options(brain, now));
  return {
    rules: run.new_unconfirmed.length,
    consumed: run.moved_to_processed.length,
    changed: run.changed,
    windows: run.windows,
    replay: replayStatus(brain.vault, { place: testPlace(brain.configPath), now }),
    owner: dreamOwnerStatus(
      brain.vault,
      { look: true, settings: testDreamStatus.settings },
      testPlace(brain.configPath),
    ).enforced,
  };
}

test("passes taken in turn give each brain what it gets alone, and nothing of the other", () => {
  const alone = (brains = makeTwoBrains());
  const single = [did(alone.given, FIRST), did(alone.given, SECOND)];
  expect(single[0]!.rules).toBe(1);
  expect(single[0]!.consumed).toBe(3);
  alone.cleanup();

  const { given, other } = (brains = makeTwoBrains());
  const first = did(given, FIRST);
  const otherFirst = did(other, FIRST);
  expect([first, did(given, SECOND)]).toEqual(single);
  expect([otherFirst, did(other, SECOND)]).toEqual(single);
  expect(anyFileHolding(given, other.text)).toEqual([]);
  expect(anyFileHolding(other, given.text)).toEqual([]);
});

test("a bundle staged in one brain while the other learns is applied to its own brain", () => {
  const { given, other } = (brains = makeTwoBrains());
  const staged = stageDream(given.vault, options(given, FIRST));
  const untouched = brainEntries(given);
  dream(other.vault, options(other, FIRST));
  expect(brainEntries(given)).toEqual(untouched);
  const learned = brainEntries(other);
  const applied = applyDreamBundle(given.vault, staged.runId, options(given, FIRST));
  expect(applied.applied).toBe(true);
  expect(brainEntries(other)).toEqual(learned);
});

test("a claim that one brain failed to give back is given back for that brain only", () => {
  const { given, other } = (brains = makeTwoBrains());
  const claimOf = (brain: Brain) =>
    dreamTriggerClaimPath(dreamTriggerRecordPath(brain.store, processDirsEnv()));
  const hold = (brain: Brain) =>
    holdDreamRunClaim(testPlace(brain.configPath), RUNNING_PROCESS, process.env, () =>
      FIRST.getTime(),
    );
  const releases = [hold(given), hold(other)];
  const lock = spyOn(localLock, "withLocalLock").mockImplementation(() => {
    throw new Error("lock busy");
  });
  try {
    for (const release of releases) release();
  } finally {
    lock.mockRestore();
  }
  expect([existsSync(claimOf(given)), existsSync(claimOf(other))]).toEqual([true, true]);

  // The next claim of the first brain gives its own back and leaves the other's.
  const again = hold(given);
  expect(existsSync(claimOf(other))).toBe(true);
  // Its new claim is no failed release: a second run is refused.
  expect(() => hold(given)).toThrow(DreamRunClaimHeldError);
  again();
  expect(existsSync(claimOf(given))).toBe(false);
  // The other's was remembered all along.
  hold(other)();
  expect(existsSync(claimOf(other))).toBe(false);
});
