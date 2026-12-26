/**
 * The named schedules of the folder forget traces. Every schedule lists the
 * model actions in order; no action has a choice of its own. The trace
 * exporter derives each trace from the model's own init and step.
 */

/** The actions of the model, in the order of its `step`. */
export const ACTIONS = [
  "preview",
  "confirm",
  "appendShared",
  "appendPrivate",
  "appendRules",
  "arrive",
  "takeIn",
  "leave",
  "crash",
  "restart",
] as const;

export type Action = (typeof ACTIONS)[number];

export interface Schedule {
  readonly name: string;
  readonly initial: string;
  readonly steps: ReadonlyArray<{ readonly act: Action }>;
}

/** The step bound of every check in `checks.json` and of every schedule. */
export const MAX_STEPS = 11;
/** The one initial state: the page, the signal and the rule are there. */
export const INITIAL = "whole";

const schedule = (name: string, ...acts: ReadonlyArray<Action>): Schedule => ({
  name,
  initial: INITIAL,
  steps: acts.map((act) => ({ act })),
});

const REMOVAL = ["confirm", "appendShared", "appendPrivate", "appendRules"] as const;

export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("forgotten-at-once", "preview", ...REMOVAL, "preview"),
  schedule("arrived-before-the-confirmation", "preview", "arrive", "confirm", "preview"),
  schedule("another-set-of-the-same-size", "preview", "leave", "arrive", "confirm"),
  schedule(
    "taken-in-before-the-confirmation",
    "preview",
    "takeIn",
    "confirm",
    "preview",
    ...REMOVAL,
  ),
  schedule(
    "arrived-behind-the-trace",
    "preview",
    "confirm",
    "arrive",
    "appendShared",
    "appendPrivate",
    "appendRules",
    "preview",
  ),
  schedule(
    "taken-in-behind-the-trace",
    "preview",
    "confirm",
    "takeIn",
    "appendShared",
    "appendPrivate",
    "appendRules",
    "preview",
  ),
  schedule(
    "left-behind-the-trace",
    "preview",
    "confirm",
    "leave",
    "appendShared",
    "appendPrivate",
    "appendRules",
  ),
  schedule(
    "taken-in-between-the-appends",
    "preview",
    "confirm",
    "appendShared",
    "takeIn",
    "appendPrivate",
    "appendRules",
    "preview",
  ),
  schedule("stopped-before-the-write", "preview", "confirm", "crash", "restart", ...REMOVAL),
  schedule(
    "stopped-behind-the-shared-records",
    "preview",
    "confirm",
    "appendShared",
    "crash",
    "restart",
    "preview",
    ...REMOVAL,
  ),
  schedule(
    "stopped-behind-the-signals",
    "preview",
    "confirm",
    "appendShared",
    "appendPrivate",
    "crash",
    "restart",
    "preview",
    ...REMOVAL,
  ),
  schedule(
    "the-old-preview-after-a-stop",
    "preview",
    "confirm",
    "appendShared",
    "crash",
    "restart",
    "confirm",
    "preview",
  ),
];
