#!/usr/bin/env -S bun
import { defaultConfigPath } from "../src/core/config.ts";
/**
 * The end of a session's work lines on the pulse board: a part of the end
 * of a session, started by the worker of `session-capture.ts`, or by the
 * host itself where an older hooks file names it.
 *
 * Work lines are kept per project and session (design D11). When a main
 * session ends, this hook appends one `pulse-session-end` record naming
 * the session's project and session stamp, so the session's block of work
 * lines leaves the board at the next fold while another session's stays
 * (`pulseSessionEnd`, `src/core/pulse/handler.ts`):
 *
 *   1. A subagent's end (a non-empty `agent_id` in the payload) and a child
 *      session's (`OPEN_SECOND_BRAIN_SESSION_ROLE=child`) append nothing:
 *      neither has a block of its own.
 *   2. The session stamp is resolved by the rule the writer and the other
 *      hooks share (`sessionStamp`): `OPEN_SECOND_BRAIN_SESSION_ID` when it
 *      is set, else the payload's `session_id`. No identity: nothing.
 *   3. The project is resolved from the payload `cwd`, as the server
 *      resolves it from its launch folder, or is the one the worker
 *      recorded when that folder is gone; its id is read from the
 *      board's snapshot, refreshed within the hooks' lock budget.
 *
 * Guarantees:
 *   - IT WRITES ONLY THE END RECORD: the one record a hook writes, of the
 *     one kind. A second end record of one session changes nothing.
 *   - BOUNDED: every store lock it takes waits at most the hooks' lock
 *     budget (250 ms); a lock held longer is given up and audited. The
 *     worker then runs the end again; behind a host's own start the
 *     session's block leaves by the four-hour rule.
 *   - FAIL-OPEN: it prints nothing (a session end carries no context) and
 *     never blocks the end. No store, or a machine not on it: nothing. Any
 *     other failure is one line in the device-local hook audit (the
 *     vault's hook audit when no store can be inspected, none when no
 *     vault is known either), and for the worker an exit code as well
 *     (`lib/session-end-part.ts`).
 */

import { sessionStamp } from "../src/core/text/index.ts";
import { hookAuditDir } from "../src/core/state/machine-state-paths.ts";
import { openPulse } from "../src/core/pulse/index.ts";
import { appendAuditRecord } from "../src/core/reliability/audit.ts";
import {
  PULSE_HOST_FACTS,
  pulseViewOperations,
  noteMissingPulseOperation,
} from "../src/core/maintenance/pulse-operations.ts";
import { deviceHookAuditDir } from "./lib/device-audit-dir.ts";
import { resolveHookTarget, targetOfWaitingEvent } from "./lib/hook-vault.ts";
import { armProcessCeiling } from "./lib/process-ceiling.ts";
import {
  answerFailure,
  endPartCeiling,
  goneProjectIn,
  runsAsEndPart,
} from "./lib/session-end-part.ts";
import { asHookPayload, readHookInput } from "./lib/stdin.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";

const HOOK = "pulse-session-end";

/** One best-effort line in the device-local hook audit, else the vault's. Never throws. */
function audit(vault: string | null, action: string, details: Record<string, unknown>): void {
  try {
    const dir = deviceHookAuditDir() ?? (vault !== null ? hookAuditDir(vault) : null);
    if (dir === null) return;
    appendAuditRecord(dir, {
      timestamp: new Date().toISOString(),
      actor: HOOK,
      action,
      target: "SessionEnd",
      ok: false,
      details: { hook: HOOK, ...details },
    });
  } catch {
    // best-effort: auditing never disturbs the session's end
  }
}

async function main(): Promise<void> {
  // No host waits for a part the worker started: only the short wait of each lock counts.
  if (!runsAsEndPart()) armHookLockWait("end");
  let auditVault: string | null = null;
  const disarm = armProcessCeiling({
    ...endPartCeiling(),
    onExpire: () => audit(auditVault, "hook_ceiling_exceeded", {}),
  });
  try {
    let payload;
    try {
      payload = asHookPayload(await readHookInput());
    } catch {
      return; // unreadable payload: no session to end
    }
    // A subagent's end is no main session's end.
    if (typeof payload.agent_id === "string" && payload.agent_id.length > 0) return;
    const session = sessionStamp({
      env: process.env,
      hostSessionId: typeof payload.session_id === "string" ? payload.session_id : null,
    });
    if (session === null) return;

    const target = runsAsEndPart() ? targetOfWaitingEvent() : resolveHookTarget();
    if (target === null) return;
    const vault = target.hasVault ? target.vault : null;
    auditVault = vault;
    try {
      const { pulseEarlierProjectOf, pulseGoneProjectOf, pulseProjectOf, pulseSessionEnd } =
        await openPulse().call();
      const cwd =
        typeof payload.cwd === "string" && payload.cwd.length > 0 ? payload.cwd : process.cwd();
      const gone = goneProjectIn(payload);
      pulseSessionEnd({
        caller: {
          ...(gone === undefined
            ? {
                project: pulseProjectOf(cwd, vault, PULSE_HOST_FACTS),
                earlier: pulseEarlierProjectOf(cwd, vault, PULSE_HOST_FACTS),
              }
            : pulseGoneProjectOf(gone, vault, PULSE_HOST_FACTS)),
          session,
          authority: "agent",
        },
        view: await pulseViewOperations(),
        configPath: defaultConfigPath(),
      });
    } catch (err) {
      noteMissingPulseOperation(HOOK, err);
      audit(vault, "pulse_session_end", {
        error: err instanceof Error ? err.message : String(err),
      });
      await answerFailure(err);
    }
  } finally {
    disarm();
  }
}

// Never crash the runtime; the session ends whatever this hook does.
main().catch(answerFailure);
