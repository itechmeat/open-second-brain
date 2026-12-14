/**
 * What a draining transport reports, shared by the MCP transports that
 * keep the in-flight register (`src/core/serving/drain.ts`) and the command line
 * that names abandoned requests at shutdown (`src/cli/mcp-drain.ts`): the
 * drain states, the outcome and its one-line description. Counts and
 * results only; no transport, signal or timer.
 */

/** The environment variable that moves the drain deadline. */
export const DRAIN_DEADLINE_ENV = "O2B_MCP_DRAIN_MS";

/** What a transport is doing about new work. */
export const DRAIN_STATE = Object.freeze({
  /** Accepting new requests. */
  serving: "serving",
  /** Refusing new requests, finishing the ones already begun. */
  draining: "draining",
  /** Drained (or the deadline expired) and shut. */
  drained: "drained",
  /** The deadline expired with requests still open. */
  deadlineExpired: "deadline_expired",
} as const);

export type DrainState = (typeof DRAIN_STATE)[keyof typeof DRAIN_STATE];

/** One request the transport has begun and not yet answered. */
export interface InFlightRequest {
  readonly id: number;
  /** What it is, in the transport's own terms - `POST /`, `tools/call`. */
  readonly label: string;
  /** `Date.now()` when the transport began it. */
  readonly started_at: number;
}

export interface DrainOutcome {
  /** {@link DRAIN_STATE.drained} or {@link DRAIN_STATE.deadlineExpired}. */
  readonly state: DrainState;
  readonly waited_ms: number;
  readonly deadline_ms: number;
  /** The requests still open when the deadline expired. Empty when drained. */
  readonly abandoned: ReadonlyArray<InFlightRequest>;
}

/**
 * The line an operator reads when the deadline beat the requests.
 *
 * Every abandoned request is named with how long it had been running,
 * because "three requests were dropped" and "a `tools/call` that had been
 * running for nine seconds was dropped" lead to different next steps -
 * and the second is the one that says whether the deadline is too short.
 */
export function describeAbandonedRequests(outcome: DrainOutcome): string {
  if (outcome.abandoned.length === 0) return "";
  const now = Date.now();
  const lines = outcome.abandoned.map(
    (request) => `  - ${request.label} (open for ${now - request.started_at}ms)`,
  );
  return (
    `[mcp] drain deadline of ${outcome.deadline_ms}ms expired with ` +
    `${outcome.abandoned.length} request(s) still open; closing anyway:\n` +
    `${lines.join("\n")}\n` +
    `[mcp] raise ${DRAIN_DEADLINE_ENV} if this shutdown needs longer\n`
  );
}
