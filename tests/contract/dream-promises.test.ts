/**
 * Six of the seven promises of the dream contract page, exercised through
 * the door of `core/dream` only. Every brain is temporary, with a
 * configuration, a store and a device state of its own, and no model or
 * agent is asked. The seventh, that brains do not affect each other, is
 * `dream-two-vaults.test.ts`.
 */
import { TEST_BOARD } from "../helpers/board-dream.ts";
import { testTopicStep } from "../helpers/topic-operations.ts";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Safeguard } from "../../src/core/brain/policy/index.ts";
import { brainDirs } from "../../src/core/brain/paths.ts";
import { machinePlace } from "../../src/core/config.ts";
import { openDream, type DreamOptions, type DreamRunSummary } from "../../src/core/dream/index.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { VIEW_PASS_HOST } from "../../src/core/maintenance/pulse-operations.ts";
import { collectBetweenSteps } from "../../src/core/runtime/collect-garbage.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv } from "../core/store/fixtures/store-env.ts";
import { loadedBoardPageStep } from "../helpers/board-page-step.ts";
import { makeTestStore } from "../helpers/test-store.ts";
import {
  brainFiles,
  makeTreeBrain,
  memoryPages,
  NEXT_PASS_AT,
  PASS_AT,
  type TreeBrain,
} from "../helpers/dream-tree-brain.ts";
import { DREAM_GROUPS } from "../helpers/view-ports.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { brainEntries, makeTwoBrains } from "../helpers/two-brains.ts";
import { changedPaths } from "../helpers/vault-digest.ts";
import { withDeviceId } from "../helpers/device-id.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../helpers/pulse-operations.ts";

const { BOARD_HOST } = await openInstall().boardHost();

setDefaultTimeout(60_000);

const { dream, loadDreamOperations } = await openDream().groups("pass", "operations");
const { assertDreamOwner, claimDreamOwner, maintainDreamOwner, readDreamOwner, takeDreamOwner } =
  await openDream().owner();
const { stageDream, applyDreamBundle } = await openDream().staged();
const { replayStatus } = await openDream().replayStatus();
const operations = await loadDreamOperations();
const { dreamPassHost } = await openUpkeep().dreamSteps();
const host = dreamPassHost(
  TEST_BOARD,
  VIEW_PULSE,
  VIEW_BOARD,
  VIEW_PASS_HOST,
  loadedBoardPageStep(),
  DREAM_GROUPS,
  testTopicStep,
  collectBetweenSteps,
);

const HUMAN = { writer: "o2b", authority: "human" as const };

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
});

function treeBrain(topic: string): TreeBrain {
  const brain = makeTreeBrain(topic);
  cleanups.push(brain.cleanup);
  return brain;
}

function options(configPath: string | undefined, now: Date) {
  return {
    operations,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    place: machinePlace(configPath),
    now,
  };
}

function pass(
  vault: string | null,
  configPath: string | undefined,
  now: Date,
  more: Partial<DreamOptions> = {},
): DreamRunSummary {
  return dream(vault, { ...options(configPath, now), ...more } as DreamOptions, host);
}

/** A safeguard that stops the pass at its `at`th checkpoint; `seen` counts them. */
function stopAt(at: number): Safeguard & { readonly seen: () => number } {
  let seen = 0;
  return {
    operation: "dream",
    timeoutMs: null,
    seen: () => seen,
    checkpoint: () => {
      seen += 1;
      if (seen === at) throw new Error("stopped by the test");
    },
  };
}

test("promise 1: one set of owner records names one owner on every device, and the gate follows it", () => {
  const s = makeTestStore("o2b-dream-promise-owner-");
  cleanups.push(() => s.cleanup());
  const on = (device: string) => openStore({ root: s.root, device });
  const ownerSeenBy = (device: string) => readDreamOwner(on(device)).owner?.device ?? null;
  const gate = (device: string) =>
    withDeviceId(device, () => assertDreamOwner(null, { place: machinePlace(), live: true }));

  expect(gate("dev-a")).toMatchObject({ status: "unbound" });
  claimDreamOwner(on("dev-a"), "claude", HUMAN);
  expect([ownerSeenBy("dev-a"), ownerSeenBy("dev-b")]).toEqual(["dev-a", "dev-a"]);
  // A claim of its own is settled only at the look after the first.
  expect(() => gate("dev-a")).toThrow();
  expect(gate("dev-a")).toMatchObject({ status: "owner" });
  expect(() => gate("dev-b")).toThrow("dev-a");

  takeDreamOwner(on("dev-b"), "codex", { ...HUMAN, force: false });
  expect(ownerSeenBy("dev-b")).toBe("dev-a");
  // The next look of the owner hands the role to the device that asked.
  expect(withDeviceId("dev-a", () => maintainDreamOwner(null, machinePlace()))).toBe("dev-b");
  expect([ownerSeenBy("dev-a"), ownerSeenBy("dev-b")]).toEqual(["dev-b", "dev-b"]);
  expect(gate("dev-b")).toMatchObject({ status: "owner" });
  expect(() => gate("dev-a")).toThrow("dev-b");
});

test("promise 2: a pass stopped at any checkpoint is finished by the next one, not repeated", () => {
  const whole = treeBrain("stopped");
  const count = stopAt(-1);
  pass(whole.vault, whole.configPath, PASS_AT, { safeguard: count });
  const pages = memoryPages(whole.vault);
  expect(pages["preferences"]).toEqual(["pref-stopped.md"]);
  expect(count.seen()).toBeGreaterThan(1);

  for (let at = 1; at <= count.seen(); at++) {
    const { vault, configPath } = treeBrain("stopped");
    expect(() => pass(vault, configPath, PASS_AT, { safeguard: stopAt(at) })).toThrow("stopped");
    pass(vault, configPath, NEXT_PASS_AT);
    expect([at, memoryPages(vault)]).toEqual([at, pages]);
  }
});

test("promise 3: a device that takes the role over runs no day before it holds the coverage", () => {
  const env = makeStoreEnv("o2b-dream-promise-wait-");
  cleanups.push(() => env.cleanup());
  const on = (device: string) => openStore({ root: env.storeRoot, device });
  const day = (n: number) => new Date(`2026-05-${10 + n}T23:59:59.999Z`);
  /** Act as the second device, with a device state of its own. */
  const asSecond = <T>(fn: () => T): T => {
    const saved = { ...process.env };
    process.env["XDG_STATE_HOME"] = join(env.parent, "state-dev-b");
    process.env["LOCALAPPDATA"] = join(env.parent, "state-dev-b");
    try {
      return withDeviceId("dev-b", fn);
    } finally {
      for (const key of ["XDG_STATE_HOME", "LOCALAPPDATA"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  };
  switchDevice(env.storeRoot);
  asSecond(() => switchDevice(env.storeRoot, "dev-b"));
  appendRecord(on("dev-a"), {
    partition: "shared",
    stream: "dream-replay",
    kind: "dream-coverage",
    agent: "o2b",
    body: {
      day: "2026-05-10",
      window: "2026-05-10",
      admission: "",
      plan: "",
      owner: null,
      run: "seed",
      behind: 0,
    },
  });
  claimDreamOwner(on("dev-a"), "claude", HUMAN);
  // The first look notes the claim, the second finds it settled.
  expect(() => pass(env.vault, env.configPath, day(2))).toThrow("waits one catch-up");
  expect(pass(env.vault, env.configPath, day(2)).windows).toMatchObject({ evaluated: 2 });
  asSecond(() => takeDreamOwner(on("dev-b"), "codex", { ...HUMAN, force: false }));
  expect(maintainDreamOwner(env.vault, machinePlace(env.configPath))).toBe("dev-b");

  // The release arrived and the coverage it names did not.
  const shards = join(env.storeRoot, "shared", "dream-replay", "dev-a");
  const aside = join(env.parent, "not-synced", "dev-a");
  mkdirSync(dirname(aside), { recursive: true });
  renameSync(shards, aside);
  const waited = asSecond(() => pass(env.vault, env.configPath, day(4)));
  expect(waited.windows?.outcome).toBe("waiting-for-sync");
  expect(waited.windows).toMatchObject({ evaluated: 0 });
  renameSync(aside, shards);
  const went = asSecond(() => pass(env.vault, env.configPath, day(4)));
  expect(went.windows).toMatchObject({ evaluated: 2 });
  const status = asSecond(() =>
    replayStatus(env.vault, { place: machinePlace(env.configPath), now: day(4) }),
  );
  expect(status.available && status.waitingForSync).toBeFalsy();
});

test("promise 4: no rule changes without a snapshot, and only a written change is reported", () => {
  const { vault, configPath } = treeBrain("unsnapped");
  const before = brainFiles(vault);
  const snapshots = brainDirs(vault).snapshots;
  rmSync(snapshots, { recursive: true, force: true });
  writeFileSync(snapshots, "not a directory\n");
  expect(() => pass(vault, configPath, PASS_AT)).toThrow();
  rmSync(snapshots);
  expect(changedPaths(before, brainFiles(vault))).toEqual([]);
  expect(pass(vault, configPath, PASS_AT).new_unconfirmed).toEqual(["pref-unsnapped"]);

  // The rule expires unconfirmed, and its retired page cannot be written.
  const failing: DreamOptions["operations"] = {
    ...operations,
    moveToRetired: () => {
      throw new Error("the disk is full");
    },
  };
  const later = new Date("2026-07-30T20:00:00Z");
  const failed = pass(vault, configPath, later, { operations: failing });
  expect(failed.retired).toEqual([]);
  expect(failed.warnings.map((w) => w.code)).toContain("retire-failed");
  expect(memoryPages(vault)["preferences"]).toEqual(["pref-unsnapped.md"]);
  const retired = pass(vault, configPath, new Date("2026-07-31T20:00:00Z"));
  expect(retired.retired).toHaveLength(1);
  expect(memoryPages(vault)).toMatchObject({ preferences: [], retired: ["ret-unsnapped.md"] });
});

test("promise 5: work is applied once, by a later pass and by a bundle applied again", () => {
  const { vault, configPath } = treeBrain("once");
  const staging = { ...options(configPath, PASS_AT), host };
  const { runId } = stageDream(vault, staging);
  expect(applyDreamBundle(vault, runId, staging).applied).toBe(true);
  const pages = memoryPages(vault);
  expect(pages["preferences"]).toEqual(["pref-once.md"]);

  // The folders as a stop between the last write and the archive leaves them.
  const bundles = join(brainDirs(vault).brain, "dream");
  renameSync(join(bundles, "applied", runId), join(bundles, "staged", runId));
  expect(applyDreamBundle(vault, runId, staging).applied).toBe(false);
  expect(pass(vault, configPath, NEXT_PASS_AT).new_unconfirmed).toEqual([]);
  expect(memoryPages(vault)).toEqual(pages);
});

test("promise 6: a dry run names what a pass would do and writes nothing", () => {
  const brains = makeTwoBrains();
  cleanups.push(() => brains.cleanup());
  const { given } = brains;
  const before = brainEntries(given);
  const preview = pass(given.vault, given.configPath, PASS_AT, { dryRun: true });
  expect(preview.new_unconfirmed).toHaveLength(1);
  expect(brainEntries(given)).toEqual(before);
  expect(pass(given.vault, given.configPath, PASS_AT).new_unconfirmed).toEqual(
    preview.new_unconfirmed,
  );
});
