/**
 * The named schedules of the capture outbox traces. Every schedule lists one
 * step per model action with its choices; the trace exporter derives each
 * trace from the model's own init and step.
 */

/** The events of the model, in the order of their times. */
export const EVENTS = ["end", "echo", "resume", "end2"] as const;
export type EventName = (typeof EVENTS)[number];

/** The processes that capture. */
export const HANDS = ["worker", "child"] as const;
export type HandName = (typeof HANDS)[number];

export interface ScheduledStep {
  readonly act: string;
  readonly who: string;
  readonly event: string;
}

export interface Schedule {
  readonly name: string;
  readonly initial: string;
  readonly steps: ReadonlyArray<ScheduledStep>;
}

/** What a step without a process or an event names. */
export const NONE = "-";

/**
 * The longest kept trace. A trace is one run and costs little to check, so it
 * may be longer than the bound the checker explores in full.
 */
export const MAX_TRACE_STEPS = 24;

const isEvent = (word: string): boolean => (EVENTS as ReadonlyArray<string>).includes(word);

/** One step written as `act who event`, each choice where the action has it. */
export function stepOf(text: string): ScheduledStep {
  const [act, ...choices] = text.split(" ");
  return {
    act: act!,
    who: choices.find((word) => !isEvent(word)) ?? NONE,
    event: choices.find(isEvent) ?? NONE,
  };
}

/** The whole capture of one event by the worker, from its claim to its removal. */
const captured = (event: EventName): string[] => [
  `claim ${event}`,
  "fact worker",
  "line worker",
  ...(event === "resume" ? [] : ["pulse worker", "gaps worker"]),
  "settle",
];

/** A claim whose worker dies at once, three times, and the parking after it. */
const setAside = (event: EventName): string[] => [
  ...[1, 2, 3].flatMap(() => [`claim ${event}`, "crash worker"]),
  `park ${event}`,
];

/** The first end leaves the outbox and the start of the resumed session is parked. */
const REACHING_ASIDE = ["write end", ...captured("end"), "write resume", ...setAside("resume")];

const schedule = (name: string, texts: ReadonlyArray<string>, initial = "fresh"): Schedule => ({
  name,
  initial,
  steps: texts.map(stepOf),
});

/** The traces that lead from `fresh` to each other initial state of the model. */
export const REACHES: Readonly<Record<string, string>> = {
  refused: "reach-refused",
  ended: "reach-ended",
  aside: "reach-aside",
  echoed: "reach-echoed",
  orphaned: "reach-orphaned",
  behindParked: "reach-behind-parked",
  behindLost: "reach-behind-lost",
  worn: "reach-worn",
};

/** A rule of the design that a run of the model refuted. */
export interface Refuted {
  /** The weakened rule of the model that stands for it. */
  readonly rule: string;
  readonly breaks: string;
  /**
   * The steps the old rule led to, where the kept trace, which follows the
   * repaired rule, goes another way.
   */
  readonly led?: Schedule;
}

/**
 * The traces of the refuted rules (`decisions.md`, "What the model changed in
 * the design").
 */
export const REFUTED: Readonly<Record<string, Refuted>> = {
  "refused-parts-again": {
    rule: "LOOK_FROM_SECOND_ATTEMPT",
    breaks: "oneLinePerEvent",
    led: schedule("second-line", ["claim end", "fact worker", "line worker"], "refused"),
  },
  "child-beside-second-firing": {
    rule: "LOCK_PER_EVENT",
    breaks: "oneLinePerEvent",
    led: schedule(
      "two-capturers",
      ["write echo", "claim echo", "fact worker", "line worker", "fact child", "line child"],
      "orphaned",
    ),
  },
  "end-behind-parked-start": { rule: "LOG_ALONE", breaks: "noEventLost" },
  "late-first-firing": { rule: "EARLIER_LINE_ONLY", breaks: "oneLinePerEvent" },
  "end-before-second-firing": { rule: "ANY_LATER_EVENT", breaks: "endPartsRun" },
  "late-end-of-resumed-session": { rule: "WAITING_ALONE", breaks: "runningSessionKept" },
  "resumed-behind-the-look": { rule: "RESUMED_AT_LOOK", breaks: "runningSessionKept" },
  "end-behind-lost-start": { rule: "NO_SIZE", breaks: "noEventLost" },
};

export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("reach-refused", [
    "write end",
    "claim end",
    "fact worker",
    "line worker",
    "turnStore",
    "pulse worker",
    "gaps worker",
    "settle",
    "turnStore",
  ]),
  schedule("reach-ended", ["write end", ...captured("end")]),
  schedule("reach-aside", REACHING_ASIDE),
  schedule("reach-echoed", ["write echo", ...captured("echo")]),
  schedule("reach-orphaned", ["write end", "delegate end", "childTakes", "crash worker"]),
  schedule("reach-behind-parked", [...REACHING_ASIDE, "write end2"]),
  schedule("reach-behind-lost", ["write end", ...captured("end"), "lose", "write end2"]),
  schedule("reach-worn", [
    "write resume",
    ...[1, 2].flatMap(() => ["claim resume", "crash worker"]),
    "turnStore",
  ]),
  schedule("stored", ["write resume", ...captured("resume")]),
  schedule("refused-at-claim", [
    "write resume",
    "turnStore",
    "claim resume",
    "settle",
    "turnStore",
    ...captured("resume"),
  ]),
  schedule("refused-fact", [
    "write resume",
    "claim resume",
    "turnStore",
    "fact worker",
    "turnStore",
    "line worker",
    "settle",
    ...captured("resume"),
  ]),
  schedule("refused-line", [
    "write resume",
    "claim resume",
    "fact worker",
    "turnStore",
    "line worker",
    "settle",
    "turnStore",
    ...captured("resume"),
  ]),
  schedule(
    "refused-parts-again",
    ["claim end", "pulse worker", "gaps worker", "settle"],
    "refused",
  ),
  schedule("outage", [
    "write resume",
    "turnStore",
    ...[1, 2, 3, 4].flatMap(() => ["claim resume", "settle"]),
    "turnStore",
    ...captured("resume"),
  ]),
  schedule("crash-before-line", [
    "write resume",
    "claim resume",
    "fact worker",
    "crash worker",
    ...captured("resume"),
  ]),
  schedule("crash-after-line", [
    "write resume",
    "claim resume",
    "fact worker",
    "line worker",
    "crash worker",
    "claim resume",
    "settle",
  ]),
  schedule("crash-between-parts", [
    "write end",
    "claim end",
    "fact worker",
    "line worker",
    "pulse worker",
    "crash worker",
    "claim end",
    "pulse worker",
    "gaps worker",
    "settle",
  ]),
  schedule("set-aside", ["write resume", ...setAside("resume")]),
  schedule("end-before-second-firing", [
    "write end",
    "write echo",
    ...captured("end"),
    ...captured("echo"),
  ]),
  schedule("late-first-firing", [
    "write echo",
    ...captured("echo"),
    "write end",
    ...captured("end"),
  ]),
  schedule("first-firing-behind-the-second", ["write end", ...captured("end")], "echoed"),
  schedule(
    "orphan-dies",
    [
      "crash child",
      "claim end",
      "fact worker",
      "line worker",
      "pulse worker",
      "gaps worker",
      "settle",
    ],
    "orphaned",
  ),
  schedule(
    "two-ends",
    ["write resume", ...captured("resume"), "write end2", ...captured("end2")],
    "ended",
  ),
  schedule("end-behind-parked-start", ["write end2", ...captured("end2")], "aside"),
  schedule("end-behind-lost-start", ["lose", "write end2", ...captured("end2")], "ended"),
  schedule(
    "three-ends-around-a-parked-start",
    ["write echo", ...captured("echo"), ...captured("end2")],
    "behindParked",
  ),
  schedule(
    "three-ends-around-a-lost-start",
    ["write echo", ...captured("echo"), ...captured("end2")],
    "behindLost",
  ),
  schedule(
    "refusals-between-crashes",
    [
      ...[1, 2].flatMap(() => ["claim resume", "settle"]),
      "turnStore",
      "claim resume",
      "crash worker",
      "park resume",
    ],
    "worn",
  ),
  schedule("resumed-before-its-end", [
    "write end",
    "write resume",
    ...captured("end"),
    ...captured("resume"),
  ]),
  schedule("resumed-behind-the-look", [
    "write end",
    "claim end",
    "fact worker",
    "line worker",
    "write resume",
    "pulse worker",
    "gaps worker",
    "settle",
    ...captured("resume"),
  ]),
  schedule("late-end-of-resumed-session", [
    "write resume",
    ...captured("resume"),
    "write end",
    ...captured("end"),
  ]),
  schedule("child-captures", [
    "write end",
    "delegate end",
    "childTakes",
    "fact child",
    "line child",
    "pulse child",
    "gaps child",
    "childEnds",
    "settle",
  ]),
  schedule("child-beside-second-firing", [
    "write end",
    "write echo",
    "delegate end",
    "childTakes",
    "crash worker",
    "fact child",
    "line child",
    "pulse child",
    "gaps child",
    "childEnds",
    "claim end",
    "pulse worker",
    "gaps worker",
    "settle",
    ...captured("echo"),
  ]),
  schedule("child-too-late", [
    "write resume",
    "delegate resume",
    "crash worker",
    "claim resume",
    "childTakes",
    "fact worker",
    "line worker",
    "settle",
  ]),
  schedule("child-dies", [
    "write resume",
    "delegate resume",
    "childTakes",
    "fact child",
    "crash child",
    ...captured("resume"),
  ]),
  schedule("child-refused", [
    "write resume",
    "delegate resume",
    "childTakes",
    "turnStore",
    "fact child",
    "line child",
    "childEnds",
    "settle",
    "turnStore",
    ...captured("resume"),
  ]),
];
