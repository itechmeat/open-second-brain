/**
 * The view operations the pulse board and its watch service receive from
 * their callers (OpenSpec change `cut-remaining-cycles`, Decision 2): the
 * board lies below the human view, so its entry code supplies the
 * operations that render and refresh the Markdown page instead of the
 * board importing the view.
 */

import type { StoreHandle } from "../store/store-open.ts";
import type { PulseSnapshot } from "./types.ts";

/** The snapshot on disk at this moment, or `null` when there is none to render. */
export type CurrentPulseSnapshot = () => PulseSnapshot | null;

/** What the board's refresh hands the page. */
export interface PulsePageOptions {
  /** Whether this device holds the view writer role, from the refresh's settings read. */
  readonly viewWriter: boolean;
  readonly configPath?: string;
  /** The view folder; absent: the one the machine config at `configPath` names. */
  readonly viewTarget?: string;
  /** The snapshot on disk, read under the page lock. */
  readonly current: CurrentPulseSnapshot;
  /** How long to wait for the page lock; absent: the store's lock wait. */
  readonly budgetMs?: number;
}

/** What the board's refresh made of the page. */
export type PulsePageOutcome =
  /** The page holds the snapshot on disk, written now or already. */
  | "page"
  /** Nothing was the refresh's to write: not the writer, no folder, no snapshot, a note of the person's own. */
  | "nothing"
  /** The page lock stayed busy past the budget: the page is left for the next refresh or pass. */
  | "busy"
  /** The page write hit an error, noted in the audit: the page does not hold the snapshot, and the next refresh or pass tries again. */
  | "failed";

/** The view operations the board and its watch service receive. */
export interface PulseViewOperations {
  /** The rendered text of the pulse page for `snapshot`. */
  readonly renderPage: (snapshot: PulseSnapshot) => string;
  /** Refresh the pulse page after a board rebuild. */
  readonly refreshPage: (store: StoreHandle, options: PulsePageOptions) => PulsePageOutcome;
  /** The page's file in the view folder the machine config names, or `null`. */
  readonly pageFile: (store: StoreHandle, configPath?: string) => string | null;
  /** Where the page lies as the web page names it, or `null`. */
  readonly pageLocation: (store: StoreHandle, configPath?: string) => string | null;
}

/** A required view-operations input was absent. */
export class PulseViewOperationsError extends TypeError {
  constructor(operation: string) {
    super(`${operation}: the pulse view operations are required from the caller`);
    this.name = "PulseViewOperationsError";
  }
}

/** `view`, or a named refusal before any read, write or effect. */
export function requirePulseViewOperations(
  view: PulseViewOperations | undefined,
  operation: string,
): PulseViewOperations {
  if (view === undefined || view === null) throw new PulseViewOperationsError(operation);
  return view;
}
