/**
 * Generated properties of the late answer model (`decisions.md`,
 * "Conformance, properties and seeded faults"). Each invariant of `model.qnt`
 * is checked on a device through the door of `core/dream` over histories drawn
 * from one fixed seed: a template of the invariant with further actions put
 * between its own, over one or two rules, a rule removed by its retirement or
 * by its deletion, at most the model's bound of steps. An action that is not
 * possible at its turn is passed over. Each counted situation must be reached
 * by at least ten histories.
 */
import * as fc from "fast-check";

import { drive, type Observation, type Run, type Step } from "./driver.ts";
import { MAX_STEPS } from "./schedules.ts";

export const PROPERTY_SEED = 20261225;
export const SITUATION_THRESHOLD = 10;
export const HISTORIES_PER_TEMPLATE = 16;

export type Invariant = "applyFresh" | "applyOnce" | "privateNote";
export const INVARIANTS: ReadonlyArray<Invariant> = ["applyFresh", "applyOnce", "privateNote"];

export const WRONG_RESULTS: Readonly<Record<Invariant, string>> = {
  applyFresh: "note-from-a-removed-rule",
  applyOnce: "answer-not-applied-exactly-once",
  privateNote: "private-rule-in-a-shared-note",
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

/** One observation with what the history did before it. */
export interface Seen extends Observation {
  /** A pass stopped after it wrote the note, at some time before. */
  readonly stoppedAfterNote: boolean;
  /** The note was shared at some time before. */
  readonly onceShared: boolean;
  /** Another item took the place of the first one. */
  readonly replaced: boolean;
  /** An answer was accepted since the last pass, so no pass has met it. */
  readonly answeredSince: boolean;
}

/** The model's definitions over one observation of the device. */
export function holds(invariant: Invariant, seen: Seen): boolean {
  const { pass, work, records, notes, source } = seen;
  if (invariant === "applyFresh") return seen.noteFrom !== "gone";
  if (invariant === "privateNote") {
    return (
      !(pass === "done" && work === "finished" && seen.began === "private") || seen.notePrivate
    );
  }
  if (pass === "begun" || pass === "noted") return true;
  return (
    notes <= 1 &&
    records <= 1 &&
    (work === "finished") === (records === 1) &&
    (work !== "finished" || notes === 1) &&
    (work !== "closed" || source === "gone") &&
    // An answer over the present rules is applied by the pass that met it; one
    // whose item was replaced waits to be asked again.
    (pass !== "done" ||
      seen.answeredSince ||
      source === "gone" ||
      work === "finished" ||
      (work === "waiting" && seen.replaced))
  );
}

type Situation = (seen: Seen) => boolean;

/** The situations each invariant's generator must reach, read from the observations. */
export const SITUATIONS: Readonly<Record<Invariant, Readonly<Record<string, Situation>>>> = {
  applyFresh: {
    writtenFromAPresentRule: (s) => s.noteFrom !== "none" && s.noteAt !== "gone",
    refusedForARemovedRule: (s) => s.pass === "done" && s.began === "gone" && s.records === 0,
    removedBehindTheRead: (s) => s.noteFrom !== "none" && s.noteAt === "gone",
  },
  applyOnce: {
    appliedAtOnce: (s) => s.pass === "done" && s.records === 1 && !s.stoppedAfterNote,
    appliedAfterAStop: (s) => s.pass === "done" && s.records === 1 && s.stoppedAfterNote,
    closed: (s) => s.work === "closed",
    askedAgainOverWhatIsLeft: (s) => s.replaced && s.work === "waiting",
  },
  privateNote: {
    privateBeforeThePass: (s) => s.pass === "done" && s.records === 1 && s.began === "private",
    privateOverASharedNote: (s) =>
      s.pass === "done" && s.records === 1 && s.began === "private" && s.onceShared,
    sharedNote: (s) => s.pass === "done" && s.records === 1 && !s.notePrivate,
  },
};

const s = (act: Step["act"]): Step => ({ act });
const PASS = [s("beginApply"), s("writeNote"), s("writeRecord")];
const STOPPED = [s("beginApply"), s("writeNote"), s("crash"), s("restart")];

const TEMPLATES: Readonly<Record<Invariant, ReadonlyArray<ReadonlyArray<Step>>>> = {
  applyFresh: [
    [s("accept"), ...PASS],
    [s("accept"), s("remove"), ...PASS],
    [s("accept"), s("beginApply"), s("remove"), s("writeNote"), s("writeRecord")],
  ],
  applyOnce: [
    [s("accept"), ...PASS],
    [s("accept"), s("beginApply"), s("crash"), s("restart"), ...PASS],
    [s("accept"), ...STOPPED, ...PASS],
    [s("accept"), s("remove"), ...PASS],
    [s("accept"), s("crash"), s("restart"), s("remove"), ...PASS],
  ],
  privateNote: [
    [s("accept"), ...PASS],
    [s("accept"), s("makePrivate"), ...PASS],
    [s("accept"), ...STOPPED, s("makePrivate"), ...PASS],
  ],
};

export interface History {
  readonly rules: number;
  readonly steps: ReadonlyArray<Step>;
}

const extraArb = fc.record({
  act: fc.constantFrom<Step["act"]>("makePrivate", "remove", "crash", "restart", "accept"),
  at: fc.nat({ max: MAX_STEPS }),
});

function historyArb(template: ReadonlyArray<Step>): fc.Arbitrary<History> {
  return fc
    .record({
      rules: fc.integer({ min: 1, max: 2 }),
      how: fc.array(fc.constantFrom<"retire" | "delete">("retire", "delete"), {
        minLength: MAX_STEPS,
        maxLength: MAX_STEPS,
      }),
      rule: fc.array(fc.nat({ max: 1 }), { minLength: MAX_STEPS, maxLength: MAX_STEPS }),
      extra: fc.option(extraArb, { nil: null }),
    })
    .map(({ rules, how, rule, extra }) => {
      const acts = [...template];
      if (extra !== null) acts.splice(extra.at, 0, s(extra.act));
      const steps = acts
        .slice(0, MAX_STEPS)
        .map(({ act }, i) => ({ act, rule: rule[i]! % rules, how: how[i]! }));
      return { rules, steps };
    });
}

const shown = (steps: ReadonlyArray<Step>): string =>
  steps
    .map(({ act, rule, how }) =>
      act === "remove" ? `${how} ${rule}` : act === "makePrivate" ? `${act} ${rule}` : act,
    )
    .join(", ");

/** The words of every rule that was gone when the apply that wrote the note began. */
function goneWords(run: Run, goneThen: ReadonlySet<string>): string[] {
  const text = run.world.note(run.item().id)?.text ?? "";
  return [...goneThen].filter((slug) => text.includes(`pref-${slug}`));
}

/** Run one history, check the invariant after every step, and return the situations it reached. */
export function runHistory(invariant: Invariant, history: History): Set<string> {
  const reached = new Set<string>();
  const facts = { stoppedAfterNote: false, onceShared: false, answeredSince: false };
  let last: Observation["pass"] = "none";
  let goneThen: ReadonlySet<string> = new Set();
  let first: string | null = null;
  const fail = (detail: string): never => {
    throw new PropertyViolation(
      invariant,
      WRONG_RESULTS[invariant],
      `${detail} after ${shown(history.steps)} over ${history.rules} rule(s)`,
    );
  };
  drive(history.steps, {
    rules: history.rules,
    skipDisabled: true,
    onStep: (step, seen, run) => {
      if (step.act === "crash" && last === "noted") facts.stoppedAfterNote = true;
      last = seen.pass;
      if (step.act === "accept") facts.answeredSince = true;
      if (step.act === "beginApply") facts.answeredSince = false;
      if (seen.notes > 0 && !seen.notePrivate) facts.onceShared = true;
      const item = run.item();
      first ??= item.id;
      // Another item over every rule there was would be the same question again.
      const replaced = item.id !== first && item.body.evidence.length < run.slugs.length;
      const all: Seen = { ...seen, ...facts, replaced };
      if (!holds(invariant, all)) fail(JSON.stringify(all));
      if (invariant === "applyFresh") {
        // The text is read too: it names every rule the answer was written from.
        if (step.act === "beginApply" && seen.pass === "begun") {
          goneThen = new Set(run.slugs.filter((slug) => run.world.ruleFact(slug) === "gone"));
        }
        if (step.act === "writeNote") {
          const words = goneWords(run, goneThen);
          if (words.length > 0) fail(`the note names ${words.join(", ")}`);
        }
      }
      for (const [name, matches] of Object.entries(SITUATIONS[invariant])) {
        if (matches(all)) reached.add(name);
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
  const counts: Record<string, number> = {};
  for (const [index, template] of TEMPLATES[invariant].entries()) {
    // oxlint-disable-next-line no-await-in-loop -- samples are drawn one at a time.
    const histories = await fc.sample(historyArb(template), {
      seed: PROPERTY_SEED + index,
      numRuns: HISTORIES_PER_TEMPLATE,
    });
    for (const history of histories) {
      for (const name of runHistory(invariant, history)) counts[name] = (counts[name] ?? 0) + 1;
    }
  }
  const problems = counterProblems(invariant, counts);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return counts;
}
