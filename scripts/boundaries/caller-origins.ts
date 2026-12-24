/**
 * Where a new line of a caller's list, or an import a declaration records
 * for a caller, comes from (rule D7).
 *
 * A path or a file name proves nothing: one deleted file could pay for any
 * new one. So the names decide. A name has its origin in a file on the
 * base list of the caller that declared it there and is gone or no longer
 * declares it.
 *
 * The base is read only when a target would be refused otherwise, and
 * then only the files that can give the origin, all at once. A file whose
 * text cannot be read or parsed gives no origin and is named.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-api";

import type { BaseSnapshot } from "./base.ts";
import type { ListRead } from "./caller-list-read.ts";
import { type DeclaredName, type NameSource, TargetFinder } from "./caller-names.ts";
import { callerOf, takenFacts, type CallerAnalysis, type CallerEdge } from "./callers.ts";
import { exportShape, type ExportShape, type Taken } from "./export-shape.ts";
import { WHOLE_FILE } from "./imported-names.ts";
import { moduleOfLine, shimOfLine } from "./recording.ts";
import { isRelativeSpecifier, resolveSpecifier } from "./resolve.ts";
import { storeEntries, type BoundariesStore } from "./store.ts";
import { compareCodeUnits, type Breach } from "./types.ts";
import { isCorePath, isSourcePath, SOURCE_PREFIX, unitOf } from "./units.ts";

/** Whether the base accounts for a target: from where, or why not (empty when there is nothing to add). */
export type Origin =
  | { readonly accepted: true; readonly from: string }
  | { readonly accepted: false; readonly why: string };

const ACCEPTED_AS_BEFORE: Origin = { accepted: true, from: "it is an import of the base" };
const NOTHING_SHOWN = "it declares no name, so nothing shows its origin";

export interface OriginInputs {
  readonly root: string;
  readonly analysis: CallerAnalysis;
  readonly snapshot: BaseSnapshot;
  /** The lists of the base, by caller. */
  readonly lists: ReadonlyMap<string, ListRead<string>>;
  readonly store: BoundariesStore;
  /** Whether an import edge of the tree inherits an entry of the base (rule B1). */
  readonly inherits: (edge: Breach) => boolean;
}

interface BaseFile {
  readonly shape: ExportShape;
  readonly taken: ReadonlyArray<Taken>;
}

/** The source files of the base, parsed. What is asked for and not read yet is noted, for one more round. */
class BaseFiles {
  private readonly files = new Map<string, BaseFile | null>();
  private readonly missing = new Set<string>();

  constructor(private readonly snapshot: BaseSnapshot) {}

  /** The file, `null` when its text cannot be read or parsed, `undefined` when it is not read yet. */
  get(path: string): BaseFile | null | undefined {
    const file = this.files.get(path);
    if (file === undefined) this.missing.add(path);
    return file;
  }

  /** The result of `compute` once every file it asks for has been read; each round is one read. */
  settle<T>(compute: () => T): T {
    for (;;) {
      this.missing.clear();
      const result = compute();
      if (this.missing.size === 0) return result;
      this.load([...this.missing]);
    }
  }

  private load(paths: ReadonlyArray<string>): void {
    const texts = this.snapshot.sources.read(paths);
    for (const path of paths) {
      const text = texts.get(path);
      this.files.set(path, text === undefined ? null : parsed(path, text));
    }
  }
}

function parsed(path: string, text: string): BaseFile | null {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const { parseDiagnostics } = file as unknown as {
    parseDiagnostics?: ReadonlyArray<unknown>;
  };
  if ((parseDiagnostics?.length ?? 0) > 0) return null;
  return { shape: exportShape(file), taken: takenFacts(file).taken };
}

function namesOf(entries: ReadonlyArray<DeclaredName>): string[] {
  return entries.map(({ name }) => name);
}

function without(names: ReadonlyArray<string>): string {
  const shown = names.map((name) => (name === WHOLE_FILE ? "of the whole file" : name));
  const unique = [...new Set(shown)].toSorted(compareCodeUnits);
  return unique.length === 1
    ? `the name ${unique[0]} has no origin in the base`
    : `the names ${unique.join(", ")} have no origin in the base`;
}

/** Answers, for one run with a base, where the new targets of the callers come from. */
export class CallerOrigins {
  private readonly baseModules: ReadonlySet<string>;
  private readonly base: BaseFiles;
  private readonly baseFinder: TargetFinder;
  private readonly baseSource: NameSource;
  private readonly tree: TargetFinder;
  /** The tree as if the modules this change declares were not declared. */
  private readonly undeclared: TargetFinder;
  /**
   * The modules of the base whose declaration this change takes back. A change
   * that also declares a module moves modules, and takes none back.
   */
  private readonly takenBack: ReadonlySet<string>;
  /** The base as if those modules had not been declared. */
  private readonly baseReopened: TargetFinder;
  /** The D1 and R4 entries of the callers in the base, as `<caller>\0<target>`. */
  private readonly pastDoors: ReadonlySet<string>;
  /** The listed files of the base that are gone or changed, by caller. */
  private readonly candidates = new Map<string, ReadonlyArray<string>>();

  constructor(private readonly inputs: OriginInputs) {
    const { analysis, snapshot, store } = inputs;
    const named = (read: (line: string) => string | null): Set<string> =>
      new Set(store.recorded.lines.map(read).filter((name): name is string => name !== null));
    this.baseModules = named(moduleOfLine);
    const shims = named(shimOfLine);
    const { inventory } = snapshot;
    const sources = new Set(
      [...inventory].filter((path) => path.startsWith(SOURCE_PREFIX) && isSourcePath(path)),
    );
    const files = new BaseFiles(snapshot);
    const sourceOf = (from: string, specifier: string): string | null => {
      if (!isRelativeSpecifier(specifier)) return null;
      const found = resolveSpecifier(from, specifier, sources, (path) => inventory.has(path));
      return "error" in found || !sources.has(found.to) ? null : found.to;
    };
    this.base = files;
    this.baseSource = {
      shapeOf: (path) => files.get(path)?.shape,
      shimTargetOf: (path) => {
        const star = shims.has(path) ? files.get(path)?.shape.stars[0] : undefined;
        return star === undefined ? undefined : (sourceOf(path, star) ?? undefined);
      },
      sourceOf,
      declared: this.baseModules,
    };
    this.baseFinder = new TargetFinder(this.baseSource);
    this.tree = new TargetFinder(analysis.tree);
    this.undeclared = new TargetFinder({
      ...analysis.tree,
      declared: new Set([...analysis.tree.declared].filter((name) => this.baseModules.has(name))),
    });
    const declaresAnother = [...analysis.tree.declared].some((name) => !this.baseModules.has(name));
    this.takenBack = new Set(
      declaresAnother
        ? []
        : [...this.baseModules].filter((name) => !analysis.tree.declared.has(name)),
    );
    this.baseReopened = new TargetFinder({
      ...this.baseSource,
      declared: new Set([...this.baseModules].filter((name) => !this.takenBack.has(name))),
    });
    this.pastDoors = new Set(
      storeEntries(store).flatMap((entry) =>
        entry.form === "edge" && (entry.rule === "D1" || entry.rule === "R4")
          ? [`${callerOf(entry.file)}\u0000${entry.target}`]
          : [],
      ),
    );
  }

  /** Whether the base accounts for a line `target` that it lacks in the list of `caller`. */
  target(caller: string, target: string): Origin {
    if (this.pastDoors.has(`${caller}\u0000${target}`)) {
      return { accepted: true, from: "the base recorded an import of it past a door" };
    }
    const taken = this.inputs.analysis.targets.filter(
      (entry) => entry.caller === caller && entry.target === target,
    );
    if (taken.length === 0) return { accepted: false, why: "" };
    const inBase = this.inputs.snapshot.inventory.has(target);
    if (this.takenBack.size > 0) {
      const origin = this.reopened(
        target,
        taken.map((entry) => entry.file),
      );
      if (origin.accepted || inBase) return origin;
    }
    if (inBase) return { accepted: false, why: "" };
    const names = taken
      .flatMap((entry) => entry.names)
      .flatMap((name) => (name === WHOLE_FILE ? this.tree.held(target) : [name]));
    if (names.length === 0) return { accepted: false, why: NOTHING_SHOWN };
    const listed = this.changedOf(caller);
    return this.base.settle(() => {
      const from = new Set<string>();
      const lost: string[] = [];
      for (const name of names) {
        if (name === WHOLE_FILE) {
          const whole = this.wholeOrigins(listed, target);
          if (whole.lost) lost.push(name);
          for (const file of whole.origins) from.add(file);
          continue;
        }
        const origins = listed.filter((file) => this.lostName(file, name));
        if (origins.length === 0) lost.push(name);
        for (const file of origins) from.add(file);
      }
      if (lost.length > 0) return { accepted: false, why: this.refusal(lost, listed) };
      return {
        accepted: true,
        from: `it follows ${[...from].toSorted(compareCodeUnits).join(", ")}`,
      };
    });
  }

  /**
   * Whether the callers took in the base what they take of `target` now, once
   * the modules whose declaration this change takes back are read as open.
   * The base has passed the gate, so what the same file reached there was
   * on its list, had an entry, or lay behind the door of such a module. A
   * file the base held accounts only for itself: a name that moves into it
   * would open the rest of that file.
   */
  private reopened(target: string, files: ReadonlyArray<string>): Origin {
    const { analysis, snapshot } = this.inputs;
    const now = files
      .flatMap((file) => this.expand(this.tree, analysis.takenBy(file)))
      .filter((entry) => entry.file === target);
    const known = files.filter((file) => snapshot.inventory.has(file));
    return this.base.settle(() => {
      const before = known.flatMap((file) => this.takenBefore(file, this.baseReopened));
      const lost = this.lostOf(now, before, snapshot.inventory.has(target) ? null : this.tree);
      return lost.length === 0
        ? ACCEPTED_AS_BEFORE
        : { accepted: false, why: this.whyLost(lost, known) };
    });
  }

  /** The module that holds an inner file, when this change declares it. */
  newModuleOf(target: string): string | null {
    const module = unitOf(target);
    return module === null || this.baseModules.has(module) ? null : module;
  }

  /** Whether the base accounts for an import past the door of a module this change declares. */
  inner({ file, target }: CallerEdge): Origin {
    const { root, analysis, snapshot, inherits } = this.inputs;
    if (inherits({ form: "edge", rule: "D1", file, target, external: false })) {
      return ACCEPTED_AS_BEFORE;
    }
    if (!snapshot.inventory.has(file)) {
      return {
        accepted: false,
        why: "the caller file is new in this change; move it in a change of its own",
      };
    }
    // The same bytes import the same names of the same paths.
    if (!snapshot.sources.differs(file, readFileSync(join(root, ...file.split("/"))))) {
      return ACCEPTED_AS_BEFORE;
    }
    const listed = new Set(this.inputs.lists.get(callerOf(file) ?? "")?.entries);
    const now = this.expand(
      this.undeclared,
      analysis.takenBy(file).filter((entry) => entry.file === target),
    );
    return this.base.settle(() => {
      const before = this.takenBefore(file, this.baseFinder).filter((entry) =>
        listed.has(entry.file),
      );
      const lost = this.lostOf(now, before, this.undeclared);
      if (lost.length === 0) return ACCEPTED_AS_BEFORE;
      return {
        accepted: false,
        why: this.whyLost(lost, [file, ...this.rawOfBase(file).map((entry) => entry.file)]),
      };
    });
  }

  /** What a caller file of the base takes, each name with the source file its import names. */
  private rawOfBase(file: string): DeclaredName[] {
    return (this.base.get(file)?.taken ?? []).flatMap(({ specifier, name }) => {
      const source = this.baseSource.sourceOf(file, specifier);
      return source === null ? [] : [{ file: source, name }];
    });
  }

  /** The names a caller file took in the base, each with the file that declares it. */
  private takenBefore(file: string, finder: TargetFinder): DeclaredName[] {
    // A name of a file that cannot be parsed counts for that file, so ask whether it declares it.
    return this.expand(finder, this.rawOfBase(file)).filter(({ file: holder, name }) =>
      name === WHOLE_FILE ? Boolean(this.base.get(holder)) : finder.holds(holder, name),
    );
  }

  /**
   * The names of `now` that no name of `before` accounts for: the same name of
   * the same file, or with `follows`, the tree, of a file that holds it no
   * longer. A file without a name of its own accounts only for itself.
   */
  private lostOf(
    now: ReadonlyArray<DeclaredName>,
    before: ReadonlyArray<DeclaredName>,
    follows: TargetFinder | null,
  ): DeclaredName[] {
    return now.filter(
      ({ file, name }) =>
        !before.some(
          (old) =>
            old.name === name &&
            (old.file === file ||
              (follows !== null && name !== WHOLE_FILE && !follows.holds(old.file, name))),
        ),
    );
  }

  private whyLost(lost: ReadonlyArray<DeclaredName>, files: ReadonlyArray<string>): string {
    return lost.every(({ name }) => name === WHOLE_FILE)
      ? NOTHING_SHOWN
      : this.refusal(namesOf(lost), files);
  }

  /**
   * The names behind `taken`, each with the file it counts for; a whole file
   * stands for every name it holds, and for itself when it holds none.
   */
  private expand(finder: TargetFinder, taken: ReadonlyArray<DeclaredName>): DeclaredName[] {
    return taken
      .flatMap(({ file, name }) => finder.of(file, name))
      .filter(({ file }) => isCorePath(file))
      .flatMap((entry) => {
        if (entry.name !== WHOLE_FILE) return [entry];
        const held = finder.held(entry.file);
        return held.length === 0 ? [entry] : held.map((name) => ({ file: entry.file, name }));
      });
  }

  /** Whether `file` held `name` in the base and holds it no longer. */
  private lostName(file: string, name: string): boolean {
    return this.baseFinder.holds(file, name) && !this.tree.holds(file, name);
  }

  /** Whether `file` held the star over the declared module `star` in the base and holds it no longer. */
  private hasLostStar(file: string, star: string): boolean {
    return (
      this.baseFinder.declaredStarTargets(file).includes(star) &&
      !this.tree.declaredStarTargets(file).includes(star)
    );
  }

  /**
   * The listed files that account for every declared module star of `target`,
   * each star from a file that held it in the base and holds it no longer.
   */
  private wholeOrigins(
    listed: ReadonlyArray<string>,
    target: string,
  ): { readonly origins: ReadonlyArray<string>; readonly lost: boolean } {
    const stars = this.tree.declaredStarTargets(target);
    const origins = new Set<string>();
    let lost = stars.length === 0;
    for (const star of stars) {
      const found = listed.filter((file) => this.hasLostStar(file, star));
      if (found.length === 0) lost = true;
      for (const file of found) origins.add(file);
    }
    return { origins: [...origins], lost };
  }

  /** The files on the base list of `caller` that are gone or changed. */
  private changedOf(caller: string): ReadonlyArray<string> {
    const known = this.candidates.get(caller);
    if (known !== undefined) return known;
    const { root, analysis, snapshot, lists } = this.inputs;
    const changed = (lists.get(caller)?.entries ?? []).filter(
      (path) =>
        analysis.tree.shapeOf(path) === undefined ||
        snapshot.sources.differs(path, readFileSync(join(root, ...path.split("/")))),
    );
    this.candidates.set(caller, changed);
    return changed;
  }

  /** Why `names` are refused, with the files of the base that could have told more. */
  private refusal(names: ReadonlyArray<string>, files: ReadonlyArray<string>): string {
    const unreadable = [...new Set(files)].filter((path) => this.base.get(path) === null);
    if (unreadable.length === 0) return without(names);
    return `${without(names)}; the base text of ${unreadable.join(", ")} cannot be read or parsed`;
  }
}
