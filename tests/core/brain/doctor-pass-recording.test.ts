/**
 * The doctor's passes, recorded before their shared predicates change
 * (OpenSpec change `decouple-store-and-diagnostics`, task 4.1): which pass
 * runs for a full vault, for a switched machine whose vault still holds the
 * archived tree and for a store-only vault; which checks each runs, in what
 * order; and what a throw does: a fail-soft check's throw is swallowed and
 * the checks after it still report, a structural check's throw ends the
 * pass and reaches the caller.
 *
 * The lists are read from the source and held against
 * `tests/fixtures/doctor-passes/recording.json`, the recording the final
 * integration change keeps. The run order is observed, not assumed: every
 * check a pass runs is wrapped for the run to log its name as a finding
 * first, and the wrapping is undone after each test.
 */
import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import type { InstallationChecks } from "../../../src/core/brain/doctor/check.ts";
import { installationChecks } from "../../../src/core/brain/doctor/installation-checks.ts";
import type { DoctorIssue } from "../../../src/core/brain/types.ts";
import { runMigration } from "../store-migration/fixtures/migrate.ts";
import { bindVaultToStore } from "../../../src/core/vault-adapter/vault-binding.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import {
  checkObject,
  doctorPasses,
  passRecording,
  type DoctorPasses,
  type PassCheck,
  type RunnableCheck,
} from "../../helpers/doctor-passes.ts";
import recording from "../../fixtures/doctor-passes/recording.json";
import { makeFleet, type Fleet } from "../store-migration/fixtures/fleet.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../src/core/serving/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

// A migration and several doctor passes, seconds on a loaded machine.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The code of the finding a wrapped check logs before it runs. */
const TRACE_CODE = "doctor-pass-trace";
/** The code of the finding a wrapped check reports after a soft failure. */
const LATER_CODE = "doctor-pass-later-finding";
/** Inside the fleet fixture's activity window (see `doctor-archived-tree.test.ts`). */
const NOW = new Date("2026-11-19T00:00:00Z");

class StructuralProbeError extends Error {
  constructor() {
    super("a structural check failed on purpose");
    this.name = "StructuralProbeError";
  }
}

class SoftProbeError extends Error {
  constructor() {
    super("a fail-soft check failed on purpose");
    this.name = "SoftProbeError";
  }
}

const passes: DoctorPasses = doctorPasses();
const restores: Array<() => void> = [];
let env: StoreEnv | undefined;
let fleet: Fleet | undefined;

afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  env?.cleanup();
  env = undefined;
  fleet?.cleanup();
  fleet = undefined;
  setSystemTime();
});

function traceIssue(name: string): DoctorIssue {
  return { severity: "warning", code: TRACE_CODE, message: name };
}

/** Replace `object.run` for this test; the original comes back after it. */
function patch(object: RunnableCheck, run: RunnableCheck["run"]): void {
  const original = object.run;
  (object as { run: RunnableCheck["run"] }).run = run;
  restores.push(() => {
    (object as { run: RunnableCheck["run"] }).run = original;
  });
}

/** The observable checks of `list` (the one check `doctor.ts` keeps to itself is left out). */
async function observable(
  list: ReadonlyArray<PassCheck>,
): Promise<Array<{ readonly name: string; readonly object: RunnableCheck }>> {
  const out: Array<{ name: string; object: RunnableCheck }> = [];
  for (const check of list) {
    // oxlint-disable-next-line no-await-in-loop -- in list order
    const object = await checkObject(check);
    if (object !== null) out.push({ name: check.name, object });
  }
  return out;
}

/** Wrap every observable check of every pass to log its name before it runs. */
async function traceAll(): Promise<void> {
  const seen = new Set<RunnableCheck>();
  for (const list of [passes.full, passes.archivedTree, passes.storeOnly]) {
    // oxlint-disable-next-line no-await-in-loop -- one list at a time
    for (const { name, object } of await observable(list)) {
      if (seen.has(object)) continue;
      seen.add(object);
      const original = object.run;
      patch(object, (ctx, out) => {
        out.issues.push(traceIssue(name));
        original.call(object, ctx, out);
      });
    }
  }
}

/** The check names a doctor result logged, in run order. */
function traced(result: ReturnType<typeof runDoctor>): string[] {
  return [...result.warnings, ...result.errors]
    .filter((issue) => issue.code === TRACE_CODE)
    .map((issue) => issue.message);
}

async function expectedOrder(list: ReadonlyArray<PassCheck>): Promise<string[]> {
  return (await observable(list)).map((check) => check.name);
}

/** A full vault: its `Brain/` tree, an unswitched machine. */
function fullVault(): [string, { configPath: string }] {
  env = makeStoreEnv("o2b-doctor-pass-full-");
  return [env.vault, { configPath: env.configPath }];
}

/** A store-only vault: no `Brain/` tree, bound to the store. */
function storeOnlyVault(): [string, { configPath: string }] {
  env = makeStoreEnv("o2b-doctor-pass-store-only-", { legacyTree: false });
  bindVaultToStore(env.vault, { configPath: env.configPath });
  return [env.vault, { configPath: env.configPath }];
}

/** A switched machine whose vault still holds the archived tree. */
function archivedTreeVault(): [string, { configPath: string }] {
  setSystemTime(NOW);
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  expect(runMigration(a.vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  return [a.vault, { configPath: defaultConfigPath() }];
}

const MODES = [
  ["a full vault", "full", fullVault],
  ["a switched machine with the archived tree", "archivedTree", archivedTreeVault],
  ["a store-only vault", "storeOnly", storeOnlyVault],
] as const;

describe("the recording", () => {
  test("the source lists every pass as recorded, with each check's failure policy", async () => {
    expect(await passRecording(passes)).toEqual(recording);
  });

  test("every pass opens with its structural checks and runs the fail-soft ones after them", () => {
    for (const list of Object.values(recording)) {
      const firstSoft = list.findIndex((check) => check.failSoft);
      expect(list.slice(firstSoft).filter((check) => !check.failSoft)).toEqual([]);
    }
  });
});

/**
 * Synthetic providers: a pass list built from the recorded checks with one
 * check left out, one repeated, or two neighbours swapped.
 */
function changedLists(
  list: ReadonlyArray<PassCheck>,
): ReadonlyArray<readonly [string, ReadonlyArray<PassCheck>]> {
  const other = list.findIndex((check) => check.name !== list[0]!.name);
  const swapped = [...list];
  [swapped[0], swapped[other]] = [swapped[other]!, swapped[0]!];
  return [
    ["an omitted check", list.slice(1)],
    ["a duplicated check", [...list, list[0]!]],
    ["a reordered check", swapped],
  ];
}

describe("a changed pass is detected", () => {
  test.each(MODES)("in the pass of %s", async (_label, pass) => {
    const original = passes[pass];
    expect(original.length).toBeGreaterThan(1);
    for (const [, changed] of changedLists(original)) {
      // oxlint-disable-next-line no-await-in-loop -- one variant at a time
      const recorded = await passRecording({ ...passes, [pass]: changed });
      expect(recorded[pass]).not.toEqual(recording[pass]);
      expect(recorded).not.toEqual(recording);
    }
  });
});

describe.each(MODES)("%s", (_label, pass, vaultOf) => {
  test("runs exactly its pass, in the recorded order", async () => {
    const [vault, opts] = vaultOf();
    await traceAll();
    expect(
      traced(
        runDoctor(
          vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            env: process.env,
            ...opts,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ),
    ).toEqual(await expectedOrder(passes[pass]));
  });

  test("a fail-soft check that throws is passed over and a later check still reports", async () => {
    const [vault, opts] = vaultOf();
    const checks = await observable(passes[pass]);
    const soft = checks.findIndex(({ object }) => object.failSoft);
    expect(soft).toBeGreaterThanOrEqual(0);
    const later = checks.at(-1)!;
    expect(later.object.failSoft).toBe(true);
    patch(checks[soft]!.object, () => {
      throw new SoftProbeError();
    });
    const original = later.object.run;
    patch(later.object, (ctx, out) => {
      original.call(later.object, ctx, out);
      out.issues.push({ severity: "warning", code: LATER_CODE, message: later.name });
    });
    const result = runDoctor(
      vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        env: process.env,
        ...opts,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(result.warnings.filter((issue) => issue.code === LATER_CODE)).toHaveLength(1);
  });

  test("a structural check that throws ends the pass and reaches the caller", async () => {
    const [vault, opts] = vaultOf();
    const checks = await observable(passes[pass]);
    const structural = checks.find(({ object }) => !object.failSoft);
    if (structural === undefined) {
      // A pass with no structural check has nothing to propagate: every
      // check of it is fail-soft, which the recording holds.
      expect(recording[pass].every((check) => check.failSoft)).toBe(true);
      return;
    }
    patch(structural.object, () => {
      throw new StructuralProbeError();
    });
    expect(() =>
      runDoctor(
        vault,
        {
          searchOperations,
          policy: testRulePolicy,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStamp,
          host: diagnosticHost,
          env: process.env,
          ...opts,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        },
        defaultConfigPath(),
      ),
    ).toThrow(StructuralProbeError);
  });
});

/** The installation and machine checks a pass is assembled with (Hypothesis 15). */
const INSTALLATION_NAMES: ReadonlyArray<keyof InstallationChecks> = [
  "sessionIdentityCheck",
  "lessonsBlockCheck",
  "staleLockProbe",
  "disciplineDoctorCheck",
  "legacyDisciplineJobsCheck",
];

/**
 * A registration supplied by the caller: each installation check of the
 * shipped one, wrapped to log `<tag>:<name>` before it runs.
 */
function taggedRegistration(tag: string): InstallationChecks {
  const shipped = installationChecks();
  const entries = INSTALLATION_NAMES.map((name) => {
    const original = shipped[name] as unknown as RunnableCheck;
    const wrapper: RunnableCheck = {
      failSoft: original.failSoft,
      run(ctx, out) {
        out.issues.push(traceIssue(`${tag}:${name}`));
        original.run(ctx, out);
      },
    };
    return [name, wrapper] as const;
  });
  return Object.freeze(Object.fromEntries(entries)) as unknown as InstallationChecks;
}

/** `order` with each installation check preceded by the log of the registration tagged `tag`. */
function withTags(order: ReadonlyArray<string>, tag: string): string[] {
  return order.flatMap((name) =>
    (INSTALLATION_NAMES as ReadonlyArray<string>).includes(name)
      ? [`${tag}:${name}`, name]
      : [name],
  );
}

describe("the installation and machine checks", () => {
  test("each assembly is a new, frozen registration of the five recorded checks", () => {
    const first = installationChecks();
    const second = installationChecks();
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.keys(first).toSorted()).toEqual([...INSTALLATION_NAMES].toSorted());
    for (const name of INSTALLATION_NAMES) {
      expect(Object.values(recording).some((list) => list.some((c) => c.name === name))).toBe(true);
    }
  });
});

describe.each(MODES)("%s, assembled twice", (_label, pass, vaultOf) => {
  test("each assembly runs its own registration once, at its positions, on its own store", async () => {
    await traceAll();
    const expected = await expectedOrder(passes[pass]);
    expect(
      expected.filter((name) => (INSTALLATION_NAMES as ReadonlyArray<string>).includes(name)),
    ).not.toEqual([]);
    const [vaultA, optsA] = vaultOf();
    let a: string[];
    try {
      a = traced(
        runDoctor(
          vaultA,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            ...optsA,
            installationChecks: taggedRegistration("a"),
          },
          defaultConfigPath(),
        ),
      );
    } finally {
      // The first store goes before the second is made: each fixture
      // restores the process variables it set, in the reverse order.
      env?.cleanup();
      env = undefined;
      fleet?.cleanup();
      fleet = undefined;
    }
    const [vaultB, optsB] = vaultOf();
    expect(vaultB).not.toBe(vaultA);
    const b = traced(
      runDoctor(
        vaultB,
        {
          searchOperations,
          policy: testRulePolicy,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStamp,
          host: diagnosticHost,
          env: process.env,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          ...optsB,
          installationChecks: taggedRegistration("b"),
        },
        defaultConfigPath(),
      ),
    );
    expect(a).toEqual(withTags(expected, "a"));
    expect(b).toEqual(withTags(expected, "b"));
  });
});

/**
 * Every file of the vault and the store below `root`, by its path below
 * `root`, with a digest of its bytes. The device-local state beside them
 * is left out: storage settles it on any ordinary read (the index
 * location, a restored local copy), which is no effect of the pass.
 */
function vaultAndStoreDigest(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const rel = relative(root, path).split("\\").join("/");
    if (!rel.startsWith("vault/") && !rel.startsWith("store/")) continue;
    out[rel] = createHash("sha256").update(readFileSync(path)).digest("hex");
  }
  return out;
}

describe.each(MODES)("%s, read only", (_label, _pass, vaultOf) => {
  test("the pass records no seen state and repairs nothing: no file of the vault or the store changes", () => {
    const [vault, opts] = vaultOf();
    const root = dirname(vault);
    const before = vaultAndStoreDigest(root);
    expect(Object.keys(before).some((path) => path.startsWith("store/"))).toBe(true);
    runDoctor(
      vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        env: process.env,
        ...opts,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(vaultAndStoreDigest(root)).toEqual(before);
  });
});
