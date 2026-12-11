/**
 * The lock wait budget of one hook run (`src/core/lock-wait-allowance.ts`):
 * every lock a hook waits for, store and vault alike, draws on one shared
 * budget, so a lock another process keeps (or a killed process left, until
 * the age rule frees it) costs the hook that budget once instead of the
 * store's five seconds on every write. A write that meets a busy lock after the
 * budget is spent is refused at once and recorded where a refused write of
 * a hook always is (the fail-open counter `o2b brain doctor` reports, the
 * lineage gap file); the hook goes on and ends with its normal output.
 *
 * Two classes, by how the host ends the hook:
 *
 *  - A turn's hooks (SessionStart, PostCompact, UserPromptSubmit,
 *    PreToolUse, PostToolUse, SubagentStart): the host's limit is ten
 *    seconds (`hooks/hooks.json`) and the hook's own ceiling eight
 *    (`process-ceiling.ts`). One second is several times the wait a busy
 *    but healthy lock costs (a device clock tick holds it for
 *    milliseconds) and leaves the ceiling seven seconds of work.
 *  - The hooks at the end of a turn or a session (Stop, SubagentStop,
 *    SessionEnd): Codex ends a session-end hook after three seconds, and a
 *    host that closes the session may stop them at any moment, which is
 *    how a hook dies inside a critical section. Half a second, twice the
 *    pulse hooks' per-lock cap (`PULSE_HOOK_LOCK_BUDGET_MS`), which keeps
 *    working inside it.
 *
 * Detached workers a hook starts (the deferred capture, the anticipatory
 * refresh, a dream run) arm nothing: no host waits on them, and they keep
 * each lock's own budget.
 */

import { armLockWaitAllowance } from "../../src/core/lock-wait-allowance.ts";

/** The lock wait budget of a turn's hook, in milliseconds. */
export const HOOK_LOCK_WAIT_MS = 1_000;

/** The lock wait budget of a hook at the end of a turn or a session, in milliseconds. */
export const HOOK_END_LOCK_WAIT_MS = 500;

/** Which budget a hook's lock waits share. */
export type HookLockClass = "turn" | "end";

/** The events whose hooks take the end class. */
const END_EVENTS: ReadonlySet<string> = new Set(["Stop", "SubagentStop", "SessionEnd"]);

/** The class of a hook run by the event its host named (`hook_event_name`); unknown is a turn's. */
export function hookLockClassOf(event: unknown): HookLockClass {
  return typeof event === "string" && END_EVENTS.has(event) ? "end" : "turn";
}

/**
 * Arm this hook process's lock wait budget. Called first in a hook's
 * `main`; armed again (a hook that learns its event from the payload), it
 * only ever shrinks. Returns the disarm of the first arm.
 */
export function armHookLockWait(kind: HookLockClass = "turn"): () => void {
  return armLockWaitAllowance(kind === "end" ? HOOK_END_LOCK_WAIT_MS : HOOK_LOCK_WAIT_MS);
}
