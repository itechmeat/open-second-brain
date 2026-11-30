#!/usr/bin/env -S bun
/**
 * UserPromptSubmit hook: the owner's replies to the pulse board.
 *
 * The owner answers an item by starting a prompt line with `=` and its
 * number (`=12 use the second option`). This hook names, for each such
 * line, what the number names on the board, so the agent acts on the item
 * of its own project and leaves every other one alone:
 *
 *   1. It refreshes the board's device-local snapshot (the cheap check of
 *      the snapshot module; a refresh lock budget of 250 ms), on every
 *      prompt, so a change that arrived by sync is noticed with no daemon.
 *   2. It reads the reply lines of the prompt (`src/core/pulse/reply.ts`:
 *      lines inside fenced code blocks and lines starting with `>` are no
 *      replies; at most five are handled).
 *   3. It resolves the session's group from the payload `cwd` and injects
 *      one line per reply, fenced as untrusted content: the agents wrote
 *      the summaries.
 *
 * Guarantees:
 *   - IT WRITES NO BOARD RECORD, whatever the board shows: answering and
 *     closing are the agent's calls of `brain_pulse`.
 *   - FAIL-OPEN: no store (or a machine not on it) prints nothing; any
 *     other failure prints nothing and is one line in the device-local
 *     hook audit (the vault's hook audit when no store can be inspected).
 *     The prompt always proceeds.
 *   - A board stream that cannot be read whole is answered from the
 *     snapshot on disk, never from a partial fold.
 */

import { PULSE_HOOK_LOCK_BUDGET_MS } from "../src/core/pulse/constants.ts";
import { openPulseStore } from "../src/core/pulse/handler.ts";
import { pulseGroupOf } from "../src/core/pulse/identity.ts";
import { renderReplyLines, replyNumbers } from "../src/core/pulse/reply.ts";
import { PULSE_BLOCK_ORIGIN } from "../src/core/pulse/session-block.ts";
import { readPulseSnapshot, refreshPulse } from "../src/core/pulse/snapshot.ts";
import { hookAuditDir } from "../src/core/brain/paths.ts";
import { fenceUntrustedContent } from "../src/core/brain/untrusted-source.ts";
import { appendAuditRecord } from "../src/core/reliability/audit.ts";
import { deviceHookAuditDir } from "../src/core/view/auto-render.ts";
import { isContextEventName } from "./lib/context-events.ts";
import { resolveHookTarget } from "./lib/hook-vault.ts";
import { fitHostContextFor } from "./lib/host-context-ceiling.ts";
import { armProcessCeiling, resolveHookCeilingMs } from "./lib/process-ceiling.ts";
import { asHookPayload, readHookInput } from "./lib/stdin.ts";

const HOOK = "pulse-reply";

/** One best-effort line in the device-local hook audit, else the vault's. Never throws. */
function audit(vault: string | null, action: string, details: Record<string, unknown>): void {
  try {
    const dir = deviceHookAuditDir() ?? (vault !== null ? hookAuditDir(vault) : null);
    if (dir === null) return;
    appendAuditRecord(dir, {
      timestamp: new Date().toISOString(),
      actor: HOOK,
      action,
      target: "UserPromptSubmit",
      ok: false,
      details: { hook: HOOK, ...details },
    });
  } catch {
    // best-effort: auditing never disturbs the prompt
  }
}

async function main(): Promise<void> {
  let auditVault: string | null = null;
  const disarm = armProcessCeiling({
    ceilingMs: resolveHookCeilingMs(),
    onExpire: () => audit(auditVault, "hook_ceiling_exceeded", {}),
  });
  try {
    let payload;
    try {
      payload = asHookPayload(await readHookInput());
    } catch {
      return; // unreadable payload: nothing to answer
    }
    const hookEventName =
      typeof payload.hook_event_name === "string" && payload.hook_event_name.length > 0
        ? payload.hook_event_name
        : "UserPromptSubmit";
    if (!isContextEventName(hookEventName)) return;
    const prompt = typeof payload.prompt === "string" ? payload.prompt : "";

    const target = resolveHookTarget();
    if (target === null) return;
    const vault = target.hasVault ? target.vault : null;
    auditVault = vault;
    try {
      const opened = openPulseStore();
      if (opened.store === null) return; // not on the store: the board is not here
      const refreshed = refreshPulse(opened.store, {
        now: Date.now,
        budgetMs: PULSE_HOOK_LOCK_BUDGET_MS,
      });
      const numbers = replyNumbers(prompt);
      if (numbers.length === 0) return;
      // A stream that cannot be read whole: the snapshot on disk answers, not a partial fold.
      const snapshot =
        refreshed.incomplete.length > 0 ? readPulseSnapshot(opened.store) : refreshed.snapshot;
      if (snapshot === null) return;
      const cwd =
        typeof payload.cwd === "string" && payload.cwd.length > 0 ? payload.cwd : process.cwd();
      const lines = renderReplyLines(snapshot, pulseGroupOf(cwd, vault), numbers);
      const text = fenceUntrustedContent(lines.join("\n"), PULSE_BLOCK_ORIGIN);
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName,
            additionalContext: fitHostContextFor(payload, text),
          },
        }) + "\n",
      );
    } catch (err) {
      audit(vault, "pulse_reply", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  } finally {
    disarm();
  }
}

main().catch(() => {
  // Never crash the runtime; the prompt proceeds whatever this hook does.
});
