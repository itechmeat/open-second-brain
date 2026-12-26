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
  writeFileSync,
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
import { applyDreamPlan, closedRules } from "../../src/core/dream/dream-apply.ts";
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

  const named = (run: ReturnType<typeof dream>): string[] =>
    run.warnings.filter((w) => w.code === "closed-rule-page").map((w) => w.message);
  const CLOSED = "pref-long-walks.md lies in a version control or key folder";
  const snapshots = (): string[] =>
    existsSync(pages(".snapshots")) ? readdirSync(pages(".snapshots")) : [];

  test("is left out of a pass by name, with its signals, and the other rules are written", () => {
    seedSignals();
    seedSignals("long-walks");
    mkdirSync(join(vault, ".ssh"));
    lead("new.md", "long-walks");
    const preview = dream(vault, { ...options(testDreamOperations), dryRun: true });
    const run = dream(vault, options(testDreamOperations));
    expect(run.new_unconfirmed).toEqual(["pref-short-answers"]);
    expect(run.moved_to_processed.toSorted()).toEqual(
      [1, 2, 3].map((n) => `sig-2026-05-14-short-answers-${n}`),
    );
    expect(readdirSync(pages("inbox")).filter((n) => n.includes("long-walks"))).toHaveLength(3);
    expect(named(run)).toEqual([expect.stringContaining(CLOSED)]);
    expect(preview.new_unconfirmed).toEqual(run.new_unconfirmed);
    expect(preview.moved_to_processed).toEqual(run.moved_to_processed);
    expect(named(preview)).toEqual(named(run));
    expect(readdirSync(join(vault, ".ssh"))).toEqual([]);
  });

  test("is not refreshed, and the other rules are", () => {
    seedSignals();
    seedSignals("long-walks");
    dream(vault, options(testDreamOperations));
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
    const run = dream(vault, options(testDreamOperations, new Date("2026-05-15T20:00:00Z")));
    expect(run.confirmed).toEqual(["pref-short-answers"]);
    expect(readFileSync(pages("preferences/pref-short-answers.md"), "utf8")).toContain(
      "_applied_count: 3",
    );
    expect(named(run)).toEqual([expect.stringContaining(CLOSED)]);
    expect(readFileSync(join(vault, ".ssh", "walks.md"), "utf8")).toBe(before);

    // The page stays closed: nothing to do, and no recovery point is spent.
    const taken = snapshots();
    const next = dream(vault, options(testDreamOperations, new Date("2026-05-15T20:00:00Z")));
    expect(next.changed).toBe(false);
    expect(named(next)).toEqual([expect.stringContaining(CLOSED)]);
    expect(snapshots()).toEqual(taken);
  });

  test("stays when its time is over, and the preview says so", () => {
    seedSignals();
    seedSignals("long-walks");
    dream(vault, options(testDreamOperations));
    mkdirSync(join(vault, ".ssh"));
    renameSync(pages("preferences/pref-long-walks.md"), join(vault, ".ssh", "walks.md"));
    lead("walks.md", "long-walks");
    const preview = dream(vault, { ...options(testDreamOperations, LATER), dryRun: true });
    const run = dream(vault, options(testDreamOperations, LATER));
    expect(run.retired.map(({ id }) => id)).toEqual(["ret-short-answers"]);
    expect(preview.retired.map(({ id }) => id)).toEqual(["ret-short-answers"]);
    for (const pass of [preview, run]) {
      expect(pass.warnings.map((w) => w.code)).not.toContain("retire-failed");
      expect(named(pass)).toEqual([expect.stringContaining(CLOSED)]);
    }
    const taken = snapshots();
    expect(dream(vault, options(testDreamOperations, LATER)).changed).toBe(false);
    expect(snapshots()).toEqual(taken);
  });

  test("a pinned one whose time is over costs no pass of its own", () => {
    seedSignals();
    dream(vault, options(testDreamOperations));
    const page = pages("preferences/pref-short-answers.md");
    writeFileSync(
      page,
      readFileSync(page, "utf8").replace("\npinned: false\n", "\npinned: true\n"),
    );
    mkdirSync(join(vault, ".ssh"));
    renameSync(page, join(vault, ".ssh", "answers.md"));
    expect(readFileSync(join(vault, ".ssh", "answers.md"), "utf8")).toContain("\npinned: true\n");
    lead("answers.md", "short-answers");
    for (let k = 0; k < 2; k += 1) {
      const run = dream(vault, options(testDreamOperations, LATER));
      expect(run.changed).toBe(false);
      expect(named(run)).toHaveLength(1);
    }
    expect(readFileSync(join(vault, ".ssh", "answers.md"), "utf8")).toContain("unconfirmed");
  });

  test("is not replaced: two rules that contradict each other are never both active", () => {
    seedSignals();
    dream(vault, options(testDreamOperations));
    seedSignals("short-answers", "negative", "2026-05-15");
    mkdirSync(join(vault, ".ssh"));
    renameSync(pages("preferences/pref-short-answers.md"), join(vault, ".ssh", "answers.md"));
    lead("answers.md", "short-answers");
    const at = new Date("2026-05-15T20:00:00Z");
    const preview = dream(vault, { ...options(testDreamOperations, at), dryRun: true });
    const run = dream(vault, options(testDreamOperations, at));
    for (const pass of [preview, run]) {
      expect(pass.new_unconfirmed).toEqual([]);
      expect(pass.retired).toEqual([]);
      expect(pass.warnings.map((w) => w.code)).not.toContain("retire-failed");
      expect(named(pass)).toHaveLength(1);
    }
    expect(readdirSync(pages("preferences")).filter((n) => n.endsWith(".md"))).toEqual([
      "pref-short-answers.md",
    ]);
    expect(readdirSync(pages("inbox")).filter((n) => n.startsWith("sig-2026-05-15"))).toHaveLength(
      3,
    );
  });

  test("does not retire the rule it was to replace", () => {
    seedSignals();
    dream(vault, options(testDreamOperations));
    seedSignals("short-answers", "negative", "2026-05-15");
    mkdirSync(join(vault, ".ssh"));
    lead("new.md", "short-answers-rebut");
    const run = dream(vault, options(testDreamOperations, new Date("2026-05-15T20:00:00Z")));
    expect(named(run)).toHaveLength(1);
    expect(run.new_unconfirmed).toEqual([]);
    expect(run.retired).toEqual([]);
    expect(existsSync(pages("preferences/pref-short-answers.md"))).toBe(true);
    expect(readdirSync(pages("inbox")).filter((n) => n.startsWith("sig-2026-05-15"))).toHaveLength(
      3,
    );
  });

  test("a closed rule that was answered is named, so that it is no source of a new one", () => {
    mkdirSync(join(vault, ".ssh"));
    lead("beta.md", "beta");
    const closed = closedRules(testDreamOperations, vault, configPath, () => {});
    const state = emptyPlan();
    const reason = "rebutted";
    state.retires.push({ slug: "beta", principle: "Take long walks", reason });
    const supersedes = "[[pref-beta|Take long walks]]";
    state.newUnconfirmed.push({
      slug: "beta-2",
      topic: "Beta",
      principle: "Take short walks",
      scope: undefined,
      sign: "negative",
      evidencedBy: [],
      visibility: [],
      supersedes,
    });
    expect([...closed.leaveNew(state)]).toEqual(["beta"]);
    expect(state).toEqual(emptyPlan());
  });

  test("closed since the plan was made, it leaves neither a receipt nor a confirmation", () => {
    mkdirSync(join(vault, ".ssh"));
    lead("beta.md", "beta");
    const plan = emptyPlan();
    plan.retires.push({ slug: "beta", principle: "Walk", reason: "stale-no-evidence" });
    const refresh = {
      confirmed: new Set(["beta"]),
      updated: new Map(),
      bandDrops: [
        {
          id: "pref-beta",
          principle: "Walk",
          previous: "high" as const,
          next: "low" as const,
          applied: 1,
          violated: 3,
          previous_value: 0.9,
          next_value: 0.2,
        },
      ],
      outcomeRegressions: [],
    };
    applyDreamPlan({
      configPath,
      ...options(testDreamOperations),
      vault,
      host: testDreamHost(),
      cfg: testDreamOperations.loadBrainConfig(vault, configPath),
      plan,
      refresh,
      window: makeTestDreamWindow(vault, NOW),
      agentName: "agent-1",
      wikilinkToRun: "[[Brain/log/2026-05-14]]",
      healEnrichEnabled: false,
      workrun: null,
    });
    expect({ ...refresh, retires: plan.retires }).toMatchObject({ bandDrops: [], retires: [] });
    expect([...refresh.confirmed]).toEqual([]);
  });

  test("a plan frozen by an earlier release names no slug of a pinned rule, and still resumes", () => {
    const closed = closedRules(testDreamOperations, vault, configPath, () => {});
    const state = emptyPlan();
    const pinned = { preference: "[[pref-a]]", reason: "stale-no-evidence" } as const;
    state.retainPinned.push(pinned);
    expect([...closed.leaveExpired(state)]).toEqual([]);
    expect(state.retainPinned).toEqual([pinned]);
  });
});
