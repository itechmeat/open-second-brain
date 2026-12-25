/**
 * What a dream pass takes from its caller. The composer hands over the
 * bindings of the rules module and the settings, every entry refuses an
 * absent member by its name before it reads or writes anything, and no
 * catch of the pass turns such a refusal into a result.
 */
import { testPlace } from "../helpers/dream-place.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { readDeviceId } from "../../src/core/config.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { openDoctor } from "../../src/core/brain/doctor/index.ts";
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
  type DreamHost,
  type DreamOperations,
} from "../../src/core/dream/dream-types.ts";
import { emptyPlan } from "../../src/core/dream/dream-plan.ts";
import { applyDreamPlan } from "../../src/core/dream/dream-apply.ts";
import {
  loadDreamOperations,
  loadDreamScanOperations,
} from "../../src/core/dream/pass-operations.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { BRAIN_LOG_EVENT_KIND, MissingOperationError } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { dream } from "../helpers/dream.ts";
import { testDreamHost } from "../helpers/dream-host.ts";
import { makeTestDreamWindow } from "../helpers/dream-window.ts";
import { testDreamOperations } from "../helpers/dream-operations.ts";
import { doctorRulePolicy } from "../helpers/doctor-policy.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

const { runDoctor } = await openDoctor().pass();

const { bootstrapBrain } = await openInstall().brain();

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
    place: testPlace(configPath),
    now,
  };
}

/** Three signals on one topic, enough for one new rule. */
function seedSignals(
  topic = "short-answers",
  signal: "positive" | "negative" = "positive",
  date = "2026-05-14",
): void {
  for (const n of [1, 2, 3]) {
    rules.writeSignal(
      vault,
      {
        topic,
        signal,
        agent: `agent-${n}`,
        principle: "Keep answers short.",
        created_at: `${date}T0${n}:00:00Z`,
        date,
        slug: `${topic}-${n}`,
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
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
    [
      "runDreamStep",
      SCAN,
      (o) => runDreamStep(vault, "scan", { operations: o, place: testPlace(configPath) }),
    ],
    [
      "runDoctor",
      SCAN,
      (o) =>
        runDoctor(
          vault,
          { policy: { ...doctorRulePolicy, ...absentOver(o) } } as unknown as Parameters<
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
    expect(() => runDreamStep(vault, "heal-enrich", { place: testPlace(configPath) })).toThrow(
      MissingOperationError,
    );
  });
});

describe("the host record of a live pass", () => {
  const MEMBERS = [
    "passSteps",
    "healEnrichment",
    "boardHost",
    "openReceiptBatch",
    "collectBetweenSteps",
    "repairLaneEntryIds",
    "writeWarning",
  ] as const;

  test.each([...MEMBERS])(
    "a record without %s is refused by that name before a write",
    (member) => {
      seedSignals();
      const host = without(testDreamHost(), member);
      const before = treeSnapshot(root);
      expect(() => dream(vault, options(testDreamOperations), host)).toThrow(MissingOperationError);
      expect(() => dream(vault, options(testDreamOperations), host)).toThrow(member);
      expect(() =>
        stage.applyDreamBundle(vault, "stage-1", { ...options(testDreamOperations), host }),
      ).toThrow(member);
      expect(treeSnapshot(root)).toEqual(before);
    },
  );

  test("the pass collects after its own work and after each step, and a dry run needs no record", () => {
    const seen: string[] = [];
    const step = (name: string): DreamHost["passSteps"][number] => ({
      name,
      run: ({ summary }) => {
        seen.push(name);
        return summary;
      },
    });
    const host = testDreamHost({
      passSteps: [step("first"), step("second")],
      collectBetweenSteps: () => void seen.push("collect"),
    });
    dream(vault, options(testDreamOperations), host);
    expect(seen).toEqual(["collect", "first", "collect", "second", "collect"]);
    expect(() => dream(vault, { ...options(testDreamOperations), dryRun: true })).not.toThrow();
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
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    expect(() => dream(vault, options(replaced("routeSignalState"), LATER))).toThrow(
      MissingOperationError,
    );
    const run = dream(vault, options(testDreamOperations, LATER));
    expect(run.archived_signals).toHaveLength(1);
  });

  test("a confidence receipt and the heal step, while another failure stays unseen or a line", () => {
    const lines: string[] = [];
    const drop = {
      id: "pref-short-answers",
      principle: "Keep answers short.",
      previous: "high" as const,
      next: "low" as const,
      applied: 1,
      violated: 3,
      previous_value: 0.9,
      next_value: 0.2,
    };
    const apply = (own: Partial<DreamHost>) =>
      applyDreamPlan({
        configPath,
        ...options(testDreamOperations),
        vault,
        host: testDreamHost({ writeWarning: (line) => void lines.push(line), ...own }),
        cfg: testDreamOperations.loadBrainConfig(vault, configPath),
        plan: emptyPlan(),
        refresh: {
          confirmed: new Set(),
          updated: new Map(),
          bandDrops: [drop],
          outcomeRegressions: [],
        },
        window: makeTestDreamWindow(vault, NOW),
        agentName: "agent-1",
        wikilinkToRun: "[[Brain/log/2026-05-14]]",
        healEnrichEnabled: true,
        workrun: null,
      });
    const raise = (message: string, missing: boolean) => (): never => {
      throw missing ? new MissingOperationError(message) : new Error(message);
    };
    for (const member of ["openReceiptBatch", "healEnrichment"] as const) {
      expect(() => apply({ [member]: raise(member, true) })).toThrow(MissingOperationError);
      expect(() => apply({ [member]: raise(member, false) })).not.toThrow();
    }
    // The receipt is a mirror and fails unseen; the heal step says so.
    expect(lines).toEqual(["warning: heal enrichment failed: healEnrichment\n"]);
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
    const lines: string[] = [];
    const failed = dream(
      vault,
      options(
        replaced("moveToRetired", () => {
          throw new Error("the folder is read-only");
        }),
        LATER,
      ),
      testDreamHost({ writeWarning: (line) => void lines.push(line) }),
    );
    expect(failed.retired).toEqual([]);
    expect(failed.warnings.map((w) => w.code)).toContain("retire-failed");
    // The line goes where the entry reports, once.
    expect(lines).toEqual([
      "warning: retire stale pref short-answers failed: the folder is read-only\n",
    ]);
    expect(active()).toHaveLength(1);
  });
});

describe("a rule whose page leads into a key folder", () => {
  const pages = (rel: string) => join(vault, "Brain", rel);
  const lead = (to: string, slug: string): void => {
    symlinkSync(join(vault, ".ssh", to), pages(`preferences/pref-${slug}.md`));
  };

  /** One pass, with the lines it reported. */
  function pass(now: Date): { run: ReturnType<typeof dream>; lines: string[] } {
    const lines: string[] = [];
    const host = testDreamHost({ writeWarning: (line) => void lines.push(line) });
    return { run: dream(vault, options(testDreamOperations, now), host), lines };
  }

  test("is left out of a pass by name, with its signals, and the other rules are written", () => {
    seedSignals();
    seedSignals("long-walks");
    mkdirSync(join(vault, ".ssh"));
    lead("new.md", "long-walks");
    const { run, lines } = pass(NOW);
    expect(run.new_unconfirmed).toEqual(["pref-short-answers"]);
    expect(run.moved_to_processed.toSorted()).toEqual(
      [1, 2, 3].map((n) => `sig-2026-05-14-short-answers-${n}`),
    );
    expect(readdirSync(pages("inbox")).filter((n) => n.includes("long-walks"))).toHaveLength(3);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("pref-long-walks.md lies in a version control or key folder");
    expect(readdirSync(join(vault, ".ssh"))).toEqual([]);
  });

  test("is not refreshed, and the other rules are", () => {
    seedSignals();
    seedSignals("long-walks");
    pass(NOW);
    const page = pages("preferences/pref-long-walks.md");
    mkdirSync(join(vault, ".ssh"));
    renameSync(page, join(vault, ".ssh", "walks.md"));
    lead("walks.md", "long-walks");
    const before = readFileSync(join(vault, ".ssh", "walks.md"), "utf8");
    for (const slug of ["short-answers", "long-walks"]) {
      for (const hour of [1, 2, 3]) {
        appendLogEvent(vault, {
          timestamp: `2026-05-15T0${hour}:00:00Z`,
          eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
          body: { preference: `[[pref-${slug}]]`, artifact: `[[n-${hour}]]`, result: "applied" },
        });
      }
    }
    const { run, lines } = pass(new Date("2026-05-15T20:00:00Z"));
    expect(run.confirmed).toEqual(["pref-short-answers"]);
    expect(readFileSync(pages("preferences/pref-short-answers.md"), "utf8")).toContain(
      "_applied_count: 3",
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("pref-long-walks.md lies in a version control or key folder");
    expect(readFileSync(join(vault, ".ssh", "walks.md"), "utf8")).toBe(before);
  });

  test("does not retire the rule it was to replace", () => {
    seedSignals();
    pass(NOW);
    seedSignals("short-answers", "negative", "2026-05-15");
    mkdirSync(join(vault, ".ssh"));
    lead("new.md", "short-answers-rebut");
    const { run, lines } = pass(new Date("2026-05-15T20:00:00Z"));
    expect(lines).toHaveLength(1);
    expect(run.new_unconfirmed).toEqual([]);
    expect(run.retired).toEqual([]);
    expect(existsSync(pages("preferences/pref-short-answers.md"))).toBe(true);
    expect(readdirSync(pages("inbox")).filter((n) => n.startsWith("sig-2026-05-15"))).toHaveLength(
      3,
    );
  });
});
