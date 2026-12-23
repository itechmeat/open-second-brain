/**
 * Entries of the doctor over two brains in one process, in turn: each works
 * on the vault and the configuration its caller names and leaves the other
 * brain byte identical. The process environment names the other brain every
 * time, so an entry that fell back to it would show. The last test holds
 * each brain of an alternating run to the bytes and the findings it has
 * when its operations run alone.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import type { DoctorSemanticGroup } from "../../src/core/brain/doctor/index.ts";
import { withConfigFile } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { bindVaultToStore } from "../../src/core/vault-adapter/vault-binding.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import {
  type Brain,
  DEAD_SIGNAL,
  deadEvidenceOf,
  doctor,
  pass,
  repair,
  runOptions,
  seedRule,
  WRONG_HASH,
} from "../helpers/doctor-runs.ts";
import { doctorRulePolicy as testRulePolicy } from "../helpers/doctor-policy.ts";
import {
  type Brain as StoreBrain,
  brainEntries,
  makeTwoBrains,
  type TwoBrains,
} from "../helpers/two-brains.ts";
import { treeEntries, treeSnapshot } from "../helpers/vault-digest.ts";

const { writePreference } = await openRules().groups("preferences");

/** A page of an archived tree; its evidence is as dead as that of the stored rule. */
const ARCHIVED_PAGE = [
  "---",
  "kind: brain-preference",
  "topic: archived",
  "principle: Words only the archived page has",
  `_evidenced_by: ["[[${DEAD_SIGNAL}]]"]`,
  "_status: confirmed",
  "---",
  "",
].join("\n");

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
    const { configPath } = env;
    const driftedSlugs = doctor.collectDriftedSlugs(env.vault, testRulePolicy, { configPath });
    const plan = doctor.planRemediation(
      { driftedSlugs, contradictions: [], staleClaims: [], conceptGaps: [] },
      { stepCap: 5 },
    );
    return doctor.applyRemediation(env.vault, plan, {
      policy: testRulePolicy,
      dryRun: false,
      configPath,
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

/** The rules of one brain, each a finding only that brain has. */
const own = (name: string) => ({ stale: `stale-${name}`, drifted: `drifted-${name}` });

/**
 * Store what each step of `STEPS` finds: a confirmed rule whose last evidence
 * is old, and one with dead evidence and a drifted hash.
 */
function seedFindings(brain: StoreBrain, name: string): void {
  withConfigFile(brain.configPath, () => {
    seedRule(brain, own(name).drifted, brain.text);
    writePreference(
      brain.vault,
      {
        slug: own(name).stale,
        topic: own(name).stale,
        principle: `Old rule of the ${name} brain`,
        created_at: "2025-05-01T00:00:00Z",
        unconfirmed_until: "2025-05-08T00:00:00Z",
        confirmed_at: "2025-05-08T00:00:00Z",
        last_evidence_at: "2025-05-08T00:00:00Z",
        status: "confirmed",
        evidenced_by: [],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: runOptions(brain).platformDirsEnv,
        configPath: brain.configPath,
      },
    );
  });
}

const staleIn = (
  report: ReturnType<DoctorSemanticGroup["computeSemanticHealth"]> | undefined,
): string[] => (report?.staleClaims ?? []).map((claim) => claim.id);
/** The pages of the rules a pass reports `code` for. */
const rulesWith = (result: ReturnType<typeof pass>, code: string): string[] =>
  result.warnings.filter((w) => w.code === code).map((w) => basename(w.path ?? ""));

/** Re-stamp the drifted hashes of `brain`, by the step of the table. */
const remediate = STEPS[4] as (env: Brain) => ReturnType<typeof doctor.applyRemediation>;

const archivedPage = (brain: Brain, name: string): string =>
  join(brain.vault, "Brain", "preferences", `pref-${own(name).drifted}.md`);

/**
 * The legacy tree the store imported, still in the vault of a machine that
 * switched: a page of the drifted rule with other words, which no step reads
 * or rewrites.
 */
function archiveTree(brain: StoreBrain, name: string): void {
  const page = archivedPage(brain, name);
  mkdirSync(dirname(page), { recursive: true });
  writeFileSync(page, ARCHIVED_PAGE);
  withConfigFile(brain.configPath, () =>
    bindVaultToStore(brain.vault, {
      configPath: brain.configPath,
      store: {
        root: brain.store,
        storeId: openStore({ root: brain.store, device: "dev-a" }).storeId,
        device: "dev-a",
      },
    }),
  );
}

/** What the vault of each brain holds beside its store, and which checks of a pass that turns on. */
const LAYOUTS = {
  "no folder of its own": "the store",
  "an empty Brain folder": "all",
  "the tree the store imported": "the records",
} as const;

for (const [layout, checks] of Object.entries(LAYOUTS)) {
  test(`each step answers from the brain it is given, whose vault holds ${layout}`, () => {
    const brains: TwoBrains = makeTwoBrains({ private: "other" });
    open.push(brains);
    const { given, other } = brains;
    for (const [brain, name] of [
      [given, "given"],
      [other, "other"],
    ] as const) {
      seedFindings(brain, name);
      if (checks === "the records") archiveTree(brain, name);
      else if (checks === "all") mkdirSync(join(brain.vault, "Brain"));
    }
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = other.configPath;
    process.env["VAULT_DIR"] = other.vault;
    const before = brainEntries(other);
    const { stale, drifted } = own("given");
    const evidence = [deadEvidenceOf(drifted)];
    const whole = checks === "all" ? 1 : 0;
    const records = checks === "the store" ? 0 : 1;

    const first = pass(given);
    expect(staleIn(first.semantic_health)).toEqual([`pref-${stale}`].slice(0, whole));
    expect(rulesWith(first, "content-hash-drift")).toEqual([`pref-${drifted}.md`].slice(0, whole));
    expect(rulesWith(first, "broken-wikilink")).toEqual([`pref-${drifted}.md`].slice(0, records));
    expect(
      staleIn(doctor.computeSemanticHealth(given.vault, given.configPath, runOptions(given))),
    ).toEqual([`pref-${stale}`]);
    for (const dryRun of [true, false]) {
      const fixed = repair(given, { dryRun, agent: "tester" });
      expect(fixed.applied.map((fix) => fix.target)).toEqual(evidence.slice(0, records));
    }
    expect(remediate(given).applied.map((step) => step.target)).toEqual([drifted]);
    const last = pass(given);
    expect([
      ...rulesWith(last, "content-hash-drift"),
      ...rulesWith(last, "broken-wikilink"),
    ]).toEqual([]);
    if (checks === "the records") {
      expect(readFileSync(archivedPage(given, "given"), "utf8")).toBe(ARCHIVED_PAGE);
    }
    expect(brainEntries(other)).toEqual(before);
  });
}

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
  // As JSON text holds it: the separators of a Windows path stand there escaped.
  const quoted = (value: string): string => JSON.stringify(value).slice(1, -1);
  for (const foreign of [other.vault, other.store, "topic-other", other.text]) {
    expect(text).not.toContain(quoted(foreign));
  }
  // The store of the given brain was read.
  expect(text).toContain(quoted(join(given.store, "shared")));
});
