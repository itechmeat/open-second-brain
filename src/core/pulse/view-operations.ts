/**
 * The view operations the pulse board and its watch service receive from
 * their callers (OpenSpec change `cut-remaining-cycles`, Decision 2): the
 * board lies below the human view, so its entry code supplies the
 * operations that render and refresh the Markdown page instead of the
 * board importing the view.
 */

import { MissingOperationError } from "../paths/index.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { PulseHostFacts } from "./host-facts.ts";
import type { OutdatedServerCount, PulseSnapshot } from "./types.ts";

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
  /** The page lock stayed busy past the budget, or a migration holds the vault the folder lies in: the page is left for the next refresh or pass. */
  | "busy"
  /** The page write hit an error, noted in the audit: the page does not hold the snapshot, and the next refresh or pass tries again. */
  | "failed";

/** What one detached launch of a pulse child takes. */
export interface PulseLaunchOptions {
  /**
   * The machine config the child reads: it then starts with the environment
   * of this moment and that path in it. Absent: with what `env` names, else
   * with the environment as it is.
   */
  readonly configPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly stderrLog?: string;
  readonly appendStderrLog?: boolean;
}

/** A pulse child started detached, by its pid. */
export interface PulseSpawned {
  readonly pid: number;
}

/** The host launch operations the pulse board and its watch service receive from their callers. */
export interface PulseLaunchOperations {
  /** The argv prefix that runs this checkout's CLI. */
  readonly o2bCommand: () => ReadonlyArray<string>;
  /** Start a detached background child for `argv`; throws when it cannot start. */
  readonly spawnSelfDetached: (
    argv: ReadonlyArray<string>,
    options: PulseLaunchOptions,
  ) => PulseSpawned;
}

/** What one run of the board page step receives from the view pass. */
export interface BoardPageRefreshInput {
  readonly store: StoreHandle;
  readonly vault: string | null;
  readonly configPath?: string;
  readonly now: () => number;
  readonly leftMs?: number;
  readonly deadlineMs?: number;
}

/**
 * The board page step of a dream or worker pass, handed to the pass by the
 * entry that starts it with the publisher already loaded: the pass is
 * synchronous and loads nothing.
 */
export interface BoardPageStep {
  /** What the rest of the pass's budget must be at least for the step to run. */
  readonly minBudgetMs: number;
  /** Whether the board's page exists for the store. */
  readonly pageExists: (store: Pick<StoreHandle, "deviceStateDir">) => boolean;
  /** Rewrites the page while it exists, inside the budget the pass hands over. */
  readonly refresh: (input: BoardPageRefreshInput) => void;
}

/** Loads the board page step for the entry that starts a dream or worker pass. */
export interface BoardPageStepLoader {
  /**
   * The step with its publisher loaded, or `null` when the configured store
   * has no page to refresh: the publisher is loaded only when the page exists.
   */
  readonly load: (configPath: string | undefined) => Promise<BoardPageStep | null>;
}

/** The view operations the board and its watch service receive. */
export interface PulseViewOperations {
  /** The rendered text of the pulse page for `snapshot`. */
  readonly renderPage: (snapshot: PulseSnapshot) => string;
  /** Refresh the pulse page after a board rebuild. */
  readonly refreshPage: (store: StoreHandle, options: PulsePageOptions) => PulsePageOutcome;
  /** The device that writes the view by the records of the settings stream, `null` for none. */
  readonly viewWriterOf: (records: ReadonlyArray<StoreRecord>) => string | null;
  /** The page's file in the view folder the machine config names, or `null`. */
  readonly pageFile: (store: StoreHandle, configPath?: string) => string | null;
  /** Where the page lies as the web page names it, or `null`. */
  readonly pageLocation: (store: StoreHandle, configPath?: string) => string | null;
  /** The host launch operations of the board's change command and watch service. */
  readonly launch: PulseLaunchOperations;
  /** The web page's address while a service of this machine serves it, or `null`. */
  readonly servedAddress: (store: Pick<StoreHandle, "deviceStateDir">) => string | null;
  /** The count of outdated servers of this machine that cannot write the board. */
  readonly outdatedServers: (store: Pick<StoreHandle, "deviceStateDir">) => OutdatedServerCount;
  /** The loader of the board page step a dream or worker pass runs. */
  readonly boardPage: BoardPageStepLoader;
  /** What the board reads of its process and machine. */
  readonly host: PulseHostFacts;
}

/** A required view operation was absent. */
export class PulseViewOperationsError extends MissingOperationError {
  constructor(operation: string, member?: string) {
    super(
      `${operation}: the pulse view operations are required from the caller` +
        (member === undefined ? "" : `; ${member} is missing`),
    );
  }
}

/** A required launch operation was absent. */
export class PulseLaunchOperationsError extends MissingOperationError {
  constructor(operation: string, member?: string) {
    super(
      `${operation}: the pulse launch operations are required from the caller` +
        (member === undefined ? "" : `; ${member} is missing`),
    );
  }
}

/** The first of `members` the record lacks, `null` when it holds them all. */
function lacking(record: object, members: ReadonlyArray<string>): string | null {
  const held = record as Readonly<Record<string, unknown>>;
  return members.find((member) => held[member] === undefined || held[member] === null) ?? null;
}

const isRecord = (value: unknown): value is object => typeof value === "object" && value !== null;

/**
 * Refuse, by name, a `record` that is missing or lacks one of `members`: the
 * check an entry of the board makes of what its caller passes, before it
 * reads, writes or starts anything.
 */
export function requireMembers<T extends object, K extends keyof T & string>(
  consumer: string,
  record: T | null | undefined,
  members: ReadonlyArray<K>,
): void {
  const missing = isRecord(record) ? lacking(record, members) : (members[0] ?? "a record");
  if (missing !== null) {
    throw new MissingOperationError(`${consumer} requires ${missing} from the caller`);
  }
}

/** `launch`, or a named refusal before any read, write or effect. */
export function requirePulseLaunchOperations(
  launch: PulseLaunchOperations | undefined,
  operation: string,
): PulseLaunchOperations {
  if (!isRecord(launch)) throw new PulseLaunchOperationsError(operation);
  const missing = lacking(launch, ["o2bCommand", "spawnSelfDetached"]);
  if (missing !== null) throw new PulseLaunchOperationsError(operation, missing);
  return launch;
}

/** The view members a refresh of the board uses. */
const REFRESH_VIEW: ReadonlyArray<keyof PulseViewOperations> = [
  "renderPage",
  "refreshPage",
  "viewWriterOf",
];

/** The host facts a refresh of the board uses: the change command and its dispatcher. */
const REFRESH_HOST: ReadonlyArray<keyof PulseHostFacts> = [
  "alive",
  "pulseCommand",
  "pulseCommandTimeoutMs",
  "pulseCommandWindowMs",
  "pulseCommandDefaultsMs",
];

/**
 * `view`, or a named refusal before any read, write or effect: what a
 * refresh of the board uses, and the further members `uses` names.
 */
export function requirePulseViewOperations(
  view: PulseViewOperations | undefined,
  operation: string,
  uses: {
    readonly view?: ReadonlyArray<keyof PulseViewOperations>;
    readonly host?: ReadonlyArray<keyof PulseHostFacts>;
  } = {},
): PulseViewOperations {
  if (!isRecord(view)) throw new PulseViewOperationsError(operation);
  const missing = lacking(view, [...REFRESH_VIEW, ...(uses.view ?? [])]);
  if (missing !== null) throw new PulseViewOperationsError(operation, missing);
  requirePulseLaunchOperations(view.launch, operation);
  requireMembers(operation, view.host, [...REFRESH_HOST, ...(uses.host ?? [])]);
  return view;
}

/** Throw `err` again when it names a member the caller did not pass: it is never another answer. */
export function rethrowMissingOperation(err: unknown): void {
  if (err instanceof MissingOperationError) throw err;
}
