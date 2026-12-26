/**
 * Generated property of the folder forget model (`decisions.md`,
 * "Conformance, properties and seeded faults"). The invariant of `model.qnt`
 * is checked on a device over histories drawn from one fixed seed: a template
 * with up to two further actions put between its own, a signal of one or two
 * files, at most the model's bound of steps. An action that is not possible at
 * its turn is passed over. Each counted situation must be reached by at least
 * ten histories.
 */
import * as fc from "fast-check";

import type { Held } from "./adapter.ts";
import { drive, isNothing, without, type Observation, type Step } from "./driver.ts";
import { MAX_STEPS, type Action } from "./schedules.ts";

export const PROPERTY_SEED = 20261225;
export const SITUATION_THRESHOLD = 10;
export const HISTORIES_PER_TEMPLATE = 14;

export type Invariant = "purgeMatches";
export const INVARIANTS: ReadonlyArray<Invariant> = ["purgeMatches"];

export const WRONG_RESULTS: Readonly<Record<Invariant, string>> = {
  purgeMatches: "removed-what-the-preview-did-not-hold",
};

export class PropertyViolation extends Error {
  override readonly name = "PropertyViolation";
  constructor(
    readonly invariant: Invariant,
    readonly wrongResult: string,
    detail: string,
  ) {
    super(`${wrongResult}: ${detail}`);
  }
}

/** One observation with the action it follows and what the history did before it. */
export interface Seen extends Observation {
  readonly act: Action;
  /** A confirmation stopped behind its first append, at some time before. */
  readonly stopped: boolean;
  /** Another process changed the entries behind the trace of the latest confirmation. */
  readonly behind: boolean;
}

const same = (a: Held, b: Held): boolean => isNothing(without(a, b)) && isNothing(without(b, a));

/** The model's definition over one observation of the device. */
export function holds(seen: Seen): boolean {
  const rest = without(without(seen.arrived, seen.others), seen.removed);
  return (
    isNothing(without(seen.wiped, seen.confirmed)) &&
    (seen.act !== "preview" || same(seen.shown, rest))
  );
}

type Situation = (seen: Seen) => boolean;

/** The situations the generator must reach, read from the observations. */
export const SITUATIONS: Readonly<Record<string, Situation>> = {
  forgottenAtOnce: (s) => s.phase === "done" && !s.stopped && same(s.wiped, s.confirmed),
  refused: (s) => s.phase === "refused",
  previewedAfterAStop: (s) => s.act === "preview" && s.stopped && !isNothing(s.shown),
  finishedAfterAStop: (s) => s.phase === "done" && s.stopped && !isNothing(s.wiped),
  leftAloneBehindTheTrace: (s) => s.phase === "done" && s.behind && !isNothing(s.entries),
};

const s = (...acts: ReadonlyArray<Action>): ReadonlyArray<Action> => acts;
const REMOVAL = s("confirm", "appendShared", "appendPrivate", "appendRules");

const TEMPLATES: ReadonlyArray<ReadonlyArray<Action>> = [
  s("preview", ...REMOVAL, "preview"),
  s("preview", "arrive", "confirm", "preview", ...REMOVAL),
  s("preview", "confirm", "takeIn", "appendShared", "appendPrivate", "appendRules", "preview"),
  s("preview", "confirm", "appendShared", "crash", "restart", "preview", ...REMOVAL),
  s("preview", ...REMOVAL.slice(0, 3), "crash", "restart", "preview", ...REMOVAL),
];

export interface History {
  readonly files: 1 | 2;
  readonly steps: ReadonlyArray<Step>;
}

const extraArb = fc.record({
  act: fc.constantFrom<Action>("arrive", "takeIn", "leave", "crash", "restart", "preview"),
  at: fc.nat({ max: MAX_STEPS }),
});

const historyArb = (template: ReadonlyArray<Action>): fc.Arbitrary<History> =>
  fc
    .record({
      files: fc.constantFrom<1 | 2>(1, 2),
      extra: fc.array(extraArb, { maxLength: 2 }),
    })
    .map(({ files, extra }) => {
      const acts = [...template];
      for (const { act, at } of extra) acts.splice(at, 0, act);
      return { files, steps: acts.slice(0, MAX_STEPS).map((act) => ({ act })) };
    });

/** Run one history, check the invariant after every step, and return the situations it reached. */
export async function runHistory(history: History): Promise<Set<string>> {
  const reached = new Set<string>();
  const facts = { stopped: false, behind: false };
  let last: Observation["phase"] = "none";
  await drive(history.steps, {
    files: history.files,
    skipDisabled: true,
    onStep: ({ act }, seen) => {
      if (act === "crash" && (last === "shared" || last === "signals")) facts.stopped = true;
      if (act === "confirm") facts.behind = false;
      if (last === "traced" && (act === "takeIn" || act === "leave" || act === "arrive")) {
        facts.behind = true;
      }
      last = seen.phase;
      const all: Seen = { ...seen, ...facts, act };
      if (!holds(all)) {
        throw new PropertyViolation(
          "purgeMatches",
          WRONG_RESULTS.purgeMatches,
          `${JSON.stringify(all)} in ${history.steps.map((step) => step.act).join(", ")}`,
        );
      }
      for (const [name, matches] of Object.entries(SITUATIONS)) {
        if (matches(all)) reached.add(name);
      }
    },
  });
  return reached;
}

/** Every situation below the threshold, as messages; empty when the generator reached them all. */
export function counterProblems(counts: Readonly<Record<string, number>>): string[] {
  return Object.keys(SITUATIONS)
    .filter((name) => (counts[name] ?? 0) < SITUATION_THRESHOLD)
    .map(
      (name) => `${name} reached in ${counts[name] ?? 0} histories, below ${SITUATION_THRESHOLD}`,
    );
}

/** The property: every drawn history holds, and every situation is reached. */
export async function runProperty(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [index, template] of TEMPLATES.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- samples are drawn one at a time.
    const histories = await fc.sample(historyArb(template), {
      seed: PROPERTY_SEED + index,
      numRuns: HISTORIES_PER_TEMPLATE,
    });
    for (const history of histories) {
      // oxlint-disable-next-line no-await-in-loop -- one device at a time.
      for (const name of await runHistory(history)) counts[name] = (counts[name] ?? 0) + 1;
    }
  }
  const problems = counterProblems(counts);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return counts;
}
