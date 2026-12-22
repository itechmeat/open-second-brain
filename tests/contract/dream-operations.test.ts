/**
 * What a dream pass takes from its caller. The composer hands over the
 * bindings of the rules module and the settings, every entry refuses an
 * absent member by its name before it reads or writes anything, and no
 * catch of the pass turns such a refusal into a result.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { runDoctor } from "../../src/core/brain/doctor/run.ts";
import {
  DREAM_SCAN_MEMBERS,
  scanBrain,
  scanInboxForArchive,
  type DreamScanOperations,
} from "../../src/core/dream/dream-scan.ts";
import * as stage from "../../src/core/dream/dream-stage.ts";
import { runDreamStep } from "../../src/core/dream/dream-step.ts";
import {
  DreamHealEnrichmentMissingError,
  DreamHostMissingError,
  type DreamOperations,
} from "../../src/core/dream/dream-types.ts";
import { applyDreamPlan } from "../../src/core/dream/dream-apply.ts";
import {
  loadDreamOperations,
  loadDreamScanOperations,
} from "../../src/core/dream/pass-operations.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { dream } from "../helpers/dream.ts";
import { testDreamOperations } from "../helpers/dream-operations.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

const NOW = new Date("2026-05-14T20:00:00Z");
const LATER = new Date("2026-08-14T20:00:00Z");
const rules = await openRules().groups("dreamPass", "dreamScan", "preferences", "signals");
const SCAN = Object.keys(DREAM_SCAN_MEMBERS);
const PASS = Object.keys(testDreamOperations);

let root: string;
let vault: string;
let configPath: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-dream-operations-"));
  vault = join(root, "vault");
  configPath = join(root, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function without<T extends object>(operations: T, member: string): T {
  const copy = { ...operations } as Record<string, unknown>;
  delete copy[member];
  return copy as T;
}

function options(operations: DreamOperations, now = NOW) {
  return {
    operations,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath,
    now,
  };
}

/** Three signals on one topic, enough for one new rule. */
function seedSignals(): void {
  for (const n of [1, 2, 3]) {
    rules.writeSignal(
      vault,
      {
        topic: "short-answers",
        signal: "positive",
        agent: `agent-${n}`,
        principle: "Keep answers short.",
        created_at: `2026-05-14T0${n}:00:00Z`,
        date: "2026-05-14",
        slug: `short-answers-${n}`,
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv() },
    );
  }
}

describe("the composer", () => {
  test("hands over the bindings the rules module declares", async () => {
    const loaded = (await loadDreamOperations()) as unknown as Record<string, unknown>;
    const groups = await openRules().groups("dreamPass", "dreamScan");
    for (const [name, value] of Object.entries(groups)) expect(loaded[name]).toBe(value);
    expect(await loadDreamScanOperations()).toEqual(await openRules().dreamScan());
  });

  test("hands over settings reads that answer as the settings group does", async () => {
    const loaded = await loadDreamOperations();
    const settings = await openPolicy({ vault, configPath }).dreamSettings();
    const cfg = loaded.loadBrainConfig(vault, configPath);
    expect(cfg).toEqual(settings.loadBrainConfig(vault, configPath));
    expect(loaded.resolveGuardrails(cfg)).toEqual(settings.resolveGuardrails(cfg));
  });
});

describe("an absent member is refused by name before the first read or write", () => {
  const ENTRIES: ReadonlyArray<
    [
      name: string,
      members: ReadonlyArray<string>,
      call: (operations: DreamOperations & DreamScanOperations) => unknown,
    ]
  > = [
    ["dream, live", PASS, (o) => dream(vault, options(o))],
    ["dream, dry", PASS, (o) => dream(vault, { ...options(o), dryRun: true })],
    ["stageDream", PASS, (o) => stage.stageDream(vault, options(o))],
    ["validateDreamBundle", PASS, (o) => stage.validateDreamBundle(vault, "stage-1", options(o))],
    ["applyDreamBundle", PASS, (o) => stage.applyDreamBundle(vault, "stage-1", options(o))],
    ["retriageDreamBundle", PASS, (o) => stage.retriageDreamBundle(vault, "stage-1", options(o))],
    [
      "applyDreamPlan",
      PASS,
      (o) => applyDreamPlan({ operations: o } as Parameters<typeof applyDreamPlan>[0]),
    ],
    ["scanBrain", SCAN, (o) => scanBrain(vault, { operations: o, configPath })],
    ["scanInboxForArchive", SCAN, (o) => scanInboxForArchive(vault, o, configPath)],
    ["runDreamStep", SCAN, (o) => runDreamStep(vault, "scan", { operations: o, configPath })],
    [
      "runDoctor",
      SCAN,
      (o) =>
        runDoctor(
          vault,
          { policy: { ...testRulePolicy, ...absentOver(o) } } as unknown as Parameters<
            typeof runDoctor
          >[1],
          configPath,
        ),
    ],
  ];

  /** The scan members of `operations`, the absent one written as absent. */
  function absentOver(operations: DreamScanOperations): Record<string, unknown> {
    return Object.fromEntries(
      SCAN.map((name) => [name, (operations as unknown as Record<string, unknown>)[name]]),
    );
  }

  test.each(ENTRIES)("%s", (_name, members, call) => {
    seedSignals();
    const before = treeSnapshot(root, { mtime: true });
    for (const member of members) {
      let refused: unknown;
      try {
        call(without(testDreamOperations, member));
      } catch (error) {
        refused = error;
      }
      expect(refused).toBeInstanceOf(MissingOperationError);
      expect((refused as Error).message).toContain(member);
    }
    expect(treeSnapshot(root, { mtime: true })).toEqual(before);
  });

  test("the two refusals of a pass without its host are refusals of the same kind", () => {
    expect(new DreamHostMissingError()).toBeInstanceOf(MissingOperationError);
    expect(new DreamHostMissingError().name).toBe("DreamHostMissingError");
    expect(new DreamHealEnrichmentMissingError()).toBeInstanceOf(MissingOperationError);
    expect(new DreamHealEnrichmentMissingError().name).toBe("DreamHealEnrichmentMissingError");
    expect(() => runDreamStep(vault, "heal-enrich", { configPath })).toThrow(MissingOperationError);
  });
});

describe("a refusal raised inside the pass is never a result of the pass", () => {
  const raise = (): never => {
    throw new MissingOperationError("the reader requires an operation from the caller");
  };
  const replaced = (member: keyof DreamOperations, value: unknown = raise): DreamOperations => ({
    ...testDreamOperations,
    [member]: value,
  });

  test("the readers of signals, rules and retired rules", () => {
    seedSignals();
    expect(() => dream(vault, options(replaced("parseSignalPage")))).toThrow(MissingOperationError);
    const damaged = scanBrain(vault, {
      operations: replaced("parseSignalPage", () => {
        throw new TypeError("damaged");
      }),
      configPath,
    });
    expect(damaged.corrupted).toHaveLength(3);

    dream(vault, options(testDreamOperations));
    expect(() => dream(vault, options(replaced("parsePreferenceMeta")))).toThrow(
      MissingOperationError,
    );
    const unreadable = {
      name: "ret-x.md",
      path: join(vault, "ret-x.md"),
      stored: false,
      read: raise,
    };
    const retired = replaced("storeMemoryPages", (_vault: string, folder: string) =>
      folder === "retired" ? [unreadable] : [],
    );
    expect(() => scanBrain(vault, { operations: retired, configPath })).toThrow(
      MissingOperationError,
    );
  });

  test("the move of a consumed signal", () => {
    seedSignals();
    expect(() => dream(vault, options(replaced("routeSignalState")))).toThrow(
      MissingOperationError,
    );
  });

  test("the archive of a signal that left the window", () => {
    rules.writeSignal(
      vault,
      {
        topic: "seen-once",
        signal: "positive",
        agent: "agent-1",
        principle: "Seen once.",
        created_at: "2026-05-14T01:00:00Z",
        date: "2026-05-14",
        slug: "seen-once",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv() },
    );
    expect(() => dream(vault, options(replaced("routeSignalState"), LATER))).toThrow(
      MissingOperationError,
    );
    const run = dream(vault, options(testDreamOperations, LATER));
    expect(run.archived_signals).toHaveLength(1);
  });

  test("the retirement of a rule, while another failure stays a report", () => {
    seedSignals();
    dream(vault, options(testDreamOperations));
    const active = () =>
      readdirSync(join(vault, "Brain", "preferences")).filter(
        (n) => n.endsWith(".md") && n.startsWith("pref-short-answers"),
      );
    expect(active()).toHaveLength(1);
    expect(() => dream(vault, options(replaced("moveToRetired"), LATER))).toThrow(
      MissingOperationError,
    );
    const quiet = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const failed = dream(
        vault,
        options(
          replaced("moveToRetired", () => {
            throw new Error("the folder is read-only");
          }),
          LATER,
        ),
      );
      expect(failed.retired).toEqual([]);
      expect(failed.warnings.map((w) => w.code)).toContain("retire-failed");
    } finally {
      quiet.mockRestore();
    }
    expect(active()).toHaveLength(1);
  });
});
