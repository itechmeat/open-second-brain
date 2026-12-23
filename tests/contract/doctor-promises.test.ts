/**
 * The promises of the contract page `docs/modules/core/brain/doctor.md`,
 * one part each, through the door of `core/brain/doctor` and the ports its
 * callers fill. The independence of two brains in one process has a file of
 * its own, `doctor-two-vaults.test.ts`, and the refusals by name a table,
 * `tests/core/brain/doctor/missing-operation.test.ts`. Each part here is the
 * short form of files that hold the promise in depth, which the page names.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

import { openDoctor } from "../../src/core/brain/doctor/index.ts";
import { resolveNextStep } from "../../src/core/brain/next-step.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { REMOTE_DENY_VISIBILITY_TOKEN } from "../../src/core/graph/visibility.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import {
  DEAD_SIGNAL,
  deadEvidenceOf,
  doctor,
  pass,
  repair,
  runOptions,
  seedRule,
} from "../helpers/doctor-runs.ts";
import { doctorRulePolicy as testRulePolicy } from "../helpers/doctor-policy.ts";
import { changedPaths, treeEntries, treeSnapshot } from "../helpers/vault-digest.ts";

const { noExitReasons } = await openDoctor().exits();

/** What a pass over the store and the vault may write into the state folder. */
const BOOKKEEPING = ["store-only.json", "store-root"];

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-doctor-promises-");
});
afterEach(() => env.cleanup());

const pageOf = (slug: string): string => join(env.vault, "Brain", "preferences", `pref-${slug}.md`);
const codes = (issues: ReadonlyArray<{ readonly code: string }>): string[] =>
  issues.map((issue) => issue.code);
/** Every finding of a pass, whatever its stream. */
const findings = (result: ReturnType<typeof pass>) => [
  ...result.errors,
  ...result.warnings,
  ...(result.uncertain ?? []),
];
/** The shards of `partition`, by their path in the store. */
const shardsOf = (partition: string): string[] =>
  [...treeEntries(env.storeRoot).keys()].filter(
    (rel) => rel.startsWith(`${partition}/`) && rel.endsWith(".jsonl"),
  );

describe("promise 1: a pass is read-only and ordered", () => {
  test("two passes give the same findings and change no byte of the vault or the store", () => {
    seedRule(env, "alpha");
    seedRule(env, "beta");
    const state = join(env.parent, "state");
    const before = [treeSnapshot(env.vault), treeSnapshot(env.storeRoot)];
    const machine = treeEntries(state);
    const first = pass(env);
    expect(codes(first.warnings)).toContain("content-hash-drift");
    expect(pass(env)).toEqual(first);
    expect([treeSnapshot(env.vault), treeSnapshot(env.storeRoot)]).toEqual(before);
    const after = treeEntries(state);
    const files = changedPaths(machine, after).filter((rel) => after.get(rel)?.startsWith("f "));
    expect(files.filter((rel) => !BOOKKEEPING.includes(basename(rel)))).toEqual([]);
  });
});

describe("promise 2: a failure is never read as health", () => {
  test("a partition that lost its identity is an error, and the other findings stay", () => {
    seedRule(env, "alpha");
    const healthy = pass(env);
    expect(healthy.errors).toEqual([]);
    rmSync(join(env.storeRoot, "private", "store.json"));
    const lost = pass(env);
    expect(codes(lost.errors)).toEqual(["store-partition-lost"]);
    expect(lost.trust_verdict).not.toBe(healthy.trust_verdict);
    expect(codes(lost.warnings)).toEqual(expect.arrayContaining(["content-hash-drift"]));
  });
});

describe("promise 3: every code has a next command or a reason", () => {
  test("each finding of a pass has exactly one of the two", () => {
    seedRule(env, "alpha");
    writeFileSync(join(env.vault, "Brain", "preferences", "pref-broken.md"), "no header\n");
    const found = codes(findings(pass(env)));
    expect(found.length).toBeGreaterThan(2);
    const reasons = noExitReasons(found);
    for (const code of found) {
      expect([code, resolveNextStep(code) !== null]).toEqual([code, !reasons.has(code)]);
    }
  });
});

describe("promise 4: a repair changes only what was approved", () => {
  test("a preview writes nothing, and a target the approved preview did not name is left", () => {
    seedRule(env, "alpha");
    const before = [treeSnapshot(env.vault), treeSnapshot(env.storeRoot)];
    const approvedTargets = repair(env, { dryRun: true }).applied.map((fix) => fix.target);
    expect(approvedTargets).toEqual([deadEvidenceOf("alpha")]);
    expect([treeSnapshot(env.vault), treeSnapshot(env.storeRoot)]).toEqual(before);

    seedRule(env, "late");
    const late = readFileSync(pageOf("late"), "utf8");
    const done = repair(env, { dryRun: false, approvedTargets, agent: "tester" });
    expect(done.applied.map((fix) => fix.target)).toEqual(approvedTargets);
    expect(readFileSync(pageOf("alpha"), "utf8")).not.toContain(DEAD_SIGNAL);
    expect(readFileSync(pageOf("late"), "utf8")).toBe(late);
  });

  for (const [place, parts] of [
    ["outside the vault", ["outside"]],
    ["inside the vault", ["vault", "Brain", "elsewhere"]],
  ] as const) {
    test.skipIf(process.platform === "win32")(
      `a change of permissions follows no link to a folder ${place}`,
      () => {
        const wide = (dir: string): string => {
          mkdirSync(dir);
          chmodSync(dir, 0o755);
          const page = join(dir, "page.md");
          writeFileSync(page, "text\n");
          chmodSync(page, 0o644);
          return page;
        };
        const folder = join(env.vault, "Brain", "shared-folder");
        wide(folder);
        const planned = ["Brain/shared-folder", "Brain/shared-folder/page.md"];
        const plan = doctor.planRemediation(
          {
            driftedSlugs: [],
            contradictions: [],
            staleClaims: [],
            conceptGaps: [],
            widePermissions: doctor.collectWidePermissions(env.vault),
          },
          { stepCap: 100 },
        );
        const targets = (steps: typeof plan.steps) => steps.map((step) => step.target);
        expect(targets(plan.steps)).toEqual(expect.arrayContaining(planned));
        // The folder gives way to a link after the plan, and the page it leads
        // to has the name of the planned one.
        const linked = join(env.parent, ...parts);
        const page = wide(linked);
        renameSync(folder, `${folder}-kept`);
        symlinkSync(linked, folder);
        const done = doctor.applyRemediation(env.vault, plan, {
          policy: testRulePolicy,
          dryRun: false,
          platformDirsEnv: runOptions(env).platformDirsEnv,
        });
        expect([statSync(linked).mode & 0o777, statSync(page).mode & 0o777]).toEqual([
          0o755, 0o644,
        ]);
        for (const target of planned) expect(targets(done.applied)).not.toContain(target);
      },
    );
  }
});

describe("promise 5: private records leave no trace below local reach", () => {
  const remote = { reach: TRANSPORT_REACH.remote, withholdsPrivate: true } as const;

  test("a gap in the private partition is found at local reach and changes nothing below it", () => {
    seedRule(env, "alpha");
    seedRule(env, "hidden", "rule <private>of the house</private>");
    const [shard] = shardsOf("private");
    expect(shard).toBeDefined();
    const [here, below] = [pass(env), pass(env, remote)];
    // A record whose text no longer matches its checksum.
    const path = join(env.storeRoot, ...shard!.split("/"));
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text.replaceAll("of the house", "of the place"));
    expect(readFileSync(path, "utf8")).not.toBe(text);
    expect(pass(env)).not.toEqual(here);
    expect(pass(env, remote)).toEqual(below);
  });

  test("a repair below local reach touches no withheld rule, and says nothing about it", () => {
    seedRule(env, "alpha");
    seedRule(env, "hidden");
    const page = readFileSync(pageOf("hidden"), "utf8");
    const reserved = page.replace(
      "\n_status: confirmed\n",
      `$&visibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]\n`,
    );
    expect(reserved).not.toBe(page);
    writeFileSync(pageOf("hidden"), reserved);
    const approvedTargets = repair(env, { dryRun: true }).applied.map((fix) => fix.target);
    expect(approvedTargets).toContain(deadEvidenceOf("hidden"));
    const done = repair(env, { dryRun: false, approvedTargets, reach: TRANSPORT_REACH.remote });
    expect(done.applied.map((fix) => fix.target)).toEqual([deadEvidenceOf("alpha")]);
    expect(JSON.stringify(done)).not.toContain("hidden");
    expect(readFileSync(pageOf("hidden"), "utf8")).toBe(reserved);
  });
});

test("a missing operation ends the call before the first check", () => {
  const { parseSignal: _gone, ...rest } = testRulePolicy;
  const policy = rest as unknown as typeof testRulePolicy;
  expect(() => pass(env, { policy })).toThrow(MissingOperationError);
  expect(() => pass(env, { policy })).toThrow(
    "runDoctor requires the policy operation parseSignal from the caller",
  );
});
