/**
 * Ordered classification of a move and the checks of a fresh move
 * (design Decisions 2 and 3).
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { buildGraph } from "../boundaries/graph.ts";
import { isRelativeSpecifier } from "../boundaries/resolve.ts";
import type { ModuleGraph } from "../boundaries/types.ts";
import { DECLARATION_FILE, unitKind, unitOf } from "../boundaries/units.ts";
import { listReferenceCandidates, namesWholePath } from "./references.ts";
import {
  applyEdits,
  literalContent,
  codeFacts,
  hasDefaultExport,
  parseSource,
  relativeSpecifier,
  resolvedPath,
  shimText,
  specifierSites,
  type TextEdit,
} from "./syntax.ts";
import type { Command, Move, MoveState, Plan, RefusalCode } from "./types.ts";
import { bytesOf, isShimBytes, sameBytes, textOf, type Workspace } from "./workspace.ts";

/**
 * Entry files no syntax shows: `src/cli/deps-bootstrap.ts` is started
 * through a path built from segments at run time, and it loads
 * `src/cli/stdout-guard.ts` with `join(ROOT, "src", "cli",
 * "stdout-guard.ts")`, which the import graph cannot see.
 */
export const ENTRY_FILES: ReadonlyArray<string> = [
  "src/cli/deps-bootstrap.ts",
  "src/cli/stdout-guard.ts",
];

const OPENCLAW_ENTRY = "src/openclaw/index.ts";

/** Facts of the tree read once and shared by every plan of one run. */
export class TreeFacts {
  private referenceList: string[] | null = null;
  private entryTextList: string[] | null = null;
  private reachable: ReadonlySet<string> | null = null;

  readonly graph: ModuleGraph;

  /** `graph`, when given, is the graph of `root` built by the caller. */
  constructor(
    readonly root: string,
    graph?: ModuleGraph,
  ) {
    this.graph = graph ?? (existsSync(join(root, "src")) ? buildGraph(root) : emptyGraph());
  }

  /** The candidate files of the reference set on disk. */
  referenceCandidates(): string[] {
    this.referenceList ??= listReferenceCandidates(this.root);
    return this.referenceList;
  }

  /** The texts of `package.json` and of every text file under `bin/`. */
  entryTexts(workspace: Workspace): string[] {
    if (this.entryTextList === null) {
      const paths = ["package.json", ...listFiles(this.root, "bin")];
      this.entryTextList = paths.flatMap((path) => {
        const bytes = workspace.original(path);
        const text = bytes === null ? null : textOf(bytes);
        return text === null ? [] : [text];
      });
    }
    return this.entryTextList;
  }

  /** Source files reachable from the OpenClaw entry through source import edges. */
  openclawReachable(): ReadonlySet<string> {
    if (this.reachable === null) {
      const next = new Map<string, string[]>();
      for (const edge of this.graph.edges) {
        if (edge.external) continue;
        next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
      }
      const seen = new Set<string>();
      const queue = this.graph.files.some((file) => file.path === OPENCLAW_ENTRY)
        ? [OPENCLAW_ENTRY]
        : [];
      while (queue.length > 0) {
        const path = queue.pop()!;
        if (seen.has(path)) continue;
        seen.add(path);
        queue.push(...(next.get(path) ?? []));
      }
      this.reachable = seen;
    }
    return this.reachable;
  }

  /** The source files that are shim candidates on disk. */
  shimFiles(workspace: Workspace): string[] {
    return this.graph.files
      .map((file) => file.path)
      .filter((path) => {
        const bytes = workspace.original(path);
        return bytes !== null && isShimBytes(bytes);
      });
  }
}

/** The graph of a tree without `src/`: nothing to import and nothing imported. */
function emptyGraph(): ModuleGraph {
  return {
    treeFiles: [],
    files: [],
    units: [],
    declarations: [],
    edges: [],
    importers: [],
    importerEdges: [],
    errors: [],
  };
}

function listFiles(root: string, dir: string): string[] {
  const files: string[] = [];
  let entries;
  try {
    entries = readdirSync(join(root, ...dir.split("/")), { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...listFiles(root, path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

/** A classification or check that refuses a move. */
export interface MoveRefusal {
  readonly code: RefusalCode;
  readonly detail: string;
}

export type Classification = { readonly state: MoveState } | { readonly refusal: MoveRefusal };

/** Whether a path is a source file a plan may name: under `src/`, `.ts`, not `.d.ts` or `.test.ts`. */
export function isPlanSource(path: string): boolean {
  return (
    path.startsWith("src/") &&
    path.endsWith(".ts") &&
    !path.endsWith(".d.ts") &&
    !path.endsWith(".test.ts")
  );
}

/** The bytes of the moved file (step 1), or the relative specifier that cannot resolve. */
export function movedBytes(
  workspace: Workspace,
  plan: { readonly moves: ReadonlyArray<Move> },
  move: Move,
): { bytes: Uint8Array } | { unresolved: string } | { notText: true } {
  const source = workspace.original(move.from)!;
  const text = textOf(source);
  if (text === null) return { notText: true };
  const targets = new Map(plan.moves.map((other) => [other.from, other.to]));
  const edits: TextEdit[] = [];
  for (const site of specifierSites(parseSource(move.from, text))) {
    if (!isRelativeSpecifier(site.specifier)) continue;
    const target = resolvedPath(move.from, site.specifier);
    if (target === null) return { unresolved: site.specifier };
    const moved = targets.get(target);
    const final = moved ?? target;
    if (moved === undefined && workspace.diskKind(target) !== "file") {
      return { unresolved: site.specifier };
    }
    const specifier = relativeSpecifier(move.to, final);
    if (specifier !== site.specifier)
      edits.push({ start: site.start, end: site.end, text: literalContent(specifier, site.quote) });
  }
  return { bytes: edits.length === 0 ? source : bytesOf(applyEdits(text, edits)) };
}

/** The exact shim at `move.from` for the destination bytes. */
export function shimBytesFor(plan: Plan, move: Move, destination: Uint8Array): Uint8Array | null {
  const text = textOf(destination);
  if (text === null) return null;
  const withDefault = hasDefaultExport(parseSource(move.to, text));
  return bytesOf(shimText(move.from, move.to, plan.until, withDefault));
}

function refuse(code: RefusalCode, detail: string): Classification {
  return { refusal: { code, detail } };
}

/** The first matching row of the ordered classification of design Decision 2. */
export function classify(workspace: Workspace, plan: Plan, move: Move): Classification {
  if (!isPlanSource(move.from)) return refuse("not-source", `${move.from} is no plain source file`);
  if (!isPlanSource(move.to)) return refuse("not-source", `${move.to} is no plain source file`);
  const unit = unitOf(move.to);
  if (unit === null || unitKind(unit) === "flat-root") {
    return refuse("target-invalid", `${move.to} lies directly in src/ or in a flat root`);
  }
  const source = workspace.diskKind(move.from);
  const destination = workspace.diskKind(move.to, true);
  const sourceBytes = source === "file" ? workspace.original(move.from) : null;
  const destinationBytes = destination === "file" ? workspace.original(move.to) : null;
  const destinationShim = destinationBytes !== null && isShimBytes(destinationBytes);

  if (sourceBytes !== null && isShimBytes(sourceBytes)) {
    if (destinationBytes !== null && !destinationShim) {
      const shim = shimBytesFor(plan, move, destinationBytes);
      if (shim !== null && sameBytes(shim, sourceBytes)) return { state: "moved" };
    }
    return refuse("shim", `${move.from} is a shim other than the exact shim of this move`);
  }
  if (source === "absent" && destination === "absent") {
    return refuse("missing", `neither ${move.from} nor ${move.to} exists`);
  }
  if (source === "absent" && destinationBytes !== null && !destinationShim) {
    return { state: "removed" };
  }
  if (sourceBytes !== null && destinationBytes !== null) {
    const moved = movedBytes(workspace, plan, move);
    if ("unresolved" in moved) return refuse("unresolved", moved.unresolved);
    if ("bytes" in moved && sameBytes(moved.bytes, destinationBytes)) return { state: "fresh" };
    return refuse("occupied", `${move.to} holds other bytes`);
  }
  if (sourceBytes !== null && destination === "absent") return { state: "fresh" };
  return refuse("inconsistent", `${move.from} and ${move.to} fit no step`);
}

/** Whether `path` is the root `index.ts` of a declared unit. */
function isDoor(workspace: Workspace, path: string): boolean {
  const unit = unitOf(path);
  if (unit === null || unitKind(unit) === "flat-root") return false;
  if (path !== `src/${unit}/index.ts`) return false;
  return workspace.diskKind(`src/${unit}/${DECLARATION_FILE}`) === "file";
}

/** The checks of a fresh `move`, in order: door, entry, path-sensitive, unresolved. */
export function freshMoveRefusal(
  facts: TreeFacts,
  workspace: Workspace,
  plan: Plan,
  move: Move,
): MoveRefusal | null {
  if (isDoor(workspace, move.from)) {
    return { code: "door", detail: `${move.from} is the door of a declared unit` };
  }
  const text = textOf(workspace.original(move.from)!);
  const code = text === null ? null : codeFacts(parseSource(move.from, text));
  if (
    code?.testsMain === true ||
    ENTRY_FILES.includes(move.from) ||
    facts.entryTexts(workspace).some((entry) => namesWholePath(entry, move.from))
  ) {
    return { code: "entry", detail: `${move.from} is run or loaded as an entry` };
  }
  if (code?.readsLocation === true) {
    return { code: "path-sensitive", detail: `${move.from} reads its own location` };
  }
  const error = facts.graph.errors.find(
    (entry) =>
      entry.file === move.from &&
      (entry.code === "unresolved" || entry.code === "outside-repository"),
  );
  if (error !== undefined) return { code: "unresolved", detail: error.detail };
  const moved = movedBytes(workspace, plan, move);
  if ("unresolved" in moved) return { code: "unresolved", detail: moved.unresolved };
  if ("notText" in moved) return { code: "inconsistent", detail: `${move.from} is not UTF-8 text` };
  return null;
}

/** The refusal of dispatching a classified move to a command, or `null`. */
export function dispatchRefusal(
  command: Command,
  state: MoveState,
  move: Move,
): MoveRefusal | null {
  const moving = command === "move" || command === "check";
  if (state === "fresh" && !moving) {
    return { code: "not-moved", detail: `${move.from} has not been moved yet` };
  }
  if (state === "removed" && moving) {
    return { code: "missing", detail: `${move.from} no longer exists` };
  }
  return null;
}
