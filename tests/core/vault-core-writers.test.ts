/**
 * No writer creates, changes, moves or removes a file in the fixed core of a
 * vault (its folders of version control and keys), named directly or reached
 * through a link, and the lawful neighbours of those folders stay writable.
 *
 * Every refusal test compares the whole key folder before and after.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";

import { openDoctor } from "../../src/core/brain/doctor/index.ts";
import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import { openPortability } from "../../src/core/brain/portability/index.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv, restrictToOwner } from "../../src/core/runtime/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { vaultFolder } from "../../src/cli/argparse.ts";
import { configuredVaultKey, readDeviceId, resolveDeviceId } from "../../src/core/config.ts";
import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { recordLineageObservation } from "../../src/core/audit/lineage/ledger.ts";
import { appendLogEvent } from "../../src/core/brain/log.ts";
import { archivePage } from "../../src/core/brain/recompile.ts";
import { appendDecisionChangeReceipt } from "../../src/core/commitments/decisions/receipts.ts";
import { writeExactState } from "../../src/core/commitments/exact-state.ts";
import { setIntention } from "../../src/core/commitments/intentions.ts";
import { applyRecurrenceEvidence } from "../../src/core/commitments/recurrence.ts";
import { setPinned } from "../../src/core/delivery/pin.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import {
  BRAIN_LOG_EVENT_KIND,
  NOTE_LIFECYCLE_ACTION,
  RECOVERABILITY_BLOCKER,
  resolveViewTargetFrom,
} from "../../src/core/paths/index.ts";
import { appendAuditRecord } from "../../src/core/reliability/audit.ts";
import { planAuthoredAtBackfill } from "../../src/core/repairs/authored-at-backfill.ts";
import { planPrivacyMarkerRestamp } from "../../src/core/repairs/privacy-marker-restamp.ts";
import { deleteBySource, removeDerivedPage } from "../../src/core/sources/source-cleanup.ts";
import { machineStatePath } from "../../src/core/state/machine-state.ts";
import { assertOutsideCore } from "../../src/core/path-safety.ts";
import { moveLanePage, removeLanePage, writeLaneText } from "../../src/core/store/lane-pages.ts";
import { stampBaseTemplates } from "../../src/core/vault-adapter/index.ts";
import {
  NOTE_LIFECYCLE_EFFECTS,
  SNAPSHOT_GATE,
  SOURCE_CLEANUP_EFFECTS,
} from "../helpers/destructive-effects.ts";
import { diagnosticHost } from "../helpers/diagnostic-host.ts";
import { doctorRulePolicy } from "../helpers/doctor-policy.ts";
import { attestationIndexStamp } from "../helpers/host-inputs.ts";
import { applyPending, rejectPending, stagePendingSignal } from "../helpers/pending-signals.ts";
import { LIFECYCLE_HOST } from "../helpers/lifecycle-host.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { testRulePolicy, testViewGuard } from "../helpers/rule-policy.ts";
import { searchOperations } from "../helpers/search-ports.ts";
import { applyUpgrade, planUpgrade } from "../helpers/upgrade.ts";

const { applyRepair } = await openDoctor().repair();
const { collectWidePermissions } = await openDoctor().remediation();
const { ORPHAN_REPAIR_CONFIRM_PHRASE, runOrphanRepair } = await openLinkGraph().orphanRepair();
const { REPAIR_CONFIRM_PHRASE, runRepairLane } = await openLinkGraph().repairLane();
const { noteLifecycle } = await openNotes().lifecycle();
const { setMergedInto } = await openNotes().pageIds();
const { importVaultGraph } = await openPortability().graph();
const { recordDeadEnd } = await openClaims().deadEnds();
const { appendClaimEvent } = await openClaims().ledger();
const { bootstrapBrain } = await openInstall().brain();
const { setExpiration } = await openRules().expiry();
const { correct, retireSignal, supersede, temporalReplace, tombstone } =
  await openRules().lifecycle();
const { moveToRetired, writePreference, writePreferenceTxn } = await openRules().preferences();
const { writeSignal } = await openRules().signals();
const { noteRefreshOperations } = await openSearch().freshness();
const { lintConsolidate } = await openUpkeep().consolidate();

const CORRECTION_HOST = {
  ...LIFECYCLE_HOST,
  claimGraphStorePages: () => [],
  resolveDeviceId,
};
const NOW = new Date("2026-06-01T00:00:00Z");
const REFUSED = "lies in a version control or key folder";

let root: string;
let vault: string;
let configPath: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-core-writers-"));
  vault = join(root, "vault");
  mkdirSync(vault);
  configPath = join(root, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
  put(".ssh/a.md", "# A\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function put(rel: string, text: string, base = vault): void {
  mkdirSync(dirname(join(base, rel)), { recursive: true });
  writeFileSync(join(base, rel), text);
}

const read = (rel: string): string => readFileSync(join(vault, rel), "utf8");
const has = (rel: string): boolean => existsSync(join(vault, rel));

/** A folder link at `from` to the folder `to`, which replaces an empty folder. */
function linkFolder(from: string, to: string): void {
  rmSync(join(vault, from), { recursive: true, force: true });
  mkdirSync(dirname(join(vault, from)), { recursive: true });
  symlinkSync(join(vault, to), join(vault, from), "junction");
}

/** Every file below the folder `rel` with its text. */
function filesOf(rel: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out[relative(join(vault, rel), path)] = readFileSync(path, "utf8");
    }
  };
  walk(join(vault, rel));
  return out;
}

/** Run `act`, which must leave the key folder as it was, and answer what it threw. */
function keysStay(act: () => unknown): Error | null {
  const before = filesOf(".ssh");
  let thrown: Error | null = null;
  try {
    act();
  } catch (err) {
    thrown = err as Error;
  }
  expect(filesOf(".ssh")).toEqual(before);
  return thrown;
}

const rulePorts = () => ({
  policy: testRulePolicy,
  platformDirsEnv: processDirsEnv(),
  readDeviceId,
  configPath,
});

const signal = (slug: string) => ({
  topic: slug,
  signal: "positive" as const,
  agent: "tester",
  principle: `rule ${slug}`,
  created_at: NOW.toISOString(),
  date: "2026-06-01",
  slug,
});

const preference = (slug: string) => ({
  slug,
  topic: slug,
  principle: `rule ${slug}`,
  created_at: "2026-05-01T00:00:00Z",
  unconfirmed_until: "2026-05-15T00:00:00Z",
  status: "confirmed" as const,
  evidenced_by: [],
});

const prefPage = (id: string, extra = ""): string =>
  `---\nkind: brain-preference\nid: ${id}\ntopic: t\nprinciple: p\n_status: confirmed\n` +
  `created_at: 2026-05-01T00:00:00Z\nunconfirmed_until: 2026-05-15T00:00:00Z\ntags: [brain, brain/preference]\n${extra}---\n\nText.\n`;

const sourcePage = (source: string): string =>
  `---\nkind: brain-source\nid: src-x\nsource_path: ${source}\n---\n\nSummary.\n`;

const signalPage = (id: string, ...sources: string[]): string =>
  `---\nkind: brain-signal\nid: ${id}\ntopic: t\nsignal: positive\nagent: tester\nprinciple: p\n` +
  `created_at: 2026-05-01T00:00:00Z\nsource: [${sources.map((s) => `"[[${s}]]"`).join(", ")}]\n---\n\nText.\n`;

const SIGNAL = "Brain/inbox/sig-x.md";
const RULE = "Brain/preferences/pref-x.md";

/** A signal taken from the note `Notes/m.md`, and a rule that rests on it alone. */
function seedRuleWithSignal(): void {
  put(SIGNAL, signalPage("sig-x", "Notes/m.md"));
  put(RULE, prefPage("pref-x", '_evidenced_by: ["[[sig-x]]"]\n'));
}

/** A folder in the place of the signal, which no removal of a file takes away. */
function blockSignal(): void {
  rmSync(join(vault, SIGNAL));
  mkdirSync(join(vault, SIGNAL));
}

/** The snapshot gate, with `act` between the recovery point and the removal. */
const gateAfter =
  (act: () => void): typeof SNAPSHOT_GATE =>
  (root_, reason, run, options) =>
    SNAPSHOT_GATE(
      root_,
      reason,
      (snapshot) => {
        act();
        return run(snapshot);
      },
      options,
    );

describe("forget-source", () => {
  const forget = (source: string) =>
    deleteBySource(vault, source, SOURCE_CLEANUP_EFFECTS, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      confirm: true,
      includeOriginals: true,
      now: NOW,
    });

  test("an original in a key or version control folder stays and is named", () => {
    put(".ssh/id_key", "not a note\n");
    put("sub/.git/a.md", "# G\n");
    put("Notes/x.md", "# X\n");
    linkFolder("k", ".ssh");
    linkFolder("chain", "k");
    for (const source of [
      ".ssh/a.md",
      "./.ssh/a.md",
      "Notes/../.ssh/a.md",
      ".ssh/id_key",
      "k/a.md",
      "chain/a.md",
      "sub/.git/a.md",
    ]) {
      let plan: ReturnType<typeof forget> | undefined;
      expect(keysStay(() => (plan = forget(source)))).toBeNull();
      expect(plan!.originals).toEqual([]);
      expect(plan!.deleted).toEqual([]);
      expect(plan!.keptOriginals).toHaveLength(1);
      expect(plan!.keptOriginals![0]!.reason).toContain(REFUSED);
    }
    expect(read("sub/.git/a.md")).toBe("# G\n");
  });

  test("what the brain derived from such an original is removed", () => {
    put("Brain/sources/a.md", sourcePage(".ssh/a.md"));
    let plan: ReturnType<typeof forget> | undefined;
    expect(keysStay(() => (plan = forget(".ssh/a.md")))).toBeNull();
    expect(plan!.deleted).toEqual(["Brain/sources/a.md"]);
    expect(plan!.failed).toEqual([]);
    expect(has("Brain/sources/a.md")).toBe(false);
  });

  test("a plain original is removed, beside its derived pages, and named nowhere as kept", () => {
    for (const source of ["Notes/.ssh.md", "ssh/a.md", ".github/a.md", "docker/.sshx/a.md"]) {
      put(source, "# N\n");
      const plan = forget(source);
      expect(plan.deleted).toEqual([source]);
      expect("keptOriginals" in plan).toBe(false);
    }
  });

  test("a derived page behind a link into a key folder is not entered", () => {
    put("Notes/m.md", "# M\n");
    put(".ssh/src.md", sourcePage("Notes/m.md"));
    linkFolder("Brain/keys", ".ssh");
    let plan: ReturnType<typeof forget> | undefined;
    expect(keysStay(() => (plan = forget("Notes/m.md")))).toBeNull();
    expect(plan!.derived).toEqual([]);
    expect(plan!.deleted).toEqual(["Notes/m.md"]);
  });

  test("a signal of an inbox that is a link to another folder is removed", () => {
    put("Notes/m.md", "# M\n");
    linkFolder("Brain/inbox", "Brain/shared");
    put("Brain/shared/sig-x.md", signalPage("sig-x", "Notes/m.md"));
    const plan = forget("Notes/m.md");
    expect(plan.failed).toEqual([]);
    expect(plan.deleted.toSorted()).toEqual(["Brain/inbox/sig-x.md", "Notes/m.md"]);
    expect(has("Brain/shared/sig-x.md")).toBe(false);
  });

  test("a page that a linked inbox brings in without being a signal is named and stays", () => {
    put("Notes/m.md", "# M\n");
    put("Notes/other.md", "See [[Notes/m.md]].\n");
    put("Brain/guide.md", "See [[Notes/m.md]].\n");
    for (const to of ["Brain", "Notes"]) {
      linkFolder("Brain/inbox", to);
      const plan = forget("Notes/m.md");
      expect(plan.derived).toEqual([]);
      expect(plan.mentions.map((page) => page.path)).toContain("Brain/guide.md");
      expect(has("Brain/guide.md")).toBe(true);
      expect(has("Notes/other.md")).toBe(true);
      put("Notes/m.md", "# M\n");
    }
  });

  test("two links to one folder name each page once, a page with a plain path by it", () => {
    put("Notes/m.md", "# M\n");
    put("shared/src.md", sourcePage("Notes/m.md"));
    put("Brain/sources/plain.md", sourcePage("Notes/m.md"));
    linkFolder("Brain/a-link", "shared");
    linkFolder("Brain/b-link", "shared");
    linkFolder("Brain/c-link", "Brain/sources");
    const plan = forget("Notes/m.md");
    expect(plan.failed).toEqual([]);
    expect(plan.deleted.toSorted()).toEqual([
      "Brain/a-link/src.md",
      "Brain/sources/plain.md",
      "Notes/m.md",
    ]);
  });

  test("a rule stays beside its signal that could not be removed, and is named", () => {
    put("Notes/m.md", "# M\n");
    seedRuleWithSignal();
    const plan = deleteBySource(
      vault,
      "Notes/m.md",
      { ...SOURCE_CLEANUP_EFFECTS, snapshotGate: gateAfter(blockSignal) },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), confirm: true, now: NOW },
    );
    expect(plan.derived.map((entry) => entry.path)).toEqual([SIGNAL, RULE]);
    expect(plan.deleted).toEqual([]);
    expect(plan.failed.map((entry) => entry.path)).toEqual([SIGNAL, RULE]);
    expect(plan.failed[1]!.message).toBe(`it rests on ${SIGNAL}, which was not removed`);
    expect(has(RULE)).toBe(true);
  });

  test("a rule stays with a signal of the inbox that only a link brings in under the same id", () => {
    put("Notes/other.md", "# O\n");
    const links: ReadonlyArray<readonly [real: string, link: string, to: string]> = [
      ["Brain/shared/copy.md", "Brain/inbox/copy.md", "Brain/shared/copy.md"],
      ["Brain/shared/team/copy.md", "Brain/inbox/team", "Brain/shared/team"],
      ["shared/copy.md", "Brain/inbox/copy.md", "shared/copy.md"],
      [".git/n/copy.md", "Brain/inbox/copy.md", ".git/n/copy.md"],
    ];
    for (const [real, link, to] of links) {
      put("Notes/m.md", "# M\n");
      seedRuleWithSignal();
      const page = signalPage("sig-x", "Notes/other.md");
      put(real, page);
      symlinkSync(join(vault, to), join(vault, link), to.endsWith(".md") ? "file" : "junction");
      const plan = forget("Notes/m.md");
      expect([link, plan.deleted.toSorted()]).toEqual([link, [SIGNAL, "Notes/m.md"].toSorted()]);
      expect(plan.mentions.map((entry) => entry.path)).toContain(RULE);
      expect(has(RULE)).toBe(true);
      expect(read(real)).toBe(page);
      rmSync(join(vault, link));
      rmSync(join(vault, real));
    }
  });

  test("a link of the inbox to the signal that goes does not hold the rule", () => {
    put("Notes/m.md", "# M\n");
    seedRuleWithSignal();
    mkdirSync(join(vault, "Brain", "inbox", "later"), { recursive: true });
    symlinkSync(join(vault, SIGNAL), join(vault, "Brain", "inbox", "later", "copy.md"));
    expect(forget("Notes/m.md").deleted.toSorted()).toEqual(
      [SIGNAL, RULE, "Notes/m.md"].toSorted(),
    );
  });

  test("a page that is itself a link to a file elsewhere is named and stays", () => {
    put("Notes/m.md", "# M\n");
    put("shared/x.md", sourcePage("Notes/m.md"));
    mkdirSync(join(vault, "Brain", "sources"), { recursive: true });
    symlinkSync(join(vault, "shared", "x.md"), join(vault, "Brain", "sources", "x.md"));
    const plan = forget("Notes/m.md");
    expect(plan.mentions.map((entry) => entry.path)).toEqual(["Brain/sources/x.md"]);
    expect(plan.deleted).toEqual(["Notes/m.md"]);
    expect(has("Brain/sources/x.md")).toBe(true);
    expect(has("shared/x.md")).toBe(true);
  });

  test("a derived page of a linked folder outside the brain counts as not covered", () => {
    const run = () =>
      deleteBySource(vault, "Notes/m.md", SOURCE_CLEANUP_EFFECTS, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        confirm: true,
        now: NOW,
      });
    for (const [to, blockers] of [
      ["shared", [RECOVERABILITY_BLOCKER.outsideBrainRoot]],
      ["Brain/shared", []],
    ] as const) {
      put(`${to}/src.md`, sourcePage("Notes/m.md"));
      linkFolder("Brain/sources", to);
      const plan = run();
      expect(plan.deleted).toEqual(["Brain/sources/src.md"]);
      expect(plan.recoverability.blockers).toEqual([...blockers]);
    }
  });
});

describe("note delete with its derived pages", () => {
  const remove = (effects = NOTE_LIFECYCLE_EFFECTS) =>
    noteLifecycle(
      vault,
      {
        policy: testRulePolicy,
        configPath,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        refresh: noteRefreshOperations(searchOperations),
        refreshSpawn: async () => {},
        action: NOTE_LIFECYCLE_ACTION.delete,
        path: "Notes/m.md",
        deleteLinked: true,
        apply: true,
        confirm: true,
        now: NOW,
      },
      effects,
    );

  test("a rule stays beside its signal that could not be removed, and is named", async () => {
    put("Notes/m.md", "# M\n");
    seedRuleWithSignal();
    const removed = remove({ ...NOTE_LIFECYCLE_EFFECTS, snapshotGate: gateAfter(blockSignal) });
    await expect(removed).rejects.toThrow(`2 page(s) derived from it stayed: ${SIGNAL}: `);
    await expect(removed).rejects.toThrow(`${RULE}: it rests on ${SIGNAL}`);
    expect(has("Notes/m.md")).toBe(false);
    expect(has(RULE)).toBe(true);
  });

  test("a page behind a link into a key folder stays", async () => {
    put("Notes/m.md", "# M\n");
    put(".ssh/src.md", sourcePage("Notes/m.md"));
    linkFolder("Brain/keys", ".ssh");
    const before = filesOf(".ssh");
    const result = await remove();
    expect(filesOf(".ssh")).toEqual(before);
    expect(result.cascade!.deletionSet).toEqual(["Notes/m.md"]);
    expect(has("Notes/m.md")).toBe(false);
  });

  test("a rule stays where the note is only mentioned by its signal, which stays", async () => {
    put("Notes/m.md", "# M\n");
    put("Brain/inbox/sig-x.md", signalPage("sig-x").replace("Text.", "See [[Notes/m]]."));
    put("Brain/preferences/pref-x.md", prefPage("pref-x", '_evidenced_by: ["[[sig-x]]"]\n'));
    const result = await remove();
    expect(result.cascade!.deletionSet).toEqual(["Notes/m.md"]);
    expect(has("Brain/inbox/sig-x.md")).toBe(true);
    expect(has("Brain/preferences/pref-x.md")).toBe(true);
  });

  test("two links to one folder end in one removal", async () => {
    put("Notes/m.md", "# M\n");
    put("shared/src.md", sourcePage("Notes/m.md"));
    linkFolder("Brain/a-link", "shared");
    linkFolder("Brain/b-link", "shared");
    const result = await remove();
    expect(result.cascade!.deletionSet).toEqual(["Notes/m.md", "Brain/a-link/src.md"]);
    expect(has("shared/src.md")).toBe(false);
  });

  test("a page a link brings in from outside the vault is reported and stays", async () => {
    put("Notes/m.md", "# M\n");
    put("outside/src.md", sourcePage("Notes/m.md"), root);
    symlinkSync(join(root, "outside"), join(vault, "Brain", "out"), "junction");
    const result = await remove();
    expect(result.cascade!.deletionSet).toEqual(["Notes/m.md"]);
    expect(result.cascade!.reportedFiles).toEqual(["Brain/out/src.md"]);
    expect(existsSync(join(root, "outside", "src.md"))).toBe(true);
  });
});

describe("a note that is moved", () => {
  const move = (path: string, to: string) =>
    noteLifecycle(
      vault,
      {
        policy: testRulePolicy,
        configPath,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        refresh: noteRefreshOperations(searchOperations),
        refreshSpawn: async () => {},
        action: NOTE_LIFECYCLE_ACTION.move,
        path,
        to,
        apply: true,
        confirm: true,
      },
      NOTE_LIFECYCLE_EFFECTS,
    );

  beforeEach(() => {
    put("Notes/n.md", "# N\n");
    symlinkSync(join("..", "Notes", "n.md"), join(vault, ".ssh", "out.md"));
    linkFolder("keys", ".ssh");
  });

  test("stays where its destination is a link in a key folder that leads back to it", async () => {
    await expect(move("Notes/n.md", "keys/out.md")).rejects.toThrow(REFUSED);
    expect(lstatSync(join(vault, ".ssh", "out.md")).isSymbolicLink()).toBe(true);
    expect(read("Notes/n.md")).toBe("# N\n");
  });

  test("stays where its entry is a link in a key folder", async () => {
    await expect(move("keys/out.md", "Notes/moved.md")).rejects.toThrow(REFUSED);
    expect(readdirSync(join(vault, ".ssh")).toSorted()).toEqual(["a.md", "out.md"]);
    expect(has("Notes/moved.md")).toBe(false);
  });
});

describe("passes over pages", () => {
  test("repair-lane skips a source in a key folder", () => {
    put("Notes/b.md", "# B\n");
    linkFolder("Ideas", ".ssh");
    const run = () =>
      runRepairLane(
        vault,
        [".ssh/a.md", "Ideas/a.md"].map((source) => ({
          source,
          target: "Notes/b.md",
          strength: "explicit_reference",
          confidence: 0.9,
          reason: "test",
        })),
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath,
          apply: true,
          confirm: REPAIR_CONFIRM_PHRASE,
        },
      );
    let report: ReturnType<typeof run> | undefined;
    expect(keysStay(() => (report = run()))).toBeNull();
    expect(report!.decisions.map((d) => d.action)).toEqual([
      "skip-unsafe-path",
      "skip-unsafe-path",
    ]);
  });

  test("lint --consolidate skips a version control folder and a link into a key folder", () => {
    put("Brain/preferences/pref-canon.md", prefPage("pref-canon"));
    put("Brain/preferences/pref-dup.md", prefPage("pref-dup", "merged_into: pref-canon\n"));
    put("Brain/notes/.git/g.md", "see [[pref-dup]]\n");
    put("Brain/notes/plain.md", "see [[pref-dup]]\n");
    put(".ssh/g.md", "see [[pref-dup]]\n");
    linkFolder("Brain/keys", ".ssh");
    const run = () => lintConsolidate(vault, { policy: testRulePolicy, apply: true });
    expect(keysStay(run)).toBeNull();
    expect(read("Brain/notes/.git/g.md")).toBe("see [[pref-dup]]\n");
    expect(read("Brain/notes/plain.md")).toBe("see [[pref-canon]]\n");
  });

  test("lint --consolidate demotes no preference behind a link into a key folder", () => {
    put(
      ".ssh/pref-old.md",
      prefPage("pref-old", "_lifecycle: stable\n").replace("2026-05-01", "2020-05-01"),
    );
    linkFolder("Brain/preferences", ".ssh");
    expect(
      keysStay(() => lintConsolidate(vault, { policy: testRulePolicy, apply: true, now: NOW })),
    ).toBeNull();
  });

  test("the privacy restamp and the authored-at backfill name such a page as skipped", () => {
    put(".ssh/private.md", "---\ntitle: P\nprivate: true\n---\n\nText.\n");
    linkFolder("Brain/reports", ".ssh");
    expect(
      keysStay(() => planPrivacyMarkerRestamp(vault, { apply: true, configPath } as never)),
    ).toBeNull();

    put(
      ".ssh/sig-2026-06-01-s.md",
      "---\nkind: brain-signal\nid: sig-2026-06-01-s\nsource_type: session\n" +
        "recorded_at: 2026-06-01T00:00:00Z\n---\n\nText.\n",
    );
    linkFolder("Brain/inbox", ".ssh");
    let report: ReturnType<typeof planAuthoredAtBackfill> | undefined;
    expect(
      keysStay(() => (report = planAuthoredAtBackfill(vault, { apply: true } as never))),
    ).toBeNull();
    expect(report!.updated).toBe(0);
    expect(report!.skipped[0]!.reason).toContain(REFUSED);
  });

  test("an upgrade names a preference it leaves behind such a link", () => {
    const corrupted = prefPage("pref-c").replace(
      "principle: p",
      "principle: Use tabs.</principle> and more",
    );
    put(".ssh/pref-c.md", corrupted);
    linkFolder("Brain/preferences", ".ssh");
    const plan = planUpgrade(vault);
    const page = plan.files.find((file) => file.path === "Brain/preferences/pref-c.md");
    expect(page?.status).toBe("noop");
    expect(page?.notRepaired).toContain(REFUSED);
  });

  test("orphan-repair skips a signal behind such a link", () => {
    const written = writeSignal(
      vault,
      { ...signal("s"), source_type: "session", session_ref: "session:gone#turn-1" } as never,
      rulePorts(),
    );
    put(`.ssh/${basename(written.path)}`, readFileSync(written.path, "utf8"));
    linkFolder("Brain/inbox", ".ssh");
    let report: ReturnType<typeof runOrphanRepair> | undefined;
    const thrown = keysStay(() => {
      report = runOrphanRepair(vault, {
        policy: testRulePolicy,
        nowMs: NOW.getTime() + 86_400_000,
        apply: true,
        confirm: ORPHAN_REPAIR_CONFIRM_PHRASE,
      });
    });
    expect(thrown).toBeNull();
    expect(report!.decisions.map((d) => d.action)).toEqual(["skip-unsafe"]);
  });

  test("doctor --repair leaves a dream run record behind such a link", () => {
    put(
      ".ssh/dream-runs/run-a.jsonl",
      `${JSON.stringify({ phase: "started", at: "2026-05-01T00:00:00.000Z", run_id: "run-a" })}\n`,
    );
    mkdirSync(join(vault, "Brain", "log"), { recursive: true });
    linkFolder("Brain/log/dream-runs", ".ssh/dream-runs");
    let outcome: ReturnType<typeof applyRepair> | undefined;
    const thrown = keysStay(() => {
      outcome = applyRepair(vault, {
        searchOperations,
        policy: doctorRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        protectToOwner: restrictToOwner,
        env: process.env,
        configPath,
        dryRun: false,
      });
    });
    expect(thrown).toBeNull();
    expect(outcome!.applied).toEqual([]);
  });

  test.skipIf(IS_WINDOWS)("the permission scan passes over a version control folder", () => {
    put("Brain/notes/.git/HEAD", "ref\n");
    put("Brain/notes/plain.md", "text\n");
    for (const rel of ["Brain/notes/.git/HEAD", "Brain/notes/plain.md"]) {
      chmodSync(join(vault, rel), 0o644);
    }
    const found = collectWidePermissions(vault).map((finding) => finding.path);
    expect(found).toContain("Brain/notes/plain.md");
    expect(found.filter((path) => path.includes(".git"))).toEqual([]);
  });

  test("an import of a graph goes on past a folder that cannot be made", () => {
    symlinkSync(join(vault, ".ssh", "newdir"), join(vault, "dd"), "junction");
    const nodes = [
      { path: "dd/q.md", title: "Q" },
      { path: "Notes/valid.md", title: "Valid" },
    ];
    let result: ReturnType<typeof importVaultGraph> | undefined;
    const thrown = keysStay(() => {
      result = importVaultGraph(vault, { nodes } as never, {
        platformDirsEnv: processDirsEnv(),
        configPath,
        policy: testRulePolicy as never,
      });
    });
    expect(thrown).toBeNull();
    expect(result!.rejected).toEqual(["dd/q.md"]);
    expect(result!.created).toEqual(["Notes/valid.md"]);
  });
});

describe("a memory record named by the caller", () => {
  test.skipIf(IS_WINDOWS)("is refused by its path and by its id", () => {
    put(".ssh/pref-la.md", prefPage("pref-la"));
    symlinkSync(
      join(vault, ".ssh", "pref-la.md"),
      join(vault, "Brain", "preferences", "pref-la.md"),
    );
    put("Brain/preferences/pref-new.md", prefPage("pref-new"));
    const by = { policy: testRulePolicy, vault, host: LIFECYCLE_HOST, configPath, now: NOW };
    for (const ref of ["pref-la", "[[pref-la]]", "Brain/preferences/pref-la.md"]) {
      const at = "2026-06-01T00:00:00Z";
      const acts: ReadonlyArray<() => unknown> = [
        () => tombstone({ ...by, path: ref, reason: "old" }),
        () => supersede({ ...by, predecessor: ref, successor: "pref-new" }),
        () => correct({ ...by, host: CORRECTION_HOST, target: ref, value: "new text" }),
        () => temporalReplace({ ...by, predecessor: ref, successor: "pref-new", at }),
        () => temporalReplace({ ...by, predecessor: "pref-new", successor: ref, at }),
      ];
      for (const act of acts) expect(keysStay(act)?.message).toContain(REFUSED);
    }
    const expire = () =>
      setExpiration(vault, "pref-la", "2027-01-01", { policy: testRulePolicy, configPath });
    expect(keysStay(expire)?.message).toContain(REFUSED);
  });

  test("is changed behind a linked folder elsewhere in the vault", () => {
    put("shared/pref-la.md", prefPage("pref-la"));
    linkFolder("Brain/preferences", "shared");
    tombstone({
      policy: testRulePolicy,
      vault,
      host: LIFECYCLE_HOST,
      configPath,
      path: "pref-la",
      reason: "old",
    });
    expect(read("shared/pref-la.md")).toContain("tombstone");
  });
});

/** Each writer of the brain's own pages and records, by the folder it writes in. */
const WRITERS: ReadonlyArray<readonly [string, string, () => unknown]> = [
  [
    "a dead end",
    "Brain/dead-ends",
    () =>
      recordDeadEnd(
        vault,
        { approach: "one", reason: "two", agent: "tester", now: NOW } as never,
        SNAPSHOT_GATE,
      ),
  ],
  ["a signal", "Brain/inbox", () => writeSignal(vault, signal("s"), rulePorts())],
  [
    "a preference",
    "Brain/preferences",
    () => writePreference(vault, preference("p"), { ...rulePorts(), overwrite: true }),
  ],
  [
    "a preference under its lock",
    "Brain/preferences",
    () => writePreferenceTxn(vault, preference("p"), [], { ...rulePorts(), overwrite: true }),
  ],
  [
    "a claim",
    "Brain/truth",
    () =>
      appendClaimEvent(
        vault,
        {
          ts: "2026-06-01T00:00:00Z",
          agent: "tester",
          entity: "e",
          aspect: "a",
          value: "v",
          source: "Notes/n.md",
        } as never,
        { resolveDeviceId: () => "dev-a", configPath } as never,
      ),
  ],
  [
    "a log event",
    "Brain/log",
    () =>
      appendLogEvent(vault, {
        timestamp: "2026-06-01T00:00:00Z",
        eventType: BRAIN_LOG_EVENT_KIND.note,
        body: { text: "x" },
      }),
  ],
  [
    "an audit row",
    "Brain/log",
    () =>
      appendAuditRecord(
        join(vault, "Brain", "log", "hygiene"),
        { timestamp: "2026-06-01T00:00:00Z", actor: "t", action: "a", target: "x" } as never,
        vault,
      ),
  ],
  [
    "a lane text",
    "Brain/sources",
    () => writeLaneText(vault, join(vault, "Brain", "sources", "x.md"), "# X\n"),
  ],
  [
    "the removal of a lane page",
    "Brain/sources",
    () => removeLanePage(vault, join(vault, "Brain", "sources", "a.md"), SNAPSHOT_GATE),
  ],
  [
    "the archive of a page",
    "Brain/sources",
    () => archivePage(vault, join(vault, "Brain", "sources", "a.md"), NOW, SNAPSHOT_GATE),
  ],
  [
    "a continuity record",
    "Brain/log",
    () =>
      appendContinuityRecord(vault, {
        kind: "session_turn",
        createdAt: "2026-06-01T00:00:00Z",
        payload: { session_id: "s", turn_id: "t-1", role: "user", text: "x" },
      } as never),
  ],
  [
    "a recurrence event",
    "Brain/log",
    () =>
      applyRecurrenceEvidence(vault, {
        contentHash: "h",
        scope: "s",
        sourceId: "i",
        action: "a",
      } as never),
  ],
  [
    "a decision receipt",
    "Brain/truth",
    () =>
      appendDecisionChangeReceipt(vault, {
        subject: "s",
        before: "a",
        after: "b",
        actor: "tester",
        reasonCode: "dream-refresh",
        ts: "2026-06-01T00:00:00Z",
      }),
  ],
  ["an exact state", "Brain/state", () => writeExactState(vault, "aspect", "value")],
  [
    "an intention",
    "Brain/intentions",
    () => setIntention(vault, { scope: "s", text: "x", agent: "tester", now: NOW }),
  ],
  [
    "a pin",
    "Brain/preferences",
    () =>
      setPinned(vault, "pref-dup", true, { policy: testRulePolicy, configPath, agent: "tester" }),
  ],
  ["a merge pointer", "Brain/preferences", () => setMergedInto(vault, "pref-dup", "pref-canon")],
  [
    "a file of this machine's own state",
    "Brain/.state",
    () => {
      const path = machineStatePath(vault, "Brain", ".state", "x.json");
      mkdirSync(dirname(path), { recursive: true });
      atomicWriteFileSync(path, "{}");
    },
  ],
];

describe("writers of the brain's own pages", () => {
  test.each(WRITERS)("%s is refused behind a link into a key folder", (_name, folder, act) => {
    put(".ssh/pref-dup.md", prefPage("pref-dup"));
    linkFolder(folder, ".ssh");
    expect(keysStay(act)?.message).toContain(REFUSED);
  });

  test.each(WRITERS)("%s is written behind a link elsewhere in the vault", (_name, folder, act) => {
    put("shared/a.md", "# A\n");
    put("shared/pref-dup.md", prefPage("pref-dup"));
    linkFolder(folder, "shared");
    const before = filesOf("shared");
    act();
    expect(filesOf("shared")).not.toEqual(before);
  });

  test("an observation of a session is dropped and named, not thrown", () => {
    const seen = { sessionId: "s", at: "2026-06-01T00:00:00Z", event: "start" };
    linkFolder("Brain/.state", ".ssh");
    let status = "";
    const observe = () => {
      ({ status } = recordLineageObservation(vault, seen, { configPath }));
    };
    expect(keysStay(observe)).toBeNull();
    expect(status).toBe("dropped");
    linkFolder("Brain/.state", "shared-state");
    mkdirSync(join(vault, "shared-state"));
    observe();
    expect(status).toBe("appended");
  });

  test("the view definitions are not stamped there", () => {
    linkFolder("Brain/bases", ".ssh");
    let created: ReadonlyArray<string> = ["unset"];
    const stamp = () => {
      ({ created } = stampBaseTemplates(vault, { force: true, storeOnly: false }));
    };
    expect(keysStay(stamp)).toBeNull();
    expect(created).toEqual([]);
  });

  test("a move into a key folder leaves the page where it was", () => {
    linkFolder("Brain/retired", ".ssh");
    put("Brain/sources/x.md", "# X\n");
    const signalPage = writeSignal(vault, signal("s"), rulePorts());
    const prefWritten = writePreference(vault, preference("p"), rulePorts());

    const moves: ReadonlyArray<readonly [string, () => unknown]> = [
      [
        join(vault, "Brain/sources/x.md"),
        () =>
          moveLanePage(
            vault,
            join(vault, "Brain/sources/x.md"),
            join(vault, "Brain/retired/x.md"),
            SNAPSHOT_GATE,
          ),
      ],
      [
        signalPage.path,
        () => retireSignal(vault, signalPage.id, { ...rulePorts(), reason: "old", now: NOW }),
      ],
      [
        prefWritten.path,
        () =>
          moveToRetired(vault, prefWritten.path, "user-rejected", {
            ...rulePorts(),
            now: NOW,
            retired_by: "tester",
            user_rejected_reason: "old",
          } as never),
      ],
    ];
    for (const [page, act] of moves) {
      expect(keysStay(act)?.message).toContain(REFUSED);
      expect(existsSync(page)).toBe(true);
    }
  });

  test("a move with a new text takes no recovery point where it is refused", () => {
    linkFolder("Brain/retired", ".ssh");
    put("Brain/sources/x.md", "# X\n");
    let asked = 0;
    const gate: typeof SNAPSHOT_GATE = (...args) => {
      asked += 1;
      return SNAPSHOT_GATE(...args);
    };
    const from = join(vault, "Brain", "sources", "x.md");
    const to = join(vault, "Brain", "retired", "x.md");
    const move = () => moveLanePage(vault, from, to, gate, { frontmatter: {}, body: "# Y\n" });
    expect(keysStay(move)?.message).toContain(REFUSED);
    expect(asked).toBe(0);
    expect(read("Brain/sources/x.md")).toBe("# X\n");
  });

  test("a staged signal is neither applied nor rejected into a key folder", () => {
    const staged = stagePendingSignal(vault, signal("s"), processDirsEnv(), testRulePolicy);
    linkFolder("Brain/inbox/processed", ".ssh");
    linkFolder("Brain/retired", ".ssh");
    const reject = () =>
      rejectPending(vault, staged.id, "old", SNAPSHOT_GATE, { policy: testRulePolicy, now: NOW });
    expect(keysStay(reject)?.message).toContain(REFUSED);
    linkFolder("Brain/inbox", ".ssh");
    const apply = () =>
      applyPending(vault, staged.id, SNAPSHOT_GATE, {
        policy: testRulePolicy,
        viewGuard: testViewGuard(),
      });
    expect(keysStay(apply)?.message).toContain(REFUSED);
    expect(existsSync(staged.path)).toBe(true);
  });

  test("a staged signal behind a link into a key folder stays there", () => {
    const staged = stagePendingSignal(vault, signal("s"), processDirsEnv(), testRulePolicy);
    const folder = relative(vault, dirname(staged.path));
    put(`.ssh/${basename(staged.path)}`, readFileSync(staged.path, "utf8"));
    linkFolder(folder, ".ssh");
    const apply = () =>
      applyPending(vault, staged.id, SNAPSHOT_GATE, {
        policy: testRulePolicy,
        viewGuard: testViewGuard(),
      });
    expect(keysStay(apply)?.message).toContain(REFUSED);
  });

  test("a step up after a link in the target of a link is taken where the link leads", () => {
    mkdirSync(join(vault, ".ssh", "sub"));
    symlinkSync(join(vault, ".ssh", "sub"), join(vault, "hop"), "junction");
    mkdirSync(join(vault, "Brain", "sources"), { recursive: true });
    symlinkSync("../../hop/../new.md", join(vault, "Brain", "sources", "x.md"));
    const page = join(vault, "Brain", "sources", "x.md");
    expect(() => assertOutsideCore(vault, page)).toThrow(REFUSED);
  });

  test("an entry of a key folder is refused where it is a link that leads out of it", () => {
    put("Notes/n.md", "# N\n");
    symlinkSync(join(vault, "Notes", "n.md"), join(vault, ".ssh", "out.md"));
    linkFolder("Brain/sources", ".ssh");
    const entry = join(vault, "Brain", "sources", "out.md");
    expect(keysStay(() => removeLanePage(vault, entry, SNAPSHOT_GATE))?.message).toContain(REFUSED);
  });

  test("an entry of a key folder is refused where its link cannot be followed", () => {
    put("Notes/plain.txt", "text\n");
    symlinkSync(join("..", "Notes", "plain.txt", "below"), join(vault, ".ssh", "broken.md"));
    linkFolder("Brain/sources", ".ssh");
    const entry = join(vault, "Brain", "sources", "broken.md");
    expect(() => assertOutsideCore(vault, entry)).toThrow(REFUSED);
  });

  test("a page that a removal leaves is named, not counted as gone", () => {
    put("x.md", "# X\n", root);
    mkdirSync(join(vault, "Brain", "sources"), { recursive: true });
    symlinkSync(join(root, "x.md"), join(vault, "Brain", "sources", "x.md"));
    expect(() => removeDerivedPage(vault, "Brain/sources/x.md", SNAPSHOT_GATE)).toThrow(
      "Brain/sources/x.md was not removed",
    );
    expect(removeDerivedPage(vault, "Brain/sources/gone.md", SNAPSHOT_GATE)).toBe(false);
  });

  test("a place that cannot be resolved is refused by name", () => {
    symlinkSync(join(vault, "Brain", "loop-b"), join(vault, "Brain", "loop-a"), "junction");
    symlinkSync(join(vault, "Brain", "loop-a"), join(vault, "Brain", "loop-b"), "junction");
    expect(() => writeLaneText(vault, join(vault, "Brain", "loop-a", "x.md"), "# X\n")).toThrow(
      "Brain/loop-a/x.md cannot be resolved on disk (ELOOP)",
    );
  });
});

describe("the folder of the human view", () => {
  const target = (dir: string, store = join(root, "store")) =>
    resolveViewTargetFrom(
      {
        platform: process.platform,
        home: root,
        env: {},
        config: { view_target: dir },
        configPath,
      },
      store,
      vault,
    );

  test("is refused in a key folder of the vault, by name and through a link", () => {
    linkFolder("o2b-memory", ".ssh");
    symlinkSync(join(vault, ".ssh", "later"), join(vault, "pending"), "junction");
    for (const rel of [".docker/view", ".GIT/view", "sub/.ssh./view", "o2b-memory", "pending"]) {
      expect(() => target(join(vault, rel))).toThrow("version control or key folder");
    }
  });

  test("is refused in a store that the vault holds, for the sake of the store", () => {
    const store = join(vault, ".open-second-brain-store");
    expect(() => target(join(store, "view"), store)).toThrow("the store holds records only");
  });

  test("is taken below a vault in such a folder that is spelled in another case", () => {
    const view = "/Users/a/.ssh/V/View";
    const found = resolveViewTargetFrom(
      { platform: "darwin", home: "/Users/a", env: {}, config: { view_target: view }, configPath },
      "/Users/A/store",
      "/Users/A/.ssh/V",
    );
    expect(found?.dir).toBe(view);
  });

  test("is taken elsewhere in the vault, outside it, and in a vault below such a folder", () => {
    for (const rel of ["docker/view", ".sshx", "o2b-memory"]) {
      expect(target(join(vault, rel))?.dir).toBe(join(vault, rel));
    }
    expect(target(join(root, ".docker", "view"))?.dir).toBe(join(root, ".docker", "view"));
  });
});

describe("the setup of a vault", () => {
  test("is refused where the folder of the brain is a link into the fixed core", () => {
    mkdirSync(join(vault, ".git"));
    rmSync(join(vault, "Brain"), { recursive: true });
    symlinkSync(join(vault, ".git"), join(vault, "Brain"), "junction");
    expect(() => bootstrapBrain(vault, { configPath })).toThrow(REFUSED);
    expect(filesOf(".git")).toEqual({});
    expect(readdirSync(join(vault, ".git"))).toEqual([]);
  });

  test("reads an identity that a link keeps in a key folder, and goes on", () => {
    const marker = join(vault, "Brain", "vault-id.json");
    const identity = readFileSync(marker, "utf8");
    put(".ssh/vault-id.json", identity);
    rmSync(marker);
    symlinkSync(join(vault, ".ssh", "vault-id.json"), marker);
    rmSync(join(vault, "Brain", "_BRAIN.md"));
    expect(keysStay(() => bootstrapBrain(vault, { configPath }))).toBeNull();
    expect(has("Brain/_BRAIN.md")).toBe(true);
    rmSync(join(vault, ".ssh", "vault-id.json"));
    expect(keysStay(() => bootstrapBrain(vault, { configPath }))?.message).toContain(REFUSED);
  });

  test("makes no folder behind a link into a key folder, and goes on", () => {
    rmSync(join(vault, "Brain", "dead-ends"), { recursive: true, force: true });
    linkFolder("Brain/inbox", ".ssh");
    rmSync(join(vault, "Brain", "_BRAIN.md"));
    const said = spyOn(process.stderr, "write").mockImplementation(() => true);
    let lines: string[];
    try {
      expect(keysStay(() => bootstrapBrain(vault, { configPath }))).toBeNull();
      lines = said.mock.calls.map(([text]) => String(text));
    } finally {
      said.mockRestore();
    }
    const unmade = lines.filter((line) => line.startsWith("warning: brain init did not make"));
    expect(unmade.length).toBeGreaterThan(0);
    for (const line of unmade) expect(line).toMatch(new RegExp(`Brain/inbox.*${REFUSED}`, "u"));
    expect(readdirSync(join(vault, ".ssh"))).toEqual(["a.md"]);
    expect(has("Brain/_BRAIN.md")).toBe(true);
  });

  test("an upgrade writes no manual through a link into a key folder below the brain", () => {
    put("Brain/.ssh/manual.md", "old\n");
    rmSync(join(vault, "Brain", "_BRAIN.md"));
    symlinkSync(join(".ssh", "manual.md"), join(vault, "Brain", "_BRAIN.md"));
    const plan = planUpgrade(vault);
    expect(plan.files.find((file) => file.path === "Brain/_BRAIN.md")?.status).toBe("update");
    applyUpgrade(vault, { plan, configPath });
    expect(read("Brain/.ssh/manual.md")).toBe("old\n");
    expect(read("Brain/_BRAIN.md")).not.toBe("old\n");
  });
});

describe("vaults the guard does not concern", () => {
  test("a vault below a folder named like a key folder is written", () => {
    const inner = join(root, ".docker", "vault");
    mkdirSync(inner, { recursive: true });
    const innerConfig = join(root, "inner.yaml");
    atomicWriteFileSync(innerConfig, `vault: ${inner}\n`);
    bootstrapBrain(inner, { configPath: innerConfig });
    const written = writeSignal(inner, signal("s"), rulePorts());
    expect(existsSync(written.path)).toBe(true);
    writeLaneText(inner, join(inner, "Brain", "sources", "x.md"), "# X\n");
    expect(existsSync(join(inner, "Brain", "sources", "x.md"))).toBe(true);
  });

  test("a vault given through a link or relative is written, and its core is not", () => {
    const link = join(root, "link");
    symlinkSync(vault, link, "junction");
    linkFolder("Brain/dead-ends", ".ssh");
    const climbing = relative(process.cwd(), vault);
    const relativeConfig = join(root, "relative.yaml");
    atomicWriteFileSync(relativeConfig, `vault: ${climbing}\n`);
    // A relative vault reaches a writer as the flag and the configuration read it.
    // Handed over as it is it still works, but on Windows, where Bun cannot make its folders.
    const asGiven = IS_WINDOWS ? [] : [climbing];
    const full = [vaultFolder(climbing), configuredVaultKey(relativeConfig)!];
    for (const spelled of [link, ...asGiven, ...full]) {
      writeLaneText(spelled, join(spelled, "Brain", "sources", "x.md"), `# ${spelled}\n`);
      expect(read("Brain/sources/x.md")).toBe(`# ${spelled}\n`);
      expect(
        keysStay(() => writeLaneText(spelled, join(spelled, "Brain", "dead-ends", "x.md"), "# X\n"))
          ?.message,
      ).toContain(REFUSED);
    }
  });
});
