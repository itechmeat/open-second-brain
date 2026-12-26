/**
 * Generated properties of the note revision model (`decisions.md`,
 * "Conformance, properties and seeded faults"). Each invariant of `model.qnt`
 * is checked on two real writers over histories drawn from one fixed seed, at
 * most the invariant's bound of steps long: a template of the invariant with
 * another action put between its own, or both calls and saves of the owner in
 * a drawn order. An action that is not possible at its turn is passed over.
 * Each counted situation must be reached by at least ten histories.
 */
import * as fc from "fast-check";

import { drive, Machine, otherThan, type Observation, type WriterSeen } from "./driver.ts";
import {
  BOTH_NAMED,
  BOUNDS,
  compare,
  named,
  read,
  release,
  rename,
  save,
  stop,
  takeLock,
  TEXTS,
  unnamed,
  WRITERS,
  written,
  type Invariant,
  type Step,
  type Text,
  type WriterId,
} from "./schedules.ts";

export const PROPERTY_SEED = 20261226;
export const SITUATION_THRESHOLD = 10;
export const HISTORIES_PER_TEMPLATE = 24;
const INTERLEAVED_HISTORIES = 60;

export const WRONG_RESULTS: Readonly<Record<Invariant, string>> = {
  namedRevision: "applied-to-another-revision",
  oneWinner: "two-applied-to-one-revision",
  refusalKeeps: "refused-with-a-change",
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

/** One observation with what the step before it did. */
export interface Seen extends Observation {
  /** A writer's step other than its rename changed the page. */
  readonly changedAside: boolean;
}

const refused = ({ answer }: WriterSeen): boolean =>
  answer !== null && answer !== "applied" && answer !== "same";
/** The write changed the page and is not refused, answered or not. */
const applied = (writer: WriterSeen): boolean => writer.wrote && !refused(writer);
const atKnown = ({ atLast, known }: WriterSeen): boolean => atLast === known;
/** The page was at the named revision again though the other writer had replaced it. */
const cameBack = (writer: WriterSeen): boolean => writer.afterOther && atKnown(writer);

const all = (seen: Seen): WriterSeen[] => WRITERS.map((who) => seen.writers[who]);
const oneRevision = (seen: Seen): boolean =>
  all(seen).every(({ names }) => names) && seen.writers[1].known === seen.writers[2].known;
const bothApplied = (seen: Seen): boolean => oneRevision(seen) && all(seen).every(applied);

/** The model's definitions over one observation of the writers. */
export function holds(invariant: Invariant, seen: Seen): boolean {
  switch (invariant) {
    case "namedRevision":
      return all(seen).every((w) => !(w.names && applied(w)) || atKnown(w));
    case "oneWinner":
      return !bothApplied(seen) || all(seen).some((w) => cameBack(w) || w.lost !== "none");
    case "refusalKeeps":
      return !seen.changedAside && all(seen).every((w) => !(refused(w) && w.wrote));
  }
}

type Situation = (seen: Seen) => boolean;
const some =
  (matches: (writer: WriterSeen, other: WriterSeen) => boolean): Situation =>
  (seen) =>
    WRITERS.some((who) => matches(seen.writers[who], seen.writers[otherThan(who)]));

/** The situations each invariant's generator must reach, read from the observations. */
export const SITUATIONS: Readonly<Record<Invariant, Readonly<Record<string, Situation>>>> = {
  namedRevision: {
    namedApplied: some((w) => w.names && w.answer === "applied"),
    refusedAtTheCall: some((w) => w.names && refused(w) && w.atLast === null),
    refusedAtTheLastComparison: some((w) => w.names && refused(w) && w.atLast !== null),
    saveReplaced: some((w) => w.names && applied(w) && w.saved),
    unnamedAppliedToAnotherText: some((w) => !w.names && applied(w) && !atKnown(w)),
  },
  oneWinner: {
    oneRefused: (seen) =>
      oneRevision(seen) &&
      some((w, other) => applied(w) && refused(other) && other.afterOther)(seen),
    cameBack: (seen) => bothApplied(seen) && all(seen).every(({ lost }) => lost === "none"),
    overtaken: (seen) => bothApplied(seen) && all(seen).some(({ lost }) => lost === "compared"),
    overtakenEarly: (seen) =>
      bothApplied(seen) &&
      !all(seen).some(cameBack) &&
      all(seen).every(({ lost }) => lost !== "compared"),
  },
  refusalKeeps: {
    refusedAtTheCall: some((w) => w.names && refused(w) && w.atLast === null),
    refusedAtTheLastComparison: some((w) => w.names && refused(w) && w.atLast !== null),
    unnamedRefused: some((w) => !w.names && refused(w)),
    theTextWasThere: some((w) => w.answer === "same"),
  },
};

const BEGUN = [read(1), named(1)];
const UNNAMED = [read(1), unnamed(1)];

/** Written for the first writer; a history may swap the two. */
const TEMPLATES: Readonly<Record<Invariant, ReadonlyArray<ReadonlyArray<Step>>>> = {
  namedRevision: [
    [...BEGUN, ...written(1)],
    [read(1), save("own"), named(1), ...written(1)],
    [...BEGUN, takeLock(1), save("own"), compare(1), rename(1), release(1)],
    [...BEGUN, takeLock(1), compare(1), save("own"), rename(1), release(1)],
    [read(1), save("own"), unnamed(1), ...written(1)],
  ],
  oneWinner: [
    // The first keeps its lock, so that the second gets to its answer within the bound.
    [
      ...BOTH_NAMED,
      takeLock(1),
      compare(1),
      rename(1),
      takeLock(2),
      compare(2),
      rename(2),
      release(2),
    ],
    [
      ...BOTH_NAMED,
      takeLock(1),
      compare(1),
      rename(1),
      save("base"),
      takeLock(2),
      compare(2),
      rename(2),
    ],
    [...BOTH_NAMED, takeLock(1), compare(1), takeLock(2), compare(2), rename(1), rename(2)],
    [...BOTH_NAMED, takeLock(1), takeLock(2), compare(2), compare(1), rename(1), rename(2)],
  ],
  refusalKeeps: [
    [read(1), save("own"), named(1), ...written(1)],
    [...BEGUN, takeLock(1), save("own"), compare(1), rename(1), release(1)],
    [...UNNAMED, takeLock(1), save("own"), compare(1), rename(1), release(1)],
    [...UNNAMED, takeLock(1), save("one"), compare(1), rename(1), release(1)],
    [read(1), save("one"), unnamed(1), ...written(1)],
  ],
};

const whoArb = fc.constantFrom<WriterId>(...WRITERS);
const saveArb = fc.constantFrom<Text>(...TEXTS).map(save);
const WRITER_STEPS = [read, named, unnamed, takeLock, compare, rename, release, stop];
const stepArb: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: saveArb, weight: 1 },
  {
    arbitrary: fc
      .tuple(fc.constantFrom(...WRITER_STEPS), whoArb)
      .map(([stepOf, who]): Step => stepOf(who)),
    weight: 2,
  },
);

const SWAPPED: Readonly<Record<Text, Text>> = { base: "base", own: "own", one: "two", two: "one" };
const swapped = (step: Step): Step =>
  step.act === "save" ? save(SWAPPED[step.text]) : { ...step, who: otherThan(step.who) };

/** A template with another action at a drawn place, for either writer. */
const templateArb = (template: ReadonlyArray<Step>): fc.Arbitrary<Step[]> =>
  fc
    .record({
      extra: fc.option(fc.record({ step: stepArb, at: fc.nat({ max: template.length }) }), {
        nil: null,
      }),
      swap: fc.boolean(),
    })
    .map(({ extra, swap }) => {
      const steps = [...template];
      if (extra !== null) steps.splice(extra.at, 0, extra.step);
      return swap ? steps.map(swapped) : steps;
    });

const callOf = (who: WriterId, names: boolean): Step[] => [
  read(who),
  names ? named(who) : unnamed(who),
  ...written(who),
];

/** Both calls, step by step in a drawn order, with up to two saves between them. */
const interleavedArb: fc.Arbitrary<Step[]> = fc
  .record({
    names: fc.tuple(fc.boolean(), fc.boolean()),
    turns: fc.array(whoArb, { minLength: 12, maxLength: 12 }),
    saves: fc.array(fc.record({ step: saveArb, at: fc.nat({ max: 12 }) }), { maxLength: 2 }),
  })
  .map(({ names, turns, saves }) => {
    const left: Record<WriterId, Step[]> = { 1: callOf(1, names[0]), 2: callOf(2, names[1]) };
    const steps = turns.map((who) => left[who].shift() ?? left[otherThan(who)].shift()!);
    for (const { step, at } of saves) steps.splice(at, 0, step);
    return steps;
  });

const shown = (steps: ReadonlyArray<Step>): string =>
  steps
    .map((step) => {
      if (step.act === "save") return `save ${step.text}`;
      return step.act === "call" ? `call ${step.who} ${step.names}` : `${step.act} ${step.who}`;
    })
    .join(", ");

/** Run one history, check the invariant after every step, and return the situations it reached. */
export async function runHistory(
  machine: Machine,
  invariant: Invariant,
  steps: ReadonlyArray<Step>,
): Promise<Set<string>> {
  const reached = new Set<string>();
  const made: Step[] = [];
  let page: Text = "base";
  await drive(machine, steps, {
    skipDisabled: true,
    onStep: (step, observed) => {
      made.push(step);
      const mayChange = step.act === "save" || step.act === "rename";
      const seen: Seen = { ...observed, changedAside: !mayChange && observed.page !== page };
      page = observed.page;
      if (!holds(invariant, seen)) {
        throw new PropertyViolation(
          invariant,
          WRONG_RESULTS[invariant],
          `${JSON.stringify(seen)} after ${shown(made)}`,
        );
      }
      for (const [name, matches] of Object.entries(SITUATIONS[invariant])) {
        if (matches(seen)) reached.add(name);
      }
    },
  });
  return reached;
}

/** Every situation below the threshold, as messages; empty when the generator reached them all. */
export function counterProblems(
  invariant: Invariant,
  counts: Readonly<Record<string, number>>,
): string[] {
  return Object.keys(SITUATIONS[invariant])
    .filter((name) => (counts[name] ?? 0) < SITUATION_THRESHOLD)
    .map(
      (name) =>
        `${invariant}: ${name} reached in ${counts[name] ?? 0} histories, below ${SITUATION_THRESHOLD}`,
    );
}

/** The property of one invariant: every drawn history holds, and every situation is reached. */
export async function runProperty(invariant: Invariant): Promise<Record<string, number>> {
  const draws = [
    ...TEMPLATES[invariant].map((template) => ({
      from: templateArb(template),
      numRuns: HISTORIES_PER_TEMPLATE,
    })),
    { from: interleavedArb, numRuns: INTERLEAVED_HISTORIES },
  ];
  const counts: Record<string, number> = {};
  const machine = new Machine();
  try {
    for (const [index, { from, numRuns }] of draws.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- samples are drawn one at a time.
      const histories = await fc.sample(from, { seed: PROPERTY_SEED + index, numRuns });
      for (const steps of histories) {
        const bounded = steps.slice(0, BOUNDS[invariant]);
        // oxlint-disable-next-line no-await-in-loop -- one history after the other.
        const reached = await runHistory(machine, invariant, bounded);
        for (const name of reached) counts[name] = (counts[name] ?? 0) + 1;
      }
    }
  } finally {
    await machine.close();
  }
  const problems = counterProblems(invariant, counts);
  if (problems.length > 0) throw new Error(`${problems.join("; ")}; ${JSON.stringify(counts)}`);
  return counts;
}
