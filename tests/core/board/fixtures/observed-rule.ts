/**
 * Test helper: the records of the rule for observed work, as its writer
 * writes them, and the records of another hand on the same card.
 */
import type { RecordBody, StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { boardRecord, createBody, evidenceEntry, MINUTE, T0 } from "./records.ts";

export const RULE = { authority: "model", rule: "observed" } as const;

/** What a record asks for; `seen` and the card are added when it is built. */
export interface Ask {
  readonly kind: string;
  readonly body: RecordBody;
}

/** A card of the rule: a request in Doing with a checked quote. */
export function observedCreate(card: string, overrides: Record<string, unknown> = {}): RecordBody {
  return createBody(card, {
    ...RULE,
    column: "doing",
    origin: "request",
    evidence: [evidenceEntry()],
    ...overrides,
  });
}

export const RULE_NOTE: Ask = {
  kind: "card-note",
  body: { ...RULE, remainder: "1 file is not committed" },
};
export const RULE_TO_TODO: Ask = { kind: "card-move", body: { ...RULE, to: "todo" } };
export const RULE_TO_DOING: Ask = { kind: "card-move", body: { ...RULE, to: "doing" } };
export const RULE_DONE: Ask = {
  kind: "card-close",
  body: { ...RULE, reason: "done", evidence: "fix: the port of the server settings" },
};

/** One record of `ask` on `card` at `T0 + minutes`, written from the lifecycle heads `seen`. */
export function asked(
  minutes: number,
  card: string,
  ask: Ask,
  seen: ReadonlyArray<string>,
  agent = "worker",
): StoreRecord {
  return boardRecord({
    at: T0 + minutes * MINUTE,
    kind: ask.kind,
    agent,
    body: {
      ...ask.body,
      ...(ask.kind === "board-undo" ? {} : { card }),
      seen: { lifecycle: [...seen] },
    },
  });
}

/** `n` counted under `name`, so a property says which situations it reached. */
export class Reached {
  readonly #counts = new Map<string, number>();

  add(name: string): void {
    this.#counts.set(name, (this.#counts.get(name) ?? 0) + 1);
  }

  /** The names of `expected` reached fewer than `least` times, with their counts. */
  short(expected: ReadonlyArray<string>, least = 10): Array<readonly [string, number]> {
    return expected
      .map((name) => [name, this.#counts.get(name) ?? 0] as const)
      .filter(([, count]) => count < least);
  }
}
