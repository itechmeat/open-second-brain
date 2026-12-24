/**
 * The routes of the callers and the number of files each loads.
 *
 * A load point says what one file loads when it is imported. A command, a
 * tool or a hook loads more: the files its program starts with, its own
 * file, and what its code opens on demand on the way (`demands.ts`). The
 * route is the set of all of them, so a name that moves from a static
 * import to a group behind a door stays inside the number.
 *
 * The number is an upper bound of what one run loads: every branch of the
 * code counts. The files a route opens on demand in the files its program
 * starts with are the same for each command and are not part of it.
 */

import { dirname, join } from "node:path/posix";

import type ts from "typescript-api";

import { callerOf } from "./callers.ts";
import { fileDemands, type FileDemands, type OpeningFunction, type Scope } from "./demands.ts";
import { exportShape, type ExportShape } from "./export-shape.ts";
import { isTopLevelHook, type LoadGraph, type LoadListing } from "./load-points.ts";
import { doorOf } from "./source-facts.ts";
import { compareCodeUnits } from "./types.ts";

/** The files the command line starts with, before the file of a command. */
export const COMMAND_START: ReadonlyArray<string> = ["src/cli/main.ts", "src/cli/dispatch.ts"];
/** The file that starts the commands of the brain, and the folder of those commands. */
const BRAIN_START = "src/cli/brain.ts";
const BRAIN_COMMANDS = "src/cli/brain/";
/** The file the tool servers start with. */
export const TOOL_START = "src/mcp/index.ts";
const OPENCLAW_START = "src/openclaw/index.ts";

const COMMANDS = "src/cli/";
const TOOLS = "src/mcp/";
const NO_FILES: ReadonlySet<string> = new Set();

/** The number of files of every load point and of every route. */
export interface LoadNumbers {
  readonly points: Readonly<Record<string, number>>;
  readonly routes: Readonly<Record<string, number>>;
}

/** The files a caller's program has loaded when it reaches `path`, or `null` when `path` starts no route. */
export function routeStart(path: string): ReadonlyArray<string> | null {
  if (path.startsWith(BRAIN_COMMANDS)) return [...COMMAND_START, BRAIN_START];
  if (path.startsWith(COMMANDS)) return COMMAND_START.includes(path) ? null : COMMAND_START;
  if (path.startsWith(TOOLS)) return path === TOOL_START ? null : [TOOL_START];
  return isTopLevelHook(path) || path === OPENCLAW_START ? [] : null;
}

/** Collects, through `visit`, what each file opens on demand. */
export class DemandCollector {
  readonly demands = new Map<string, FileDemands>();
  readonly shapes = new Map<string, ExportShape>();

  readonly visit = (path: string, sourceFile: ts.SourceFile): void => {
    this.demands.set(path, fileDemands(sourceFile));
    this.shapes.set(path, exportShape(sourceFile));
  };
}

/** Counts the routes of one tree. */
export class Routes {
  private readonly loaded = new Map<string, ReadonlySet<string>>();
  private readonly doors: ReadonlySet<string>;

  constructor(
    private readonly graph: LoadGraph,
    private readonly facts: DemandCollector,
    declared: Iterable<string>,
  ) {
    this.doors = new Set([...declared].map(doorOf));
  }

  /** The files `path` loads when it is imported, itself included. */
  load(path: string): ReadonlySet<string> {
    const known = this.loaded.get(path);
    if (known !== undefined) return known;
    const reached = new Set([path]);
    const queue = [path];
    while (queue.length > 0) {
      for (const next of this.graph.valueNext.get(queue.pop()!) ?? []) {
        if (reached.has(next)) continue;
        reached.add(next);
        queue.push(next);
      }
    }
    this.loaded.set(path, reached);
    return reached;
  }

  /** The file a relative specifier in `from` names, when the tree holds it. */
  private target(from: string, specifier: string): string | null {
    if (!specifier.startsWith(".")) return null;
    const path = join(dirname(from), specifier);
    return this.facts.demands.has(path) ? path : null;
  }

  /** The function an export stands for, through the files that give it on. */
  private exported(
    path: string,
    name: string,
  ): { readonly file: string; readonly found: OpeningFunction } | null {
    let file = path;
    let wanted = name;
    for (const seen = new Set<string>(); !seen.has(file);) {
      seen.add(file);
      const forward = this.facts.shapes.get(file)?.forwards.get(wanted);
      if (forward === undefined) {
        const found = this.facts.demands.get(file)?.functions.get(wanted);
        return found === undefined ? null : { file, found };
      }
      const next = this.target(file, forward.specifier);
      if (next === null) return null;
      file = next;
      wanted = forward.name;
    }
    return null;
  }

  /** Whether a function taken from `path` is followed: it belongs to a door or to a caller. */
  private followed(path: string): boolean {
    return this.doors.has(path) || callerOf(path) !== null;
  }

  /** The files the code of `scope` in `file` opens on demand; `seen` holds the functions on the way. */
  private *opens(file: string, scope: Scope, seen: Set<string>): Generator<string> {
    const { bindings } = this.facts.demands.get(file)!;
    const taken: { readonly path: string; readonly name: string }[] = [];
    for (const specifier of scope.opened) {
      const path = this.target(file, specifier);
      if (path === null) continue;
      yield path;
      if (!this.followed(path)) continue;
      for (const name of new Set([...scope.names, ...scope.members])) taken.push({ path, name });
    }
    for (const local of scope.names) {
      const binding = bindings.get(local);
      const path = binding === undefined ? null : this.target(file, binding.specifier);
      if (path !== null && this.followed(path)) taken.push({ path, name: binding!.name });
    }
    for (const { path, name } of taken) {
      const from = this.exported(path, name);
      if (from === null) continue;
      if (callerOf(from.file) !== null) {
        const key = `${from.file}\u0000${name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        for (const part of [from.found.own, ...from.found.members.values()]) {
          yield* this.opens(from.file, part, seen);
        }
        continue;
      }
      const parts = [from.found.own];
      for (const [member, part] of from.found.members) {
        if (scope.members.has(member)) parts.push(part);
      }
      for (const part of parts) {
        for (const specifier of part.opened) {
          const opened = this.target(from.file, specifier);
          if (opened !== null) yield opened;
        }
      }
    }
  }

  /** The files the caller file `path` opens on demand, as a whole. */
  demandsOf(path: string): ReadonlySet<string> {
    const facts = this.facts.demands.get(path);
    return facts === undefined ? NO_FILES : new Set(this.opens(path, facts.whole, new Set()));
  }

  /** The files of the route that ends in `path`, which `routeStart` answers for. */
  route(path: string): ReadonlySet<string> {
    const files = new Set<string>();
    for (const start of routeStart(path) ?? [])
      for (const file of this.load(start)) files.add(file);
    const queue: string[] = files.has(path) ? [path] : [];
    const enter = (file: string): void => {
      if (files.has(file)) return;
      files.add(file);
      if (callerOf(file) !== null) queue.push(file);
    };
    for (const file of this.load(path)) enter(file);
    // The queue grows while it is walked: a caller opened on the way is read as well.
    for (const from of queue) {
      for (const opened of this.demandsOf(from)) for (const file of this.load(opened)) enter(file);
    }
    return files;
  }

  /** Every file that ends a route: a caller that is a load point, and a tool of the server. */
  ends(loads: LoadListing): string[] {
    const tools = [...(loads.get(TOOL_START)?.files ?? [])].filter((path) =>
      path.startsWith(TOOLS),
    );
    return [...new Set([...loads.keys(), ...tools])]
      .filter((path) => routeStart(path) !== null && path !== BRAIN_START)
      .toSorted(compareCodeUnits);
  }

  numbers(loads: LoadListing): LoadNumbers {
    return {
      points: Object.fromEntries([...loads].map(([path, set]) => [path, set.files.length])),
      routes: Object.fromEntries(this.ends(loads).map((path) => [path, this.route(path).size])),
    };
  }
}
