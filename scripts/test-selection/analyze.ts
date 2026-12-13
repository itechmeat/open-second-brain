/**
 * What one TypeScript file contributes to test selection.
 *
 * The file's top-level code is split into owners: `<init>` for what runs
 * when the module loads, and one owner per top-level declaration for the
 * code that runs only when something reaches that declaration. Every
 * reference, load, launch and file system operation is attributed to its
 * owner, so a later pass can tell which operations a test can reach.
 */

import ts from "typescript";

import {
  collectImports,
  declarationSpecifier,
  specifierImportedName,
} from "../boundaries/imports.ts";
import { CHILD_PROCESS_SPECIFIERS } from "../boundaries/process-uses.ts";
import {
  alt,
  asRepoPath,
  type Bindings,
  Evaluator,
  FS_MODULES,
  findLocalConst,
  joinValues,
  UNKNOWN,
  type Value,
} from "./values.ts";

export const INIT = "<init>";
/** The owner that stands for every export of a module (a namespace that escapes). */
export const NAMESPACE = "*";

/** The top-level directories whose whole-segment mention is a repository reference. */
export const ROOT_SEGMENTS: ReadonlySet<string> = new Set([
  "src",
  "tests",
  "docs",
  "openspec",
  ".github",
]);

export interface Edge {
  readonly spec: string;
  readonly owner: string;
  /** `static`: runs when the module loads; `dynamic`: runs when its owner runs. */
  readonly when: "static" | "dynamic";
  readonly form: string;
}

export interface OpenLoad {
  readonly owner: string;
  readonly form: string;
  readonly detail: string;
}

export type LaunchForm = "spawn" | "shell" | "fork" | "alias";

export interface Launch {
  readonly owner: string;
  readonly form: LaunchForm;
  /** The command as a list (program first) for `spawn` and `fork`, the command text for `shell`. */
  readonly command: Value;
  readonly cwd: Value | null;
  readonly detail: string;
}

export interface Observation {
  readonly owner: string;
  readonly form: string;
  readonly target: Value;
}

export interface CallRecord {
  readonly owner: string;
  readonly callee: string;
  readonly args: ReadonlyArray<Value>;
}

export type Export = { readonly local: string } | { readonly spec: string; readonly name: string };

export interface FileFacts {
  readonly path: string;
  readonly edges: ReadonlyArray<Edge>;
  readonly openLoads: ReadonlyArray<OpenLoad>;
  readonly decls: ReadonlyArray<string>;
  /** Owner to the top-level names it references (local declarations and import bindings). */
  readonly refs: ReadonlyMap<string, ReadonlySet<string>>;
  /** Owner to namespace members it reads: `local\0member`. */
  readonly members: ReadonlyMap<string, ReadonlySet<string>>;
  readonly imports: ReadonlyMap<string, { readonly spec: string; readonly name: string }>;
  readonly exports: ReadonlyMap<string, Export>;
  readonly stars: ReadonlyArray<string>;
  readonly launches: ReadonlyArray<Launch>;
  readonly observations: ReadonlyArray<Observation>;
  readonly calls: ReadonlyArray<CallRecord>;
  /** Local names referenced other than as a callee, with the owners that do so. */
  readonly escapes: ReadonlyMap<string, ReadonlySet<string>>;
  /** Owner to the repository roots its string literals name as whole path segments. */
  readonly segments: ReadonlyMap<string, ReadonlySet<string>>;
  /** Owner to the boundary metadata names its string literals mention. */
  readonly metadataNames: ReadonlyMap<string, ReadonlySet<string>>;
  /** Exported constants whose value the evaluator can follow. */
  readonly exportedValues: ReadonlyMap<string, Value>;
  /** What each top-level function returns, as far as the evaluator can follow; parameters stay symbolic. */
  readonly returnValues: ReadonlyMap<string, Value>;
  /** Owner to the literals that can name the test runner as a command (`test` as an argument, `bun test`). */
  readonly testWords: ReadonlySet<string>;
  readonly unresolvedDynamic: number;
  readonly loadingForms: number;
}

const SPAWN_NAMES: ReadonlySet<string> = new Set([
  "spawn",
  "spawnSync",
  "execFile",
  "execFileSync",
]);
const SHELL_NAMES: ReadonlySet<string> = new Set(["exec", "execSync"]);
const FORK_NAMES: ReadonlySet<string> = new Set(["fork"]);
const BUN_LAUNCH: ReadonlySet<string> = new Set(["spawn", "spawnSync", "$"]);
const FS_READS: ReadonlySet<string> = new Set([
  "readFileSync",
  "readFile",
  "readdirSync",
  "readdir",
  "existsSync",
  "exists",
  "statSync",
  "stat",
  "lstatSync",
  "lstat",
  "opendirSync",
  "opendir",
  "globSync",
  "glob",
  "createReadStream",
  "accessSync",
  "access",
  "realpathSync",
  "realpath",
  "readlinkSync",
  "readlink",
  "watch",
  "watchFile",
  "cpSync",
  "cp",
  "copyFileSync",
  "copyFile",
]);

/** Names of metadata files whose mention marks a reader of boundary metadata. */
export const METADATA_NAMES: ReadonlyArray<string> = ["module.json", "module-catalogue.json"];

class Collector {
  readonly edges: Edge[] = [];
  readonly openLoads: OpenLoad[] = [];
  readonly decls = new Set<string>();
  readonly refs = new Map<string, Set<string>>();
  readonly members = new Map<string, Set<string>>();
  readonly imports = new Map<string, { spec: string; name: string }>();
  readonly exports = new Map<string, Export>();
  readonly stars: string[] = [];
  readonly launches: Launch[] = [];
  readonly observations: Observation[] = [];
  readonly calls: CallRecord[] = [];
  readonly escapes = new Map<string, Set<string>>();
  readonly segments = new Map<string, Set<string>>();
  readonly metadataNames = new Map<string, Set<string>>();
  readonly exportedValues = new Map<string, Value>();
  readonly returnValues = new Map<string, Value>();
  readonly testWords = new Set<string>();

  add(map: Map<string, Set<string>>, owner: string, value: string): void {
    const set = map.get(owner) ?? new Set<string>();
    set.add(value);
    map.set(owner, set);
  }
}

type State = "store" | "exec" | "deferred";

interface Context {
  /** The declaration this region belongs to. */
  readonly owner: string;
  readonly state: State;
}

function effectiveOwner(ctx: Context): string {
  return ctx.state === "exec" ? INIT : ctx.owner;
}

function isFunctionLike(node: ts.Node): boolean {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node)
  );
}

function hasStatic(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
  );
}

function bindingNames(name: ts.BindingName, into: string[]): void {
  if (ts.isIdentifier(name)) {
    into.push(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isBindingElement(element)) bindingNames(element.name, into);
  }
}

/** Whether an identifier is a reference rather than a declared name, a member name or a label. */
function isReference(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === id) return false;
  if (ts.isQualifiedName(parent)) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === id) return false;
  if (
    (ts.isMethodDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === id
  ) {
    return false;
  }
  if (
    (ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isClassExpression(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isModuleDeclaration(parent) ||
      ts.isTypeParameterDeclaration(parent)) &&
    parent.name === id
  ) {
    return false;
  }
  if (ts.isBindingElement(parent)) return parent.initializer === id;
  if (
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isImportEqualsDeclaration(parent) ||
    ts.isNamespaceExport(parent)
  ) {
    return false;
  }
  if (
    ts.isLabeledStatement(parent) ||
    ts.isBreakStatement(parent) ||
    ts.isContinueStatement(parent)
  )
    return false;
  if (ts.isJsxAttribute(parent)) return false;
  for (let node: ts.Node | undefined = parent; node !== undefined; node = node.parent) {
    if (ts.isTypeNode(node) && !ts.isTypeQueryNode(node)) return false;
    if (
      ts.isExpressionWithTypeArguments(node) &&
      ts.isHeritageClause(node.parent) &&
      node.parent.token === ts.SyntaxKind.ImplementsKeyword
    )
      return false;
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return false;
    if (ts.isStatement(node) || ts.isSourceFile(node)) break;
  }
  return true;
}

function isImportMeta(node: ts.Expression): boolean {
  return (
    ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.name.text === "meta"
  );
}

/** Analyze one parsed file. */
export function analyzeFile(path: string, sourceFile: ts.SourceFile): FileFacts {
  const c = new Collector();
  const facts = collectImports(sourceFile);
  const topFunctions = new Map<string, ts.SignatureDeclaration>();
  const childProcessNames = new Map<string, string>();
  const childProcessNamespaces = new Set<string>();
  const bunNames = new Map<string, string>();
  const fsNames = new Map<string, string>();
  const fsNamespaces = new Set<string>();

  // Pass 1: imports, top-level declarations and exports.
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const spec = declarationSpecifier(statement);
      const clause = statement.importClause;
      if (spec === null) continue;
      if (clause === undefined) {
        c.edges.push({ spec, owner: INIT, when: "static", form: "side-effect" });
        continue;
      }
      if (clause.isTypeOnly) continue;
      c.edges.push({ spec, owner: INIT, when: "static", form: "import" });
      if (clause.name !== undefined) c.imports.set(clause.name.text, { spec, name: "default" });
      const bindings = clause.namedBindings;
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        c.imports.set(bindings.name.text, { spec, name: NAMESPACE });
      } else if (bindings !== undefined) {
        for (const element of bindings.elements) {
          if (element.isTypeOnly) continue;
          c.imports.set(element.name.text, { spec, name: specifierImportedName(element) });
        }
      }
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      const spec = declarationSpecifier(statement);
      const clause = statement.exportClause;
      if (spec !== null) {
        c.edges.push({ spec, owner: INIT, when: "static", form: "re-export" });
        if (clause === undefined) c.stars.push(spec);
        else if (ts.isNamespaceExport(clause))
          c.exports.set(clause.name.text, { spec, name: NAMESPACE });
        else
          for (const element of clause.elements) {
            if (!element.isTypeOnly)
              c.exports.set(element.name.text, { spec, name: specifierImportedName(element) });
          }
      } else if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          if (!element.isTypeOnly)
            c.exports.set(element.name.text, { local: specifierImportedName(element) });
        }
      }
    } else if (ts.isFunctionDeclaration(statement)) {
      const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
      const name = statement.name?.text ?? "default";
      c.decls.add(name);
      topFunctions.set(name, statement);
      if (hasModifier(statement, ts.SyntaxKind.ExportKeyword))
        c.exports.set(isDefault ? "default" : name, { local: name });
    } else if (ts.isClassDeclaration(statement)) {
      const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
      const name = statement.name?.text ?? "default";
      c.decls.add(name);
      if (hasModifier(statement, ts.SyntaxKind.ExportKeyword))
        c.exports.set(isDefault ? "default" : name, { local: name });
    } else if (ts.isVariableStatement(statement)) {
      const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
      for (const declaration of statement.declarationList.declarations) {
        const names: string[] = [];
        bindingNames(declaration.name, names);
        for (const name of names) {
          c.decls.add(name);
          if (exported) c.exports.set(name, { local: name });
        }
        const init = declaration.initializer;
        if (
          ts.isIdentifier(declaration.name) &&
          init !== undefined &&
          (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
        ) {
          topFunctions.set(declaration.name.text, init);
        }
      }
    } else if (ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement)) {
      if (ts.isIdentifier(statement.name)) {
        c.decls.add(statement.name.text);
        if (hasModifier(statement, ts.SyntaxKind.ExportKeyword))
          c.exports.set(statement.name.text, { local: statement.name.text });
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      if (ts.isIdentifier(statement.expression)) {
        c.exports.set("default", { local: statement.expression.text });
      } else {
        c.decls.add("default");
        c.exports.set("default", { local: "default" });
      }
    } else if (ts.isImportEqualsDeclaration(statement) && !statement.isTypeOnly) {
      const ref = statement.moduleReference;
      if (ts.isExternalModuleReference(ref) && ts.isStringLiteral(ref.expression)) {
        c.edges.push({
          spec: ref.expression.text,
          owner: INIT,
          when: "static",
          form: "import-equals",
        });
        c.imports.set(statement.name.text, { spec: ref.expression.text, name: NAMESPACE });
      } else {
        c.openLoads.push({
          owner: INIT,
          form: "import-equals",
          detail: statement.getText(sourceFile).slice(0, 80),
        });
      }
    }
  }

  for (const [local, binding] of c.imports) {
    if (CHILD_PROCESS_SPECIFIERS.has(binding.spec)) {
      if (binding.name === NAMESPACE || binding.name === "default")
        childProcessNamespaces.add(local);
      else childProcessNames.set(local, binding.name);
    } else if (binding.spec === "bun") {
      bunNames.set(local, binding.name);
    } else if (FS_MODULES.has(binding.spec)) {
      if (binding.name === NAMESPACE || binding.name === "default") fsNamespaces.add(local);
      else fsNames.set(local, binding.name);
    }
  }

  const segs = path.split("/");
  const bindings: Bindings = { imports: c.imports, dirSegs: segs.slice(0, -1), path, topFunctions };
  const evaluator = new Evaluator(bindings);
  // Exported constants and return values are evaluated on their own, so
  // their literals count as path text only where a site uses them.
  const declarations = new Evaluator(bindings);
  const topNames = new Set<string>([...c.decls, ...c.imports.keys()]);
  const requireMakers = new Set(
    [...c.imports]
      .filter(
        ([, b]) => (b.spec === "node:module" || b.spec === "module") && b.name === "createRequire",
      )
      .map(([local]) => local),
  );

  for (const [name, exp] of c.exports) {
    if (!("local" in exp)) continue;
    const declaration = findTopConst(sourceFile, exp.local);
    if (declaration?.initializer !== undefined) {
      const value = declarations.value(declaration.initializer);
      if (value.t !== "unknown") c.exportedValues.set(name, value);
    }
  }

  for (const [name, fn] of topFunctions) {
    const returned: Value[] = [];
    const body = (fn as ts.FunctionLikeDeclaration).body;
    if (body === undefined) continue;
    if (!ts.isBlock(body)) {
      returned.push(declarations.value(body));
    } else {
      const visitReturns = (node: ts.Node): void => {
        if (isFunctionLike(node)) return;
        if (ts.isReturnStatement(node))
          returned.push(
            node.expression === undefined ? UNKNOWN : declarations.value(node.expression),
          );
        ts.forEachChild(node, visitReturns);
      };
      ts.forEachChild(body, visitReturns);
    }
    if (returned.length > 0 && returned.length <= 8) c.returnValues.set(name, alt(returned));
  }

  const evalArg = (node: ts.Expression | undefined): Value =>
    node === undefined ? UNKNOWN : evaluator.value(node);

  /** Whether `require` at this call is the module loader with a verified binding. */
  const verifiedRequire = (call: ts.CallExpression): boolean => {
    const callee = call.expression;
    if (ts.isIdentifier(callee) && callee.text === "require") {
      const local = findLocalConst(callee, "require");
      if (local === null) return !hasParamNamed(callee, "require");
      const init = local.initializer;
      return (
        init !== undefined &&
        ts.isCallExpression(init) &&
        ts.isIdentifier(init.expression) &&
        /createRequire/.test(init.expression.text) &&
        init.arguments[0] !== undefined &&
        ts.isPropertyAccessExpression(init.arguments[0]) &&
        isImportMeta(init.arguments[0].expression) &&
        init.arguments[0].name.text === "url"
      );
    }
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "require") {
      return (
        (ts.isIdentifier(callee.expression) && callee.expression.text === "module") ||
        isImportMeta(callee.expression)
      );
    }
    return false;
  };

  const isLoaderCall = (call: ts.CallExpression): string | null => {
    const callee = call.expression;
    if (call.expression.kind === ts.SyntaxKind.ImportKeyword) return "dynamic-import";
    if (ts.isIdentifier(callee) && callee.text === "require") return "require";
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "require")
      return "member-require";
    if (
      ts.isCallExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      (callee.expression.text === "createRequire" || requireMakers.has(callee.expression.text))
    )
      return "createRequire-call";
    return null;
  };

  const launchOf = (call: ts.CallExpression): { form: LaunchForm; detail: string } | null => {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) {
      const cp = childProcessNames.get(callee.text);
      if (cp !== undefined) return classifyCp(cp);
      const bun = bunNames.get(callee.text);
      if (bun !== undefined && BUN_LAUNCH.has(bun))
        return { form: bun === "$" ? "shell" : "spawn", detail: `bun.${bun}` };
      return null;
    }
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
      const object = callee.expression.text;
      const name = callee.name.text;
      if (object === "Bun" && (name === "spawn" || name === "spawnSync"))
        return { form: "spawn", detail: `Bun.${name}` };
      if (childProcessNamespaces.has(object)) return classifyCp(name);
    }
    return null;
  };

  const fsReadOf = (call: ts.CallExpression): string | null => {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) {
      const name = fsNames.get(callee.text);
      return name !== undefined && FS_READS.has(name) ? `fs.${name}` : null;
    }
    if (ts.isPropertyAccessExpression(callee)) {
      const object = callee.expression;
      const name = callee.name.text;
      if (ts.isIdentifier(object) && fsNamespaces.has(object.text) && FS_READS.has(name))
        return `fs.${name}`;
      if (
        ts.isPropertyAccessExpression(object) &&
        ts.isIdentifier(object.expression) &&
        fsNamespaces.has(object.expression.text) &&
        FS_READS.has(name)
      )
        return `fs.${name}`;
      if (ts.isIdentifier(object) && object.text === "Bun" && name === "file") return "Bun.file";
    }
    return null;
  };

  const handleCall = (call: ts.CallExpression, owner: string): void => {
    const mocked = mockedModule(call);
    if (mocked !== null) {
      c.edges.push({ spec: mocked, owner, when: "dynamic", form: "mock.module" });
      return;
    }
    const loader = isLoaderCall(call);
    if (loader !== null) {
      const first = call.arguments[0];
      const literal =
        first !== undefined && ts.isStringLiteralLike(first) && call.arguments.length >= 1;
      if (loader === "dynamic-import") {
        if (literal)
          c.edges.push({
            spec: (first as ts.StringLiteralLike).text,
            owner,
            when: "dynamic",
            form: "dynamic-import",
          });
        else
          c.openLoads.push({
            owner,
            form: loader,
            detail: first === undefined ? "" : first.getText(sourceFile).slice(0, 80),
          });
        return;
      }
      if (literal && (loader === "createRequire-call" || verifiedRequire(call))) {
        c.edges.push({
          spec: (first as ts.StringLiteralLike).text,
          owner,
          when: "dynamic",
          form: "require",
        });
      } else {
        c.openLoads.push({
          owner,
          form: loader,
          detail: first === undefined ? "" : first.getText(sourceFile).slice(0, 80),
        });
      }
      return;
    }
    const launch = launchOf(call);
    if (launch !== null) {
      recordLaunch(call, owner, launch.form, launch.detail);
      return;
    }
    const fs = fsReadOf(call);
    if (fs !== null) {
      c.observations.push({
        owner,
        form: fs,
        target: asRepoPath(evalArg(call.arguments[0] as ts.Expression | undefined)),
      });
      if (fs === "fs.cpSync" || fs === "fs.cp" || fs === "fs.copyFileSync" || fs === "fs.copyFile")
        return;
      return;
    }
    recordCall(call, owner);
  };

  const recordLaunch = (
    call: ts.CallExpression,
    owner: string,
    form: LaunchForm,
    detail: string,
  ): void => {
    const args = call.arguments;
    let command: Value = UNKNOWN;
    let cwd: Value | null = null;
    if (detail.startsWith("Bun.") || detail.startsWith("bun.")) {
      const first = args[0];
      if (first !== undefined && ts.isObjectLiteralExpression(first)) {
        command = propertyValue(first, "cmd");
        cwd = optionalProperty(first, "cwd");
      } else {
        command = evalArg(first as ts.Expression | undefined);
        const options = args[1];
        if (options !== undefined && ts.isObjectLiteralExpression(options))
          cwd = optionalProperty(options, "cwd");
        else if (options !== undefined) cwd = UNKNOWN;
      }
    } else if (form === "shell") {
      command = evalArg(args[0] as ts.Expression | undefined);
      const options = args[1];
      if (options !== undefined && ts.isObjectLiteralExpression(options))
        cwd = optionalProperty(options, "cwd");
      else if (options !== undefined) cwd = UNKNOWN;
    } else {
      const program = evalArg(args[0] as ts.Expression | undefined);
      const second = args[1];
      let rest: Value = { t: "arr", items: [], rest: null };
      let options: ts.Expression | undefined = args[2] as ts.Expression | undefined;
      if (second !== undefined && ts.isObjectLiteralExpression(second)) {
        options = second;
      } else if (second !== undefined) {
        rest = evalArg(second as ts.Expression);
      }
      if (form === "fork")
        command = {
          t: "arr",
          items: [{ t: "exec" }, program],
          rest: rest.t === "arr" ? null : UNKNOWN,
        };
      else if (rest.t === "arr")
        command = { t: "arr", items: [program, ...rest.items], rest: rest.rest };
      else command = { t: "arr", items: [program], rest: rest };
      if (options !== undefined && ts.isObjectLiteralExpression(options))
        cwd = optionalProperty(options, "cwd");
      else if (options !== undefined) cwd = UNKNOWN;
    }
    c.launches.push({ owner, form, command, cwd, detail });
  };

  const propertyValue = (object: ts.ObjectLiteralExpression, key: string): Value => {
    for (const property of object.properties) {
      if (ts.isPropertyAssignment(property) && propertyName(property.name) === key)
        return evaluator.value(property.initializer);
      if (ts.isShorthandPropertyAssignment(property) && property.name.text === key)
        return evaluator.value(property.name);
      if (ts.isSpreadAssignment(property)) return UNKNOWN;
    }
    return UNKNOWN;
  };

  const optionalProperty = (object: ts.ObjectLiteralExpression, key: string): Value | null => {
    for (const property of object.properties) {
      if (ts.isPropertyAssignment(property) && propertyName(property.name) === key)
        return evaluator.value(property.initializer);
      if (ts.isShorthandPropertyAssignment(property) && property.name.text === key)
        return evaluator.value(property.name);
      if (ts.isSpreadAssignment(property)) return UNKNOWN;
    }
    return null;
  };

  const recordCall = (call: ts.CallExpression | ts.NewExpression, owner: string): void => {
    const callee = call.expression;
    const args = (call.arguments ?? []).map((arg) =>
      ts.isSpreadElement(arg) ? UNKNOWN : evaluator.value(arg),
    );
    if (ts.isIdentifier(callee) && topNames.has(callee.text)) {
      c.calls.push({ owner, callee: callee.text, args });
      return;
    }
    if (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      c.imports.get(callee.expression.text)?.name === NAMESPACE
    ) {
      c.calls.push({ owner, callee: `${callee.expression.text}\u0000${callee.name.text}`, args });
      return;
    }
    // A repository path handed to a callee this pass cannot follow may be
    // read there. Changing the working directory reads nothing: the reads
    // that follow it are sites of their own.
    if (isChdir(callee)) return;
    for (const value of args) {
      if (value.t === "repo" || (value.t === "alt" && value.vs.some((one) => one.t === "repo"))) {
        c.observations.push({ owner, form: "argument", target: value });
      }
    }
  };

  const handleNew = (node: ts.NewExpression, owner: string): void => {
    const callee = node.expression;
    const args = node.arguments ?? [];
    const isWorker =
      (ts.isIdentifier(callee) && callee.text === "Worker") ||
      (ts.isPropertyAccessExpression(callee) && callee.name.text === "Worker");
    if (isWorker) {
      const first = args[0];
      const options = args[1];
      const evalMode =
        options !== undefined &&
        ts.isObjectLiteralExpression(options) &&
        options.properties.some(
          (p) => ts.isPropertyAssignment(p) && propertyName(p.name) === "eval",
        );
      if (evalMode && first !== undefined && isFixedCode(first, sourceFile)) return;
      const target = asRepoPath(evalArg(first as ts.Expression | undefined));
      c.launches.push({
        owner,
        form: "fork",
        command: { t: "arr", items: [{ t: "exec" }, target], rest: null },
        cwd: null,
        detail: "Worker",
      });
      return;
    }
    const isGlob =
      (ts.isIdentifier(callee) && bunNames.get(callee.text) === "Glob") ||
      (ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "Bun" &&
        callee.name.text === "Glob");
    if (isGlob) {
      c.observations.push({
        owner,
        form: "Glob",
        target: globTarget(node, evalArg(args[0] as ts.Expression | undefined)),
      });
      return;
    }
    recordCall(node, owner);
  };

  /** What a glob reads: its pattern below the `cwd` of an immediate scan, or nothing when it is only matched. */
  const globTarget = (node: ts.NewExpression, pattern: Value): Value => {
    let outer: ts.Node = node;
    while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
    const member = outer.parent;
    if (!ts.isPropertyAccessExpression(member) || !member.name.text.startsWith("scan"))
      return UNKNOWN;
    const call = member.parent;
    if (!ts.isCallExpression(call)) return UNKNOWN;
    const options = call.arguments[0];
    if (options === undefined) return asRepoPath(pattern);
    if (ts.isStringLiteralLike(options))
      return joinValues([asRepoPath(evaluator.value(options)), pattern], false);
    if (!ts.isObjectLiteralExpression(options)) return UNKNOWN;
    const cwd = optionalProperty(options, "cwd");
    return cwd === null ? asRepoPath(pattern) : joinValues([asRepoPath(cwd), pattern], false);
  };

  const handleIdentifier = (id: ts.Identifier, owner: string): void => {
    if (!isReference(id)) return;
    const name = id.text;
    if (name === "Bun") {
      const alias = bunAlias(id);
      if (alias !== null)
        c.launches.push({ owner, form: "alias", command: UNKNOWN, cwd: UNKNOWN, detail: alias });
      return;
    }
    if (!topNames.has(name)) return;
    const parent = id.parent;
    const binding = c.imports.get(name);
    if (
      binding?.name === NAMESPACE &&
      ts.isPropertyAccessExpression(parent) &&
      parent.expression === id
    ) {
      c.add(c.members, owner, `${name}\u0000${parent.name.text}`);
      if (
        CHILD_PROCESS_SPECIFIERS.has(binding.spec) &&
        !(ts.isCallExpression(parent.parent) && parent.parent.expression === parent)
      ) {
        c.launches.push({
          owner,
          form: "alias",
          command: UNKNOWN,
          cwd: UNKNOWN,
          detail: `${binding.spec} member alias`,
        });
      }
      return;
    }
    c.add(c.refs, owner, name);
    const isCallee = ts.isCallExpression(parent) && parent.expression === id;
    if (!isCallee) c.add(c.escapes, name, owner);
    if (binding !== undefined && CHILD_PROCESS_SPECIFIERS.has(binding.spec) && !isCallee) {
      c.launches.push({
        owner,
        form: "alias",
        command: UNKNOWN,
        cwd: UNKNOWN,
        detail: `${binding.spec} alias`,
      });
    }
    if (
      binding?.spec === "bun" &&
      BUN_LAUNCH.has(binding.name) &&
      !isCallee &&
      !(ts.isTaggedTemplateExpression(parent) && parent.tag === id)
    ) {
      c.launches.push({
        owner,
        form: "alias",
        command: UNKNOWN,
        cwd: UNKNOWN,
        detail: "bun launch alias",
      });
    }
  };

  const handleString = (node: ts.Node & { text: string }, owner: string): void => {
    if (isModuleSpecifier(node)) return;
    for (const name of METADATA_NAMES)
      if (node.text.includes(name)) c.add(c.metadataNames, owner, name);
    if (namesTestRunner(node)) c.testWords.add(owner);
    if (evaluator.consumed.has(node)) return;
    for (const seg of node.text.split(/[\\/]/)) {
      if (ROOT_SEGMENTS.has(seg)) c.add(c.segments, owner, seg);
    }
  };

  const walk = (node: ts.Node, parentCtx: Context): void => {
    const ctx = enter(node, parentCtx);
    const owner = effectiveOwner(ctx);
    if (ts.isCallExpression(node)) {
      handleCall(node, owner);
    } else if (ts.isNewExpression(node)) {
      handleNew(node, owner);
    } else if (ts.isTaggedTemplateExpression(node)) {
      const tag = node.tag;
      const isShell =
        (ts.isPropertyAccessExpression(tag) &&
          ts.isIdentifier(tag.expression) &&
          tag.expression.text === "Bun" &&
          tag.name.text === "$") ||
        (ts.isIdentifier(tag) && bunNames.get(tag.text) === "$");
      if (isShell)
        c.launches.push({
          owner,
          form: "shell",
          command: evaluator.value(node.template),
          cwd: null,
          detail: "Bun.$",
        });
    } else if (ts.isIdentifier(node)) {
      handleIdentifier(node, owner);
    } else if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      handleString(node as ts.Node & { text: string }, owner);
    } else if (ts.isShorthandPropertyAssignment(node)) {
      if (topNames.has(node.name.text)) {
        c.add(c.refs, owner, node.name.text);
        c.add(c.escapes, node.name.text, owner);
      }
    } else if (ts.isTypeNode(node) && !ts.isTypeQueryNode(node) && !ts.isImportTypeNode(node)) {
      return;
    } else if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      return;
    }
    ts.forEachChild(node, (child) => walk(child, ctx));
  };

  for (const statement of sourceFile.statements) {
    if (
      ts.isImportDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement)
    )
      continue;
    if (ts.isExportDeclaration(statement)) continue;
    if (ts.isFunctionDeclaration(statement)) {
      const name = statement.name?.text ?? "default";
      ts.forEachChild(statement, (child) => walk(child, { owner: name, state: "deferred" }));
    } else if (ts.isClassDeclaration(statement)) {
      const name = statement.name?.text ?? "default";
      walkClass(statement, name, walk);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (declaration.initializer === undefined) continue;
        if (ts.isIdentifier(declaration.name)) {
          walk(declaration.initializer, { owner: declaration.name.text, state: "store" });
        } else {
          walk(declaration.initializer, { owner: INIT, state: "exec" });
        }
      }
    } else if (ts.isExportAssignment(statement)) {
      walk(statement.expression, {
        owner: ts.isIdentifier(statement.expression) ? INIT : "default",
        state: ts.isIdentifier(statement.expression) ? "exec" : "store",
      });
    } else {
      walk(statement, { owner: INIT, state: "exec" });
    }
  }

  return {
    path,
    edges: c.edges,
    openLoads: c.openLoads,
    decls: [...c.decls],
    refs: c.refs,
    members: c.members,
    imports: c.imports,
    exports: c.exports,
    stars: c.stars,
    launches: c.launches,
    observations: c.observations,
    calls: c.calls,
    escapes: c.escapes,
    segments: c.segments,
    metadataNames: c.metadataNames,
    exportedValues: c.exportedValues,
    returnValues: c.returnValues,
    testWords: c.testWords,
    unresolvedDynamic: facts.unresolvedDynamic,
    loadingForms: Object.values(facts.loadingForms).reduce((sum, n) => sum + (n ?? 0), 0),
  };
}

const RUNNER_TEXT = /^\s*(?:bun|bunx|node|npx)(?:\.exe)?\s+(?:--?\S+\s+)*test\b/;
const RUNNER_SIBLING =
  /^(?:["'`](?:bun|bunx|node|npx)(?:\.exe)?["'`]|.*\b(?:execPath|argv0|bunPath|bunBin|BUN|bun|node)\b.*)$/;

/**
 * Whether a literal can name the test runner in a command: `bun test`
 * as command text, or `test` beside an interpreter in a command list.
 */
function namesTestRunner(node: ts.Node & { text: string }): boolean {
  if (RUNNER_TEXT.test(node.text)) return true;
  if (node.text !== "test") return false;
  const parent = node.parent;
  if (ts.isArrayLiteralExpression(parent)) {
    return parent.elements.some(
      (element) => (element as ts.Node) !== node && RUNNER_SIBLING.test(element.getText()),
    );
  }
  if (ts.isCallExpression(parent) && parent.arguments.some((arg) => (arg as ts.Node) === node)) {
    return /spawn|exec|run|\$/i.test(parent.expression.getText());
  }
  return false;
}

/** Whether a parent's path through value wrappers ends in a use that cannot launch. */
function bunAlias(id: ts.Identifier): string | null {
  let outer: ts.Node = id;
  while (
    ts.isParenthesizedExpression(outer.parent) ||
    ts.isAsExpression(outer.parent) ||
    ts.isNonNullExpression(outer.parent) ||
    ts.isSatisfiesExpression(outer.parent) ||
    ts.isTypeAssertionExpression(outer.parent)
  ) {
    outer = outer.parent;
  }
  const parent = outer.parent;
  if (ts.isTypeOfExpression(parent)) return null;
  if (
    ts.isBinaryExpression(parent) &&
    [
      ts.SyntaxKind.EqualsEqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsEqualsToken,
      ts.SyntaxKind.EqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsToken,
    ].includes(parent.operatorToken.kind)
  ) {
    return null;
  }
  const member =
    ts.isPropertyAccessExpression(parent) && parent.expression === outer
      ? parent.name.text
      : ts.isElementAccessExpression(parent) &&
          parent.expression === outer &&
          ts.isStringLiteralLike(parent.argumentExpression)
        ? parent.argumentExpression.text
        : null;
  if (member === null) return "Bun escapes to another name";
  if (!BUN_LAUNCH.has(member)) return null;
  const use = parent.parent;
  if (
    (ts.isCallExpression(use) && use.expression === parent) ||
    (ts.isTaggedTemplateExpression(use) && use.tag === parent)
  )
    return null;
  return `Bun.${member} escapes to another name`;
}

/**
 * Whether worker code is fixed text: a literal, or a template (directly or
 * through a constant) whose substitutions are the source of local
 * functions, which this pass reads as their own declarations.
 */
function isFixedCode(node: ts.Expression, sourceFile: ts.SourceFile): boolean {
  if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) return true;
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.every((span) => {
      const e = span.expression;
      if (
        ts.isCallExpression(e) &&
        ts.isPropertyAccessExpression(e.expression) &&
        e.expression.name.text === "toString" &&
        ts.isIdentifier(e.expression.expression) &&
        e.arguments.length === 0
      )
        return true;
      if (ts.isNumericLiteral(e) || ts.isStringLiteralLike(e)) return true;
      if (ts.isIdentifier(e)) {
        const init = (findTopConst(sourceFile, e.text) ?? findLocalConst(e, e.text))?.initializer;
        return init !== undefined && (ts.isNumericLiteral(init) || ts.isStringLiteralLike(init));
      }
      return false;
    });
  }
  if (ts.isIdentifier(node)) {
    const local = findTopConst(sourceFile, node.text) ?? findLocalConst(node, node.text);
    const init = local?.initializer;
    return init !== undefined && !ts.isIdentifier(init) && isFixedCode(init, sourceFile);
  }
  return false;
}

/** Whether a callee is `process.chdir`. */
function isChdir(callee: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === "chdir" &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "process"
  );
}

/** The literal specifier of `mock.module("x", ...)`, which replaces a module for later loads. */
function mockedModule(call: ts.CallExpression): string | null {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "module") return null;
  if (!ts.isIdentifier(callee.expression) || callee.expression.text !== "mock") return null;
  const first = call.arguments[0];
  return first !== undefined && ts.isStringLiteralLike(first) ? first.text : null;
}

function classifyCp(name: string): { form: LaunchForm; detail: string } | null {
  if (SPAWN_NAMES.has(name)) return { form: "spawn", detail: `child_process.${name}` };
  if (SHELL_NAMES.has(name)) return { form: "shell", detail: `child_process.${name}` };
  if (FORK_NAMES.has(name)) return { form: "fork", detail: `child_process.${name}` };
  return null;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

function hasParamNamed(at: ts.Node, name: string): boolean {
  for (let node: ts.Node | undefined = at.parent; node !== undefined; node = node.parent) {
    if (
      ts.isFunctionLike(node) &&
      node.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === name)
    )
      return true;
  }
  return false;
}

function propertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

function findTopConst(sourceFile: ts.SourceFile, name: string): ts.VariableDeclaration | null {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) return declaration;
    }
  }
  return null;
}

function isModuleSpecifier(node: ts.Node): boolean {
  const parent = node.parent;
  if (parent === undefined) return false;
  if (
    (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) &&
    parent.moduleSpecifier === node
  )
    return true;
  if (ts.isExternalModuleReference(parent)) return true;
  if (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) return true;
  if (ts.isCallExpression(parent) && parent.arguments[0] === node) {
    if (parent.expression.kind === ts.SyntaxKind.ImportKeyword) return true;
    const callee = parent.expression;
    if (ts.isIdentifier(callee) && callee.text === "require") return true;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "require") return true;
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "module" &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === "mock"
    )
      return true;
  }
  return false;
}

/** Nodes that only hold values in place: inside an initializer they run nothing. */
function isStructural(node: ts.Node): boolean {
  return (
    ts.isObjectLiteralExpression(node) ||
    ts.isArrayLiteralExpression(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isShorthandPropertyAssignment(node) ||
    ts.isSpreadAssignment(node) ||
    ts.isSpreadElement(node) ||
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isIdentifier(node) ||
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    ts.isClassExpression(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword
  );
}

/** The context `node` itself is walked in, given the context of its parent. */
function enter(node: ts.Node, ctx: Context): Context {
  if (isFunctionLike(node))
    return ctx.state === "exec" ? ctx : { owner: ctx.owner, state: "deferred" };
  if (ts.isPropertyDeclaration(node) || ts.isClassStaticBlockDeclaration(node)) {
    if (ctx.state === "exec") return ctx;
    return hasStatic(node) || ts.isClassStaticBlockDeclaration(node)
      ? { owner: ctx.owner, state: "exec" }
      : { owner: ctx.owner, state: "deferred" };
  }
  if (ctx.state !== "store" || isStructural(node)) return ctx;
  return { owner: ctx.owner, state: "exec" };
}

function walkClass(
  node: ts.ClassLikeDeclaration,
  name: string,
  walk: (node: ts.Node, ctx: Context) => void,
): void {
  for (const clause of node.heritageClauses ?? []) walk(clause, { owner: INIT, state: "exec" });
  for (const decorator of ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : [])
    walk(decorator, { owner: INIT, state: "exec" });
  for (const member of node.members) {
    if (
      ts.isClassStaticBlockDeclaration(member) ||
      (ts.isPropertyDeclaration(member) && hasStatic(member))
    ) {
      walk(member, { owner: INIT, state: "exec" });
    } else {
      walk(member, { owner: name, state: "deferred" });
    }
  }
}
