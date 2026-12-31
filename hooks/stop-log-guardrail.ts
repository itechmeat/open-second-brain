#!/usr/bin/env -S bun
/**
 * Stop hook: nudges the agent at most once per turn when it produced a
 * durable-looking artifact (Write / Edit / MultiEdit / apply_patch) but
 * recorded no brain event (`brain_feedback` / `brain_apply_evidence` /
 * `brain_note`). The agent decides whether to record or just finish.
 *
 * Output channel per runtime:
 *
 *   - Claude Code (default `stop_advisory_delivery: "async"`): this hook
 *     stays synchronous and prints nothing. It hands the line over
 *     (hooks/lib/stop-advisory-handover.ts) to the async
 *     `stop-advisory-deliver` hook, whose `additionalContext` reaches the
 *     model with the next user message, unprinted and without a turn of its
 *     own (`STOP_GUARDRAIL_DEFERRED_TEXT`, "the previous turn").
 *
 *   - Claude Code with `stop_advisory_delivery: "sync"`: synchronous
 *     `hookSpecificOutput.additionalContext` with `STOP_GUARDRAIL_TEXT`. Claude
 *     Code prints it as "Stop hook says: ..." and continues the turn once -
 *     the form for one-shot `claude -p` runs, which kill async hooks at
 *     teardown.
 *
 *   - Codex, Grok Build and unrecognised runtimes:
 *       {"decision": "block", "reason": "<one line>"}
 *     Codex documents only this shape for Stop (the reason becomes the
 *     continuation prompt), and it is the portable fallback.
 *
 * Either way the text is one short line (`STOP_GUARDRAIL_DEFERRED_TEXT`
 * when handed over, `STOP_GUARDRAIL_TEXT` when printed here); the details
 * live in the `brain-memory` skill.
 *
 * `stop_guardrail_enabled: "false"` (machine config, env
 * `OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED`) turns the guardrail off.
 *
 * The end-of-turn ask check (`lib/pulse-ask-check.ts`, change
 * stale-session-after-update, design D7.2) runs in the same hook, with its
 * own switch `pulse_ask_check_enabled` (default on): a final message of a
 * person's main session that waits for the owner's word with no item of
 * the pulse board continues the turn once, in the synchronous form on
 * every runtime. A hit comes from the question-mark rule or, where a
 * decision model is enabled, from its verdict on the closing prose
 * (`lib/pulse-ask-check.ts`, the pulse ask rule); the turn's signal from
 * the transcript gates it (an ask raised or edited this turn) and gives
 * the model the owner's last message. A configured vault that cannot be
 * examined keeps its decision-model opt-out: no text goes to a model for
 * it, and the question-mark rule still runs. A switch of the ask check
 * that cannot be read turns off the ask check alone. Each hit is one line
 * in the device-local hook audit naming the source. The same form on every runtime
 * (`additionalContext` on Claude Code, whatever the delivery setting, since
 * a hand-over would reach the model only after the owner answered;
 * `decision: "block"` elsewhere). When both fire in one Stop event the hook
 * prints one continuation, the ask text, a blank line and
 * `STOP_GUARDRAIL_TEXT`, and the guardrail's hand-over is then written with
 * no text, so the line is not delivered twice. When the ask check does not
 * fire, the guardrail runs exactly as above.
 *
 * Fires at most once per turn: when the runtime reports
 * `stop_hook_active === true` (this turn was already continued by a
 * Stop hook) the hook exits 0 silently. No artifact, or a recorded
 * brain event, and no uncovered question, also exit 0 silently. It never
 * exits 2 and never throws into the host: crashes exit 0 - never deadlock.
 */

import { childSession } from "./lib/child-session.ts";
import { deviceHookAuditDir } from "./lib/device-audit-dir.ts";
import { asHookPayload, readHookInput } from "./lib/stdin.ts";
import { readTranscript, type TurnSignal } from "./lib/transcript.ts";
import { hookAuditDir } from "../src/core/state/machine-state-paths.ts";
import { appendAuditRecord } from "../src/core/reliability/audit.ts";
import { resolveHookModelVault } from "./lib/hook-vault.ts";
import { detectHookRuntimeOnDemand, summarizeTurn } from "./lib/detect.ts";
import {
  STOP_GUARDRAIL_DEFERRED_TEXT,
  STOP_GUARDRAIL_TEXT,
  stopGuardrailOutput,
} from "./lib/messages.ts";
import { pulseAskVerdict, verdictSourceText, type PulseAskSource } from "./lib/pulse-ask-check.ts";
import {
  stopAdvisoryHandsOver,
  stopGuardrailEnabled,
  writeStopAdvisoryHandover,
} from "./lib/stop-advisory-handover.ts";
import { resolvePulseAskCheckEnabled } from "../src/core/config.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";

/** The turn's signal from the transcript, or null where there is none to read. */
function turnSignal(transcriptPath: unknown): TurnSignal | null {
  if (typeof transcriptPath !== "string" || transcriptPath.length === 0) return null;
  try {
    return readTranscript(transcriptPath);
  } catch {
    return null;
  }
}

/** Whether this turn changed files and recorded no brain event. */
function guardrailFires(signal: TurnSignal | null): boolean {
  if (signal === null) return false;
  const summary = summarizeTurn(signal.toolCalls, signal.bashCommands);
  return summary.hadArtifact && !summary.hadBrainEvent;
}

/**
 * Whether the ask check runs: its switch, and off when the switch cannot
 * be read (a config path that is a directory), so a broken config costs
 * only the ask check and the guardrail still runs.
 */
function askCheckEnabled(): boolean {
  try {
    return resolvePulseAskCheckEnabled();
  } catch {
    return false;
  }
}

/** One best-effort line in the device-local hook audit, else the vault's. Never throws. */
function auditAskCheck(vault: string | null, source: PulseAskSource): void {
  try {
    const dir = deviceHookAuditDir() ?? (vault !== null ? hookAuditDir(vault) : null);
    if (dir === null) return;
    appendAuditRecord(dir, {
      timestamp: new Date().toISOString(),
      actor: "stop-log-guardrail",
      action: "pulse_ask_check",
      target: "Stop",
      ok: true,
      details: { hook: "stop-log-guardrail", source, verdict_source: verdictSourceText(source) },
    });
  } catch {
    // best-effort: auditing never disturbs the Stop
  }
}

async function main(): Promise<void> {
  armHookLockWait("end");
  let payload;
  try {
    payload = asHookPayload(await readHookInput());
  } catch {
    return;
  }

  if (payload.stop_hook_active === true) return;
  // A declared child session is asked nothing about the board or the log.
  if ((await childSession()) !== null) return;

  // A switch that cannot be read keeps the reminder on, its default.
  const guardrail = stopGuardrailEnabled();
  // Past the guardrail's switch the deliver hook waits for this producer.
  const handsOver = guardrail && (await stopAdvisoryHandsOver(payload));
  let fires = false;
  let ask: string | null = null;
  try {
    const askCheck = askCheckEnabled();
    // One read of the transcript serves the guardrail and the ask check,
    // and none is made when both are off.
    const turn = guardrail || askCheck ? turnSignal(payload.transcript_path) : null;
    fires = guardrail && guardrailFires(turn);
    if (askCheck) {
      // A configured vault that cannot be examined keeps its opt-out: no
      // text goes to a model, and the question-mark rule still runs.
      const { vault, examinable } = resolveHookModelVault();
      const verdict = await pulseAskVerdict(payload, {
        turn: turn ?? undefined,
        vault,
        vaultUnexaminable: !examinable,
      });
      if (verdict !== null) {
        ask = verdict.text;
        auditAskCheck(vault, verdict.source);
      }
    }
  } finally {
    // The hand-over is written on every path, "nothing" included; with the
    // ask check's continuation printed it carries no text, since that
    // continuation holds the guardrail's line.
    if (handsOver) {
      writeStopAdvisoryHandover(
        payload,
        "stop-log-guardrail",
        fires && ask === null ? STOP_GUARDRAIL_DEFERRED_TEXT : null,
      );
    }
  }
  const runtime = await detectHookRuntimeOnDemand(payload);
  if (ask !== null) {
    const text = fires ? `${ask}\n\n${STOP_GUARDRAIL_TEXT}` : ask;
    process.stdout.write(JSON.stringify(stopGuardrailOutput(runtime, text)) + "\n");
    return;
  }
  if (handsOver || !fires) return;

  process.stdout.write(JSON.stringify(stopGuardrailOutput(runtime)) + "\n");
}

main().catch(() => {
  // Never deadlock on a hook crash.
});
