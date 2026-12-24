/**
 * The load shape of the policy door: its static closure holds only the
 * door, the opener, the synchronous safeguard code, the protection target
 * leaf and the declared kernel doors they already use; every group is a
 * literal lazy import; opening a handle or loading a group resolves no
 * store, writer, agent or device; and no group load path returns to an
 * importer of the module.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { openerFacts } from "../helpers/opener-facts.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = "src/core/brain/policy/index.ts";
const OPEN = join(REPO, "src", "core", "brain", "policy", "open.ts");
const GROUPS = [
  "settings",
  "permissions",
  "ledger",
  "freeze",
  "protection",
  "scope",
  "binding",
  "settingReads",
  "settingsImport",
  "checkpoint",
  "dreamSettings",
  "upkeepSettings",
  "diagnosticSettings",
  "diagnosticSignals",
] as const;

const STATIC_POLICY_FILES = [
  "src/core/brain/policy/index.ts",
  "src/core/brain/policy/open.ts",
  "src/core/brain/policy/protect-targets.ts",
  "src/core/brain/policy/safeguard.ts",
];
const KERNEL_ROOTS = ["src/core/fs/", "src/core/paths/", "src/core/text/"];

const mkTemp = tempDirs();

function openFileFacts(): {
  staticValueImports: string[];
  staticTypeImports: string[];
  dynamicImports: string[];
} {
  const source = ts.createSourceFile(OPEN, readFileSync(OPEN, "utf8"), ts.ScriptTarget.Latest);
  const staticValueImports: string[] = [];
  const staticTypeImports: string[] = [];
  const dynamicImports: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const typeOnly = clause !== undefined && clause.isTypeOnly;
      (typeOnly ? staticTypeImports : staticValueImports).push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg === undefined || !ts.isStringLiteral(arg)) {
        dynamicImports.push("<non-literal>");
      } else {
        dynamicImports.push(arg.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { staticValueImports, staticTypeImports, dynamicImports };
}

describe("the load shape of the policy door", () => {
  const measured = measureTree(REPO);
  if ("errors" in measured) throw new Error(measured.errors.join("\n"));
  const { inputs, loads } = measured.measurement;
  const door = loads.get(DOOR);
  if (door === undefined) throw new Error("the door is no load point");

  test("the static door closure holds only the four policy leaves and declared kernel doors", () => {
    const policyFiles = door.files.filter((file) => file.startsWith("src/core/brain/policy/"));
    expect(policyFiles.toSorted()).toEqual([...STATIC_POLICY_FILES].toSorted());
    const outside = door.files.filter((file) => !file.startsWith("src/core/brain/policy/"));
    expect(outside.filter((file) => !KERNEL_ROOTS.some((root) => file.startsWith(root)))).toEqual(
      [],
    );
  });

  test("the opener has no static value import, and every group import is literal and lazy", () => {
    const facts = openFileFacts();
    expect(facts.staticValueImports).toEqual([]);
    expect(facts.dynamicImports.length).toBeGreaterThan(0);
    expect(facts.dynamicImports.filter((spec) => spec === "<non-literal>")).toEqual([]);
    for (const specifier of facts.dynamicImports) {
      expect(specifier.startsWith(".")).toBe(true);
      expect(specifier).not.toBe("./index.ts");
    }
    expect(facts.dynamicImports).toContain("./load.ts");
    expect(facts.dynamicImports).toContain("./settings-write.ts");
    expect(facts.dynamicImports).toContain("./permissions/document-source.ts");
    expect(facts.dynamicImports).toContain("./permissions/ledger.ts");
    expect(facts.dynamicImports).toContain("./freeze.ts");
    expect(facts.dynamicImports).toContain("./protect.ts");
    expect(facts.dynamicImports).toContain("./vault-scope/index.ts");
    expect(facts.dynamicImports).toContain("./write-binding/index.ts");
    // The group files are not loaded statically by the door.
    expect(door.files).not.toContain("src/core/brain/policy/protect.ts");
    expect(door.files).not.toContain("src/core/brain/policy/settings-write.ts");
  });

  test("the read groups load no settings writer, ledger, freeze or protection", () => {
    const { importsByMethod } = openerFacts(OPEN);
    expect(importsByMethod.get("settingReads")).toEqual(["./load.ts", "./settings-source.ts"]);
    expect(importsByMethod.get("settingsImport")).toEqual([
      "./defaults.ts",
      "./settings-keys.ts",
      "./permissions/document.ts",
      "./permissions/legacy-conflict.ts",
      "./permissions/document-source.ts",
    ]);
    expect(importsByMethod.get("checkpoint")).toEqual(["./safeguard.ts"]);
    expect(importsByMethod.get("dreamSettings")).toEqual(["./load.ts", "./blocks/guardrails.ts"]);
    const upkeep = importsByMethod.get("upkeepSettings")!.map((file) => file.slice(2));
    expect(upkeep.toSorted()).toEqual([
      "blocks/health.ts",
      "blocks/storage.ts",
      "key-index.ts",
      "load.ts",
      "safeguard.ts",
      "settings-source.ts",
    ]);
    for (const group of [
      "dreamSettings",
      "upkeepSettings",
      "settingsImport",
      "diagnosticSettings",
    ]) {
      const reached = new Set<string>();
      const queue = importsByMethod
        .get(group)!
        .map((file) => `src/core/brain/policy/${file.slice(2)}`);
      for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
        if (reached.has(file)) continue;
        reached.add(file);
        for (const edge of inputs.graph.edges) {
          if (edge.from === file && !edge.external && edge.kinds.includes("value"))
            queue.push(edge.to);
        }
      }
      for (const name of [
        "settings-write",
        "permissions/ledger",
        "freeze",
        "protect",
        "write-binding/index",
      ]) {
        expect([group, name, reached.has(`src/core/brain/policy/${name}.ts`)]).toEqual([
          group,
          name,
          false,
        ]);
      }
    }
  });

  test("opening a handle and loading every group resolves no store, writer, agent or device", async () => {
    const dir = mkTemp("o2b-policy-loads-open-");
    // Every host input the context can carry counts its calls: opening and
    // loading must call none of them and leave the folder as it was.
    const calls: string[] = [];
    const handle = openPolicy({
      vault: join(dir, "no-vault"),
      configPath: join(dir, "no-config.yaml"),
      deviceProvider: () => {
        calls.push("deviceProvider");
        return "";
      },
      clock: () => {
        calls.push("clock");
        return new Date(0);
      },
      warn: () => {
        calls.push("warn");
      },
    });
    try {
      for (const group of GROUPS) {
        // oxlint-disable-next-line no-await-in-loop -- one group at a time, in order
        const loaded = await handle[group]();
        expect(Object.keys(loaded).length).toBeGreaterThan(0);
      }
    } finally {
      handle.close();
    }
    expect(calls).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  test("no group load path reaches an importer of the door again", () => {
    const moduleImporters = new Set(
      inputs.graph.edges
        .filter(
          (edge) =>
            !edge.external &&
            edge.to.startsWith("src/core/brain/policy/") &&
            !edge.from.startsWith("src/core/brain/policy/"),
        )
        .map((edge) => edge.from),
    );
    const doorImporters = new Set(
      inputs.graph.edges
        .filter(
          (edge) =>
            !edge.external && edge.to === DOOR && !edge.from.startsWith("src/core/brain/policy/"),
        )
        .map((edge) => edge.from),
    );
    expect(door.files.filter((file) => moduleImporters.has(file))).toEqual([]);
    for (const [point, set] of loads) {
      if (!point.startsWith("src/core/brain/policy/") || point === DOOR) continue;
      expect([point, set.files.filter((file) => doorImporters.has(file))]).toEqual([point, []]);
    }
  });
});
