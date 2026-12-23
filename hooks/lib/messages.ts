/**
 * Hook-side reminder texts. Kept in one module so the wording stays
 * consistent across the PostToolUse reminder and the Stop guardrail,
 * and so it can be tested without spinning up a hook process.
 *
 * The text is deliberately written for the LLM consumer (a coding
 * agent), not the human user — the human only ever sees a status
 * line. Tone: factual, terse, no exclamation marks, no apology.
 *
 * These messages are emitted in English because the hooks run in the
 * agent's runtime, not in a conversation context — the language
 * choice for the *event log entry itself* still follows the
 * conversation locale per the `agent-event-log` skill.
 *
 * §4-tail (v0.10.5): a per-runtime cadence line is interpolated
 * between the opening sentence and the rest of the reminder when the
 * payload-shape detector resolves to `claudecode` or `codex`. The
 * `unknown` branch renders byte-identical to the v0.10.4 baseline so
 * old hook installs and unfamiliar runtimes are not affected.
 */

import { PULSE_NOTICE_RULE } from "../../src/core/pulse/notice-rule.ts";
import type { HookRuntime } from "./detect.ts";

/**
 * A text up to this long is under the host's context ceiling in every
 * host's unit (a UTF-16 unit takes at most three UTF-8 bytes), so it needs
 * no cut, and a hook that emits one does not load
 * `./host-context-ceiling.ts`. Only a very long file path makes a reminder
 * longer. `tests/hooks/post-write-reminder.test.ts` holds it against the
 * ceiling.
 */
export const SHORT_CONTEXT_CHARS = 3_000;

export interface PostWriteReminderInput {
  readonly toolName: string;
  readonly filePath: string | null;
  readonly runtime: HookRuntime;
}

function postWriteCadenceLine(runtime: HookRuntime): string {
  switch (runtime) {
    case "claudecode":
      return [
        "_Claude Code session: many turns ahead — capture the signal_",
        "_or evidence now rather than batching to end-of-session; long_",
        "_sessions risk forgetting the context that distinguishes one_",
        "_artifact from the next._",
      ].join("\n");
    case "codex":
      return [
        "_Codex `codex exec` is a one-shot run — call `brain_feedback`_",
        "_or `brain_apply_evidence` before this exec returns; there is_",
        "_no second turn._",
      ].join("\n");
    case "grok":
      return [
        "_Grok Build session: many turns ahead — capture the signal or_",
        "_evidence now rather than batching to end-of-session; long_",
        "_sessions risk forgetting the context that distinguishes one_",
        "_artifact from the next._",
      ].join("\n");
    case "opencode":
      return [
        "_opencode session: many turns ahead — capture the signal or_",
        "_evidence now rather than batching to end-of-session; long_",
        "_sessions risk forgetting the context that distinguishes one_",
        "_artifact from the next._",
      ].join("\n");
    case "unknown":
      return "";
  }
}

export function postWriteReminder({ toolName, filePath, runtime }: PostWriteReminderInput): string {
  const target = filePath ? `\`${filePath}\`` : "a file";
  const cadence = postWriteCadenceLine(runtime);
  const parts: string[] = [
    `Open Second Brain hook: you just ran \`${toolName}\` against ${target}.`,
    "",
  ];
  if (cadence !== "") parts.push(cadence, "");
  parts.push(
    "If the owner stated a rule this turn that should outlast the task,",
    "look for an existing rule first and prefer `brain_apply_evidence`",
    "or a reword of it; otherwise record it with `brain_feedback` and say",
    "whom it is about. About me is who the owner is: `about: person` only",
    "for what holds of the owner in any project (a personal project is one",
    "line, as in a resume); a project, tool or account rule is recorded as",
    "such, and a misfiled one is refused or held back and counted against",
    "you. Use `force_confirmed` only when the owner asks in their own words",
    "to keep it as a rule.",
    "",
    "If a confirmed or unconfirmed preference (`brain_context` lists",
    "them) scopes to the artifact you just produced, call",
    "`brain_apply_evidence` with `result: applied | violated | outdated`",
    "so the dream pass can update confidence and retire stale rules.",
    "",
    // A decision has its own record, which the view's decisions page
    // shows; it never goes to the note log.
    "A decision (a choice between alternatives that binds later work)",
    "is recorded with `brain_decision` action `record`: a title and the",
    "option chosen are enough.",
    "",
    // The log is private memory; an outcome the owner should see goes to
    // the pulse board. The last sentence is the notice rule's own (change
    // pulse-notices, design D1), so it cannot drift from the instructions.
    "If neither a new preference nor an evidence event fits but this",
    "turn still produced a fact worth referencing later (a fact",
    "discovered), call `brain_note` with a one-line description: it",
    "lands in today's brain log, private memory",
    "the owner does not read on the pulse board.",
    PULSE_NOTICE_RULE.note,
    "",
    "Trivial edits (typo fix, pure formatting) need none of these calls.",
  );
  return parts.join("\n");
}

/**
 * End-of-turn guardrail text (v1.58.2). One line on purpose: Claude Code
 * renders it in the user's transcript and Codex turns it into a
 * continuation prompt, so every extra line is noise the operator reads
 * on each guarded turn. The full contract lives in the `brain-memory`
 * skill ("End-of-turn check") and in the PostToolUse reminder the model
 * already received after the write.
 */
export const STOP_GUARDRAIL_TEXT =
  "Open Second Brain: this turn changed files but recorded no brain event. " +
  "Call brain_apply_evidence, brain_feedback (About me: person only) or brain_note if one " +
  "fits, see brain-memory; else finish.";

/**
 * The deferred Claude Code form of the reminder. With the default
 * `stop_advisory_delivery: "async"` the line is handed to the async
 * `stop-advisory-deliver` hook and reaches the model with the NEXT user
 * message, not at the end of the turn that earned it - hence "the previous
 * turn".
 */
export const STOP_GUARDRAIL_DEFERRED_TEXT =
  "Open Second Brain: the previous turn changed files but recorded no brain event. " +
  "Call brain_apply_evidence, brain_feedback (About me: person only) or brain_note if one " +
  "fits, see brain-memory.";

export type StopGuardrailOutput =
  | {
      readonly hookSpecificOutput: {
        readonly hookEventName: "Stop";
        readonly additionalContext: string;
      };
    }
  | { readonly decision: "block"; readonly reason: string };

/**
 * Synchronous hook output for the Stop guardrail, used wherever the line is
 * not handed over to `stop-advisory-deliver`, and for the end-of-turn ask
 * check that runs in the same hook (`text`, by default the guardrail's
 * line). Claude Code gets `hookSpecificOutput.additionalContext`, which it
 * prints as "Stop hook says: ..." and answers with one more turn without a
 * hook error. Every other runtime gets the portable `decision: "block"`
 * shape, which continues the turn once with the text as the continuation
 * prompt.
 */
export function stopGuardrailOutput(
  runtime: HookRuntime,
  text: string = STOP_GUARDRAIL_TEXT,
): StopGuardrailOutput {
  if (runtime === "claudecode") {
    return { hookSpecificOutput: { hookEventName: "Stop", additionalContext: text } };
  }
  return { decision: "block", reason: text };
}

/**
 * Steady-state nudge (token-diet, t_9cc4f400): emitted after the full
 * reminder has already been shown once in the current Claude Code
 * session. Hard ceiling 200 characters - the whole point is that the
 * per-edit cost stays negligible over a long coding session.
 */
export function postWriteNudge(): string {
  return (
    "Open Second Brain: artifact written. If a taste signal or scoped " +
    "preference applies, call brain_feedback / brain_apply_evidence / " +
    "brain_note (full contract earlier in this session)."
  );
}
