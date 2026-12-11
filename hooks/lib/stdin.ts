/**
 * Read the full stdin payload Claude Code / Codex hand to a hook as one
 * JSON object. Both runtimes pass a single JSON document on stdin and
 * close the pipe; we read until EOF, parse once, and return the parsed
 * value. Empty payload returns `null` so the caller can short-circuit.
 */

export async function readHookInput(): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (raw.length === 0) return null;
  return JSON.parse(raw);
}

export interface HookPayloadBase {
  readonly session_id?: string;
  /**
   * Native session-lineage fields (continuity-hygiene-freshness
   * suite). Hosts that rotate the session id across a context
   * compression report the predecessor here; upstream Hermes PR
   * NousResearch/hermes-agent#42940 adds `parent_session_id` to the
   * shell-hook payload. All optional - a host without lineage simply
   * omits them and capture degrades to flat-id behavior.
   */
  readonly parent_session_id?: string | null;
  readonly root_session_id?: string | null;
  readonly compression_depth?: number | null;
  /** SessionStart discriminator (`startup|resume|clear|compact`). */
  readonly source?: string;
  readonly transcript_path?: string | null;
  readonly cwd?: string;
  readonly hook_event_name?: string;
  /** UserPromptSubmit: the submitted user prompt text. */
  readonly prompt?: string;
  readonly stop_hook_active?: boolean;
  /**
   * Claude Code: the id of the user prompt being processed (a common field
   * on every event, absent before the first prompt). With the session id
   * and `last_assistant_message` it keys one Stop event for the advisory
   * hand-over (`stop-advisory-handover.ts`).
   */
  readonly prompt_id?: string;
  /** Stop / SubagentStop: the text of the final assistant message. */
  readonly last_assistant_message?: string;
  readonly tool_name?: string;
  readonly tool_input?: unknown;
  /**
   * What the host reported the tool call returned. Read through
   * `isToolResponseError` by both the post-write reminder and lifecycle
   * capture; the body itself is never persisted.
   */
  readonly tool_response?: unknown;
  /**
   * `SubagentStop`: the host-assigned id of the delegated sub-agent that
   * just finished. Claude Code also sends it on every other hook event
   * (`PreToolUse`, `PostToolUse` and so on) that fires inside a sub-agent,
   * and only there, so its presence tells a sub-agent's tool call from the
   * main thread's; `reground-deliver` relies on that. The sibling
   * `agent_type` is not such a marker: it is also present on the main thread
   * of a session started with `--agent`. The event's sibling field `agent_transcript_path` is
   * deliberately not declared here - it is a machine-local host path and
   * nothing in this tree may persist one into a vault that syncs between
   * devices.
   */
  readonly agent_id?: string;
}

/**
 * Grok Build delivers the hook event with camelCase keys and a snake_case
 * event VALUE (`hookEventName: "session_start"`), where Claude Code and Codex
 * use snake_case keys and a PascalCase value (`hook_event_name:
 * "SessionStart"`). Each tuple maps a grok key to its internal snake_case
 * equivalent; the optional transform reshapes the value. Verified against grok
 * 0.2.45 and 1.0.106 (`~/.grok/docs/user-guide/10-hooks.md`): `cwd` is the
 * same key on every host and needs no mapping.
 */
const GROK_KEY_MAP: ReadonlyArray<readonly [string, string, ((v: unknown) => unknown)?]> = [
  ["hookEventName", "hook_event_name", snakeToPascalEvent],
  ["sessionId", "session_id"],
  // A Stop of Grok Build: its final message and the flag of a continued
  // turn, mapped so the end-of-turn ask check reads them on a Grok that
  // sends the camelCase key alone (grok 1.0 also sends the snake_case
  // spelling, which then wins, since a key that is present is never
  // overwritten). Without `stopHookActive` the check would fire again on
  // each continuation, up to the host's own cap.
  ["lastAssistantMessage", "last_assistant_message"],
  ["stopHookActive", "stop_hook_active"],
  ["toolName", "tool_name"],
  ["toolInput", "tool_input"],
  ["toolResponse", "tool_response"],
  ["parentSessionId", "parent_session_id"],
];

/**
 * Convert grok's snake_case event value to the canonical PascalCase the rest
 * of the hook layer compares against. Idempotent on a value that is already
 * PascalCase (Claude/Codex), so it is safe to apply unconditionally to the
 * grok-sourced field. Non-strings pass through untouched.
 */
function snakeToPascalEvent(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return value
    .split("_")
    .map((part) => (part.length === 0 ? part : part[0]!.toUpperCase() + part.slice(1)))
    .join("");
}

/**
 * Normalize a raw hook payload into the internal snake_case shape. Grok's
 * camelCase fields are mapped to their snake_case equivalents (filling a key
 * only when it is not already present, so a Claude/Codex payload is returned
 * unchanged); the original keys are preserved so {@link detectHookRuntime} can
 * still recognize the grok shape. A non-object value passes through unchanged.
 */
export function normalizeHookPayload(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = { ...source };
  for (const [camelKey, snakeKey, transform] of GROK_KEY_MAP) {
    if (result[snakeKey] === undefined && source[camelKey] !== undefined) {
      result[snakeKey] = transform ? transform(source[camelKey]) : source[camelKey];
    }
  }
  return result;
}

export function asHookPayload(value: unknown): HookPayloadBase {
  const normalized = normalizeHookPayload(value);
  if (normalized !== null && typeof normalized === "object") {
    return normalized as HookPayloadBase;
  }
  return {};
}
