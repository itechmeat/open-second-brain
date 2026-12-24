/**
 * Which file declares a name, for the callers' analysis (rule D7).
 *
 * A name is followed through re-exports, names imported and exported
 * again, and shims, from file to file, up to the file that declares it
 * or the last file before a declared module. The same search serves the
 * tree and the base (`caller-origins.ts`).
 */

import { DEFAULT_NAME, type ExportShape } from "./export-shape.ts";
import { WHOLE_FILE } from "./imported-names.ts";
import { unitOf } from "./units.ts";

/** A file and the name it declares; `WHOLE_FILE` stands for the file itself. */
export interface DeclaredName {
  readonly file: string;
  readonly name: string;
}

/** What the search reads of a tree. */
export interface NameSource {
  /** The export shape of a source file, or `undefined` for a file the tree lacks. */
  shapeOf(path: string): ExportShape | undefined;
  /** The file a validated shim forwards to, or `undefined` for any other file. */
  shimTargetOf(path: string): string | undefined;
  /** The source file a specifier of `from` names, or `null`. */
  sourceOf(from: string, specifier: string): string | null;
  /** The declared modules. */
  readonly declared: ReadonlySet<string>;
}

/**
 * What one search has visited. A name met again on its own way is a
 * circle, so each forwarded name starts with an empty set; a whole file
 * is taken once in the entire search.
 */
interface Visited {
  readonly names: Set<string>;
  readonly files: Set<string>;
}

/** Follows names and whole files to the files that declare them. */
export class TargetFinder {
  constructor(private readonly tree: NameSource) {}

  isDeclared(path: string): boolean {
    return this.tree.declared.has(unitOf(path) ?? "");
  }

  /**
   * The files that declare `name` as `file` exports it: none when it is
   * declared behind a declared module, `null` when `file` has no such name.
   */
  private declaring(file: string, name: string, visited: Visited): DeclaredName[] | null {
    const key = `${file}\u0000${name}`;
    if (visited.names.has(key)) return null;
    visited.names.add(key);
    const shimTarget = this.tree.shimTargetOf(file);
    if (shimTarget !== undefined) return this.declaring(shimTarget, name, visited);
    const shape = this.tree.shapeOf(file);
    if (shape === undefined) return null;
    const behindDoor = this.isDeclared(file);
    const lastBeforeModule = (found: DeclaredName[]): DeclaredName[] =>
      behindDoor ? [] : found.length === 0 ? [{ file, name }] : found;
    if (shape.own.has(name)) return lastBeforeModule([]);
    const forward = shape.forwards.get(name);
    if (forward !== undefined) {
      const source = this.tree.sourceOf(file, forward.specifier);
      if (behindDoor || source === null) return lastBeforeModule([]);
      return lastBeforeModule(this.of(source, forward.name, visited));
    }
    if (name === DEFAULT_NAME) return null;
    for (const star of shape.stars) {
      const source = this.tree.sourceOf(file, star);
      const found = source === null ? null : this.declaring(source, name, visited);
      if (found !== null) return lastBeforeModule(found);
    }
    return null;
  }

  /** The files of a whole file; one taken before gives itself, the search holds the others already. */
  private whole(path: string, visited: Visited): DeclaredName[] {
    // The target of a shim is no shim.
    const file = this.tree.shimTargetOf(path) ?? path;
    if (this.isDeclared(file)) return [];
    const files: DeclaredName[] = [{ file, name: WHOLE_FILE }];
    if (visited.files.has(file)) return files;
    visited.files.add(file);
    const shape = this.tree.shapeOf(file);
    for (const forward of shape?.forwards.values() ?? []) {
      const source = this.tree.sourceOf(file, forward.specifier);
      if (source === null) continue;
      files.push(...this.of(source, forward.name, { ...visited, names: new Set() }));
    }
    for (const star of shape?.stars ?? []) {
      const source = this.tree.sourceOf(file, star);
      if (source !== null) files.push(...this.whole(source, visited));
    }
    return files;
  }

  /** The targets of `name` taken from `file`; a name the file does not have counts for the file. */
  of(
    file: string,
    name: string,
    visited: Visited = { names: new Set(), files: new Set() },
  ): DeclaredName[] {
    if (name === WHOLE_FILE) return this.whole(file, visited);
    const found = this.declaring(file, name, visited);
    if (found !== null) return found;
    const last = this.tree.shimTargetOf(file) ?? file;
    return this.isDeclared(last) ? [] : [{ file: last, name }];
  }

  /** Whether `file` itself is where `name` counts: it declares it, or is the last file before a module. */
  holds(file: string, name: string): boolean {
    const found = this.declaring(file, name, { names: new Set(), files: new Set() });
    return found?.some((entry) => entry.file === file && entry.name === name) ?? false;
  }

  /**
   * The resolved files behind the stars of `file` that lie in declared modules,
   * through shims. Their names are not listed, so a whole file stands for them.
   */
  declaredStarTargets(file: string): string[] {
    const shape = this.tree.shapeOf(file);
    if (shape === undefined) return [];
    return shape.stars.flatMap((star) => {
      const source = this.tree.sourceOf(file, star);
      if (source === null) return [];
      const target = this.tree.shimTargetOf(source) ?? source;
      return this.isDeclared(target) ? [target] : [];
    });
  }

  /**
   * Every name that counts for `file`. A star over a declared module gives
   * names this search does not list, so it stands as `WHOLE_FILE`.
   */
  held(file: string): string[] {
    const shape = this.tree.shapeOf(file);
    if (shape === undefined) return [];
    const names = [...shape.own, ...[...shape.forwards.keys()].filter((n) => this.holds(file, n))];
    return this.declaredStarTargets(file).length > 0 ? [...names, WHOLE_FILE] : names;
  }
}
