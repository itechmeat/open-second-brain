/**
 * The named schedules of the note revision traces. Every schedule lists the
 * model actions in order with their choices: the writer, the text the owner
 * saves, and whether a call names the revision its writer read. The trace
 * exporter derives each trace from the model's own init and step.
 */

/** The actions of the model, in the order of its `step`. */
export const ACTIONS = [
  "save",
  "read",
  "call",
  "takeLock",
  "compare",
  "rename",
  "release",
  "stop",
] as const;

export type Action = (typeof ACTIONS)[number];
export type WriterId = 1 | 2;
export const WRITERS: ReadonlyArray<WriterId> = [1, 2];
export const TEXTS = ["base", "own", "one", "two"] as const;
export type Text = (typeof TEXTS)[number];

export type Step =
  | { readonly act: "save"; readonly text: Text }
  | { readonly act: "call"; readonly who: WriterId; readonly names: boolean }
  | { readonly act: Exclude<Action, "save" | "call">; readonly who: WriterId };

export interface Schedule {
  readonly name: string;
  readonly initial: string;
  readonly steps: ReadonlyArray<Step>;
}

/** The step bound of the checks of each invariant in `checks.json`. */
export const BOUNDS = { namedRevision: 10, oneWinner: 12, refusalKeeps: 12 } as const;
export type Invariant = keyof typeof BOUNDS;
export const INVARIANTS = Object.keys(BOUNDS) as ReadonlyArray<Invariant>;
/** The longest of them bounds every schedule. */
export const MAX_STEPS = Math.max(...Object.values(BOUNDS));
/** The one initial state: the page holds its first text and nobody read it. */
export const INITIAL = "unread";

export const save = (text: Text): Step => ({ act: "save", text });
export const read = (who: WriterId): Step => ({ act: "read", who });
/** A call that names the revision its writer read. */
export const named = (who: WriterId): Step => ({ act: "call", who, names: true });
export const unnamed = (who: WriterId): Step => ({ act: "call", who, names: false });
export const takeLock = (who: WriterId): Step => ({ act: "takeLock", who });
export const compare = (who: WriterId): Step => ({ act: "compare", who });
export const rename = (who: WriterId): Step => ({ act: "rename", who });
export const release = (who: WriterId): Step => ({ act: "release", who });
export const stop = (who: WriterId): Step => ({ act: "stop", who });

/** A write from its lock to its answer. */
export const written = (who: WriterId): Step[] => [
  takeLock(who),
  compare(who),
  rename(who),
  release(who),
];
/** Both writers read one page, and both calls name it. */
export const BOTH_NAMED: ReadonlyArray<Step> = [read(1), read(2), named(1), named(2)];
const ONE_NAMED: ReadonlyArray<Step> = [read(1), named(1)];

const schedule = (name: string, ...steps: ReadonlyArray<Step>): Schedule => ({
  name,
  initial: INITIAL,
  steps,
});

export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("applied", ...ONE_NAMED, ...written(1)),
  schedule("refused-at-the-call", read(1), save("own"), named(1)),
  schedule(
    "saved-before-the-last-comparison",
    ...ONE_NAMED,
    takeLock(1),
    save("own"),
    compare(1),
    release(1),
  ),
  schedule(
    "saved-behind-the-last-comparison",
    ...ONE_NAMED,
    takeLock(1),
    compare(1),
    save("own"),
    rename(1),
    release(1),
  ),
  schedule("one-of-two-refused", ...BOTH_NAMED, ...written(1), takeLock(2), compare(2), release(2)),
  schedule(
    "came-back",
    ...BOTH_NAMED,
    ...written(1),
    save("base"),
    takeLock(2),
    compare(2),
    rename(2),
  ),
  schedule(
    "overtaken",
    ...BOTH_NAMED,
    takeLock(1),
    compare(1),
    takeLock(2),
    compare(2),
    rename(1),
    rename(2),
  ),
  schedule(
    "overtaken-early",
    ...BOTH_NAMED,
    takeLock(1),
    takeLock(2),
    compare(2),
    compare(1),
    rename(1),
    rename(2),
  ),
  schedule(
    "overtaken-lock-released",
    ...BOTH_NAMED,
    takeLock(1),
    takeLock(2),
    compare(1),
    rename(1),
    release(1),
    compare(2),
    release(2),
  ),
  schedule("unnamed-over-a-save", read(1), save("own"), unnamed(1), ...written(1)),
  schedule(
    "unnamed-refused",
    read(1),
    unnamed(1),
    takeLock(1),
    save("own"),
    compare(1),
    release(1),
  ),
  schedule("same-at-the-call", read(1), save("one"), unnamed(1)),
  schedule(
    "same-at-the-last-comparison",
    read(1),
    unnamed(1),
    takeLock(1),
    save("one"),
    compare(1),
    release(1),
  ),
  schedule(
    "named-and-the-text-is-there",
    ...ONE_NAMED,
    takeLock(1),
    save("one"),
    compare(1),
    release(1),
  ),
  schedule(
    "stopped-with-the-lock",
    ...ONE_NAMED,
    takeLock(1),
    stop(1),
    read(2),
    named(2),
    ...written(2),
  ),
  schedule(
    "stopped-behind-the-last-comparison",
    ...ONE_NAMED,
    takeLock(1),
    compare(1),
    stop(1),
    read(2),
    named(2),
    ...written(2),
  ),
  schedule(
    "stopped-behind-the-rename",
    ...ONE_NAMED,
    takeLock(1),
    compare(1),
    rename(1),
    stop(1),
    read(2),
    named(2),
    ...written(2),
  ),
];
