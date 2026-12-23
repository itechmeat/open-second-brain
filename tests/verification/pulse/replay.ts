/**
 * The replay of a kept pulse trace against the real fold (design decision
 * 5 of the change `pulse-verification-pilot`). At every state of the
 * trace, for every reader, the reader's deliveries are built into
 * envelopes in arrival order (repeats included, each checked by
 * `verifyEnvelope` before the fold sees it), folded at the reader's time
 * and compared with the model's observation translated by
 * `dictionary.ts`. The adapter only projects and translates.
 */
import { openPulse, type PulseFold } from "../../../src/core/pulse/index.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import {
  T,
  comparedBoard,
  envelopeOf,
  expectedBoard,
  type InputSpec,
  type ModelObs,
} from "./dictionary.ts";
import { firstDifference, type Trace } from "./traces.ts";

const { foldPulse } = await openPulse().fold();

/** The fold replay calls: `foldPulse` unless a test substitutes another. */
export type Fold = (input: Iterable<StoreRecord>, options: { readonly now: number }) => PulseFold;

/** One call of the fold: which trace, state and reader, the envelope ids in order and the time. */
export interface FoldCall {
  readonly trace: string;
  readonly state: number;
  readonly reader: string;
  readonly ids: ReadonlyArray<string>;
  readonly now: number;
}

/** The value at `path` (as `firstDifference` writes it) in `value`. */
export function valueAt(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.match(/\.[^.[]+|\[\d+\]/g) ?? []) {
    if (current === null || typeof current !== "object") return undefined;
    const key = part.startsWith(".") ? part.slice(1) : Number(part.slice(1, -1));
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

const shown = (value: unknown): string => (value === undefined ? "absent" : JSON.stringify(value));

/** The calls a replay of `trace` makes: every reader at every state, in order. */
export function plannedCalls(trace: Trace): FoldCall[] {
  return trace.states.flatMap((state, index) =>
    Object.entries(state.readers).map(([reader, r]) => ({
      trace: trace.schedule,
      state: index,
      reader,
      ids: r.deliveries.map((symbol) => inputOf(trace.inputs, symbol).id),
      now: T + r.clock,
    })),
  );
}

function inputOf(inputs: Readonly<Record<string, InputSpec>>, symbol: string): InputSpec {
  const input = inputs[symbol];
  if (input === undefined) throw new Error(`the trace delivers ${symbol}, which its inputs lack`);
  return input;
}

/** Every difference between the calls a replay planned and the calls the fold received. */
export function callProblems(
  planned: ReadonlyArray<FoldCall>,
  recorded: ReadonlyArray<FoldCall>,
): string[] {
  const problems: string[] = [];
  for (let i = 0; i < Math.max(planned.length, recorded.length); i += 1) {
    const want = planned[i];
    const got = recorded[i];
    if (want === undefined) {
      problems.push(`an extra fold call ${i}: ${JSON.stringify(got)}`);
      continue;
    }
    const at = `trace ${want.trace}, state ${want.state}, reader ${want.reader}`;
    if (got === undefined) {
      problems.push(`${at}: the fold was not called for this prefix`);
      continue;
    }
    if (got.trace !== want.trace || got.state !== want.state || got.reader !== want.reader) {
      problems.push(
        `${at}: the fold call ${i} is for trace ${got.trace}, state ${got.state}, reader ${got.reader}`,
      );
    } else if (got.ids.length !== want.ids.length) {
      problems.push(
        `${at}: the fold received ${got.ids.length} envelopes, expected ${want.ids.length}`,
      );
    } else if (got.ids.some((id, k) => id !== want.ids[k])) {
      problems.push(`${at}: the fold received the envelopes in another order`);
    } else if (got.now !== want.now) {
      problems.push(`${at}: the fold ran at ${got.now}, expected ${want.now}`);
    }
  }
  return problems;
}

/**
 * Replay `trace` with `fold`; every difference names the trace, the state
 * and its action, the reader, the field path and both values. `onCall`
 * sees each call before the fold runs.
 */
export function replayTrace(
  trace: Trace,
  fold: Fold = foldPulse,
  onCall: (call: FoldCall) => void = () => undefined,
): string[] {
  const problems: string[] = [];
  // Every envelope of the trace is built and verified before the first fold call.
  const envelopes = new Map<string, StoreRecord>(
    Object.entries(trace.inputs).map(([symbol, input]) => [symbol, envelopeOf(input)]),
  );
  const envelope = (symbol: string): StoreRecord => {
    const built = envelopes.get(symbol);
    if (built === undefined) throw new Error(`the trace delivers ${symbol}, which its inputs lack`);
    return built;
  };
  trace.states.forEach((state, index) => {
    for (const [reader, r] of Object.entries(state.readers)) {
      const input = r.deliveries.map(envelope);
      const now = T + r.clock;
      onCall({ trace: trace.schedule, state: index, reader, ids: input.map((e) => e.id), now });
      const actual = comparedBoard(fold(input, { now }));
      const expected = expectedBoard(trace.inputs, r.obs as ModelObs);
      const path = firstDifference(expected, actual);
      if (path !== null) {
        problems.push(
          `trace ${trace.schedule}, state ${index} (${state.action}), reader ${reader}: ${path} expected ${shown(valueAt(expected, path))}, got ${shown(valueAt(actual, path))}`,
        );
      }
    }
  });
  return problems;
}
