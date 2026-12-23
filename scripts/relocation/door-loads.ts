/**
 * The load guard of `--by-load-points`: what each load point loads
 * before a rewrite and after it, and in which order, over all retargets
 * together. A piece that adds a file to a point is kept; a file with a
 * top-level effect or a package that a point would lose keeps the first
 * statement that still loads it; two files that change places although
 * one writes what the other reads or writes keep the statement that
 * moves them. Two imports on demand that are under way at once
 * (`load-starts.ts`) run their files in either order; a rewrite that
 * makes this matter where it did not before is kept as well.
 *
 * The walk is the one of the runtime: depth first, the imports of a file
 * in source order, each file after everything it loads.
 */

import { stronglyConnected } from "../boundaries/cycles.ts";
import { isLoadTreePath } from "../boundaries/load-points.ts";
import {
  groupsOf,
  kindOfNames,
  type MovableStatement,
  type Piece,
  type RequestedName,
} from "./door-statements.ts";
import { SHARED_PLACES, UNPROVED } from "./load-effects.ts";
import type { Begun, Race } from "./load-starts.ts";
import type { DoorsKeepReason } from "./types.ts";

/** One import of a file as the load graph sees it; `external` for a package or a file outside it. */
export interface LoadImport {
  readonly to: string;
  readonly external: boolean;
}

/** What the load guard reads: the loading statements of each file, the load points and the effects. */
export interface LoadInputs {
  /** Per file, in source order, each static statement the runtime loads something for. */
  readonly slots: ReadonlyMap<string, ReadonlyArray<LoadImport | MovableStatement>>;
  /**
   * The same for every static statement that is not type-only as written.
   * The measured load sets of rule D6 count one the runtime drops.
   */
  readonly written: ReadonlyMap<string, ReadonlyArray<LoadImport | MovableStatement>>;
  /** Per statement, the names the runtime loads its target for. */
  readonly loadedNames: ReadonlyMap<MovableStatement, ReadonlySet<RequestedName>>;
  readonly statements: ReadonlyArray<MovableStatement>;
  readonly points: ReadonlyArray<string>;
  readonly hasEffect: (path: string) => boolean;
  /** The files that some import on demand names. */
  readonly onDemand: ReadonlyArray<string>;
  /** What a file or a package reads and writes as it runs (`load-effects.ts`). */
  readonly effectOf: (target: LoadImport) => number;
  /** The files that wait at their top level. */
  readonly waiting: ReadonlyArray<string>;
  /** The pairs of imports on demand that may be under way at once. */
  readonly races: ReadonlyArray<Race>;
}

/** Whether something is loaded for these names of a statement. */
type LoadsFor = (statement: MovableStatement, names: ReadonlyArray<RequestedName>) => boolean;

/** The answer of the runtime. */
function atRunTime(inputs: LoadInputs): LoadsFor {
  return (statement, names) => {
    if (statement.kind !== "value") return false;
    if (statement.names.length === 0) return true;
    const loaded = inputs.loadedNames.get(statement);
    return loaded !== undefined && names.some((name) => loaded.has(name));
  };
}

/** The answer of the measured load sets. */
const asWritten: LoadsFor = (statement, names) => kindOfNames(statement, names) === "value";

/** The files and packages of the tree as numbers, with their targets before and after the rewrite. */
class LoadGraph {
  readonly labels: string[] = [];
  readonly before: number[][] = [];
  readonly after: number[][] = [];
  private readonly ids = new Map<string, number>();
  private readonly externals = new Set<number>();
  private readonly met: number[] = [];
  private round = 0;

  constructor(
    private readonly slots: LoadInputs["slots"],
    private readonly loadsFor: LoadsFor,
  ) {
    for (const [path, own] of slots) {
      const at = this.id(path);
      this.before[at] = own.map((slot) =>
        "pieces" in slot ? this.id(slot.oldTarget) : this.id(slot.to, slot.external),
      );
      this.refresh(path);
    }
  }

  id(label: string, external = false): number {
    const key = external ? `\u0000${label}` : label;
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.labels.length;
      this.ids.set(key, id);
      this.labels.push(label);
      this.before.push([]);
      this.after.push([]);
      this.met.push(0);
      if (external) this.externals.add(id);
    }
    return id;
  }

  isExternal(id: number): boolean {
    return this.externals.has(id);
  }

  /** Read the targets of a file again, after a piece of it was kept. */
  refresh(path: string): void {
    this.after[this.id(path)] = (this.slots.get(path) ?? []).flatMap((slot) => {
      if (!("pieces" in slot)) return [this.id(slot.to, slot.external)];
      return groupsOf(slot)
        .filter((group) => this.loadsFor(slot, group.names))
        .map((group) => this.id(group.target));
    });
  }

  /** What `start` loads in the order it runs, up to `until`, and the way that leads there. */
  run(
    start: number,
    targets: ReadonlyArray<ReadonlyArray<number>>,
    until = -1,
  ): { readonly ran: number[]; readonly way: number[] } {
    this.round += 1;
    const { met, round } = this;
    const ran: number[] = [];
    const way = [start];
    const next = [0];
    met[start] = round;
    while (way.length > 0) {
      const top = way.length - 1;
      const node = way[top]!;
      const list = targets[node]!;
      let at = next[top]!;
      while (at < list.length && met[list[at]!] === round) at += 1;
      if (at < list.length) {
        next[top] = at + 1;
        met[list[at]!] = round;
        way.push(list[at]!);
        next.push(0);
        continue;
      }
      ran.push(node);
      if (node === until) break;
      way.pop();
      next.pop();
    }
    return { ran, way };
  }

  /** The file `id` and every file that loads it. */
  dependents(id: number, targets: ReadonlyArray<ReadonlyArray<number>>): Set<number> {
    const importers = new Map<number, number[]>();
    for (const [from, list] of targets.entries()) {
      for (const to of list) importers.set(to, [...(importers.get(to) ?? []), from]);
    }
    const found = new Set([id]);
    for (const file of found) for (const from of importers.get(file) ?? []) found.add(from);
    return found;
  }

  cyclic(targets: ReadonlyArray<ReadonlyArray<number>>): number[] {
    const nodes = this.labels.map((_, id) => String(id));
    return stronglyConnected(nodes, (id) => targets[Number(id)]!.map(String))
      .flat()
      .map(Number);
  }
}

function statementsByImporter(
  inputs: LoadInputs,
  graph: LoadGraph,
): Map<number, MovableStatement[]> {
  const byImporter = new Map<number, MovableStatement[]>();
  for (const statement of inputs.statements) {
    const importer = graph.id(statement.importer);
    const known = byImporter.get(importer);
    if (known === undefined) byImporter.set(importer, [statement]);
    else known.push(statement);
  }
  return byImporter;
}

/** Pieces of one statement that are to be kept together. */
interface Cause {
  readonly statement: MovableStatement;
  readonly pieces: ReadonlyArray<Piece>;
}

/** Judges the retargets of one run. */
class LoadGuard {
  private readonly graph: LoadGraph;
  private readonly points: ReadonlyArray<number>;
  private readonly dynamic: ReadonlyArray<{ statement: MovableStatement; piece: Piece }>;
  private readonly byImporter: ReadonlyMap<number, ReadonlyArray<MovableStatement>>;
  private readonly loadsFor: LoadsFor;
  private readonly bits: number[] = [];
  private readonly waits: ReadonlySet<number>;
  /** The files that some import on demand loads in the tree as it is. */
  private readonly late: ReadonlySet<number>;
  private changed = false;

  constructor(private readonly inputs: LoadInputs) {
    this.loadsFor = atRunTime(inputs);
    this.graph = new LoadGraph(inputs.slots, this.loadsFor);
    this.waits = new Set(inputs.waiting.map((path) => this.graph.id(path)));
    const late = new Set(inputs.onDemand.map((path) => this.graph.id(path)));
    for (const id of late) for (const target of this.graph.before[id]!) late.add(target);
    this.late = late;
    this.byImporter = statementsByImporter(inputs, this.graph);
    this.dynamic = inputs.statements
      .filter((statement) => statement.kind === "dynamic")
      .flatMap((statement) =>
        statement.pieces
          .filter((piece) => piece.kept === null)
          .map((piece) => ({ statement, piece })),
      );
    // What the product loads is judged first: a test then asks for what is left.
    const paths = [...new Set([...inputs.points, ...this.dynamic.map(({ piece }) => piece.home)])];
    this.points = [
      ...paths.filter((path) => isLoadTreePath(path)),
      ...paths.filter((path) => !isLoadTreePath(path)),
    ].map((path) => this.graph.id(path));
  }

  private label(id: number): string {
    return this.graph.labels[id]!;
  }

  private keep({ statement, pieces }: Cause, reason: DoorsKeepReason, detail: string): void {
    for (const piece of pieces) piece.kept ??= { reason, detail };
    this.changed = true;
    this.graph.refresh(statement.importer);
  }

  /** The pieces of a statement that move and that the runtime loads something for. */
  private moving(statement: MovableStatement): Piece[] {
    return statement.pieces.filter(
      (piece) => piece.kept === null && this.loadsFor(statement, piece.names),
    );
  }

  judge(): void {
    this.keepGains(this.inputs.slots, this.loadsFor);
    this.keepGains(this.inputs.written, asWritten);
    do {
      this.changed = false;
      this.keepLosses();
      this.keepOrder();
      this.keepDynamic();
      this.keepWaits();
      // The costliest check waits until the others have nothing left to keep.
      if (!this.changed) this.keepRaces();
    } while (this.changed);
  }

  /**
   * A point gains a file exactly when a moved statement leads from a file
   * the point loads to one it does not load, whatever else moves.
   */
  private keepGains(slots: LoadInputs["slots"], loadsFor: LoadsFor): void {
    const graph = new LoadGraph(slots, loadsFor);
    const byImporter = statementsByImporter(this.inputs, graph);
    for (const point of this.points.map((id) => this.label(id))) {
      const loaded = new Set(graph.run(graph.id(point), graph.before).ran);
      for (const importer of loaded) {
        for (const statement of byImporter.get(importer) ?? []) {
          for (const piece of statement.pieces) {
            if (piece.kept !== null || !loadsFor(statement, piece.names)) continue;
            if (loaded.has(graph.id(piece.home))) continue;
            const detail = `${point} gains ${piece.home}`;
            this.keep({ statement, pieces: [piece] }, "load", detail);
          }
        }
      }
    }
  }

  /**
   * A package, or a file with an effect, of `old` that `now` does not hold.
   * A file that only reads counts when an import on demand can load it
   * later: it then reads what others have written in the meantime.
   */
  private lost(old: ReadonlyArray<number>, now: ReadonlySet<number>): number | undefined {
    return old.find(
      (id) =>
        !now.has(id) &&
        (this.graph.isExternal(id) ||
          this.inputs.hasEffect(this.label(id)) ||
          (this.late.has(id) && this.effect(id) !== 0)),
    );
  }

  private keepLosses(): void {
    for (const point of this.points) {
      const old = this.graph.run(point, this.graph.before).ran;
      for (;;) {
        const now = new Set(this.graph.run(point, this.graph.after).ran);
        const missing = this.lost(old, now);
        if (missing === undefined) break;
        const detail = `${this.label(point)} loses ${this.label(missing)}`;
        const statement = this.causeOfLoss(point, now, missing);
        if (statement === undefined) throw new Error(`${detail} by no statement`);
        this.keep({ statement, pieces: statement.pieces }, "load", detail);
      }
    }
  }

  /** The first statement that led to `missing`; for a test, one of its own before any other. */
  private causeOfLoss(
    point: number,
    now: ReadonlySet<number>,
    missing: number,
  ): MovableStatement | undefined {
    const isCause = (statement: MovableStatement): boolean => {
      if (!now.has(this.graph.id(statement.importer))) return false;
      const target = this.graph.id(statement.oldTarget);
      if (now.has(target) || this.moving(statement).length === 0) return false;
      return this.graph.run(target, this.graph.before).ran.includes(missing);
    };
    const own = isLoadTreePath(this.label(point)) ? [] : (this.byImporter.get(point) ?? []);
    return own.find(isCause) ?? this.inputs.statements.find(isCause);
  }

  private effect(id: number): number {
    this.bits[id] ??= this.inputs.effectOf({
      to: this.label(id),
      external: this.graph.isExternal(id),
    });
    return this.bits[id];
  }

  /**
   * Two files that changed places although one writes what the other reads
   * or writes, the one that now runs first in front.
   */
  private swapped(
    old: ReadonlyArray<number>,
    now: ReadonlyArray<number>,
  ): readonly [number, number] | null {
    const placeOf = new Map(old.map((id, index) => [id, index]));
    const latest = SHARED_PLACES.map(() => ({ written: -1, touched: -1 }));
    for (const id of now) {
      const at = placeOf.get(id);
      if (at === undefined) continue;
      const bits = this.effect(id);
      for (const [index, { reads, writes }] of SHARED_PLACES.entries()) {
        if ((bits & (reads | writes)) === 0) continue;
        const seen = latest[index]!;
        const doesWrite = (bits & writes) !== 0;
        const against = doesWrite ? seen.touched : seen.written;
        if (against > at) return [old[against]!, id];
        seen.touched = Math.max(seen.touched, at);
        if (doesWrite) seen.written = Math.max(seen.written, at);
      }
    }
    return null;
  }

  private keepOrder(): void {
    // The file a cycle is entered through decides which of its files runs first.
    for (const targets of [this.graph.before, this.graph.after]) {
      for (const id of this.graph.cyclic(targets)) this.bits[id] = UNPROVED;
    }
    for (const point of this.points) {
      const old = this.graph.run(point, this.graph.before).ran;
      for (;;) {
        const now = this.graph.run(point, this.graph.after).ran;
        const pair = this.swapped(old, now);
        if (pair === null) break;
        const [first, second] = pair.map((id) => this.label(id));
        const detail = `${this.label(point)} runs ${first} before ${second}`;
        const cause = this.causeOfOrder(point, pair) ?? this.anyMoved(now);
        if (cause === undefined) throw new Error(`${detail} by no statement`);
        this.keep(cause, "order", detail);
      }
    }
  }

  /**
   * The statement that moves two files past each other. It lies on the way
   * that now leads to the file that runs too early, or on the way that led
   * to the one that runs too late. The deepest one changes the least, and
   * for a test one outside the product comes first.
   */
  private causeOfOrder(point: number, [early, late]: readonly [number, number]): Cause | undefined {
    const { graph } = this;
    const found: Array<Cause & { readonly certain: boolean }> = [];
    const ahead = graph.run(point, graph.after, early).way;
    for (let index = ahead.length - 1; index > 0; index -= 1) {
      for (const statement of this.byImporter.get(ahead[index - 1]!) ?? []) {
        const pieces = this.moving(statement).filter(
          (piece) => graph.id(piece.home) === ahead[index],
        );
        if (pieces.length === 0) continue;
        const old = graph.run(graph.id(statement.oldTarget), graph.before).ran;
        found.push({ statement, pieces, certain: !old.includes(early) });
      }
    }
    const behind = graph.run(point, graph.before, late).way;
    for (let index = behind.length - 1; index > 0; index -= 1) {
      for (const statement of this.byImporter.get(behind[index - 1]!) ?? []) {
        if (graph.id(statement.oldTarget) !== behind[index]) continue;
        const pieces = this.moving(statement);
        if (pieces.length > 0) found.push({ statement, pieces, certain: false });
      }
    }
    const outside = isLoadTreePath(this.label(point))
      ? []
      : found.filter(({ statement }) => !isLoadTreePath(statement.importer));
    const pool = outside.length > 0 ? outside : found;
    return pool.find((cause) => cause.certain) ?? pool[0];
  }

  /** Inside a cycle the ways do not tell: any moved statement that ran goes back. */
  private anyMoved(ran: ReadonlyArray<number>): Cause | undefined {
    for (const file of ran) {
      for (const statement of this.byImporter.get(file) ?? []) {
        const pieces = this.moving(statement);
        if (pieces.length > 0) return { statement, pieces };
      }
    }
    return undefined;
  }

  /** An import on demand moves only when the new file loads the same in the same order. */
  private keepDynamic(): void {
    for (const { statement, piece } of this.dynamic) {
      if (piece.kept !== null) continue;
      const target = this.graph.id(statement.oldTarget);
      const home = this.graph.id(piece.home);
      const old = this.graph.run(target, this.graph.before).ran;
      const next = this.graph.run(home, this.graph.after).ran;
      const known = new Set(old);
      const gained = [home, ...next].find((id) => !known.has(id));
      const missing = this.lost(old, new Set(next));
      const others = (ran: number[]): number[] => ran.filter((id) => id !== target && id !== home);
      const what = `the import of ${statement.oldTarget} on demand`;
      const cause = { statement, pieces: [piece] };
      if (gained !== undefined) this.keep(cause, "load", `${what} gains ${this.label(gained)}`);
      else if (missing !== undefined) {
        this.keep(cause, "load", `${what} loses ${this.label(missing)}`);
      } else {
        const pair = this.swapped(others(old), others(next));
        if (pair === null) continue;
        const [first, second] = pair.map((id) => this.label(id));
        this.keep(cause, "order", `${what} runs ${first} before ${second}`);
      }
    }
  }

  /** The file an import on demand names after the rewrite. */
  private targetAfter({ importer, target }: Begun): number {
    const moved = this.dynamic.find(
      ({ statement, piece }) =>
        piece.kept === null && statement.importer === importer && statement.oldTarget === target,
    );
    return this.graph.id(moved?.piece.home ?? target);
  }

  /**
   * Two files that run in one order or the other after `from` has loaded,
   * depending on which of two imports is read first.
   */
  private collision(
    [from, one, other]: ReadonlyArray<number>,
    targets: ReadonlyArray<ReadonlyArray<number>>,
    runs: Runs,
  ): readonly [number, number] | null {
    const busy = (start: number): ReadonlyArray<number> => {
      let files = runs.get(start);
      if (files === undefined) {
        files = this.graph.run(start, targets).ran.filter((id) => this.effect(id) !== 0);
        runs.set(start, files);
      }
      return files;
    };
    const ran = new Set(busy(from!));
    const [left, right] = [one!, other!].map((id) => busy(id).filter((file) => !ran.has(file)));
    const joined = (first: number[], second: number[]): number[] => [
      ...new Set([...first, ...second]),
    ];
    if (![...left!, ...right!].some((id) => this.waits.has(id))) {
      return this.swapped(joined(left!, right!), joined(right!, left!));
    }
    // While one graph waits the other one runs, so any two files may change places.
    for (const a of left!) {
      for (const b of right!) {
        const pair = a === b ? null : this.swapped([a, b], [b, a]);
        if (pair !== null) return pair;
      }
    }
    return null;
  }

  /** Two imports under way at once come to run two files in either order: the moves go back. */
  private keepRaces(): void {
    const { graph } = this;
    const [before, after]: [Runs, Runs] = [new Map(), new Map()];
    const met = new Set<string>();
    for (const race of this.inputs.races) {
      const from = graph.id(race.from);
      const old = [from, graph.id(race.first.target), graph.id(race.second.target)];
      const now = [from, this.targetAfter(race.first), this.targetAfter(race.second)];
      const key = [...old, ...now].join();
      if (met.has(key)) continue;
      met.add(key);
      const pair = this.collision(now, graph.after, after);
      if (pair === null || this.collision(old, graph.before, before) !== null) continue;
      const [first, second] = pair.map((id) => this.label(id));
      const detail = `${race.from} runs ${first} and ${second} in either order`;
      const cause = this.causeOfRace(old, now);
      if (cause === undefined) throw new Error(`${detail} by no statement`);
      this.keep(cause, "order", detail);
      return;
    }
  }

  /** The first moved statement of the file or of the graphs it begins. */
  private causeOfRace(old: ReadonlyArray<number>, now: ReadonlyArray<number>): Cause | undefined {
    for (const start of old) {
      const cause = this.anyMoved(this.graph.run(start, this.graph.before).ran);
      if (cause !== undefined) return cause;
    }
    const moved = this.dynamic.find(
      ({ statement, piece }) =>
        piece.kept === null &&
        old.includes(this.graph.id(statement.oldTarget)) &&
        now.includes(this.graph.id(piece.home)),
    );
    return moved && { statement: moved.statement, pieces: [moved.piece] };
  }

  /** A file that waits at its top level holds up exactly the files that load it. */
  private keepWaits(): void {
    for (const path of this.inputs.waiting) {
      const waiting = this.graph.id(path);
      const old = this.graph.dependents(waiting, this.graph.before);
      const now = this.graph.dependents(waiting, this.graph.after);
      const differs = [...old, ...now].some(
        (id) => old.has(id) !== now.has(id) && this.effect(id) !== 0,
      );
      if (!differs) continue;
      for (const statement of this.inputs.statements) {
        const held = old.has(this.graph.id(statement.oldTarget));
        const pieces = this.moving(statement).filter(
          (piece) => now.has(this.graph.id(piece.home)) !== held,
        );
        if (pieces.length === 0) continue;
        const detail = `${statement.importer} ${held ? "no longer waits" : "now waits"} for ${path}`;
        this.keep({ statement, pieces }, "order", detail);
      }
    }
  }
}

/** Per tree, the files of one run that do something as they load. */
type Runs = Map<number, ReadonlyArray<number>>;

/** Keep every piece whose move changes what a load point loads or in which order it runs. */
export function keepLoadChanges(inputs: LoadInputs): void {
  new LoadGuard(inputs).judge();
}
