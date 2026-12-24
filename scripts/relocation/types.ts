/**
 * Shared types of the relocation tool.
 *
 * The tool carries out rules R1 to R5 of `docs/module-conventions.md`
 * on a move plan. Every path is relative to the repository root and
 * written with forward slashes.
 */

/** The commands of the tool: the shim procedure, its preview, the direct relocation and the door rewrite. */
export type Command =
  | "move"
  | "rewrite"
  | "remove"
  | "check"
  | "derive"
  | "direct"
  | "verify"
  | "doors"
  | "verify-doors";

export const COMMANDS: ReadonlyArray<Command> = [
  "move",
  "rewrite",
  "remove",
  "check",
  "derive",
  "direct",
  "verify",
  "doors",
  "verify-doors",
];

/** The state of one move on disk. */
export type MoveState = "fresh" | "moved" | "removed";

/** Every fixed reason code of a refusal. */
export type RefusalCode =
  | "usage"
  | "plan-invalid"
  | "not-source"
  | "target-invalid"
  | "shim"
  | "missing"
  | "occupied"
  | "inconsistent"
  | "unresolved"
  | "not-moved"
  | "door"
  | "entry"
  | "path-sensitive"
  | "still-imported"
  | "overlap"
  | "resource"
  | "declared-destination"
  | "unresolved-reference"
  | "stale-importer"
  | "graph"
  | "stale-rule"
  | "collision"
  | "unplaced"
  | "stale"
  | "moved"
  | "importer"
  | "reference"
  | "registry"
  | "declared"
  | "catalogue"
  | "unexplained"
  | "direction"
  | "not-candidate"
  | "verification"
  | "code"
  | "binding"
  | "load-added"
  | "load-lost"
  | "order"
  | "mock"
  | "declaration"
  | "write"
  | "cycle";

/** One move of a plan. */
export interface Move {
  readonly from: string;
  readonly to: string;
}

/** A validated move plan. */
export interface Plan {
  readonly until: string;
  readonly moves: ReadonlyArray<Move>;
}

/** One packaged resource move of a direct plan, byte for byte. */
export interface ResourceMove {
  readonly from: string;
  readonly to: string;
}

/** A moved file that reads its own location (Decision 3). */
export interface LocatedEntry {
  readonly file: string;
  readonly reads: ReadonlyArray<string>;
  readonly adjusts: boolean;
}

/** A file edited by hand after the run, with its reason (Decision 3). */
export interface ManualEntry {
  readonly file: string;
  readonly reason: string;
}

/** A validated direct plan: exactly the keys `moves`, `resources`, `located` and `manual`. */
export interface DirectPlan {
  readonly moves: ReadonlyArray<Move>;
  readonly resources: ReadonlyArray<ResourceMove>;
  readonly located: ReadonlyArray<LocatedEntry>;
  readonly manual: ReadonlyArray<ManualEntry>;
}

export interface Refusal {
  readonly from: string;
  readonly code: RefusalCode;
  readonly detail: string;
}

export interface MoveRow {
  readonly from: string;
  readonly to: string;
  readonly state: MoveState | null;
}

export interface EditCount {
  readonly path: string;
  readonly replacements: number;
}

export interface ImporterPair {
  readonly from: string;
  readonly importer: string;
}

/** The kind of one candidate of the `doors` command. */
export type DoorsCandidateKind = "shim" | "inner" | "forwarder" | "mixed forwarder";

/** One forwarded name of a forwarder candidate, with its own importer count. */
export interface DoorsForwardedName {
  readonly name: string;
  readonly importerCount: number;
  readonly drained: boolean;
}

/** One candidate of the `doors` command, fixed before any edit. */
export interface DoorsCandidate {
  readonly path: string;
  readonly kind: DoorsCandidateKind;
  readonly door: string;
  readonly importerCount: number;
  readonly forwardedNames: ReadonlyArray<DoorsForwardedName>;
  readonly references: ReadonlyArray<string>;
  readonly drained: boolean;
}

/** One statement the `doors` command would retarget. `door` holds the new target path. */
export interface DoorsRetargeted {
  readonly importer: string;
  readonly line: number;
  readonly oldTarget: string;
  readonly door: string;
  /** The names that go to `door`, given with `--by-load-points`. */
  readonly names?: ReadonlyArray<string>;
}

/** The fixed reasons a statement of the `doors` command stays, in their order. */
export type DoorsKeepReason =
  | "test-inner"
  | "form"
  | "declaration"
  | "boundary"
  | "withheld"
  | "load"
  | "order"
  | "mock"
  | "cycle";

/** One statement the `doors` command keeps, with its first reason. */
export interface DoorsKept {
  readonly importer: string;
  readonly line: number;
  readonly oldTarget: string;
  readonly reason: DoorsKeepReason;
  readonly names: ReadonlyArray<string>;
  /** What the statement would change, given with `--by-load-points` for a load, a cycle or a declaration. */
  readonly detail?: string;
}

/** One `mock.module` argument that resolves to a candidate. */
export interface DoorsMock {
  readonly importer: string;
  readonly line: number;
  readonly oldTarget: string;
  readonly specifier: string;
}

/** The report of one command, the same object printed with `--json`. */
export interface Report {
  readonly command: Command;
  readonly dryRun: boolean;
  readonly moves: ReadonlyArray<MoveRow>;
  readonly created: ReadonlyArray<string>;
  readonly removed: ReadonlyArray<string>;
  readonly edited: ReadonlyArray<EditCount>;
  readonly refusals: ReadonlyArray<Refusal>;
  readonly importers: ReadonlyArray<ImporterPair>;
  readonly notes: ReadonlyArray<string>;
  readonly followUp: ReadonlyArray<string>;
  /** Resource moves of a direct relocation, each `<from> -> <to>`. */
  readonly resources?: ReadonlyArray<string>;
  /** Directories a file outside the plan names, each `<file> <directory>`. */
  readonly prefixes?: ReadonlyArray<string>;
  /** The counts per class of an equivalence report (command `verify`). */
  readonly classes?: ReadonlyArray<{ readonly name: string; readonly count: number }>;
  /**
   * The diff of every file the plan lists as edited by hand and of every
   * edited declaration, each changed line once with three lines of context.
   */
  readonly manualDiffs?: ReadonlyArray<string>;
  /** Directories a direct relocation removed, or would remove in a dry run. */
  readonly removedDirectories?: ReadonlyArray<string>;
  readonly candidates?: ReadonlyArray<DoorsCandidate>;
  readonly retargeted?: ReadonlyArray<DoorsRetargeted>;
  readonly kept?: ReadonlyArray<DoorsKept>;
  readonly mocks?: ReadonlyArray<DoorsMock>;
  readonly createdForwarders?: ReadonlyArray<string>;
  readonly drained?: ReadonlyArray<string>;
  readonly followUps?: ReadonlyArray<string>;
}

/** Exit status of a command: success, refusal, bad input. */
export const EXIT_OK = 0;
export const EXIT_REFUSED = 1;
export const EXIT_INPUT = 2;

/** The first line of every shim starts with this marker. */
export const SHIM_MARKER = "// relocation-shim:";

/** The fixed text before the condition in the first line of a shim. */
export const SHIM_PREFIX = `${SHIM_MARKER} remove when `;

/** The regeneration command each report lists as a follow-up. */
export const FOLLOW_UP = {
  manifest: "bun run scripts/pack-manifest.ts --write",
  format: "bun run fmt",
  catalog: "bun run catalog:build",
  mirrors: "bun run sync-plugin-mirrors",
  openclaw: "bunx bun@1.5.0 run build:openclaw",
  boundaries: "bun run boundaries:update -- --base origin/main",
  boundariesCheck: "bun run boundaries:check -- --base origin/main",
  catalogue: "bun run boundaries:catalogue",
} as const;

/** Code unit order of two strings. */
export function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Compare by several string fields from left to right in code unit order. */
export function compareFields<T>(fields: ReadonlyArray<(item: T) => string>) {
  return (a: T, b: T): number => {
    for (const field of fields) {
      const order = compareCodeUnits(field(a), field(b));
      if (order !== 0) return order;
    }
    return 0;
  };
}

/** Distinct strings in code unit order. */
export function sortedUnique(items: Iterable<string>): string[] {
  return [...new Set(items)].toSorted(compareCodeUnits);
}
