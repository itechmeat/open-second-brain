/**
 * What the OpenClaw entry reaches, through static and dynamic imports. The
 * host scans the bundle built from it for code that starts programs, so the
 * files that import a program starter are listed one by one, and no door of
 * a host module and no serving file is reached: each would bring more.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript-api";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

const REPO = resolve(import.meta.dir, "..", "..");
const ENTRY = "src/openclaw/index.ts";

/** The files that import a program starter; the resolver of secrets reaches the second by a `require`. */
const STARTERS = ["src/core/runtime/owner-acl.ts", "src/core/runtime/process-identity.ts"];

/** The files of the host units the entry reaches. */
const HOST_FILES = [
  "src/core/install/installed-version.ts",
  "src/core/install/launcher-check.ts",
  "src/core/install/launcher-entry-state.ts",
  "src/core/install/launcher-layout.ts",
  "src/core/install/origin.ts",
  "src/core/project-history/partner/codegraph-health.ts",
  "src/core/project-history/partner/codegraph.ts",
  "src/core/project-history/project-manifests.ts",
  "src/core/runtime/connection-context.ts",
  "src/core/runtime/owner-acl.ts",
  "src/core/runtime/platform-dirs.ts",
  "src/core/runtime/process-alive.ts",
  "src/core/runtime/process-identity.ts",
  "src/core/runtime/vault-path-field.ts",
];

const HOST_UNITS = /^src\/core\/(?:install|maintenance|pages|project-history|runtime|serving)\//;
const STARTER = /^(?:node:)?child_process$/;

/** A statement that only names types loads nothing. */
function loadsNothing(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (clause === undefined) return false;
  if (clause.isTypeOnly) return true;
  const named = clause.namedBindings;
  return (
    clause.name === undefined &&
    named !== undefined &&
    ts.isNamedImports(named) &&
    named.elements.length > 0 &&
    named.elements.every((element) => element.isTypeOnly)
  );
}

/** Every module `text` loads: static imports, forwarded exports, literal dynamic imports and requires. */
function loadedBy(text: string): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    let specifier: ts.Node | undefined;
    if (ts.isImportDeclaration(node) && !loadsNothing(node)) specifier = node.moduleSpecifier;
    else if (ts.isExportDeclaration(node) && !node.isTypeOnly) specifier = node.moduleSpecifier;
    else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      specifier = node.arguments[0];
    }
    if (specifier !== undefined && ts.isStringLiteral(specifier)) out.push(specifier.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("file.ts", text, ts.ScriptTarget.Latest));
  return out;
}

/** The files reached from `entry`, each with the modules it loads. */
function reachedFrom(entry: string): Map<string, string[]> {
  const reached = new Map<string, string[]>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (reached.has(file)) continue;
    const loads = loadedBy(readFileSync(join(REPO, file), "utf8"));
    reached.set(file, loads);
    for (const specifier of loads) {
      if (!specifier.startsWith(".")) continue;
      const target = resolve(REPO, dirname(file), specifier);
      if (!existsSync(target)) throw new Error(`${file} loads ${specifier}, which does not exist`);
      queue.push(relative(REPO, target).split("\\").join("/"));
    }
  }
  return reached;
}

describe("what the OpenClaw entry reaches", () => {
  const reached = reachedFrom(ENTRY);
  const loading = (matches: (specifier: string) => boolean): string[] =>
    [...reached].filter(([, loads]) => loads.some(matches)).map(([file]) => file);

  test("the walk follows the doctor and reads every form of import", () => {
    expect(reached.has("src/core/doctor.ts")).toBe(true);
    expect(
      loadedBy(
        'import type { A } from "a"; import { type B } from "b"; import { c } from "c"; ' +
          'export { d } from "d"; export type { E } from "e"; await import("f"); require("g"); import "h";',
      ),
    ).toEqual(["c", "d", "f", "g", "h"]);
  });

  test("exactly the listed files import a program starter, and none the foreign function interface", () => {
    expect(loading((specifier) => STARTER.test(specifier)).toSorted()).toEqual(STARTERS);
    expect(loading((specifier) => specifier === "bun:ffi")).toEqual([]);
  });

  test("one file asks the runtime for that interface by name", () => {
    const asking = [...reached.keys()].filter((file) =>
      readFileSync(join(REPO, file), "utf8").includes("getBuiltinModule"),
    );
    expect(asking).toEqual(["src/core/runtime/process-identity.ts"]);
  });

  // CI has Node; a machine with Bun alone has nothing to ask.
  test.skipIf(process.env["CI"] === undefined && Bun.which("node") === null)(
    "Node has no such interface to give",
    () => {
      const code = 'console.log(String(process.getBuiltinModule?.("bun:ffi")))';
      const node = Bun.spawnSync(["node", "-e", code]);
      expect([node.exitCode, node.stdout.toString().trim()]).toEqual([0, "undefined"]);
    },
    CLI_SPAWN_BUDGET_MS,
  );

  test("of the host units it reaches exactly the listed files, no door and no serving file", () => {
    const host = [...reached.keys()].filter((file) => HOST_UNITS.test(file)).toSorted();
    expect(host).toEqual(HOST_FILES);
    expect(host.filter((file) => /\/(?:index|open)\.ts$/.test(file))).toEqual([]);
  });
});
