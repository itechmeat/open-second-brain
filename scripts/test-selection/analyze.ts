/**
 * What one TypeScript file contributes to test selection.
 *
 * The file's top-level code is split into owners: `<init>` for what runs
 * when the module loads, and one owner per top-level declaration for the
 * code that runs only when something reaches that declaration. Every
 * reference, load, launch and file system operation is attributed to its
 * owner, so a later pass can tell which operations a test can reach.
 */

import ts from "typescript-api";

import { collectImports } from "../boundaries/imports.ts";
import { CHILD_PROCESS_SPECIFIERS } from "../boundaries/process-uses.ts";
import {
  BUN_LAUNCH,
  type FileFacts,
  FS_READS,
  INIT,
  type LaunchForm,
  MAIN,
  METADATA_NAMES,
  NAMESPACE,
  ROOT_SEGMENTS,
} from "./facts.ts";
import { Collector, collectDeclarations } from "./declarations.ts";
import {
  bunAlias,
  classifyCp,
  type Context,
  effectiveOwner,
  enter,
  findTopConst,
  hasParamNamed,
  isChdir,
  isFixedCode,
  isFunctionLike,
  isImportMeta,
  isMainGuard,
  isModuleSpecifier,
  isReference,
  mockedModule,
  namesTestRunner,
  propertyName,
  walkClass,
} from "./syntax.ts";
import {
  alt,
  ANY_REPO,
  asRepoPath,
  type Bindings,
  Evaluator,
  FS_MODULES,
  findLocalConst,
  joinValues,
  UNKNOWN,
  type Value,
} from "./values.ts";

/** The method of a glob that tests a path without reading the file system. */
const GLOB_MATCH = "match";
/** The prefix of the methods of a glob that walk the file system. */
const GLOB_SCAN = "scan";

/** Methods of a string or a list that compare a path as text and read nothing. */
const TEXT_TESTS: ReadonlySet<string> = new Set(["startsWith", "endsWith", "includes", "indexOf"]);

/** Analyze one parsed file. */
export function analyzeFile(path: string, sourceFile: ts.SourceFile): FileFacts {
  const c = new Collector();
  const facts = collectImports(sourceFile);
  const childProcessNames = new Map<string, string>();
  const childProcessNamespaces = new Set<string>();
  const bunNames = new Map<string, string>();
  const fsNames = new Map<string, string>();
  const fsNamespaces = new Set<string>();

  // Pass 1: imports, top-level declarations and exports.
  const topFunctions = collectDeclarations(sourceFile, c);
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
            target: evalArg(first as ts.Expression | undefined),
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
          target: UNKNOWN,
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
    // Neither does a comparison of the path's text.
    if (
      isChdir(callee) ||
      (ts.isPropertyAccessExpression(callee) && TEXT_TESTS.has(callee.name.text))
    )
      return;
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

  /**
   * What a glob reads: its pattern below the `cwd` of each scan, nothing
   * when it is only matched, and any repository path when it escapes. A
   * glob held in a variable reads what every use of that name reads.
   */
  const globTarget = (node: ts.NewExpression, pattern: Value): Value => {
    const outer = outermost(node);
    const holder = outer.parent;
    if (!ts.isVariableDeclaration(holder) || holder.initializer !== outer)
      return globUseTarget(outer, pattern);
    if (!ts.isIdentifier(holder.name)) return ANY_REPO;
    const name = holder.name;
    const reads: Value[] = [];
    const visit = (child: ts.Node): void => {
      if (
        ts.isIdentifier(child) &&
        child !== name &&
        child.text === name.text &&
        isReference(child)
      )
        reads.push(globUseTarget(outermost(child), pattern));
      ts.forEachChild(child, visit);
    };
    visit(node.getSourceFile());
    const known = reads.filter((read) => read !== UNKNOWN);
    return known.length === 0 ? UNKNOWN : alt(known);
  };

  const outermost = (node: ts.Node): ts.Node => {
    let outer = node;
    while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
    return outer;
  };

  /** What one use of a glob reads: `UNKNOWN` for a match, the scanned path, or `ANY_REPO`. */
  const globUseTarget = (glob: ts.Node, pattern: Value): Value => {
    const member = glob.parent;
    if (!ts.isPropertyAccessExpression(member) || member.expression !== glob) return ANY_REPO;
    const call = member.parent;
    if (!ts.isCallExpression(call) || call.expression !== member) return ANY_REPO;
    if (member.name.text === GLOB_MATCH) return UNKNOWN;
    if (!member.name.text.startsWith(GLOB_SCAN)) return ANY_REPO;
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
    } else if (isMainGuard(statement)) {
      walk(statement.thenStatement, { owner: MAIN, state: "deferred" });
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
