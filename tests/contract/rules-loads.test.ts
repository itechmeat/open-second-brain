/**
 * The load shape of the rules door: its static closure is the door and
 * the opener; the opener has no static value import; every import of the
 * opener is a literal relative import of a module file inside a group
 * method, and each group method imports exactly the files pinned for it,
 * so calling `openRules()` resolves no file and a group loads only its
 * own files.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { openRules } from "../../src/core/rules/index.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = "src/core/rules/index.ts";
const OPEN = join(REPO, "src", "core", "rules", "open.ts");

/** The files each group method imports; the same table as the door test's. */
const GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  facts: [
    "./gates/repair-key.ts",
    "./gates/view-names.ts",
    "./gates/view-paths.ts",
    "./lifecycle/page-axes.ts",
    "./lifecycle/session-codec.ts",
    "./preference-provenance.ts",
    "./signal-archive.ts",
    "./trust/assess-rule-quality.ts",
    "./trust/compute-trust-verdict.ts",
    "./trust/instruction-file-ceiling.ts",
    "./trust/retrieval-receipts.ts",
    "./trust/role.ts",
    "./trust/rules-block-id.ts",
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
  pages: ["./memory-pages.ts", "./memory-page-records.ts"],
  gates: ["./write-disposition.ts", "./gates/view-guard.ts", "./trust/owner-write-gate.ts"],
  checks: [
    "./gates/recoverability.ts",
    "./gates/durability.ts",
    "./gates/legacy-archive.ts",
    "./gates/role-tokens.ts",
    "./commitment.ts",
    "./confidence.ts",
  ],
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
  prefilter: ["./extract-signals-prefilter.ts"],
};

/** Where an import of the opener sits: the group method that holds it, or none. */
const OUTSIDE_A_METHOD = "<outside a group method>";

interface OpenerFacts {
  readonly staticValueImports: ReadonlyArray<string>;
  readonly importsByMethod: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly methods: ReadonlyArray<string>;
}

function openerFacts(): OpenerFacts {
  const source = ts.createSourceFile(OPEN, readFileSync(OPEN, "utf8"), ts.ScriptTarget.Latest);
  const staticValueImports: string[] = [];
  const importsByMethod = new Map<string, string[]>();
  const methods: string[] = [];
  const visit = (node: ts.Node, method: string): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (node.importClause?.isTypeOnly !== true) {
        staticValueImports.push(node.moduleSpecifier.text);
      }
    }
    let inside = method;
    if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
      inside = node.name.text;
      methods.push(inside);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      const specifier =
        arg !== undefined && ts.isStringLiteral(arg) ? arg.text : "<non-literal import>";
      importsByMethod.set(inside, [...(importsByMethod.get(inside) ?? []), specifier]);
    }
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(source, OUTSIDE_A_METHOD);
  return { staticValueImports, importsByMethod, methods };
}

describe("the load shape of the rules door", () => {
  test("the static closure of the door is the door and the opener", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const door = measured.measurement.loads.get(DOOR);
    if (door === undefined) throw new Error("the door is no load point");
    expect(door.files.toSorted()).toEqual([DOOR, "src/core/rules/open.ts"]);
  });

  test("the opener has no static value import", () => {
    expect(openerFacts().staticValueImports).toEqual([]);
  });

  test("each group method imports exactly its files, literally, so opening the handle resolves no file", () => {
    const { importsByMethod, methods } = openerFacts();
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
