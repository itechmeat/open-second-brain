/**
 * The callers of the product code and what each takes from it (rule D7).
 *
 * A caller is an entry unit, `hooks` or `plugins`. A name a caller takes
 * counts for the file that declares it: re-exports, names imported and
 * exported again, and shims are followed from file to file, up to the
 * file that declares the name or the last file before a declared module.
 * An import of a whole file counts for that file and for the undeclared
 * files its other names come from.
 *
 * Everything is read in the parse that builds the import graph. What the
 * graph leaves out of files outside `src/` (import errors, imports of
 * files that are no source files, loading forms) is collected here.
 */

import type ts from "typescript";

import { callerLoads, type CountedForm } from "./caller-loads.ts";
import { DEFAULT_NAME, exportShape, type ExportShape, type Taken } from "./export-shape.ts";
import { exactFileExists } from "./graph.ts";
import { importedNames, WHOLE_FILE } from "./imported-names.ts";
import { collectImports } from "./imports.ts";
import { staticNameUses, type NameUse } from "./name-uses.ts";
import { isRelativeSpecifier, resolveSpecifier } from "./resolve.ts";
import type { ShimTargets } from "./shims.ts";
import { doorOf } from "./source-facts.ts";
import { listFilesBelow } from "./tree-files.ts";
import { compareCodeUnits, type Breach, type GraphError, type ModuleGraph } from "./types.ts";
import { isCorePath, isSourcePath, SOURCE_PREFIX, unitKind, unitOf } from "./units.ts";

/** The top directories outside `src/` whose files are callers. */
export const OUTSIDE_CALLERS: ReadonlyArray<string> = ["hooks", "plugins"];
/** The caller no other caller may import from. */
const PLUGINS = "plugins";

const REPOSITORY_PREFIX = "./";
const CODE_FILE = /\.[cm]?[jt]sx?$/i;

/** The caller a file belongs to, or `null` for a file of `src/core`, `scripts` or `tests`. */
export function callerOf(path: string): string | null {
  if (path.startsWith(SOURCE_PREFIX)) {
    const unit = unitOf(path);
    return unit !== null && unitKind(unit) === "entry" ? unit : null;
  }
  const top = path.slice(0, Math.max(path.indexOf("/"), 0));
  return OUTSIDE_CALLERS.includes(top) ? top : null;
}

/** The names a caller takes; a specifier it takes no name from stands for the whole file. */
function takenNames(sourceFile: ts.SourceFile, specifiers: ReadonlyArray<string>): Taken[] {
  const taken: Taken[] = importedNames(sourceFile).map(({ specifier, name }) => ({
    specifier,
    name,
  }));
  const named = new Set(taken.map((entry) => entry.specifier));
  for (const specifier of new Set(specifiers)) {
    if (!named.has(specifier)) taken.push({ specifier, name: WHOLE_FILE });
  }
  return taken.filter((entry) => isRelativeSpecifier(entry.specifier));
}

interface CallerFacts {
  readonly caller: string;
  readonly taken: ReadonlyArray<Taken>;
  /** The relative specifiers of a `require`, which rules D1 and R4 do not read. */
  readonly required: ReadonlySet<string>;
  /** Every relative specifier of the file, by import or by `require`. */
  readonly specifiers: ReadonlySet<string>;
  readonly forms: ReadonlyMap<CountedForm, number>;
  /** Where the file uses what it takes, by specifier. */
  readonly uses: ReadonlyMap<string, NameUse>;
}

/** Collects, through `visit`, what the callers take and what the source files export. */
export class CallerFactsCollector {
  readonly shapes = new Map<string, ExportShape>();
  readonly callers = new Map<string, CallerFacts>();

  readonly visit = (path: string, sourceFile: ts.SourceFile): void => {
    if (path.startsWith(SOURCE_PREFIX)) this.shapes.set(path, exportShape(sourceFile));
    const caller = callerOf(path);
    if (caller === null) return;
    const facts = collectImports(sourceFile);
    const { required, forms } = callerLoads(sourceFile, facts);
    const sideEffects = facts.imports
      .filter((entry) => entry.form === "side-effect")
      .map((entry) => entry.specifier);
    const specifiers = facts.imports.map((entry) => entry.specifier);
    this.callers.set(path, {
      caller,
      taken: [
        ...takenNames(sourceFile, specifiers),
        ...[...sideEffects, ...required]
          .filter(isRelativeSpecifier)
          .map((specifier) => ({ specifier, name: WHOLE_FILE })),
      ],
      required: new Set(required),
      specifiers: new Set([...specifiers, ...required].filter(isRelativeSpecifier)),
      forms,
      uses: staticNameUses(sourceFile),
    });
  };
}

/** A file under `src/core` outside declared modules whose name a file of a caller takes. */
export interface CallerTarget {
  readonly caller: string;
  readonly file: string;
  readonly target: string;
  /** The files the imports name, where they are others than the target. */
  readonly through: ReadonlyArray<string>;
}

/** The uses of one loading form the gate cannot follow, in one file of a caller. */
export interface CallerLoad {
  readonly file: string;
  readonly form: CountedForm;
  readonly count: number;
}

/** An edge from a file of one caller to a file of another that rule Y2 does not judge. */
export interface CallerEdge {
  readonly file: string;
  readonly target: string;
}

/** An import past the door of a declared module, and where the caller uses what it takes. */
export interface InnerEdge extends CallerEdge, NameUse {}

/** A `require` that reaches past the door of a declared module, or a shim of one. */
export interface PastDoor extends CallerEdge {
  readonly module: string;
  readonly door: string;
}

export interface CallerAnalysis {
  /** The callers of the tree, sorted. */
  readonly names: ReadonlyArray<string>;
  readonly targets: ReadonlyArray<CallerTarget>;
  readonly loads: ReadonlyArray<CallerLoad>;
  readonly edges: ReadonlyArray<CallerEdge>;
  /** The import edges past the door of a declared module (rule D1). */
  readonly innerEdges: ReadonlyArray<InnerEdge>;
  /** Imports of a code file that no list can hold. */
  readonly forbidden: ReadonlyArray<CallerEdge>;
  /** What rules D1 and R4 would refuse as an import and do not see as a `require`. */
  readonly pastDoors: ReadonlyArray<PastDoor>;
  /** Code files under `src/`, `hooks` and `plugins` that do not end in `.ts`, which nothing here reads. */
  readonly unread: ReadonlyArray<string>;
  /** Callers outside `src/` whose name an entry unit has as well. */
  readonly ambiguous: ReadonlyArray<string>;
  readonly figures: Readonly<Record<string, CallerFigures>>;
  /** The planned owner of a source file, or `null`. */
  readonly ownerOf: (path: string) => string | null;
}

/** A number for the flat roots and one for the units. */
export interface ByScope {
  readonly flatRoots: number;
  readonly units: number;
}

/** The figures of one caller in the report. */
export interface CallerFigures {
  readonly doorEdges: number;
  readonly innerByModule: Readonly<Record<string, number>>;
  readonly shimByModule: Readonly<Record<string, number>>;
  readonly listedTargets: ByScope;
  readonly listedEdges: ByScope;
  readonly listedByOwner: Readonly<Record<string, number>>;
  readonly withoutOwner: number;
  readonly unresolvedLoads: Readonly<Record<string, number>>;
  readonly entryEdges: number;
}

/** What the analysis reads of the declared modules and shims of a tree. */
export interface CallerContext {
  readonly declared: ReadonlySet<string>;
  readonly shims: ShimTargets;
  /** The D1 and R4 records of the tree. */
  readonly records: ReadonlyArray<Breach>;
  readonly moduleOf: ReadonlyMap<string, string>;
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
class TargetFinder {
  constructor(
    private readonly shapes: ReadonlyMap<string, ExportShape>,
    private readonly context: CallerContext,
    private readonly sourceOf: (from: string, specifier: string) => string | null,
  ) {}

  isDeclared(path: string): boolean {
    return this.context.declared.has(unitOf(path) ?? "");
  }

  /**
   * The files that declare `name` as `file` exports it: none when it is
   * declared behind a declared module, `null` when `file` has no such name.
   */
  private declaring(file: string, name: string, visited: Visited): string[] | null {
    const key = `${file}\u0000${name}`;
    if (visited.names.has(key)) return null;
    visited.names.add(key);
    const shimTarget = this.context.shims.get(file);
    if (shimTarget !== undefined) return this.declaring(shimTarget, name, visited);
    const shape = this.shapes.get(file);
    if (shape === undefined) return null;
    const behindDoor = this.isDeclared(file);
    const lastBeforeModule = (found: string[]): string[] =>
      behindDoor ? [] : found.length === 0 ? [file] : found;
    if (shape.own.has(name)) return lastBeforeModule([]);
    const forward = shape.forwards.get(name);
    if (forward !== undefined) {
      const source = this.sourceOf(file, forward.specifier);
      if (behindDoor || source === null) return lastBeforeModule([]);
      return lastBeforeModule(this.of(source, forward.name, visited));
    }
    if (name === DEFAULT_NAME) return null;
    for (const star of shape.stars) {
      const source = this.sourceOf(file, star);
      const found = source === null ? null : this.declaring(source, name, visited);
      if (found !== null) return lastBeforeModule(found);
    }
    return null;
  }

  /** The files of a whole file; one taken before gives itself, the search holds the others already. */
  private whole(path: string, visited: Visited): string[] {
    // The target of a shim is no shim.
    const file = this.context.shims.get(path) ?? path;
    if (this.isDeclared(file)) return [];
    const files = [file];
    if (visited.files.has(file)) return files;
    visited.files.add(file);
    const shape = this.shapes.get(file);
    for (const forward of shape?.forwards.values() ?? []) {
      const source = this.sourceOf(file, forward.specifier);
      if (source === null) continue;
      files.push(...this.of(source, forward.name, { ...visited, names: new Set() }));
    }
    for (const star of shape?.stars ?? []) {
      const source = this.sourceOf(file, star);
      if (source !== null) files.push(...this.whole(source, visited));
    }
    return files;
  }

  /** The targets of `name` taken from `file`; a name the file does not have counts for the file. */
  of(
    file: string,
    name: string,
    visited: Visited = { names: new Set(), files: new Set() },
  ): string[] {
    if (name === WHOLE_FILE) return this.whole(file, visited);
    const found = this.declaring(file, name, visited);
    if (found !== null) return found;
    const last = this.context.shims.get(file) ?? file;
    return this.isDeclared(last) ? [] : [last];
  }
}

function increment(counts: Map<string, number>, key: string, by = 1): void {
  counts.set(key, (counts.get(key) ?? 0) + by);
}

function sorted(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts].toSorted(([a], [b]) => compareCodeUnits(a, b)));
}

function compareEdges(a: CallerEdge, b: CallerEdge): number {
  return compareCodeUnits(a.file, b.file) || compareCodeUnits(a.target, b.target);
}

/** Whether a path under `src/` lies directly in one of the two flat roots. */
export function isFlatTarget(path: string): boolean {
  const unit = path.startsWith(SOURCE_PREFIX) ? unitOf(path) : null;
  return unit !== null && unitKind(unit) === "flat-root";
}

function byScope(paths: Iterable<string>): ByScope {
  let flatRoots = 0;
  let units = 0;
  for (const path of paths) {
    if (isFlatTarget(path)) flatRoots += 1;
    else units += 1;
  }
  return { flatRoots, units };
}

/** The import errors of the callers outside `src/`, which the graph leaves out. */
export function outsideErrors(
  root: string,
  graph: ModuleGraph,
  collector: CallerFactsCollector,
): GraphError[] {
  const sources = new Set(graph.files.map((file) => file.path));
  const exists = exactFileExists(root);
  const errors: GraphError[] = [];
  for (const [file, facts] of collector.callers) {
    if (file.startsWith(SOURCE_PREFIX)) continue;
    for (const specifier of facts.specifiers) {
      const resolution = resolveSpecifier(file, specifier, sources, exists);
      if ("error" in resolution) errors.push({ code: resolution.error, file, detail: specifier });
    }
  }
  return errors;
}

/** What every caller of the tree at `root` takes. */
export function analyseCallers(
  root: string,
  graph: ModuleGraph,
  collector: CallerFactsCollector,
  context: CallerContext,
): CallerAnalysis {
  const sources = new Set(graph.files.map((file) => file.path));
  const exists = exactFileExists(root);
  const resolved = (from: string, specifier: string): string | null => {
    const resolution = resolveSpecifier(from, specifier, sources, exists);
    return "error" in resolution ? null : resolution.to;
  };
  const finder = new TargetFinder(collector.shapes, context, (from, specifier) => {
    const to = isRelativeSpecifier(specifier) ? resolved(from, specifier) : null;
    return to !== null && sources.has(to) ? to : null;
  });

  const through = new Map<string, Set<string>>();
  const doorEdges = new Map<string, number>();
  const pastDoors: PastDoor[] = [];
  const loads: CallerLoad[] = [];
  const edges: CallerEdge[] = [];
  const forbidden: CallerEdge[] = [];
  const entryEdges = new Map<string, number>();
  const unread = [...graph.treeFiles, ...listFilesBelow(root, OUTSIDE_CALLERS)]
    .filter((path) => CODE_FILE.test(path) && !isSourcePath(path))
    .toSorted(compareCodeUnits);
  const unreadPaths = new Set(unread);
  const known = new Set(
    context.records.flatMap((record) =>
      record.form === "edge" ? [`${record.file}\u0000${record.target}`] : [],
    ),
  );

  for (const [file, facts] of collector.callers) {
    const { caller } = facts;
    for (const [form, count] of facts.forms) loads.push({ file, form, count });
    for (const { specifier, name } of facts.taken) {
      const source = resolved(file, specifier);
      if (source === null || !sources.has(source)) continue;
      for (const target of finder.of(source, name)) {
        if (!isCorePath(target)) continue;
        const key = `${file}\u0000${target}`;
        const via = through.get(key) ?? new Set<string>();
        if (source !== target) via.add(source);
        through.set(key, via);
      }
    }
    const reached = new Set<string>();
    for (const specifier of facts.specifiers) {
      const to = resolved(file, specifier);
      if (to !== null) reached.add(to);
    }
    const byRequire = new Set([...facts.required].map((specifier) => resolved(file, specifier)));
    for (const to of reached) {
      const path = to.startsWith(REPOSITORY_PREFIX) ? to.slice(REPOSITORY_PREFIX.length) : to;
      const other = collector.callers.get(path)?.caller ?? null;
      if (isCorePath(path) && sources.has(path)) {
        const shimTarget = context.shims.get(path);
        const module = unitOf(shimTarget ?? path)!;
        if (!context.declared.has(module)) continue;
        const door = doorOf(module);
        if (path === door) increment(doorEdges, caller);
        else if (byRequire.has(path) && !known.has(`${file}\u0000${path}`)) {
          pastDoors.push({ file, target: path, module, door });
        }
        continue;
      }
      if (other === caller) continue;
      if (other === null || other === PLUGINS) {
        // A file the gate does not read has a finding of its own.
        const reported =
          unreadPaths.has(path) && (caller === PLUGINS || callerOf(path) !== PLUGINS);
        if (CODE_FILE.test(path) && !reported) {
          forbidden.push({ file, target: path });
        }
        continue;
      }
      const betweenEntries = file.startsWith(SOURCE_PREFIX) && path.startsWith(SOURCE_PREFIX);
      increment(entryEdges, caller);
      if (!betweenEntries) edges.push({ file, target: path });
    }
  }

  const targets: CallerTarget[] = [...through]
    .map(([key, via]) => {
      const [file, target] = key.split("\u0000") as [string, string];
      return {
        caller: collector.callers.get(file)!.caller,
        file,
        target,
        through: [...via].toSorted(compareCodeUnits),
      };
    })
    .toSorted(compareEdges);

  /** Where `file` uses what it takes from `target`, by any of its imports of it. */
  const useOf = (file: string, target: string): NameUse => {
    const found = [...(collector.callers.get(file)?.uses ?? [])]
      .filter(
        ([specifier]) => isRelativeSpecifier(specifier) && resolved(file, specifier) === target,
      )
      .map(([, use]) => use);
    return { atLoad: found.some((use) => use.atLoad), sync: found.some((use) => use.sync) };
  };
  const ownerOf = (path: string): string | null => context.moduleOf.get(path) ?? null;
  const names = [...new Set([...collector.callers.values()].map((facts) => facts.caller))].toSorted(
    compareCodeUnits,
  );
  const figures = names.map((name): [string, CallerFigures] => {
    const own = targets.filter((target) => target.caller === name);
    const files = new Set(own.map((target) => target.target));
    const inner = new Map<string, number>();
    const shims = new Map<string, number>();
    const owners = new Map<string, number>();
    const forms = new Map<string, number>();
    let withoutOwner = 0;
    for (const record of context.records) {
      if (record.form !== "edge" || callerOf(record.file) !== name) continue;
      if (record.rule === "R4") {
        increment(shims, unitOf(context.shims.get(record.target) ?? record.target)!);
      } else increment(inner, unitOf(record.target)!);
    }
    for (const { file, target, module } of pastDoors) {
      if (callerOf(file) === name) increment(context.shims.has(target) ? shims : inner, module);
    }
    for (const file of files) {
      const owner = ownerOf(file);
      if (owner === null) withoutOwner += 1;
      else increment(owners, owner);
    }
    for (const load of loads)
      if (callerOf(load.file) === name) increment(forms, load.form, load.count);
    return [
      name,
      {
        doorEdges: doorEdges.get(name) ?? 0,
        innerByModule: sorted(inner),
        shimByModule: sorted(shims),
        listedTargets: byScope(files),
        listedEdges: byScope(own.map((target) => target.target)),
        listedByOwner: sorted(owners),
        withoutOwner,
        unresolvedLoads: sorted(forms),
        entryEdges: entryEdges.get(name) ?? 0,
      },
    ];
  });

  return {
    names,
    targets,
    loads: loads.toSorted(
      (a, b) => compareCodeUnits(a.file, b.file) || compareCodeUnits(a.form, b.form),
    ),
    edges: edges.toSorted(compareEdges),
    innerEdges: context.records
      .flatMap((record) =>
        record.form === "edge" && record.rule === "D1" && callerOf(record.file) !== null
          ? [{ file: record.file, target: record.target, ...useOf(record.file, record.target) }]
          : [],
      )
      .toSorted(compareEdges),
    forbidden: forbidden.toSorted(compareEdges),
    pastDoors: pastDoors.toSorted(compareEdges),
    unread,
    ambiguous: OUTSIDE_CALLERS.filter(
      (name) =>
        names.includes(name) &&
        graph.units.some((unit) => unit.kind === "entry" && unit.name === name),
    ),
    figures: Object.fromEntries(figures),
    ownerOf,
  };
}
