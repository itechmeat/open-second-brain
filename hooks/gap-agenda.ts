#!/usr/bin/env -S bun
/**
 * SessionStart hook: opt-in knowledge-gap agenda (theme A, t_67d38036).
 *
 * When `gap_loop_enabled` is set (default OFF), renders the open recall-gap
 * task notes as a compact agenda and injects it as `additionalContext` so
 * the agent starts the session aware of the recurring gaps still unresolved.
 * The agenda is rendered through the shared session-start activity helper.
 *
 * Flag off, or a child session, is an immediate no-op with zero output,
 * keeping the session preamble byte-identical. Fail-open: the hook arms the
 * shared process ceiling and exits 0 on every path.
 */

import { promptMemoryDeferred, resolveGapLoopEnabled } from "../src/core/config.ts";
import { childSession } from "./lib/child-session.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";

async function main(): Promise<void> {
  armHookLockWait();
  // Fast opt-out FIRST: default OFF means an immediate no-op, no output.
  if (!resolveGapLoopEnabled() || promptMemoryDeferred()) return;
  // A child reports to the session that started it: this lane is the owner's.
  if ((await childSession()) !== null) return;

  // Loaded only past the flag, so a session start with the lane off pays
  // for the flag read alone.
  const [
    { renderGapAgenda },
    { armProcessCeiling, resolveHookCeilingMs },
    { asHookPayload, readHookInput },
    { isContextEventName },
    { resolveHookTarget },
    { fitHostContextFor },
  ] = await Promise.all([
    import("../src/core/search/gaps/gap-loop.ts"),
    import("./lib/process-ceiling.ts"),
    import("./lib/stdin.ts"),
    import("./lib/context-events.ts"),
    import("./lib/hook-vault.ts"),
    import("./lib/host-context-ceiling.ts"),
  ]);

  const disarm = armProcessCeiling({ ceilingMs: resolveHookCeilingMs() });
  try {
    let payload;
    try {
      payload = asHookPayload(await readHookInput());
    } catch {
      return;
    }

    const hookEventName =
      typeof payload.hook_event_name === "string" && payload.hook_event_name.length > 0
        ? payload.hook_event_name
        : "SessionStart";
    // Default-closed: only an additionalContext-eligible event may emit.
    if (!isContextEventName(hookEventName)) return;
    // A compaction inside a subagent: the lane speaks to the main session.
    if (typeof payload.agent_id === "string" && payload.agent_id.length > 0) return;

    // With no vault the hook does its store-side part (design D14, task 2.10).
    const target = resolveHookTarget();
    if (target === null) return;
    const vault = target.vault;

    const agenda = renderGapAgenda(vault, new Date());
    if (agenda.length === 0) return;

    const out = {
      hookSpecificOutput: {
        hookEventName,
        additionalContext: fitHostContextFor(payload, agenda),
      },
    };
    process.stdout.write(JSON.stringify(out) + "\n");
  } finally {
    disarm();
  }
}

main().catch(() => {
  // Never crash the runtime; the session start must proceed regardless.
});
