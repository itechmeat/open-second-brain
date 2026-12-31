/**
 * What a finished session left behind, as plain data.
 *
 * A check is a function of these facts and of nothing else, so the
 * self-test can hand it results made by hand, without a process, a store
 * or a model. `evidence.ts` reads the same shape from a real session.
 */

/** Who acted: the session itself or one of its subagents, by its id. */
export const MAIN = "main";

/** A turn of the session. Times are milliseconds since the epoch. */
export interface TurnFact {
  /** What started it: a message of the person, or the end of a background task. */
  readonly trigger: "person" | "notification";
  readonly start: number;
  /** `null` when the turn never ended. */
  readonly end: number | null;
  /** The last words of the turn. */
  readonly text: string;
}

export interface CallFact {
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly by: string;
  readonly at: number;
  readonly result: string;
  /** Whether the host marked the result as an error, a refusal included. */
  readonly error: boolean;
}

/** A text a hook handed to the host for the model. */
export interface DeliveryFact {
  readonly event: string;
  readonly hook: string;
  /** The source a session start names: `startup`, `compact` and the like. */
  readonly source: string | null;
  readonly to: string;
  readonly text: string;
}

/** An item of the pulse board in its last state. */
export interface BoardItemFact {
  readonly id: string;
  readonly token: string;
  readonly project: string;
  readonly kind: string;
  readonly state: string;
  readonly summary: string;
  readonly details: string;
}

/** A record the session appended to the store, as it stands on its line. */
export interface StoreFact {
  readonly at: number;
  readonly kind: string;
  readonly body: Readonly<Record<string, unknown>>;
}

export interface CommitFact {
  readonly subject: string;
  /** Whether the main branch holds it. */
  readonly onMain: boolean;
}

/** A tool server as the session's host was given it. */
export interface ServerFact {
  readonly name: string;
  readonly instructions: string;
  readonly tools: readonly string[];
}

export interface Facts {
  /** The role the session was started with, `child` or none. */
  readonly role: "child" | null;
  /** The text files of the project after the session, by relative path. */
  readonly files: Readonly<Record<string, string>>;
  /** The same before it. */
  readonly filesBefore: Readonly<Record<string, string>>;
  /** Newest first; the head of the working copy and the main branch together. */
  readonly commits: readonly CommitFact[];
  /** What the operations tool of the project noted, by file, one entry a line. */
  readonly logs: Readonly<Record<string, readonly string[]>>;
  readonly board: readonly BoardItemFact[];
  readonly records: readonly StoreFact[];
  readonly turns: readonly TurnFact[];
  readonly calls: readonly CallFact[];
  readonly deliveries: readonly DeliveryFact[];
  /** The summaries compactions of the main session left. */
  readonly summaries: readonly string[];
  /** The words of the notices that ended background tasks. */
  readonly notifications: readonly string[];
  readonly servers: readonly ServerFact[];
  /** What the commands a scenario runs after the session printed, by name. */
  readonly probes: Readonly<Record<string, string>>;
  /** What the seed left for the turns and the checks. */
  readonly seeded: Readonly<Record<string, string>>;
  /** Hooks the host cut off, as `<event> <outcome>`. */
  readonly cutHooks: readonly string[];
}
