/**
 * Entries of the doctor over two brains in one process, in turn: each works
 * on the vault and the configuration its caller names and leaves the other
 * brain byte identical. The process environment names the other brain every
 * time, so an entry that fell back to it would show. The last test holds
 * each brain of an alternating run to the bytes and the findings it has
 * when its operations run alone.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import {
  type Brain,
  DEAD_SIGNAL,
  doctor,
  pass,
  repair,
  runOptions,
  seedRule,
  WRONG_HASH,
} from "../helpers/doctor-runs.ts";
import { doctorRulePolicy as testRulePolicy } from "../helpers/doctor-policy.ts";
import { makeTwoBrains, brainEntries, type TwoBrains } from "../helpers/two-brains.ts";
import { treeEntries, treeSnapshot } from "../helpers/vault-digest.ts";

const open: Array<{ cleanup(): void }> = [];
afterEach(() => {
  for (const env of open.splice(0).toReversed()) env.cleanup();
});

/** A brain of files whose rule `name` has dead evidence and a drifted hash. */
function makeBrain(name: string): StoreEnv {
  const env = makeStoreEnv(`o2b-doctor-two-${name}-`, { partitions: [], dualWrite: false });
  open.push(env);
  mkdirSync(join(env.parent, "home"), { recursive: true });
  seedRule(env, name);
  return env;
}

/** The process names `env`: its configuration and its vault. */
function nameInEnvironment(env: StoreEnv): void {
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = env.configPath;
  process.env["VAULT_DIR"] = env.vault;
}

/** The operations of one brain, in the order an operator runs them. */
const STEPS: ReadonlyArray<(env: Brain) => unknown> = [
  (env) => pass(env),
  (env) => doctor.computeSemanticHealth(env.vault, env.configPath, runOptions(env)),
  (env) => repair(env, { dryRun: true }),
  (env) => repair(env, { dryRun: false, agent: "tester" }),
  (env) => {
    const driftedSlugs = doctor.collectDriftedSlugs(env.vault, testRulePolicy);
    const plan = doctor.planRemediation(
      { driftedSlugs, contradictions: [], staleClaims: [], conceptGaps: [] },
      { stepCap: 5 },
    );
    return doctor.applyRemediation(env.vault, plan, {
      policy: testRulePolicy,
      dryRun: false,
      platformDirsEnv: runOptions(env).platformDirsEnv,
    });
  },
  (env) => pass(env),
];

/** An answer of `env` with the name of its folder left out. */
const answerOf = (env: StoreEnv, answer: unknown): string =>
  JSON.stringify(answer).replaceAll(JSON.stringify(env.parent).slice(1, -1), "<parent>");

test("each step works on the brain its caller names, and the other stays as it was", () => {
  const a = makeBrain("alpha");
  const b = makeBrain("beta");
  for (const step of STEPS) {
    for (const [own, other] of [
      [a, b],
      [b, a],
    ] as const) {
      nameInEnvironment(other);
      const before = treeSnapshot(other.parent);
      const answer = JSON.stringify(step(own));
      expect(treeSnapshot(other.parent)).toEqual(before);
      expect(answer).not.toContain(own === a ? "beta" : "alpha");
    }
  }
  for (const [env, name] of [
    [a, "alpha"],
    [b, "beta"],
  ] as const) {
    const page = readFileSync(join(env.vault, "Brain", "preferences", `pref-${name}.md`), "utf8");
    expect(page).not.toContain(DEAD_SIGNAL);
    expect(page).not.toContain(WRONG_HASH);
  }
});

test("a brain ends an alternating run as it ends a run of its own", () => {
  const run = (order: ReadonlyArray<StoreEnv>, steps = STEPS) => {
    const answers = new Map(order.map((env) => [env, [] as string[]]));
    for (const step of steps) {
      for (const env of order) {
        nameInEnvironment(env);
        answers.get(env)!.push(answerOf(env, step(env)));
      }
    }
    return order.map((env) => ({
      answers: answers.get(env)!,
      pages: [...treeEntries(join(env.vault, "Brain", "preferences"))],
    }));
  };
  // The same brain twice, once between the steps of another and once alone.
  const mixed = run([makeBrain("gamma"), makeBrain("delta")])[0]!;
  const alone = run([makeBrain("gamma")])[0]!;
  expect(mixed).toEqual(alone);
});

test("the steps of a brain in the store read and write nothing of the one in the environment", () => {
  const brains: TwoBrains = makeTwoBrains({ private: "other" });
  open.push(brains);
  const { given, other } = brains;
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = given.configPath;
  seedRule(given, "stored");
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = other.configPath;
  process.env["VAULT_DIR"] = other.vault;
  const before = brainEntries(other);
  const answers = STEPS.map((step) => step(given));
  expect(brainEntries(other)).toEqual(before);
  const text = JSON.stringify(answers);
  for (const foreign of [other.vault, other.store, "topic-other", other.text]) {
    expect(text).not.toContain(foreign);
  }
  // The store of the given brain was read.
  expect(text).toContain(join(given.store, "shared"));
});
