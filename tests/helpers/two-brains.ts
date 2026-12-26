/**
 * Two brains on one machine, each with its own config, vault and store: the
 * one an operation is given (`given`), and the one the process environment
 * names (`other`). An operation on the first must leave no byte in the
 * second and take none from it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { readDeviceId } from "../../src/core/config.ts";
import { dreamTriggerRecordPath } from "../../src/core/dream/trigger/record.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { STORE_ROOT_CONFIG_KEY, STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import type { StorePartition } from "../../src/core/store-engine/index.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { makeStoreEnv } from "../core/store/fixtures/store-env.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { testRulePolicy } from "./rule-policy.ts";
import { treeEntries } from "./vault-digest.ts";

const { writeSignal } = await openRules().signals();

export interface Brain {
  readonly configPath: string;
  readonly vault: string;
  readonly store: string;
  /** The words only this brain's signals hold. */
  readonly text: string;
}

export interface TwoBrains {
  readonly given: Brain;
  readonly other: Brain;
  cleanup(): void;
}

/** The day the seeded signals were written, unless the caller names another. */
const DAY = "2026-05-14";

/**
 * The day before the real clock's, for a brain whose pass reads that clock:
 * a pass covers each day since the oldest signal, so on a fixed day its
 * cost grows with the calendar.
 */
export const yesterday = (): string => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

function makeBrain(
  parent: string,
  name: string,
  isPrivate: boolean,
  day: string,
  partitions: ReadonlyArray<StorePartition> = ["shared", "private"],
): Brain {
  const root = join(parent, name);
  const brain = {
    configPath: join(root, "config.yaml"),
    vault: join(root, "vault"),
    store: join(root, "store"),
    text: `Rule of the ${name} brain`,
  };
  mkdirSync(brain.vault, { recursive: true });
  writeFileSync(
    brain.configPath,
    `vault: ${brain.vault}\n${STORE_ROOT_CONFIG_KEY}: ${brain.store}\nagent_name: tester\n`,
  );
  initStore({ root: brain.store, partitions });
  switchDevice(brain.store);
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = brain.configPath;
  for (const slug of ["a", "b", "c"]) {
    writeSignal(
      brain.vault,
      {
        topic: `topic-${name}`,
        signal: "negative",
        agent: "tester",
        principle: brain.text,
        created_at: `${day}T10:00:00Z`,
        date: day,
        slug: `${name}-${slug}`,
        ...(isPrivate ? { raw: "<private>told in confidence</private>" } : {}),
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
  }
  return brain;
}

/**
 * The two brains, the environment naming the other one; `private` makes the
 * signals of one brain private, `partitions` names what a store holds when
 * it is not both, `day` dates the signals.
 */
export function makeTwoBrains(
  options: {
    readonly day?: string;
    readonly private?: "given" | "other";
    readonly partitions?: Partial<Record<"given" | "other", ReadonlyArray<StorePartition>>>;
  } = {},
): TwoBrains {
  const env = makeStoreEnv("two-brains-", {
    legacyTree: false,
    partitions: [],
    dualWrite: false,
  });
  delete process.env[STORE_ROOT_ENV];
  // A setup step that throws leaves the caller no handle to clean up with.
  try {
    const given = makeBrain(
      env.parent,
      "given",
      options.private === "given",
      options.day ?? DAY,
      options.partitions?.given,
    );
    const other = makeBrain(
      env.parent,
      "other",
      options.private === "other",
      options.day ?? DAY,
      options.partitions?.other,
    );
    return { given, other, cleanup: () => env.cleanup() };
  } catch (err) {
    env.cleanup();
    throw err;
  }
}

/** Every file a brain keeps, with its digest: its config, store and vault, and what this device keeps for it. */
export function brainEntries(brain: Brain): Record<string, string> {
  const out: Record<string, string> = {};
  const device = openStore({ root: brain.store, device: "dev-a" }).deviceStateDir;
  for (const [name, root] of Object.entries({ brain: dirname(brain.configPath), device })) {
    if (!existsSync(root)) continue;
    for (const [rel, digest] of treeEntries(root)) out[`${name}/${rel}`] = digest;
  }
  const trigger = dreamTriggerRecordPath(brain.store, processDirsEnv());
  if (existsSync(trigger)) out["trigger"] = readFileSync(trigger, "utf8");
  return out;
}

/** The store's files under `partition` holding `text`. */
export function filesHolding(brain: Brain, partition: string, text: string): string[] {
  return [...treeEntries(brain.store).keys()]
    .filter((rel) => rel.startsWith(`${partition}/`) && rel.endsWith(".jsonl"))
    .filter((rel) => readFileSync(join(brain.store, rel), "utf8").includes(text));
}

/** Every file a brain keeps beside its config, in its vault or its store, that holds `text`. */
export function anyFileHolding(brain: Brain, text: string): string[] {
  const root = dirname(brain.configPath);
  return [...treeEntries(root)]
    .filter(([, entry]) => entry.startsWith("f "))
    .map(([rel]) => rel)
    .filter((rel) => readFileSync(join(root, rel)).includes(text));
}
