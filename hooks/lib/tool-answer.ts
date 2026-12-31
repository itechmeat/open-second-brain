/**
 * What a tool of the brain answered a call of the turn, read from the
 * transcript. The end-of-turn ask check (`pulse-ask-check.ts`) reads the asks
 * a turn left on the board from it, and the guard for a missing record
 * (`detect.ts`) whether the call recorded anything.
 */

import type { ToolResult } from "./transcript.ts";

/** The outcomes of a change the board took: a refused write has none. */
const ACCEPTED_OUTCOMES: ReadonlySet<string> = new Set(["recorded", "updated", "already_recorded"]);

/** The outcomes of a change that wrote something: a repeat wrote nothing. */
const WRITTEN_OUTCOMES: ReadonlySet<string> = new Set(["recorded", "updated"]);

/** The actions of `brain_decision` that record; the others read. */
const RECORDING_DECISIONS: ReadonlySet<string> = new Set([
  "record",
  "outcome",
  "rate",
  "open",
  "resolve",
  "discard",
]);

/** One result of a board write's answer. */
export interface AnswerResult {
  readonly action?: unknown;
  readonly token?: unknown;
  readonly outcome?: unknown;
  readonly kind?: unknown;
  readonly state?: unknown;
}

/** `candidate` read as a JSON object, else null. */
function parseObject(candidate: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(candidate) as unknown;
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The answer a call's result holds, else null: none for an error, a missing
 * result or a text that is no answer. The text is the answer itself (an MCP
 * call in the host's transcript), or the MCP envelope the shell bridge `o2b
 * tool-call` prints, whose `structuredContent` is the answer and whose
 * `isError` marks a failed call; either may stand after other lines of a
 * wrapped output, so the text from its first `{` to its last `}` is read when
 * the whole is not JSON.
 */
function answerOf(result: ToolResult | null | undefined): Record<string, unknown> | null {
  if (result === null || result === undefined || result.isError) return null;
  const { text } = result;
  let value = parseObject(text.trim());
  if (value === null) {
    const from = text.indexOf("{");
    const to = text.lastIndexOf("}");
    value = from === -1 || to <= from ? null : parseObject(text.slice(from, to + 1));
  }
  if (value === null || !("structuredContent" in value)) return value;
  const structured = value["structuredContent"];
  return value["isError"] === true || structured === null || typeof structured !== "object"
    ? null
    : (structured as Record<string, unknown>);
}

/**
 * The accepted results of a board write, in the order the board took them:
 * none for a refusal, an error, a missing result or a read.
 */
export function acceptedResults(
  result: ToolResult | null | undefined,
): ReadonlyArray<AnswerResult> {
  const answer = answerOf(result);
  if (answer === null || answer["status"] !== "ok" || !Array.isArray(answer["results"])) return [];
  return (answer["results"] as ReadonlyArray<AnswerResult | null>).filter(
    (r): r is AnswerResult =>
      r !== null && typeof r === "object" && ACCEPTED_OUTCOMES.has(String(r.outcome)),
  );
}

/** Whether a board write recorded or updated an item. */
export function boardWriteRecorded(result: ToolResult | null | undefined): boolean {
  return acceptedResults(result).some((r) => WRITTEN_OUTCOMES.has(String(r.outcome)));
}

/** Whether a call of `brain_decision` recorded something: its answer names the action it did. */
export function decisionRecorded(result: ToolResult | null | undefined): boolean {
  return RECORDING_DECISIONS.has(String(answerOf(result)?.["action"]));
}
