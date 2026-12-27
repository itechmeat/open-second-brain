/**
 * Transcript parser shared by the Stop hook. Reads the JSONL transcript
 * pointed at by `transcript_path` and extracts the turn's signal:
 * which tool calls happened since the last user message, and what their
 * canonical tool_name is.
 *
 * Both Claude Code and Codex pass `transcript_path` in the hook stdin
 * payload but each runtime uses a different on-disk shape:
 *
 *   Claude Code: one line per message, top-level `type: "user" | "assistant"`,
 *   tool calls inside `message.content[*]` as `{type:"tool_use", name, ...}`.
 *
 *   Codex: one line per record, top-level `{type: "response_item" |
 *   "event_msg" | "session_meta" | "turn_context", payload: ...}`. Tool
 *   calls land as `payload.type === "function_call"` (shell, MCP) or
 *   `payload.type === "custom_tool_call"` (apply_patch). The
 *   `payload.name` is the canonical tool name.
 *
 * We detect the format from the first non-empty line and apply the
 * right reader. The output is a normalized list of `ToolCall` records
 * since the last user-turn boundary.
 */

import { readRegularText } from "../../src/core/fs/index.ts";
import { personWords } from "../../src/core/text/index.ts";

/** What a tool call returned, as the transcript holds it. */
export interface ToolResult {
  /** The result's text: its string content or its text blocks, joined. */
  readonly text: string;
  /** Whether the host marked the result an error (Claude Code `is_error`). */
  readonly isError: boolean;
}

export interface ToolCall {
  readonly name: string;
  /**
   * The call's input as the transcript holds it: an object (Claude Code)
   * or the serialized arguments (Codex). Absent when the transcript
   * records none.
   */
  readonly input?: unknown;
  /** A shell call's command line (Claude Code `Bash`, Codex `exec_command` or `shell`). */
  readonly command?: string;
  /**
   * The call's result in this turn, paired by the call's id; null when the
   * transcript holds none (yet). The end-of-turn ask check counts an ask as
   * raised only from a result that confirms it.
   */
  readonly result?: ToolResult | null;
}

export interface TurnSignal {
  readonly toolCalls: readonly ToolCall[];
  /**
   * The text of the user message that started the turn (the boundary the
   * tool calls are counted from), or null when the transcript holds none
   * or gives it no text. The end-of-turn ask check shows a decision model
   * its head, cut, beside the answer it judges.
   */
  readonly userPrompt: string | null;
  /**
   * Plain-text shell commands the agent ran this turn. Surfaced
   * separately from `toolCalls` because the Stop guardrail wants to
   * treat `o2b append-event …` or `vault-log …` invoked through
   * Bash / `exec_command` as a valid log call.
   */
  readonly bashCommands: readonly string[];
}

type Format = "claude" | "codex" | "unknown";

// Strong signals to distinguish the two transcript shapes:
//   - Codex always wraps records as `{type, payload: {...}}`.
//   - Claude Code emits records with a `message` object that has a
//     `role` field. (Bookkeeping records like `queue-operation` /
//     `attachment` / `permission-mode` also use `type` + `sessionId`
//     but they DON'T carry `message.role`, so we can't anchor on
//     `sessionId` alone — we'd flip detection to "claude" off a
//     bookkeeping line and the actual format check below would still
//     work, but in a brittle way. Anchoring on `message.role` is the
//     stable signal.)
//
// Returns "unknown" when neither signal is present so the caller can
// scan more lines (real transcripts have many bookkeeping records
// before the first proper message).
export function detectFormat(firstLine: string): Format {
  if (firstLine.length === 0) return "unknown";
  let obj: unknown;
  try {
    obj = JSON.parse(firstLine);
  } catch {
    return "unknown";
  }
  if (obj === null || typeof obj !== "object") return "unknown";
  const o = obj as Record<string, unknown>;
  const payload = o.payload;
  if (
    "type" in o &&
    payload !== null &&
    typeof payload === "object" &&
    "type" in (payload as Record<string, unknown>)
  ) {
    return "codex";
  }
  const message = o.message;
  if (
    "type" in o &&
    message !== null &&
    typeof message === "object" &&
    "role" in (message as Record<string, unknown>)
  ) {
    return "claude";
  }
  return "unknown";
}

const EMPTY_SIGNAL: TurnSignal = { toolCalls: [], bashCommands: [], userPrompt: null };

export function parseTranscript(jsonl: string): TurnSignal {
  const lines = jsonl.split(/\r?\n/).filter((l) => l.length > 0);
  if (lines.length === 0) return EMPTY_SIGNAL;
  // Scan until we find a line that parses to a recognisable shape. A
  // malformed leading line (rare in practice — only seen during disk
  // races where the writer crashed mid-line) must not flip the whole
  // transcript to "unknown".
  let format: Format = "unknown";
  for (const line of lines) {
    format = detectFormat(line);
    if (format !== "unknown") break;
  }
  if (format === "claude") return parseClaude(lines);
  if (format === "codex") return parseCodex(lines);
  return EMPTY_SIGNAL;
}

/**
 * The turn's signal from the transcript at `transcriptPath`, read only as
 * a regular file opened without waiting, so a FIFO or a device at the path
 * never holds the hook; anything else, or nothing there, is no signal.
 */
export function readTranscript(transcriptPath: string): TurnSignal {
  const text = readRegularText(transcriptPath);
  return text === null ? EMPTY_SIGNAL : parseTranscript(text);
}

interface ClaudeContentBlock {
  readonly type?: string;
  readonly id?: string;
  readonly name?: string;
  readonly input?: Record<string, unknown>;
  readonly text?: string;
  readonly tool_use_id?: string;
  readonly content?: unknown;
  readonly is_error?: boolean;
}

/** The text of a result's content: a string, or the text of its blocks, joined. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: unknown) => {
      const text = (block as { readonly text?: unknown } | null)?.text;
      return typeof text === "string" ? text : "";
    })
    .join("\n");
}

interface ClaudeRecord {
  readonly type?: string;
  /** A record the host wrote, not the person: a loaded skill, a hook's feedback. */
  readonly isMeta?: boolean;
  /** The summary a compaction left in place of the earlier turns. */
  readonly isCompactSummary?: boolean;
  /** Who wrote the record, where the host says so: `human` for the person. */
  readonly origin?: { readonly kind?: unknown } | null;
  readonly message?: {
    readonly role?: string;
    readonly content?: ClaudeContentBlock[] | string;
  };
}

function parseClaude(lines: readonly string[]): TurnSignal {
  // Walk from the end backward to find the boundary index of the last
  // user message. Then collect tool_use entries from records strictly
  // after that index.
  const records: ClaudeRecord[] = [];
  for (const line of lines) {
    try {
      records.push(JSON.parse(line) as ClaudeRecord);
    } catch {
      // skip malformed lines
    }
  }
  let boundary = -1;
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i]!;
    if (r.type === "user" && r.message?.role === "user" && !isToolResultOnly(r)) {
      boundary = i;
      break;
    }
  }
  // No real user prompt in this transcript yet → there is no "current
  // turn" to evaluate. Return empty so the guardrail stays silent.
  if (boundary === -1) return EMPTY_SIGNAL;
  // The results of the turn's calls, by the id of the call they answer.
  const results = new Map<string, ToolResult>();
  for (let i = boundary + 1; i < records.length; i++) {
    const content = records[i]!.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type !== "tool_result" || typeof block.tool_use_id !== "string") continue;
      results.set(block.tool_use_id, {
        text: resultText(block.content),
        isError: block.is_error === true,
      });
    }
  }
  const toolCalls: ToolCall[] = [];
  const bashCommands: string[] = [];
  for (let i = boundary + 1; i < records.length; i++) {
    const r = records[i]!;
    const content = r.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type !== "tool_use" || typeof block.name !== "string") continue;
      const cmd = block.name === "Bash" ? block.input?.command : undefined;
      toolCalls.push({
        name: block.name,
        input: block.input,
        ...(typeof cmd === "string" ? { command: cmd } : {}),
        result: typeof block.id === "string" ? (results.get(block.id) ?? null) : null,
      });
      if (typeof cmd === "string") bashCommands.push(cmd);
    }
  }
  return { toolCalls, bashCommands, userPrompt: claudeUserPrompt(records[boundary]!) };
}

/**
 * The person's words of a user record: its string content or its text blocks
 * without what a host wrote into them. Null for a record the person did not
 * write (a host's meta record, a compaction summary, a background task's
 * notification): a turn it started has no owner message.
 */
function claudeUserPrompt(record: ClaudeRecord): string | null {
  if (record.isMeta === true || record.isCompactSummary === true) return null;
  const kind = record.origin?.kind;
  if (kind !== undefined && kind !== null && kind !== "human") return null;
  const content = record.message?.content;
  if (typeof content === "string") return personWords(content);
  if (!Array.isArray(content)) return null;
  return personWords(
    content
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text)
      .join("\n"),
  );
}

// Claude marks tool-results as `type: "user"` records that carry a
// `tool_result` content block — those are *not* real user turn
// boundaries; only treat plain user messages as boundaries.
function isToolResultOnly(r: ClaudeRecord): boolean {
  const content = r.message?.content;
  if (!Array.isArray(content)) return false;
  if (content.length === 0) return false;
  return content.every((b) => b?.type === "tool_result");
}

interface CodexRecord {
  readonly type?: string;
  readonly payload?: {
    readonly type?: string;
    readonly role?: string;
    readonly name?: string;
    readonly arguments?: string;
    readonly call_id?: string;
    readonly output?: unknown;
    readonly content?: ReadonlyArray<{ readonly type?: string; readonly text?: string }>;
  };
}

function parseCodex(lines: readonly string[]): TurnSignal {
  const records: CodexRecord[] = [];
  for (const line of lines) {
    try {
      records.push(JSON.parse(line) as CodexRecord);
    } catch {
      // skip
    }
  }
  let boundary = -1;
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i]!;
    const p = r.payload;
    if (
      r.type === "response_item" &&
      p?.type === "message" &&
      p?.role === "user" &&
      !isCodexEnvelope(p)
    ) {
      boundary = i;
      break;
    }
  }
  if (boundary === -1) return EMPTY_SIGNAL;
  // The outputs of the turn's calls, by the call id they answer.
  const results = new Map<string, ToolResult>();
  for (let i = boundary + 1; i < records.length; i++) {
    const p = records[i]!.payload;
    if (
      (p?.type === "function_call_output" || p?.type === "custom_tool_call_output") &&
      typeof p.call_id === "string"
    )
      results.set(p.call_id, { text: resultText(p.output), isError: false });
  }
  const toolCalls: ToolCall[] = [];
  const bashCommands: string[] = [];
  for (let i = boundary + 1; i < records.length; i++) {
    const r = records[i]!;
    const p = r.payload;
    if (!p) continue;
    if (
      (p.type === "function_call" || p.type === "custom_tool_call") &&
      typeof p.name === "string"
    ) {
      const cmd =
        p.name === "exec_command" || p.name === "shell"
          ? extractCodexShellCommand(p.arguments)
          : null;
      toolCalls.push({
        name: p.name,
        input: p.arguments,
        ...(cmd !== null ? { command: cmd } : {}),
        result: typeof p.call_id === "string" ? (results.get(p.call_id) ?? null) : null,
      });
      if (cmd !== null) bashCommands.push(cmd);
    }
  }
  const content = records[boundary]!.payload?.content;
  const text = Array.isArray(content)
    ? content.map((c) => (typeof c?.text === "string" ? c.text : "")).join("\n")
    : "";
  const written = text.trim() !== "" && !isCodexGoalContext(text.trim());
  return { toolCalls, bashCommands, userPrompt: written ? text : null };
}

/**
 * Whether a user message is the hidden context Codex writes for a goal. With
 * a goal active and the thread idle, Codex starts the next turn itself with
 * such a message; no person wrote it. The forms are those of
 * `InternalModelContextFragment` in Codex 0.177.1, the older wrapper included.
 */
function isCodexGoalContext(text: string): boolean {
  return (
    (/^<codex_internal_context source="[a-z][a-z0-9_]*">/.test(text) &&
      text.endsWith("</codex_internal_context>")) ||
    (text.startsWith("<goal_context>") && text.endsWith("</goal_context>"))
  );
}

// Codex serialises function_call `arguments` as a JSON string. Pull
// out the `cmd` (older Codex) / `command` (newer) field if present.
// Returns null when the shape is anything else so the caller can
// fall through silently.
function extractCodexShellCommand(serialized: string | undefined): string | null {
  if (typeof serialized !== "string") return null;
  let args: unknown;
  try {
    args = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (args === null || typeof args !== "object") return null;
  const a = args as Record<string, unknown>;
  if (typeof a.cmd === "string") return a.cmd;
  if (typeof a.command === "string") return a.command;
  // exec_command sometimes uses argv-array form.
  if (Array.isArray(a.command)) {
    return a.command.filter((x) => typeof x === "string").join(" ");
  }
  return null;
}

// Codex prepends a synthetic `<environment_context>` user message at the
// start of every turn. We want to anchor at the *real* user prompt, not
// that envelope. Same for `<user_instructions>` blocks.
function isCodexEnvelope(p: NonNullable<CodexRecord["payload"]>): boolean {
  const content = p.content;
  if (!Array.isArray(content)) return false;
  const text = content.map((c) => (typeof c?.text === "string" ? c.text : "")).join("");
  return text.startsWith("<environment_context>") || text.startsWith("<user_instructions>");
}
