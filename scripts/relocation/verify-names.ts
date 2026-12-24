/**
 * The names of the command `verify-doors`: the declaration each name a
 * file takes ends at, whether it arrives as a value or as a type, and
 * the files it passes on its way. Read from the syntax of one tree, link
 * by link; one type-only link makes the name a type for everybody behind
 * it. Only the proof uses this module, the `doors` command has its own.
 */

import { posix } from "node:path";
import ts from "typescript-api";

import { rawImportOf } from "../boundaries/imports.ts";

const CODE_SUFFIX = ".ts";
/** The name that stands for a whole module. */
export const WHOLE_MODULE = "*";

/** One tree: its files on disk and the texts of its TypeScript files. */
export interface Side {
  readonly root: string;
  readonly files: ReadonlySet<string>;
  readonly texts: ReadonlyMap<string, string>;
}

export function parsed(path: string, text: string): ts.SourceFile {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

/** The file a specifier names: a TypeScript file by any of its spellings, another path as joined. */
export function fileOf(side: Side, from: string, specifier: string): string | null {
  if (!/^\.\.?(\/|$)/.test(specifier)) return null;
  const path = posix.join(posix.dirname(from), specifier).replace(/\/$/, "");
  const spellings = [path, `${path}${CODE_SUFFIX}`, `${path}/index${CODE_SUFFIX}`];
  return spellings.find((candidate) => side.texts.has(candidate)) ?? path;
}

/** Where a name ends: `<file>#<name>`, the package, or why it has no declaration. */
export interface End {
  readonly declaration: string;
  readonly type: boolean;
  /** Every file that hands the name on, the declaring file included. */
  readonly through: ReadonlyArray<string>;
}

type Link =
  | { readonly own: string }
  | { readonly from: string; readonly name: string; readonly type: boolean };

interface Exports {
  readonly named: ReadonlyMap<string, Link>;
  readonly stars: ReadonlyArray<{ readonly from: string; readonly type: boolean }>;
}

function collectBound(name: ts.BindingName, into: (name: string) => void): void {
  if (ts.isIdentifier(name)) {
    into(name.text);
    return;
  }
  for (const element of name.elements) {
    if (!ts.isOmittedExpression(element)) collectBound(element.name, into);
  }
}

function specifierText(node: ts.Expression | undefined): string | null {
  return node !== undefined && ts.isStringLiteral(node) ? node.text : null;
}

function readExports(source: ts.SourceFile): Exports {
  const taken = new Map<string, Link>();
  const named = new Map<string, Link>();
  const stars: Array<{ from: string; type: boolean }> = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const from = specifierText(statement.moduleSpecifier);
    const clause = statement.importClause;
    if (from === null || clause === undefined) continue;
    const type = clause.phaseModifier === ts.SyntaxKind.TypeKeyword;
    if (clause.name !== undefined) taken.set(clause.name.text, { from, name: "default", type });
    const bindings = clause.namedBindings;
    if (bindings === undefined) continue;
    if (ts.isNamespaceImport(bindings)) {
      taken.set(bindings.name.text, { from, name: WHOLE_MODULE, type });
      continue;
    }
    for (const element of bindings.elements) {
      const name = (element.propertyName ?? element.name).text;
      taken.set(element.name.text, { from, name, type: type || element.isTypeOnly });
    }
  }
  for (const statement of source.statements) {
    if (ts.isExportAssignment(statement)) {
      const value = statement.expression;
      const link = ts.isIdentifier(value) ? taken.get(value.text) : undefined;
      const own = ts.isIdentifier(value) ? value.text : "default";
      named.set("default", link ?? { own });
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      const from = specifierText(statement.moduleSpecifier);
      const clause = statement.exportClause;
      const type = statement.isTypeOnly;
      if (clause === undefined) {
        if (from !== null) stars.push({ from, type });
      } else if (ts.isNamespaceExport(clause)) {
        if (from !== null) named.set(clause.name.text, { from, name: WHOLE_MODULE, type });
      } else {
        for (const element of clause.elements) {
          const name = (element.propertyName ?? element.name).text;
          const only = type || element.isTypeOnly;
          if (from !== null) {
            named.set(element.name.text, { from, name, type: only });
            continue;
          }
          const link = taken.get(name);
          if (link !== undefined && "from" in link) {
            named.set(element.name.text, { ...link, type: link.type || only });
          } else if (only) {
            // The name of the file itself, handed on as a type.
            named.set(element.name.text, { from: "", name, type: true });
          } else named.set(element.name.text, { own: name });
        }
      }
      continue;
    }
    const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
    const has = (kind: ts.SyntaxKind): boolean =>
      modifiers.some((modifier) => modifier.kind === kind);
    if (!has(ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        collectBound(declaration.name, (name) => named.set(name, { own: name }));
      }
      continue;
    }
    const declared = (statement as { readonly name?: ts.Node }).name;
    const own = declared !== undefined && ts.isIdentifier(declared) ? declared.text : "default";
    named.set(has(ts.SyntaxKind.DefaultKeyword) ? "default" : own, { own });
  }
  return { named, stars };
}

/** Follows the names of one tree to their ends. */
export class Names {
  private readonly tables = new Map<string, Exports>();

  constructor(private readonly side: Side) {}

  private exportsOf(path: string): Exports {
    let table = this.tables.get(path);
    if (table === undefined) {
      table = readExports(parsed(path, this.side.texts.get(path)!));
      this.tables.set(path, table);
    }
    return table;
  }

  /** Where `name` ends when `from` takes it through `specifier`. */
  of(from: string, specifier: string, name: string): End {
    const target = fileOf(this.side, from, specifier);
    if (target === null) {
      return { declaration: `package ${specifier}#${name}`, type: false, through: [] };
    }
    const missing = (why: string): End => ({
      declaration: `${why} of ${name} through ${target}`,
      type: false,
      through: [target],
    });
    const found = this.follow(target, name, []);
    if (found === "several") return missing("several declarations");
    return found ?? missing("no declaration");
  }

  private follow(
    path: string,
    name: string,
    before: ReadonlyArray<string>,
  ): End | "several" | null {
    const through = [...before, path];
    if (name === WHOLE_MODULE || !this.side.texts.has(path)) {
      return { declaration: `${path}#${name}`, type: false, through };
    }
    if (before.includes(path)) return null;
    const { named, stars } = this.exportsOf(path);
    const link = named.get(name);
    if (link !== undefined) {
      if ("own" in link) return { declaration: `${path}#${link.own}`, type: false, through };
      if (link.from === "") {
        return { declaration: `${path}#${link.name}`, type: true, through };
      }
      return this.step(path, link.from, link.name, link.type, through);
    }
    if (name === "default") return null;
    const ends = new Map<string, End>();
    for (const star of stars) {
      // What a package exports cannot be read, so a star of one proves nothing.
      if (fileOf(this.side, path, star.from) === null) continue;
      const end = this.step(path, star.from, name, star.type, through);
      if (end === "several") return end;
      if (end === null) continue;
      const known = ends.get(end.declaration);
      if (known === undefined || known.type) ends.set(end.declaration, end);
    }
    if (ends.size > 1) return "several";
    return [...ends.values()][0] ?? null;
  }

  private step(
    path: string,
    specifier: string,
    name: string,
    type: boolean,
    through: ReadonlyArray<string>,
  ): End | "several" | null {
    const target = fileOf(this.side, path, specifier);
    if (target === null) return { declaration: `package ${specifier}#${name}`, type, through };
    const end = this.follow(target, name, through);
    return end === null || end === "several" ? end : { ...end, type: end.type || type };
  }
}

/** One name a file takes: where it is bound, the declaration it ends at, and value or type. */
export interface TakenName {
  readonly slot: string;
  readonly name: string;
  readonly end: End;
  readonly kind: "value" | "type";
}

function attributesText(node: ts.Node): string {
  const attributes =
    ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isImportTypeNode(node)
      ? node.attributes
      : undefined;
  if (attributes === undefined) return "";
  const parts = attributes.elements.map(
    (element) => `${element.name.text}: ${element.value.getText().replaceAll("'", '"')}`,
  );
  return parts.length === 0 ? "" : ` with { ${parts.join(", ")} }`;
}

/** Every name `path` takes, in source order. */
export function namesTaken(path: string, text: string, names: Names): TakenName[] {
  const taken: TakenName[] = [];
  let onDemand = 0;
  const visit = (node: ts.Node): void => {
    const raw = rawImportOf(node);
    const attributes = attributesText(node);
    const add = (slot: string, name: string, type: boolean): void => {
      const end = names.of(path, raw!.specifier, name);
      const kind = type || end.type ? "type" : "value";
      taken.push({ slot: `${slot}${attributes}`, name, end, kind });
    };
    if (raw !== null && ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const type = raw.kind === "type";
      if (clause === undefined) add("side effect", WHOLE_MODULE, false);
      if (clause?.name !== undefined) add(`import ${clause.name.text}`, "default", type);
      const bindings = clause?.namedBindings;
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        add(`import ${bindings.name.text}`, WHOLE_MODULE, type);
      } else if (bindings !== undefined) {
        if (bindings.elements.length === 0) add("side effect", WHOLE_MODULE, type);
        for (const element of bindings.elements) {
          const name = (element.propertyName ?? element.name).text;
          add(`import ${element.name.text}`, name, type || element.isTypeOnly);
        }
      }
    } else if (raw !== null && ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      const type = raw.kind === "type";
      if (clause === undefined) add("export *", WHOLE_MODULE, type);
      else if (ts.isNamespaceExport(clause)) add(`export ${clause.name.text}`, WHOLE_MODULE, type);
      else {
        if (clause.elements.length === 0) add("side effect", WHOLE_MODULE, type);
        for (const element of clause.elements) {
          const name = (element.propertyName ?? element.name).text;
          add(`export ${element.name.text}`, name, type || element.isTypeOnly);
        }
      }
    } else if (raw !== null) {
      onDemand += 1;
      const slot = `on demand ${onDemand}`;
      for (const name of namesOnDemand(node)) add(slot, name, raw.kind === "type");
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed(path, text));
  return taken;
}

/** The names a dynamic import or an import type reads, or the whole module when they are not written there. */
function namesOnDemand(node: ts.Node): string[] {
  if (ts.isImportTypeNode(node)) {
    let first = node.qualifier;
    while (first !== undefined && ts.isQualifiedName(first)) first = first.left;
    return [first === undefined ? WHOLE_MODULE : first.text];
  }
  const holder = node.parent.parent;
  if (!ts.isAwaitExpression(node.parent) || !ts.isVariableDeclaration(holder)) {
    return [WHOLE_MODULE];
  }
  if (!ts.isObjectBindingPattern(holder.name)) return [WHOLE_MODULE];
  return holder.name.elements.map((element) => {
    const read = element.propertyName ?? element.name;
    return element.dotDotDotToken === undefined && ts.isIdentifier(read) ? read.text : WHOLE_MODULE;
  });
}
