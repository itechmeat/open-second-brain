/**
 * The named schedules of the secret custody traces. Every schedule lists
 * one step per model action with its choices; the trace exporter derives
 * each trace from the model's own init and step.
 */

export interface ScheduledStep {
  readonly act: string;
  readonly who: string;
  readonly vault: string;
  readonly key: string;
  readonly n: number;
}

export interface Schedule {
  readonly name: string;
  readonly initial: string;
  readonly steps: ReadonlyArray<ScheduledStep>;
}

const step = (act: string, who = "-", vault = "-", key = "-", n = 0): ScheduledStep => ({
  act,
  who,
  vault,
  key,
  n,
});

/** The model's end of a token that has none (`model.qnt`, `NO_END`). */
export const NO_END = 999;

/** The step bound of every check in `checks.json` and of every schedule. */
export const MAX_STEPS = 8;

const schedule = (
  name: string,
  steps: ReadonlyArray<ScheduledStep>,
  initial = "fresh",
): Schedule => ({ name, initial, steps });

export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("invocation-left", [step("requestInvoke", "c1", "v1", "echo", 0)]),
  schedule("invocation-right", [step("requestInvoke", "c1", "v1", "cat", 0)]),
  schedule("invocation-witness", [
    step("wrap", "c1", "v1"),
    step("commitWrap", "c1", "v1"),
    step("requestInvoke", "c1", "v1", "echo", 0),
  ]),
  schedule("invocation-unlocked", [
    step("wrap", "c1", "v1"),
    step("commitWrap", "c1", "v1"),
    step("unlock", "c1", "v1"),
    step("requestInvoke", "c1", "v1", "echo", 0),
  ]),
  schedule("invocation-wrap-crash", [
    step("wrap", "c1", "v1"),
    step("crash"),
    step("requestInvoke", "c1", "v1", "echo", 0),
  ]),
  schedule("protection-left", [step("requestInvoke", "c1", "v1", "echo", 0)]),
  schedule("protection-right", [step("requestInvoke", "c1", "v1", "echo", 1)]),
  schedule("protection-witness", [step("requestInvoke", "c1", "v1", "echo", 2)]),
  schedule("credential-left", [
    step("rotate", "c1", "v1"),
    step("commitRotate", "c1", "v1"),
    step("requestAuth", "c1", "v1", "previous", 0),
  ]),
  schedule("credential-right", [
    step("rotate", "c1", "v1"),
    step("commitRotate", "c1", "v1"),
    step("advance"),
    step("requestAuth", "c1", "v1", "previous", 0),
  ]),
  schedule("credential-witness", [
    step("revoke", "c1", "v1"),
    step("requestAuth", "c1", "v1", "current", 0),
  ]),
  schedule("credential-after", [
    step("rotate", "c1", "v1"),
    step("commitRotate", "c1", "v1"),
    step("advance"),
    step("advance"),
    step("requestAuth", "c1", "v1", "previous", 0),
  ]),
  schedule("credential-rotate-crash", [
    step("rotate", "c1", "v1"),
    step("crash"),
    step("requestAuth", "c1", "v1", "previous", 0),
  ]),
  schedule("custody-isolation", [
    step("wrap", "c1", "v1"),
    step("commitWrap", "c1", "v1"),
    step("requestInvoke", "c1", "v2", "echo", 0),
  ]),
  schedule("invocation-crash", [
    step("wrap", "c1", "v1"),
    step("commitWrap", "c1", "v1"),
    step("unlock", "c1", "v1"),
    step("crash"),
    step("requestInvoke", "c1", "v1", "echo", 0),
  ]),
  schedule("custody-takeover", [step("saveSecret", "c1", "v1"), step("takeover", "c2", "v1")]),
  schedule("invocation-locked", [
    step("wrap", "c1", "v1"),
    step("commitWrap", "c1", "v1"),
    step("unlock", "c1", "v1"),
    step("requestInvoke", "c1", "v1", "echo", 1),
    step("lock", "c1", "v1"),
    step("requestInvoke", "c1", "v1", "echo", 1),
  ]),
  schedule("custody-two-keys", [
    step("wrap", "c1", "v1"),
    step("commitWrap", "c1", "v1"),
    step("wrap", "c1", "v2"),
    step("commitWrap", "c1", "v2"),
    step("unlock", "c1", "v1"),
    step("unlock", "c2", "v2"),
    step("requestInvoke", "c1", "v2", "echo", 0),
    step("requestInvoke", "c2", "v2", "echo", 2),
  ]),
  schedule("invocation-repeat", [
    step("requestInvoke", "c1", "v1", "echo", 0),
    step("requestInvoke", "c1", "v1", "echo", 0),
  ]),
  schedule("credential-end-left", [
    step("limit", "c1", "v1", "write", 0),
    step("requestAuth", "c1", "v1", "current", 0),
  ]),
  schedule("credential-end-right", [
    step("limit", "c1", "v1", "write", 0),
    step("advance"),
    step("requestAuth", "c1", "v1", "current", 0),
  ]),
  schedule("scope-left", [
    step("limit", "c1", "v1", "write", NO_END),
    step("requestAuth", "c1", "v1", "current", 3),
  ]),
  schedule("scope-right", [
    step("limit", "c1", "v1", "read", NO_END),
    step("requestAuth", "c1", "v1", "current", 3),
  ]),
  schedule("scope-between-requests", [
    step("requestAuth", "c1", "v1", "current", 3),
    step("takeover", "c2", "v1"),
    step("limit", "c2", "v1", "read", NO_END),
    step("requestAuth", "c1", "v1", "current", 3),
    step("requestAuth", "c1", "v1", "current", 1),
    step("requestAuth", "c1", "v2", "current", 3),
  ]),
  schedule("scope-rotated", [
    step("limit", "c1", "v1", "read", 1),
    step("rotate", "c1", "v1"),
    step("commitRotate", "c1", "v1"),
    step("requestAuth", "c1", "v1", "previous", 3),
    step("requestAuth", "c1", "v1", "current", 2),
    step("advance"),
    step("advance"),
    step("requestAuth", "c1", "v1", "current", 0),
  ]),
];

export const rawKindOf = (n: number): string =>
  n === 0 ? "clean" : n === 1 ? "literal" : "transformed";

/** The access a scheduled request wants and the one it claims (`model.qnt`, `wantOf` and `claimOf`). */
export const wantedAccessOf = (n: number): string => (n < 2 ? "read" : "write");
export const claimedAccessOf = (n: number): string => (n === 0 || n === 2 ? "read" : "write");
