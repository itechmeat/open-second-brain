/**
 * Where an exported name is declared, for the `doors` command with
 * `--by-load-points`: the exports of each file are read once from its
 * syntax, and a name is followed through every re-export to the file
 * that declares it. Two paths serve the same name when they end at the
 * same declaration.
 */

import ts from "typescript-api";

import {
  declarationSpecifier,
  isTypeOnlyClause,
  specifierImportedName,
} from "../boundaries/imports.ts";
import { parseSource, resolvedPath } from "./syntax.ts";

/** The declaration an exported name ends at. */
export interface Binding {
  readonly file: string;
  /** The name the declaring file binds, before any `as`. */
  readonly local: string;
  /** Whether the name can be used as a value through the path it was asked at. */
  readonly value: boolean;
}

type ExportEntry =
  | { readonly kind: "own"; readonly local: string; readonly value: boolean }
  | {
      readonly kind: "from";
      readonly target: string;
      readonly name: string;
      readonly value: boolean;
    };

interface FileExports {
  readonly named: ReadonlyMap<string, ExportEntry>;
  readonly stars: ReadonlyArray<{ readonly target: string; readonly value: boolean }>;
}

const DEFAULT_NAME = "default";
/** The local name that stands for a whole module, which no identifier can equal. */
const NAMESPACE = "*";
const NO_EXPORTS: FileExports = { named: new Map(), stars: [] };

/** One identity per declaration. */
export function bindingKey(binding: Binding): string {
  return `${binding.file}\u0000${binding.local}`;
}

function patternNames(name: ts.BindingName, into: string[]): void {
  if (ts.isIdentifier(name)) into.push(name.text);
  else {
    for (const element of name.elements) {
      if (ts.isBindingElement(element)) patternNames(element.name, into);
    }
  }
}

/** The names a top-level statement declares, each with whether it is a value. */
function declaredNames(statement: ts.Statement): Array<readonly [string, boolean]> {
  if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
    return [[statement.name.text, false]];
  }
  if (
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isEnumDeclaration(statement)
  ) {
    return statement.name === undefined ? [] : [[statement.name.text, true]];
  }
  if (ts.isVariableStatement(statement)) {
    const names: string[] = [];
    for (const declaration of statement.declarationList.declarations) {
      patternNames(declaration.name, names);
    }
    return names.map((name) => [name, true] as const);
  }
  return [];
}

function readExports(path: string, text: string, known: ReadonlySet<string>): FileExports {
  const named = new Map<string, ExportEntry>();
  const stars: Array<{ target: string; value: boolean }> = [];
  const imported = new Map<string, ExportEntry>();
  const local = new Map<string, boolean>();
  const add = (name: string, entry: ExportEntry): void => {
    // A type and a value of one name are one binding, and the value decides.
    const before = named.get(name);
    if (before === undefined || (!before.value && entry.value)) named.set(name, entry);
  };
  const statements = parseSource(path, text).statements;
  for (const statement of statements) {
    if (ts.isImportDeclaration(statement)) {
      const specifier = declarationSpecifier(statement);
      const clause = statement.importClause;
      const target = specifier === null ? null : resolvedPath(path, specifier, known);
      if (clause === undefined || target === null) continue;
      const value = !isTypeOnlyClause(clause);
      if (clause.name !== undefined) {
        imported.set(clause.name.text, { kind: "from", target, name: DEFAULT_NAME, value });
      }
      const bindings = clause.namedBindings;
      if (bindings === undefined) continue;
      if (ts.isNamespaceImport(bindings)) {
        imported.set(bindings.name.text, { kind: "from", target, name: NAMESPACE, value });
        continue;
      }
      for (const element of bindings.elements) {
        imported.set(element.name.text, {
          kind: "from",
          target,
          name: specifierImportedName(element),
          value: value && !element.isTypeOnly,
        });
      }
      continue;
    }
    const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
    const kinds = new Set(modifiers.map((modifier) => modifier.kind));
    const isDefault = kinds.has(ts.SyntaxKind.DefaultKeyword);
    for (const [name, value] of declaredNames(statement)) {
      local.set(name, (local.get(name) ?? false) || value);
      if (!kinds.has(ts.SyntaxKind.ExportKeyword)) continue;
      add(isDefault ? DEFAULT_NAME : name, { kind: "own", local: name, value });
    }
  }
  for (const statement of statements) {
    if (ts.isExportAssignment(statement)) {
      add(DEFAULT_NAME, { kind: "own", local: DEFAULT_NAME, value: true });
      continue;
    }
    if (!ts.isExportDeclaration(statement)) continue;
    const clause = statement.exportClause;
    const value = !statement.isTypeOnly;
    if (statement.moduleSpecifier === undefined) {
      if (clause === undefined || !ts.isNamedExports(clause)) continue;
      for (const element of clause.elements) {
        const name = specifierImportedName(element);
        const usable = value && !element.isTypeOnly;
        const source = imported.get(name) ?? {
          kind: "own" as const,
          local: name,
          value: local.get(name) ?? true,
        };
        add(element.name.text, { ...source, value: source.value && usable });
      }
      continue;
    }
    const specifier = declarationSpecifier(statement);
    const target = specifier === null ? null : resolvedPath(path, specifier, known);
    if (target === null) continue;
    if (clause === undefined) stars.push({ target, value });
    else if (ts.isNamespaceExport(clause)) {
      add(clause.name.text, { kind: "from", target, name: NAMESPACE, value });
    } else {
      for (const element of clause.elements) {
        add(element.name.text, {
          kind: "from",
          target,
          name: specifierImportedName(element),
          value: value && !element.isTypeOnly,
        });
      }
    }
  }
  return { named, stars };
}

/** The exports of every file of a tree, read on demand and followed to their declarations. */
export class BindingIndex {
  private readonly exports = new Map<string, FileExports>();
  private readonly known: ReadonlySet<string>;

  constructor(private readonly texts: ReadonlyMap<string, string>) {
    this.known = new Set(texts.keys());
  }

  private exportsOf(path: string): FileExports {
    const cached = this.exports.get(path);
    if (cached !== undefined) return cached;
    const text = this.texts.get(path);
    const read = text === undefined ? NO_EXPORTS : readExports(path, text, this.known);
    this.exports.set(path, read);
    return read;
  }

  /** The declaration `name` of `path` ends at, or `null` when none is found or two differ. */
  resolve(path: string, name: string): Binding | null {
    return this.follow(path, name, new Set());
  }

  private follow(path: string, name: string, seen: Set<string>): Binding | null {
    if (name === NAMESPACE) return { file: path, local: NAMESPACE, value: true };
    const step = `${path}\u0000${name}`;
    if (seen.has(step)) return null;
    seen.add(step);
    const { named, stars } = this.exportsOf(path);
    const entry = named.get(name);
    if (entry !== undefined) {
      if (entry.kind === "own") return { file: path, local: entry.local, value: entry.value };
      const end = this.follow(entry.target, entry.name, seen);
      return end === null ? null : { ...end, value: end.value && entry.value };
    }
    if (name === DEFAULT_NAME) return null;
    const ends = stars.flatMap((star): Binding[] => {
      const end = this.follow(star.target, name, new Set(seen));
      return end === null ? [] : [{ ...end, value: end.value && star.value }];
    });
    const first = ends[0];
    if (first === undefined) return null;
    if (ends.some((end) => bindingKey(end) !== bindingKey(first))) return null;
    return { ...first, value: ends.some((end) => end.value) };
  }

  /** Every file that hands `name` on from `path` to its declaration, the declaring file included. */
  route(path: string, name: string): ReadonlySet<string> {
    const files = new Set<string>();
    const visit = (file: string, wanted: string): void => {
      if (files.has(file)) return;
      files.add(file);
      const { named, stars } = this.exportsOf(file);
      const entry = named.get(wanted);
      if (entry?.kind === "from") visit(entry.target, entry.name);
      if (entry !== undefined || wanted === DEFAULT_NAME || wanted === NAMESPACE) return;
      for (const star of stars) {
        if (this.resolve(star.target, wanted) !== null) visit(star.target, wanted);
      }
    };
    visit(path, name);
    return files;
  }

  /** Every name `path` exports, through its star exports too. */
  names(path: string): string[] {
    const names = new Set<string>();
    const seen = new Set<string>();
    const visit = (file: string, star: boolean): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const { named, stars } = this.exportsOf(file);
      for (const name of named.keys()) if (!star || name !== DEFAULT_NAME) names.add(name);
      for (const next of stars) visit(next.target, true);
    };
    visit(path, false);
    return [...names];
  }
}
