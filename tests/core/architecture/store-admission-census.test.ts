/**
 * The store engine admission census. One admission is defined for the
 * whole tree, in the storage-owned factory (`src/core/store/appender.ts`
 * `storeWriteAdmission`), and every source call of the door's writable
 * open passes that factory's verdict.
 *
 * The census reads the TypeScript syntax tree, not text:
 *
 *  - A definition is any property, method, accessor, class field,
 *    function or assignment named `assertWriteAllowed`, whatever its
 *    initializer (a function in any form, a variable, a call, a
 *    shorthand), except a pass-through of an admission's own function
 *    (`assertWriteAllowed: context.assertWriteAllowed`).
 *  - An open is a call of the door's `openStore` however it is reached:
 *    a named or renamed import, or a namespace import of the door
 *    (`engine.openStore(...)`). A reference to `openStore` or to such a
 *    namespace that is not a call (an alias, a destructuring, a value
 *    passed on), a re-export of `openStore` and a dynamic import of the
 *    door cannot be followed, so each counts as an unadmitted open.
 *  - An open is admitted only when its context object spreads
 *    `storeWriteAdmission()`, imported from the storage-owned file, and
 *    nothing follows that spread which could replace the admission: no
 *    later spread of any kind and no later `assertWriteAllowed`.
 *
 * The checks run over any file list, so a second definition or an
 * unadmitted open fails here before it can ship; the synthetic intruders
 * below hold each rule.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const SRC_ROOT = join(REPO_ROOT, "src");

/** The file that holds the one admission. */
const ADMISSION_FILE = "src/core/store/appender.ts";

/** A module specifier of the store engine door, or of the file that defines its open. */
const DOOR_SPECIFIER = /(?:^|\/)store-engine\/(?:index|open)\.ts$/;

/** A module specifier of the file that holds the admission factory. */
const ADMISSION_SPECIFIER = /(?:^|\/)store\/appender\.ts$|^\.\/appender\.ts$/;

interface CensusFile {
  readonly path: string;
  readonly text: string;
}

/** Every `.ts` file under `src/`, as path and text. */
function readSourceTree(): CensusFile[] {
  const files: CensusFile[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith(".ts")) {
        files.push({
          path: relative(REPO_ROOT, abs).split("\\").join("/"),
          text: readFileSync(abs, "utf8"),
        });
      }
    }
  };
  walk(SRC_ROOT);
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return files;
}

const SOURCE_TREE = readSourceTree();

/** The static name of a property-like node, when it has one. */
function staticName(name: ts.PropertyName | ts.MemberName | undefined): string | undefined {
  if (name === undefined) return undefined;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isPrivateIdentifier(name)) {
    return name.text;
  }
  if (ts.isNumericLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression)) {
    return name.expression.text;
  }
  return undefined;
}

/** The name a property of an object literal sets, when it is static. */
function propertyName(node: ts.Node): string | undefined {
  if (
    ts.isPropertyAssignment(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isShorthandPropertyAssignment(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isPropertyDeclaration(node)
  ) {
    return staticName(node.name);
  }
  return undefined;
}

const KEY = "assertWriteAllowed";

/** Whether `node` defines an admission (see the module docblock). */
function definesAdmission(node: ts.Node): boolean {
  if (ts.isFunctionDeclaration(node) && node.name?.text === KEY) return true;
  if (ts.isPropertyAssignment(node) && propertyName(node) === KEY) {
    // A pass-through copies an admission's own function from the context.
    const init = node.initializer;
    return !(ts.isPropertyAccessExpression(init) && init.name.text === KEY);
  }
  if (
    (ts.isMethodDeclaration(node) ||
      ts.isShorthandPropertyAssignment(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node) ||
      ts.isPropertyDeclaration(node)) &&
    propertyName(node) === KEY
  ) {
    return true;
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ((ts.isPropertyAccessExpression(node.left) && node.left.name.text === KEY) ||
      (ts.isElementAccessExpression(node.left) &&
        ts.isStringLiteralLike(node.left.argumentExpression) &&
        node.left.argumentExpression.text === KEY))
  ) {
    return true;
  }
  return false;
}

/** Whether `node` sits inside an import or export declaration. */
function inModuleDeclaration(node: ts.Node): boolean {
  for (let at: ts.Node | undefined = node.parent; at !== undefined; at = at.parent) {
    if (ts.isImportDeclaration(at) || ts.isExportDeclaration(at)) return true;
  }
  return false;
}

/** Whether `node` is the callee of a call. */
function isCallee(node: ts.Node): boolean {
  return (
    node.parent !== undefined && ts.isCallExpression(node.parent) && node.parent.expression === node
  );
}

interface FileCensus {
  readonly defines: boolean;
  readonly unadmitted: boolean;
}

/**
 * The census of each file already read, so the source tree is parsed once
 * for the whole suite rather than once per test.
 */
const FILE_CENSUS = new WeakMap<CensusFile, FileCensus>();

function admissionCensus(files: ReadonlyArray<CensusFile>): {
  definitions: string[];
  unadmitted: string[];
} {
  const definitions: string[] = [];
  const unadmitted: string[] = [];
  for (const file of files) {
    let census = FILE_CENSUS.get(file);
    if (census === undefined) {
      census = fileCensus(file);
      FILE_CENSUS.set(file, census);
    }
    if (census.defines) definitions.push(file.path);
    if (census.unadmitted) unadmitted.push(file.path);
  }
  return { definitions, unadmitted };
}

function fileCensus(file: CensusFile): FileCensus {
  const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true);
  const variables = new Map<string, ts.Expression | undefined>();
  const openNames = new Set<string>();
  const doorNamespaces = new Set<string>();
  const factoryNames = new Set<string>(file.path === ADMISSION_FILE ? ["storeWriteAdmission"] : []);
  let escapes = false;
  let defines = false;
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      variables.set(node.name.text, node.initializer);
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      const bindings = node.importClause?.namedBindings;
      if (DOOR_SPECIFIER.test(spec) && bindings !== undefined) {
        if (ts.isNamespaceImport(bindings)) doorNamespaces.add(bindings.name.text);
        else {
          for (const element of bindings.elements) {
            const imported = element.propertyName?.text ?? element.name.text;
            if (imported === "openStore") openNames.add(element.name.text);
          }
        }
      }
      if (ADMISSION_SPECIFIER.test(spec) && bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const imported = element.propertyName?.text ?? element.name.text;
          if (imported === "storeWriteAdmission") factoryNames.add(element.name.text);
        }
      }
    }
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      DOOR_SPECIFIER.test(node.moduleSpecifier.text) &&
      (node.exportClause === undefined ||
        (ts.isNamedExports(node.exportClause) &&
          node.exportClause.elements.some(
            (e) => (e.propertyName?.text ?? e.name.text) === "openStore",
          )) ||
        ts.isNamespaceExport(node.exportClause))
    ) {
      escapes = true;
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      DOOR_SPECIFIER.test(node.arguments[0].text)
    ) {
      escapes = true;
    }
    if (definesAdmission(node)) defines = true;
    node.forEachChild(collect);
  };
  collect(source);

  const admitted = (arg: ts.Node | undefined): boolean => {
    let object: ts.ObjectLiteralExpression | undefined;
    if (arg !== undefined && ts.isObjectLiteralExpression(arg)) object = arg;
    else if (arg !== undefined && ts.isIdentifier(arg)) {
      const init = variables.get(arg.text);
      if (init !== undefined && ts.isObjectLiteralExpression(init)) object = init;
    }
    if (object === undefined) return false;
    let spreadAt = -1;
    object.properties.forEach((property, index) => {
      if (
        ts.isSpreadAssignment(property) &&
        ts.isCallExpression(property.expression) &&
        ts.isIdentifier(property.expression.expression) &&
        factoryNames.has(property.expression.expression.text)
      ) {
        spreadAt = index;
      }
    });
    if (spreadAt < 0) return false;
    return !object.properties
      .slice(spreadAt + 1)
      .some((property) => ts.isSpreadAssignment(property) || propertyName(property) === KEY);
  };

  let unadmittedHere = escapes;
  const scanOpens = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && !inModuleDeclaration(node)) {
      if (openNames.has(node.text)) {
        // A bare reference that is not a call (an alias, a value passed on).
        if (!isCallee(node)) unadmittedHere = true;
        else if (!admitted((node.parent as ts.CallExpression).arguments[0])) unadmittedHere = true;
      } else if (doorNamespaces.has(node.text)) {
        const parent = node.parent;
        if (
          parent !== undefined &&
          ts.isPropertyAccessExpression(parent) &&
          parent.expression === node
        ) {
          if (parent.name.text === "openStore") {
            if (!isCallee(parent)) unadmittedHere = true;
            else if (!admitted((parent.parent as ts.CallExpression).arguments[0])) {
              unadmittedHere = true;
            }
          }
        } else {
          // The namespace itself handed on or destructured, or indexed.
          unadmittedHere = true;
        }
      }
    }
    node.forEachChild(scanOpens);
  };
  scanOpens(source);
  return { defines, unadmitted: unadmittedHere };
}

const OPEN_IMPORT = 'import { openStore } from "../../core/store-engine/index.ts";\n';
const FACTORY_IMPORT = "import { storeWriteAdmission } from '../store/appender.ts';\n";

function intruder(name: string, text: string): CensusFile {
  return { path: `src/core/brain/synthetic-${name}.ts`, text };
}

/**
 * The census of the source tree, taken once while the file loads: one parse
 * of every file under `src/` outlasts a single test's timeout on a loaded
 * runner.
 */
const TREE_CENSUS = admissionCensus(SOURCE_TREE);

describe("the store engine admission census", () => {
  test("exactly one admission is defined, in the storage-owned factory", () => {
    expect(TREE_CENSUS.definitions).toEqual([ADMISSION_FILE]);
  });

  test("every door open under src passes the factory admission", () => {
    expect(TREE_CENSUS.unadmitted).toEqual([]);
  });

  test("a second definition anywhere is reported", () => {
    const file = intruder(
      "admission",
      "export const mine = { assertWriteAllowed() { return true; } };\n",
    );
    expect(admissionCensus([...SOURCE_TREE, file]).definitions).toContain(file.path);
  });

  test("a door open without the factory admission is reported wherever it stands", () => {
    const file = intruder(
      "open",
      `${OPEN_IMPORT}openStore({ root: '/s', assertWriteAllowed: () => true });\n`,
    );
    expect(admissionCensus([file]).unadmitted).toEqual([file.path]);
    const ok = intruder(
      "open-ok",
      `${OPEN_IMPORT}${FACTORY_IMPORT}openStore({ root: '/s', ...storeWriteAdmission() });\n`,
    );
    expect(admissionCensus([ok]).unadmitted).toEqual([]);
  });

  test("an expression-bodied arrow definition is reported, braced body or not", () => {
    const file = intruder(
      "admission-arrow",
      "export const mine = { assertWriteAllowed: () => true };\n",
    );
    expect(admissionCensus([file]).definitions).toEqual([file.path]);
  });

  test("an admission overriding the spread is reported, with the spread present", () => {
    const file = intruder(
      "open-override",
      `${OPEN_IMPORT}${FACTORY_IMPORT}` +
        "openStore({ root: '/s', ...storeWriteAdmission(), assertWriteAllowed: () => true });\n",
    );
    const census = admissionCensus([file]);
    expect(census.unadmitted).toEqual([file.path]);
    expect(census.definitions).toEqual([file.path]);
    // An override in a named context object is the same open.
    const named = intruder(
      "open-named",
      `${OPEN_IMPORT}${FACTORY_IMPORT}` +
        "const context = { root: '/s', ...storeWriteAdmission(), assertWriteAllowed: () => true };\n" +
        "openStore(context);\n",
    );
    expect(admissionCensus([named]).unadmitted).toEqual([named.path]);
  });

  test("a spread after the factory spread is reported, and so is the permissive object it carries", () => {
    // The admission hides in a later spread of an object whose function
    // is a declaration, not a function-valued property.
    const file = intruder(
      "open-later-spread",
      `${OPEN_IMPORT}${FACTORY_IMPORT}` +
        "function allowAll(): true { return true; }\n" +
        "const permissive = { assertWriteAllowed: allowAll };\n" +
        "openStore({ root: '/s', ...storeWriteAdmission(), ...permissive });\n",
    );
    const census = admissionCensus([file]);
    expect(census.unadmitted).toEqual([file.path]);
    expect(census.definitions).toEqual([file.path]);
  });

  test("an admission property with any initializer is a definition; a pass-through is not", () => {
    for (const [name, text] of [
      [
        "shorthand",
        "function assertWriteAllowed(): true { return true; }\nexport const a = { assertWriteAllowed };\n",
      ],
      [
        "variable",
        "const allow = () => true as const;\nexport const a = { assertWriteAllowed: allow };\n",
      ],
      [
        "call",
        "declare function make(): () => true;\nexport const a = { assertWriteAllowed: make() };\n",
      ],
      ["string-key", "export const a = { 'assertWriteAllowed': () => true };\n"],
      ["computed-key", "export const a = { ['assertWriteAllowed']: () => true };\n"],
      ["getter", "export const a = { get assertWriteAllowed() { return () => true; } };\n"],
      ["class-field", "export class A { assertWriteAllowed = () => true; }\n"],
      [
        "assignment",
        "export const a: Record<string, unknown> = {};\na.assertWriteAllowed = () => true;\n",
      ],
    ] as const) {
      const file = intruder(`definition-${name}`, text);
      expect({ name, definitions: admissionCensus([file]).definitions }).toEqual({
        name,
        definitions: [file.path],
      });
    }
    const passThrough = intruder(
      "pass-through",
      "export function copy(context: { assertWriteAllowed: () => true }) {\n" +
        "  return { admission: { assertWriteAllowed: context.assertWriteAllowed } };\n}\n",
    );
    expect(admissionCensus([passThrough]).definitions).toEqual([]);
  });

  test("a namespace import of the door is followed to its open", () => {
    const file = intruder(
      "open-namespace",
      'import * as engine from "../../core/store-engine/index.ts";\n' +
        "engine.openStore({ root: '/s' });\n",
    );
    expect(admissionCensus([file]).unadmitted).toEqual([file.path]);
    const ok = intruder(
      "open-namespace-ok",
      'import * as engine from "../../core/store-engine/index.ts";\n' +
        FACTORY_IMPORT +
        "engine.openStore({ root: '/s', ...storeWriteAdmission() });\n",
    );
    expect(admissionCensus([ok]).unadmitted).toEqual([]);
  });

  test("a renamed import, an alias and a handed-on namespace are reported", () => {
    for (const [name, text] of [
      [
        "renamed",
        'import { openStore as open } from "../../core/store-engine/index.ts";\n' +
          "open({ root: '/s' });\n",
      ],
      ["alias", `${OPEN_IMPORT}const open = openStore;\nopen({ root: '/s' });\n`],
      [
        "destructured",
        'import * as engine from "../../core/store-engine/index.ts";\n' +
          "const { openStore: open } = engine;\nopen({ root: '/s' });\n",
      ],
      [
        "indexed",
        'import * as engine from "../../core/store-engine/index.ts";\n' +
          "engine['openStore']({ root: '/s' });\n",
      ],
      ["re-export", 'export { openStore } from "../../core/store-engine/index.ts";\n'],
      [
        "dynamic",
        "export async function f() {\n" +
          '  const engine = await import("../../core/store-engine/index.ts");\n' +
          "  return engine;\n}\n",
      ],
    ] as const) {
      const file = intruder(`open-${name}`, text);
      expect({ name, unadmitted: admissionCensus([file]).unadmitted }).toEqual({
        name,
        unadmitted: [file.path],
      });
    }
  });

  test("a spread of a look-alike factory that is not the storage-owned one is not an admission", () => {
    const file = intruder(
      "open-lookalike",
      `${OPEN_IMPORT}` +
        "function storeWriteAdmission() { return {}; }\n" +
        "openStore({ root: '/s', ...storeWriteAdmission() });\n",
    );
    expect(admissionCensus([file]).unadmitted).toEqual([file.path]);
  });
});
