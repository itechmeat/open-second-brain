/**
 * What every load point loads and in which order, for the command
 * `verify-doors`: the files of two trees are walked as the runtime walks
 * them, depth first with the imports of a file in source order, and each
 * file runs after everything it loads.
 *
 * A load point is an entry file, a hook, a file that some `import()` or
 * `require()` names, and every file outside `src/` and `hooks/`: a test,
 * a helper and a script are each run by themselves.
 *
 * Two files may change places only when neither writes what the other
 * reads or writes (`load-effects.ts`). A package counts as a file that
 * reads and writes the state of the host. The files of a cycle count as
 * writing everything, because the file through which a cycle is entered
 * decides which of them runs first.
 *
 * Two imports on demand that are under way at once (`load-starts.ts`)
 * run the files the importer has not loaded yet in either order: the
 * one whose graph is read first goes first. So a pair of them counts as
 * colliding when the two orders differ in a way that matters. A pair
 * that comes to collide is a finding. One that collides in the base too
 * depends on the time in both trees; it is listed when its graphs
 * changed, because the rewrite can turn the order that is met.
 */

import { posix } from "node:path";
import ts from "typescript-api";

import { stronglyConnected } from "../boundaries/cycles.ts";
import { ENTRY_POINTS, HOOKS_PREFIX, isLoadTreePath } from "../boundaries/load-points.ts";
import { ENTRY_FILES } from "./classify.ts";
import {
  READS_HOST,
  SHARED_PLACES,
  TreeEffects,
  UNPROVED,
  WRITES,
  WRITES_HOST,
  type FileEffect,
  type Follow,
} from "./load-effects.ts";
import { loadFactsOf, type LoadFacts } from "./load-facts.ts";
import { racesOf, type Race } from "./load-starts.ts";
import { fileOf, Names, parsed, type Side } from "./verify-names.ts";

const PACKAGE_PREFIX = "package ";
/** Modules the runtime holds itself: loading one shows nothing to the files of the tree. */
const BUILT_IN = /^(node:|bun:|bun$)/;
/** Files that hold data only. */
const DATA_FILE = /\.(json|jsonc|md|sql|toml|txt)$/;

export type LoadCode = "load-added" | "load-lost" | "order";
type Add = (code: LoadCode, from: string, detail: string) => void;

/**
 * Whether evaluating `node` as a file loads runs a call, an assignment or
 * another effect, harmless ones included. A computed name of a member is
 * left to `load-effects.ts`, which proves what it does.
 */
function runsCode(node: ts.Node): boolean {
  if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return false;
  if (ts.isClassLike(node)) {
    const decorated = (part: ts.Node): boolean =>
      ts.canHaveDecorators(part) && (ts.getDecorators(part) ?? []).length > 0;
    if (decorated(node)) return true;
    const bases = (node.heritageClauses ?? []).flatMap((clause) => [...clause.types]);
    if (bases.some((type) => runsCode(type.expression))) return true;
    return node.members.some((member) => {
      if (ts.isClassStaticBlockDeclaration(member) || decorated(member)) return true;
      const isStatic = (ts.canHaveModifiers(member) ? (ts.getModifiers(member) ?? []) : []).some(
        (modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword,
      );
      return (
        isStatic &&
        ts.isPropertyDeclaration(member) &&
        member.initializer !== undefined &&
        runsCode(member.initializer)
      );
    });
  }
  if (ts.isFunctionLike(node)) return false;
  if (ts.isImportDeclaration(node)) return node.importClause === undefined;
  if (
    ts.isCallExpression(node) ||
    ts.isNewExpression(node) ||
    ts.isTaggedTemplateExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isDeleteExpression(node) ||
    ts.isPostfixUnaryExpression(node) ||
    ts.isThrowStatement(node)
  ) {
    return true;
  }
  if (
    ts.isPrefixUnaryExpression(node) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken ||
      node.operator === ts.SyntaxKind.MinusMinusToken)
  ) {
    return true;
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  ) {
    return true;
  }
  return ts.forEachChild(node, (child) => (runsCode(child) ? true : undefined)) ?? false;
}

interface FileFacts extends LoadFacts {
  /** Whether the file runs any call, assignment or other effect as it loads. */
  readonly runs: boolean;
}

/** The last facts read per file, so that a file both trees share is read once. */
export class FactsCache {
  private readonly known = new Map<string, { readonly text: string; readonly facts: FileFacts }>();

  of(path: string, text: string): FileFacts {
    const known = this.known.get(path);
    if (known?.text === text) return known.facts;
    const source = parsed(path, text);
    const facts = { ...loadFactsOf(source), runs: runsCode(source) };
    this.known.set(path, { text, facts });
    return facts;
  }
}

/** The load graph of one tree. */
export class Loads {
  readonly points: ReadonlySet<string>;
  /** Per file, the targets of its imports on demand in source order. */
  readonly onDemand = new Map<string, ReadonlyArray<string>>();
  private readonly next = new Map<string, ReadonlyArray<string>>();
  private readonly facts = new Map<string, FileFacts>();
  private readonly effects = new Map<string, FileEffect>();
  private readonly tree: TreeEffects;
  private readonly follow: Follow;

  constructor(
    private readonly side: Side,
    cache: FactsCache,
    names: Names,
  ) {
    this.follow = (from, specifier, name) => {
      const { declaration } = names.of(from, specifier, name);
      const at = declaration.indexOf("#");
      const path = declaration.slice(0, at);
      return side.texts.has(path) ? { path, name: declaration.slice(at + 1) } : null;
    };
    this.tree = new TreeEffects((path) => {
      const text = side.texts.get(path);
      return text === undefined ? null : parsed(path, text);
    }, this.follow);
    const entries = [...ENTRY_POINTS, ...ENTRY_FILES];
    const points = new Set(entries.filter((path) => side.texts.has(path)));
    for (const [path, text] of side.texts) {
      const facts = cache.of(path, text);
      this.facts.set(path, facts);
      this.next.set(path, this.targets(path, facts.imports));
      const onDemand = this.targets(path, facts.onDemand);
      this.onDemand.set(path, onDemand);
      for (const target of onDemand) if (side.texts.has(target)) points.add(target);
      const isHook = `${posix.dirname(path)}/` === HOOKS_PREFIX;
      if (isHook || !isLoadTreePath(path)) points.add(path);
    }
    this.points = points;
  }

  private targets(from: string, specifiers: ReadonlyArray<string>): string[] {
    return specifiers
      .filter((specifier) => !BUILT_IN.test(specifier))
      .map((specifier) => {
        const target = fileOf(this.side, from, specifier);
        if (target === null) return `${PACKAGE_PREFIX}${specifier}`;
        return this.side.texts.has(target) ? target : `${PACKAGE_PREFIX}./${target}`;
      });
  }

  targetsOf(path: string): ReadonlyArray<string> {
    return this.next.get(path) ?? [];
  }

  /** The files and packages `point` loads, in the order they run. */
  order(point: string): Set<string> {
    const ran = new Set<string>();
    const met = new Set([point]);
    const open = [{ path: point, targets: this.targetsOf(point), at: 0 }];
    while (open.length > 0) {
      const top = open[open.length - 1]!;
      if (top.at === top.targets.length) {
        ran.add(top.path);
        open.pop();
        continue;
      }
      const target = top.targets[top.at]!;
      top.at += 1;
      if (met.has(target)) continue;
      met.add(target);
      open.push({ path: target, targets: this.targetsOf(target), at: 0 });
    }
    return ran;
  }

  /** The files that lie in a cycle of static imports. */
  cyclic(): Set<string> {
    const nodes = [...this.next.keys()];
    return new Set(stronglyConnected(nodes, (node) => this.targetsOf(node)).flat());
  }

  /** The pairs of imports that `path` may have under way at once. */
  races(path: string): Race[] {
    const fileIn = (from: string, specifier: string): string | null => {
      const target = fileOf(this.side, from, specifier);
      return target !== null && this.side.texts.has(target) ? target : null;
    };
    const factsOf = (file: string): LoadFacts["starts"] | undefined => this.facts.get(file)?.starts;
    return racesOf({ factsOf, fileOf: fileIn, follow: this.follow }, path);
  }

  /** The calls beside an import on demand that `path` does not say enough about. */
  unread(path: string): ReadonlyArray<string> {
    return this.facts.get(path)?.starts.unread ?? [];
  }

  waiting(): string[] {
    return [...this.facts].filter(([, facts]) => facts.waits).map(([path]) => path);
  }

  /** Every file that loads `path`, directly or through others. */
  dependents(path: string): Set<string> {
    const importers = new Map<string, string[]>();
    for (const [from, targets] of this.next) {
      for (const to of targets) importers.set(to, [...(importers.get(to) ?? []), from]);
    }
    const found = new Set([path]);
    for (const file of found) for (const from of importers.get(file) ?? []) found.add(from);
    return found;
  }

  /** What `path` reads and writes as it runs. */
  effect(path: string): FileEffect {
    let effect = this.effects.get(path);
    if (effect === undefined) {
      if (!path.startsWith(PACKAGE_PREFIX)) {
        const facts = this.facts.get(path);
        // A file that only the other tree has does nothing in this one.
        effect = facts === undefined ? NO_EFFECT : this.tree.total(path, facts.effect);
      } else effect = DATA_FILE.test(path) ? NO_EFFECT : PACKAGE_EFFECT;
      this.effects.set(path, effect);
    }
    return effect;
  }

  /** Whether losing `path` may lose what it did as it loaded. */
  hasEffect(path: string): boolean {
    if (path.startsWith(PACKAGE_PREFIX)) return true;
    return this.facts.get(path)!.runs || (this.effect(path).bits & WRITES) !== 0;
  }

  /** Every file that some import on demand loads. */
  lateFiles(): Set<string> {
    const late = new Set<string>();
    const open = [...this.onDemand.values()].flat();
    for (const path of open) {
      if (late.has(path)) continue;
      late.add(path);
      open.push(...this.targetsOf(path));
    }
    return late;
  }
}

const NO_EFFECT: FileEffect = { bits: 0, cause: null };
const PACKAGE_EFFECT: FileEffect = { bits: READS_HOST | WRITES_HOST, cause: null };

type Place = (typeof SHARED_PLACES)[number];

/** The files that write in the order they run, and per reading file how many of them ran before it. */
interface Sequence {
  readonly writers: ReadonlyArray<string>;
  readonly readers: ReadonlyMap<string, number>;
}

/** Compares the loads of two trees. */
class LoadComparison {
  private readonly bits = new Map<string, number>();
  private readonly cyclic: ReadonlySet<string>;
  private readonly waits: ReadonlySet<string>;
  private readonly late: ReadonlySet<string>;
  private readonly busyIn = new Map<Loads, Map<string, ReadonlySet<string>>>();
  private readonly same = new Map<string, boolean>();

  constructor(
    private readonly before: Loads,
    private readonly after: Loads,
    private readonly add: Add,
  ) {
    this.cyclic = new Set([...before.cyclic(), ...after.cyclic()]);
    this.waits = new Set([...before.waiting(), ...after.waiting()]);
    this.late = after.lateFiles();
  }

  /** What a file reads and writes in either of the two trees. */
  private effect(path: string): number {
    let bits = this.bits.get(path);
    if (bits === undefined) {
      bits = this.cyclic.has(path)
        ? UNPROVED
        : this.before.effect(path).bits | this.after.effect(path).bits;
      this.bits.set(path, bits);
    }
    return bits;
  }

  private sequence(ran: ReadonlySet<string>, other: ReadonlySet<string>, place: Place): Sequence {
    const writers: string[] = [];
    const readers = new Map<string, number>();
    for (const path of ran) {
      if (!other.has(path)) continue;
      const bits = this.effect(path);
      if ((bits & place.writes) !== 0) writers.push(path);
      else if ((bits & place.reads) !== 0) readers.set(path, writers.length);
    }
    return { writers, readers };
  }

  /** The first pair of files that changed places, the one that now runs first in front. */
  private swapped(
    old: ReadonlySet<string>,
    now: ReadonlySet<string>,
    place: Place,
  ): [string, string] | null {
    const was = this.sequence(old, now, place);
    const is = this.sequence(now, old, place);
    for (const [index, path] of was.writers.entries()) {
      const other = is.writers[index]!;
      if (other !== path) return [other, path];
    }
    for (const [path, count] of was.readers) {
      const later = is.readers.get(path)!;
      if (later < count) return [path, was.writers[later]!];
      if (later > count) return [was.writers[count]!, path];
    }
    return null;
  }

  compare(point: string, old: ReadonlySet<string>, now: ReadonlySet<string>): void {
    for (const path of now) {
      if (!old.has(path)) this.add("load-added", point, `${point} gains ${path}`);
    }
    for (const path of old) {
      if (now.has(path)) continue;
      let why = path.startsWith(PACKAGE_PREFIX) ? "" : ", which has a top-level effect";
      if (!this.before.hasEffect(path)) {
        // Loaded later, the file reads what others may have written by then.
        if (this.effect(path) === 0 || !this.late.has(path)) continue;
        why = ", which reads shared state and is loaded later on demand";
      }
      this.add("load-lost", point, `${point} no longer loads ${path}${why}`);
    }
    const pair = this.anySwapped(old, now);
    if (pair === null) return;
    const [first, second] = pair;
    this.add("order", point, `${point} runs ${first} before ${second}, the base runs it after`);
  }

  private anySwapped(
    old: ReadonlySet<string>,
    now: ReadonlySet<string>,
  ): readonly [string, string] | null {
    for (const place of SHARED_PLACES) {
      const pair = this.swapped(old, now, place);
      if (pair !== null) return pair;
    }
    return null;
  }

  /** The files of `path` in the order they run, without those that do nothing. */
  private busy(tree: Loads, path: string): ReadonlySet<string> {
    const known = this.busyIn.get(tree) ?? new Map<string, ReadonlySet<string>>();
    this.busyIn.set(tree, known);
    let files = known.get(path);
    if (files === undefined) {
      files = new Set([...tree.order(path)].filter((file) => this.effect(file) !== 0));
      known.set(path, files);
    }
    return files;
  }

  /** Two files whose order depends on which of two imports is read first. */
  private collision({ from, first, second }: Race, tree: Loads): readonly [string, string] | null {
    const ran = this.busy(tree, from);
    const [one, other] = [first, second].map(({ target }) =>
      [...this.busy(tree, target)].filter((file) => !ran.has(file)),
    ) as [string[], string[]];
    if (![...one, ...other].some((file) => this.waits.has(file))) {
      return this.anySwapped(new Set([...one, ...other]), new Set([...other, ...one]));
    }
    // While one graph waits the other one runs, so any two files may change places.
    for (const a of one) {
      for (const b of other) {
        const pair = a === b ? null : this.anySwapped(new Set([a, b]), new Set([b, a]));
        if (pair !== null) return pair;
      }
    }
    return null;
  }

  /** Whether `path` loads the same files by the same ways in both trees. */
  private sameGraph(path: string): boolean {
    let same = this.same.get(path);
    if (same === undefined) {
      same = [...this.before.order(path)].every(
        (file) => this.before.targetsOf(file).join() === this.after.targetsOf(file).join(),
      );
      this.same.set(path, same);
    }
    return same;
  }

  /** Two imports under way at once whose graphs changed; see the head of the file. */
  races(paths: Iterable<string>): string[] {
    const listed = new Map<string, number>();
    for (const path of paths) {
      const now = this.after.races(path);
      const compared = new Set<string>();
      for (const [index, old] of this.before.races(path).entries()) {
        const is = now[index];
        if (is === undefined) break;
        const targets = [old.first, old.second, is.first, is.second].map(({ target }) => target);
        // The two of a pair have no order, so each pair is judged once.
        const ways = [`${targets[0]}>${targets[2]}`, `${targets[1]}>${targets[3]}`];
        const key = ways.toSorted().join();
        if (compared.has(key)) continue;
        compared.add(key);
        const isSame = targets[0] === targets[2] && targets[1] === targets[3];
        if (isSame && [path, ...targets.slice(2)].every((file) => this.sameGraph(file))) continue;
        const pair = this.collision(is, this.after);
        if (pair === null) continue;
        const files = pair.toSorted().join(" and ");
        if (this.collision(old, this.before) !== null) {
          const row = `${path}\u0000${files}`;
          listed.set(row, (listed.get(row) ?? 0) + 1);
          continue;
        }
        const both = `${targets[2]} and ${targets[3]}`;
        this.add("order", path, `${path} begins ${both} at once, so ${files} run in either order`);
      }
    }
    return [...listed].map(([row, count]) => {
      const [path, files] = row.split("\u0000");
      const pairs = `${count} ${count === 1 ? "pair" : "pairs"} of imports`;
      return `${path} begins ${pairs} at once that run ${files} in either order`;
    });
  }

  points(): void {
    for (const point of this.before.points) {
      if (this.after.points.has(point)) {
        this.compare(point, this.before.order(point), this.after.order(point));
      }
    }
  }

  /** An import on demand that names another file is compared with the file it named. */
  onDemand(changed: ReadonlyArray<string>): void {
    const compared = new Set<string>();
    for (const path of changed) {
      const old = this.before.onDemand.get(path) ?? [];
      const now = this.after.onDemand.get(path) ?? [];
      for (const [index, target] of now.entries()) {
        const was = old[index];
        const pair = `${was}\u0000${target}`;
        if (was === undefined || was === target || compared.has(pair)) continue;
        compared.add(pair);
        const without = (ran: ReadonlySet<string>): Set<string> =>
          new Set([...ran].filter((file) => file !== was && file !== target));
        const later = this.after.order(target);
        this.compare(target, without(this.before.order(was)), without(later));
        if (!later.has(was) && this.before.hasEffect(was)) {
          const why = `${path} no longer loads ${was}, which has a top-level effect`;
          this.add("load-lost", path, why);
        }
      }
    }
  }

  /** A file that waits at its top level holds up exactly the files that load it. */
  waiting(): void {
    for (const path of new Set([...this.before.waiting(), ...this.after.waiting()])) {
      const old = this.before.dependents(path);
      const now = this.after.dependents(path);
      for (const file of new Set([...old, ...now])) {
        if (old.has(file) === now.has(file) || this.effect(file) === 0) continue;
        const what = old.has(file) ? "no longer waits" : "now waits";
        this.add("order", file, `${file} ${what} for ${path}`);
      }
    }
  }
}

/**
 * Report every load point that loads another set of files, or runs them in
 * another order. The answer lists what only the time decides, in both trees.
 */
export function loadFindings(
  before: Loads,
  after: Loads,
  changed: ReadonlyArray<string>,
  add: Add,
): string[] {
  const comparison = new LoadComparison(before, after, add);
  comparison.points();
  comparison.onDemand(changed);
  comparison.waiting();
  const paths = [...before.onDemand.keys()].filter((path) => after.onDemand.has(path));
  const unread = paths.flatMap((path) =>
    after.unread(path).map((call) => `a call beside an import on demand: ${path}:${call}`),
  );
  return [...comparison.races(paths), ...unread];
}
