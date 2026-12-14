/**
 * Shared types of the relocation tool.
 *
 * The tool carries out rules R1 to R5 of `docs/module-conventions.md`
 * on a move plan. Every path is relative to the repository root and
 * written with forward slashes.
 */

/** The commands of the tool: the shim procedure, its preview and the direct relocation. */
export type Command = "move" | "rewrite" | "remove" | "check" | "derive" | "direct" | "verify";

export const COMMANDS: ReadonlyArray<Command> = [
  "move",
  "rewrite",
  "remove",
  "check",
  "derive",
  "direct",
  "verify",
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
  | "direction";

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
  /** The whole diff of every file the plan lists as edited by hand. */
  readonly manualDiffs?: ReadonlyArray<string>;
}

/** Exit status of a command: success, refusal, bad input. */
export const EXIT_OK = 0;
export const EXIT_REFUSED = 1;
export const EXIT_INPUT = 2;

/** The first line of every shim starts with this marker. */
export const SHIM_MARKER = "// relocation-shim:";

/** The fixed text before the condition in the first line of a shim. */
export const SHIM_PREFIX = `${SHIM_MARKER} remove when `;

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
