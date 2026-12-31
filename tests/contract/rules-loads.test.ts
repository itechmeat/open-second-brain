/**
 * The load shape of the rules door: its static closure is the door and
 * the opener; the opener has no static value import; every import of the
 * opener is a literal relative import of a module file inside a group
 * method, and each group method imports exactly the files pinned for it,
 * so calling `openRules()` resolves no file and a group loads only its
 * own files.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { join, resolve } from "node:path";

import { openRules } from "../../src/core/rules/index.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = "src/core/rules/index.ts";
const OPEN = join(REPO, "src", "core", "rules", "open.ts");

/** The files each group method imports; the same table as the door test's. */
const GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  facts: [
    "./gates/repair-key.ts",
    "./preference-provenance.ts",
    "./signal-archive.ts",
    "./trust/assess-rule-quality.ts",
    "./trust/compute-trust-verdict.ts",
    "./trust/instruction-file-ceiling.ts",
    "./trust/retrieval-receipts.ts",
    "./trust/role.ts",
    "./trust/self-approval-guardrail.ts",
    "./active-budget.ts",
    "./active-budget-pressure.ts",
  ],
  signals: ["./signal.ts", "./signal-state.ts"],
  preferencePages: ["./preference-page-write.ts", "./preference-store.ts"],
  preferences: [
    "./preference.ts",
    "./preference-txn.ts",
    "./preferences-collect.ts",
    "./preference-body.ts",
  ],
  pages: ["./memory-pages.ts"],
  pageRecords: ["./memory-page-records.ts"],
  gates: ["./write-disposition.ts", "./gates/view-guard.ts", "./trust/owner-write-gate.ts"],
  checks: [
    "./gates/recoverability.ts",
    "./gates/durability.ts",
    "./gates/legacy-archive.ts",
    "./commitment.ts",
    "./confidence.ts",
  ],
  vaultMap: ["./gates/role-tokens.ts"],
  documentDeny: ["./write-disposition.ts"],
  evidenceFigures: ["./confidence.ts"],
  editHistory: ["./lifecycle/edit-history.ts"],
  subjects: [
    "./rule-subject.ts",
    "./rule-subject-write.ts",
    "./rule-subject-store.ts",
    "./rule-subject-summary.ts",
    "./rule-subject-place.ts",
    "./rule-classify.ts",
    "./rule-state-place.ts",
  ],
  evidence: [
    "./apply-evidence.ts",
    "./evidence.ts",
    "./evidence-read.ts",
    "./most-applied.ts",
    "./pref-audit.ts",
  ],
  lifecycle: [
    "./merge.ts",
    "./merge-candidates.ts",
    "./lifecycle/correction.ts",
    "./lifecycle/curator.ts",
    "./lifecycle/tombstone.ts",
    "./lifecycle/tombstone-read.ts",
    "./lifecycle/temporal-replace.ts",
    "./lifecycle/memory-target.ts",
    "./lifecycle/edit-history.ts",
    "./retire-siblings.ts",
    "./signal-retire.ts",
  ],
  expiry: ["./expiration.ts", "./expiration-set.ts", "./retention.ts"],
  digests: ["./active.ts", "./compiled-digest-path.ts", "./lessons.ts", "./lessons-promotion.ts"],
  capture: ["./capture-boundary.ts", "./session-mining-ledger.ts", "./session-mining-surveys.ts"],
  extraction: ["./extract-signals.ts", "./dead-letter.ts"],
  standing: [
    "./standing-rules.ts",
    "./standing-rules-write.ts",
    "./scoped-rules.ts",
    "./scoped-rule-key.ts",
  ],
  trust: [
    "./trust/retrieval-gate.ts",
    "./trust/untrusted-provenance.ts",
    "./trust/operator-summary.ts",
    "./trust/compute-verification-delta.ts",
  ],
  mirror: ["./shared-namespace.ts"],
  choice: ["./rule-choice.ts"],
  prefilter: ["./extract-signals-prefilter.ts"],
  restore: ["./restore.ts"],
  retrieval: ["./trust/retrieval-gate.ts", "./trust/retrieval-receipts.ts"],
  recordReads: [
    "./memory-pages.ts",
    "./preference.ts",
    "./signal.ts",
    "./preferences-collect.ts",
    "./lifecycle/tombstone-read.ts",
    "./expiration.ts",
  ],
  pinnedRead: ["./preference.ts"],
  preferenceText: ["./preference-body.ts"],
  personRules: ["./rule-subject.ts"],
  dreamPass: [
    "./active.ts",
    "./confidence.ts",
    "./evidence-read.ts",
    "./evidence.ts",
    "./expiration.ts",
    "./lessons.ts",
    "./memory-pages.ts",
    "./preference-body.ts",
    "./preference-store.ts",
    "./preference-txn.ts",
    "./preference.ts",
    "./retire-siblings.ts",
    "./signal-archive.ts",
    "./signal-state.ts",
    "./trust/self-approval-guardrail.ts",
  ],
  dreamScan: [
    "./lifecycle/tombstone-read.ts",
    "./memory-pages.ts",
    "./preference.ts",
    "./signal.ts",
  ],
  upkeepScan: [
    "./memory-pages.ts",
    "./preference.ts",
    "./merge-candidates.ts",
    "./rule-subject-store.ts",
    "./rule-subject-summary.ts",
    "./trust/retrieval-gate.ts",
  ],
  upkeepRecords: ["./memory-pages.ts", "./preference.ts", "./memory-page-records.ts"],
  upkeepWork: ["./merge.ts", "./preference-page-write.ts", "./preference-store.ts"],
  upkeepRecovery: [
    "./capture-boundary.ts",
    "./dead-letter.ts",
    "./extract-signals.ts",
    "./gates/durability.ts",
  ],
  restoreReads: ["./evidence-read.ts", "./evidence.ts", "./preference-store.ts"],
  diagnosticReads: [
    "./active-budget-pressure.ts",
    "./capture-boundary.ts",
    "./commitment.ts",
    "./compiled-digest-path.ts",
    "./gates/legacy-archive.ts",
    "./lessons-promotion.ts",
    "./memory-page-records.ts",
    "./memory-pages.ts",
    "./preference-store.ts",
    "./preference.ts",
    "./rule-subject-store.ts",
    "./rule-subject-summary.ts",
    "./signal-archive.ts",
    "./signal.ts",
    "./trust/compute-trust-verdict.ts",
    "./trust/compute-verification-delta.ts",
    "./trust/instruction-file-ceiling.ts",
  ],
  diagnosticWork: [
    "./memory-page-records.ts",
    "./memory-pages.ts",
    "./preference-page-write.ts",
    "./preference-store.ts",
    "./preference.ts",
  ],
};

describe("the load shape of the rules door", () => {
  test("the static closure of the door is the door and the opener", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const door = measured.measurement.loads.get(DOOR);
    if (door === undefined) throw new Error("the door is no load point");
    expect(door.files.toSorted()).toEqual([DOOR, "src/core/rules/open.ts"]);
  });

  test("the opener has no static value import", () => {
    expect(openerFacts(OPEN).staticValueImports).toEqual([]);
  });

  test("each group method imports exactly its files, literally, so opening the handle resolves no file", () => {
    const { importsByMethod, methods } = openerFacts(OPEN);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(methods.toSorted()).toEqual([...Object.keys(GROUP_FILES), "groups"].toSorted());
    expect(importsByMethod.has("groups")).toBe(false);
    for (const [method, specifiers] of importsByMethod) {
      expect([method, [...specifiers].toSorted()]).toEqual([
        method,
        [...(GROUP_FILES[method] ?? [])].toSorted(),
      ]);
      for (const specifier of specifiers) {
        expect([specifier, specifier.startsWith("./") && !specifier.includes("..")]).toEqual([
          specifier,
          true,
        ]);
        expect(specifier).not.toBe("./index.ts");
        expect(specifier).not.toBe("./open.ts");
      }
    }
    expect([...importsByMethod.keys()].toSorted()).toEqual(Object.keys(GROUP_FILES).toSorted());
  });

  test("opening the handle returns one loader per group and the joint loader", () => {
    const handle = openRules() as unknown as Record<string, unknown>;
    expect(Object.keys(handle).toSorted()).toEqual(
      [...Object.keys(GROUP_FILES), "groups"].toSorted(),
    );
    for (const loader of Object.values(handle)) expect(typeof loader).toBe("function");
  });
});
