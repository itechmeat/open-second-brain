/**
 * The named schedules of the observed work traces. Every schedule lists one
 * step per model action with its choices; the trace exporter derives each
 * trace from the model's own init and step.
 */

/** The model has one initial state: nothing was asked and nothing is on the board. */
const INITIAL = "nothing";

/** A step of the model: its action and the four choices the model schedules. */
export interface ScheduledStep {
  readonly act: string;
  /** A worker, or the slot of a card. */
  readonly a: number;
  /** How far a look reads. */
  readonly n: number;
  /** A file, a part of the files or a column. */
  readonly s: string;
  /** Whether the whole session ended, or a worker is stopped behind the card it made. */
  readonly b: boolean;
}

export interface Schedule {
  readonly name: string;
  readonly initial: typeof INITIAL;
  readonly steps: ReadonlyArray<ScheduledStep>;
}

/** The longest kept trace: one run costs little, so it may be longer than the bound of the checker. */
export const MAX_TRACE_STEPS = 16;

type Field = "a" | "n" | "s" | "b";

/** The choices each action draws, by the name the model gives them, and the field that schedules each. */
export const CHOICES: Readonly<Record<string, Readonly<Record<string, Field>>>> = {
  ask: {},
  resume: {},
  edit: { f: "s" },
  commit: { part: "s" },
  byHand: { f: "s" },
  end: { whole: "b" },
  look: { w: "a", upTo: "n" },
  settle: { w: "a", cut: "b" },
  crash: { w: "a" },
  otherHand: { at: "a", target: "s" },
};

/** The words that stand for a choice that is true, and the one for a choice that is not. */
const TRUE_WORDS: ReadonlySet<string> = new Set(["session", "cut"]);
const FALSE_WORD = "turn";

/** One step written as its action and its choices: `look 1 3`, `end session`, `settle 2 cut`. */
export function stepOf(text: string): ScheduledStep {
  const [act, ...words] = text.split(" ");
  const isNumber = (word: string): boolean => /^\d+$/.test(word);
  const numbers = words.filter(isNumber).map(Number);
  const name = words.find(
    (word) => !isNumber(word) && !TRUE_WORDS.has(word) && word !== FALSE_WORD,
  );
  return {
    act: act!,
    a: numbers[0] ?? 0,
    n: numbers[1] ?? 0,
    s: name ?? "",
    b: words.some((word) => TRUE_WORDS.has(word)),
  };
}

/** A step as {@link stepOf} reads it, for a message. */
export const textOf = ({ act, a, n, s, b }: ScheduledStep): string =>
  [act, a || "", n || "", s, b ? "true" : ""].filter((word) => word !== "").join(" ");

/** A request and an edit. */
const WORKED = ["ask", "edit f1"];
/** One whole run of the worker `w` that reads up to `n`. */
const run = (w: number, n: number): string[] => [`look ${w} ${n}`, `settle ${w}`];

const schedule = (name: string, texts: ReadonlyArray<string>): Schedule => ({
  name,
  initial: INITIAL,
  steps: texts.map(stepOf),
});

export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("card-while-the-turn-runs", [...WORKED, ...run(1, 2)]),
  schedule("question", ["ask", "end turn", ...run(1, 1)]),
  schedule("later-work-joins", [
    ...WORKED,
    ...run(1, 2),
    "end turn",
    "ask",
    "edit f2",
    ...run(1, 4),
  ]),
  schedule("committed-is-done", [...WORKED, "commit f1", "end turn", ...run(1, 2)]),
  schedule("commit-in-a-running-turn", [
    ...WORKED,
    "commit f1",
    ...run(1, 2),
    "end turn",
    ...run(1, 2),
  ]),
  schedule("a-newer-request-ends-the-turn", [...WORKED, "commit f1", "ask", ...run(1, 3)]),
  schedule("one-of-two-files", [
    ...WORKED,
    "edit f2",
    "commit f1",
    "end session",
    ...run(1, 3),
    "commit f2",
    ...run(1, 3),
  ]),
  schedule("read-in-parts", [
    ...WORKED,
    "commit f1",
    "edit f2",
    "end turn",
    ...run(1, 2),
    ...run(1, 3),
    "commit f2",
    ...run(1, 3),
  ]),
  schedule("changed-again-by-hand", [
    ...WORKED,
    "commit f1",
    "byHand f1",
    "end session",
    ...run(1, 2),
  ]),
  schedule("work-taken-back", [
    ...WORKED,
    "commit f1",
    "end turn",
    ...run(1, 2),
    ...WORKED,
    "byHand f1",
    "end session",
    ...run(1, 4),
  ]),
  schedule("works-on-after-the-end", [
    ...WORKED,
    "end session",
    ...run(1, 2),
    "resume",
    "edit f1",
    ...run(1, 4),
  ]),
  schedule("works-on-before-the-park", [
    ...WORKED,
    "end session",
    "look 1 2",
    "resume",
    "edit f1",
    "settle 1",
    ...run(1, 4),
  ]),
  schedule("late-worker-behind-the-park", [
    ...WORKED,
    ...run(1, 2),
    "look 2 2",
    "end session",
    ...run(1, 2),
    "settle 2",
  ]),
  schedule("two-workers-one-card", [...WORKED, "look 1 2", "look 2 2", "settle 1", "settle 2"]),
  schedule("late-worker-of-the-piece-before", [
    ...WORKED,
    "commit f1",
    "end turn",
    "look 1 2",
    "ask",
    "edit f2",
    ...run(2, 4),
    "settle 1",
  ]),
  schedule("stopped-before-the-card", [...WORKED, "look 1 2", "crash 1", ...run(1, 2)]),
  schedule("stopped-behind-the-card", [
    ...WORKED,
    "commit f1",
    "end turn",
    "look 1 2",
    "settle 1 cut",
    ...run(1, 2),
  ]),
  schedule("cancelled-by-hand", [
    ...WORKED,
    ...run(1, 2),
    "otherHand 1 gone",
    "resume",
    "edit f1",
    ...run(1, 4),
    "ask",
    "edit f2",
    ...run(1, 6),
  ]),
  schedule("done-undone-by-hand", [
    ...WORKED,
    "commit f1",
    "end turn",
    ...run(1, 2),
    "otherHand 1 doing",
    ...WORKED,
    "commit f1",
    "end session",
    ...run(1, 4),
  ]),
  schedule("moved-while-a-worker-asks-git", [
    ...WORKED,
    ...run(1, 2),
    "commit f1",
    "end turn",
    "look 1 2",
    "otherHand 1 todo",
    "settle 1",
  ]),
];
