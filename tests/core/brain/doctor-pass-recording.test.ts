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
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";

import { runDoctor } from "../../../src/core/brain/doctor.ts";
import type { DoctorIssue } from "../../../src/core/brain/types.ts";
import { runMigration } from "../../../src/core/store-migration/migrate.ts";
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
function archivedTreeVault(): [string, Record<string, never>] {
  setSystemTime(NOW);
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  return [a.vault, {}];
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

describe.each(MODES)("%s", (_label, pass, vaultOf) => {
  test("runs exactly its pass, in the recorded order", async () => {
    const [vault, opts] = vaultOf();
    await traceAll();
    expect(traced(runDoctor(vault, opts))).toEqual(await expectedOrder(passes[pass]));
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
    const result = runDoctor(vault, opts);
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
    expect(() => runDoctor(vault, opts)).toThrow(StructuralProbeError);
  });
});
