/**
 * Shared types of the relocation tool.
 *
 * The tool carries out rules R1 to R5 of `docs/module-conventions.md`
 * on a move plan. Every path is relative to the repository root and
 * written with forward slashes.
 */

/** The four commands of the tool. */
export type Command = "move" | "rewrite" | "remove" | "check";

export const COMMANDS: ReadonlyArray<Command> = ["move", "rewrite", "remove", "check"];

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
  | "overlap";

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
