/**
 * Claude Code .jsonl adapter.
 *
 * Each line is a JSON object. Two shapes matter:
 *
 *   - `{ "type": "queue-operation", ... }` — runtime queue events;
 *     ignored.
 *   - `{ "parentUuid": ..., "type": "user"|"assistant",
 *        "message": { "role": ..., "content": ... },
 *        "uuid": ..., "timestamp": ..., "sessionId": ... }`
 *     — actual conversation turns. `content` is either a string (user
 *     plain text) or an array of blocks (`text` / `tool_use` / etc.).
 *
 * The adapter normalises both shapes into {@link SessionTurn} with
 * `text` (flat-text view) and optional `toolCalls`. `system` and
 * `tool` roles are not emitted by Claude Code's JSONL — we map any
 * non-user/non-assistant `type` to skip.
 *
 * Delegated work is written to its own file under
 * `<session>/subagents/agent-<id>.jsonl`, whose lines carry the PARENT's
 * `sessionId` plus their own `agentId` and `isSidechain: true`. Those two
 * fields are the only record that a turn crossed a delegation boundary,
 * so the adapter lifts them onto {@link SessionTurn}; without them a
 * sub-agent transcript parses as an ordinary session of its parent.
 *
 * A `"type": "user"` line is not always the person's: the host writes
 * lines of that type marked `isMeta` (a slash command's expansion, a
 * skill's body) and `isCompactSummary` (a compaction's summary, written by
 * a model), and newer versions name the writer of a line in `origin.kind`.
 * The adapter keeps them as user turns and marks them `inserted`, so a
 * reader that needs the person's own words can leave them out (the miners
 * and the task board's intake do); a line whose origin is the person is
 * marked `typed`.
 */

import { readLineAt, readLines, readLinesOn } from "./read-lines.ts";
import { SESSION_TIMESTAMP_UNKNOWN } from "./types.ts";
import type { SessionAdapter } from "./types.ts";
import type {
  PlacedTurn,
  SessionToolCall,
  SessionToolOutcome,
  SessionTurn,
  TranscriptPlace,
  TranscriptRead,
} from "../../paths/index.ts";

interface ClaudeBlock {
  readonly type?: string;
  readonly text?: string;
  readonly name?: string;
  readonly id?: string;
  readonly input?: Record<string, unknown>;
  readonly tool_use_id?: string;
  readonly is_error?: unknown;
}

/**
 * Delegation discriminators a sidechain line carries, in the additive
 * shape {@link SessionTurn} declares them: absent on an ordinary turn, so
 * a flat transcript parses to exactly the object it did before.
 */
function delegationOf(o: Record<string, unknown>): Pick<SessionTurn, "agentId" | "sidechain"> {
  const rawId = o["agentId"];
  const agentId = typeof rawId === "string" && rawId.trim().length > 0 ? rawId.trim() : undefined;
  return {
    ...(o["isSidechain"] === true ? { sidechain: true } : {}),
    ...(agentId !== undefined ? { agentId } : {}),
  };
}

/** The value of `origin.kind` on a line the person typed. */
const PERSON_ORIGIN = "human";

/**
 * Who wrote the text of a line. `inserted` for the host or a model: `isMeta`
 * (a slash command's expansion, a skill's body), `isCompactSummary` (the
 * summary of a compaction), or an `origin.kind` other than the person's (a
 * background task's notification, a message of another agent). `typed` when
 * `origin.kind` names the person. A line of an older version has no `origin`
 * and gets neither mark for it.
 */
function writerOf(o: Record<string, unknown>): Pick<SessionTurn, "inserted" | "typed"> {
  if (o["isMeta"] === true || o["isCompactSummary"] === true) return { inserted: true };
  const origin = o["origin"];
  if (typeof origin !== "object" || origin === null) return {};
  const kind = (origin as Record<string, unknown>)["kind"];
  if (kind === undefined || kind === null) return {};
  return kind === PERSON_ORIGIN ? { typed: true } : { inserted: true };
}

/** Parse a single Claude JSONL line into a `SessionTurn`, or null to skip. */
function turnFromLine(obj: unknown, fallbackIndex: number): SessionTurn | null {
  if (obj === null || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  // queue-operation: not a turn.
  if (o["type"] === "queue-operation") return null;
  const role = o["type"];
  if (role !== "user" && role !== "assistant") return null;

  const marks = { ...delegationOf(o), ...writerOf(o) };
  const turnId =
    typeof o["uuid"] === "string" && o["uuid"].length > 0 ? o["uuid"] : `synth-${fallbackIndex}`;
  const timestamp =
    typeof o["timestamp"] === "string" && o["timestamp"].length > 0
      ? o["timestamp"]
      : SESSION_TIMESTAMP_UNKNOWN;

  const message = o["message"];
  if (message === null || typeof message !== "object") {
    // Turn without payload — emit empty (still distinguishes user-vs-assistant).
    return { turnId, timestamp, role, ...marks };
  }
  const content = (message as Record<string, unknown>)["content"];

  if (typeof content === "string") {
    return { turnId, timestamp, role, text: content, ...marks };
  }
  if (!Array.isArray(content)) {
    return { turnId, timestamp, role, ...marks };
  }
  const texts: string[] = [];
  const tools: SessionToolCall[] = [];
  const outcomes: SessionToolOutcome[] = [];
  for (const raw of content) {
    if (raw === null || typeof raw !== "object") continue;
    const b = raw as ClaudeBlock;
    if (b.type === "text" && typeof b.text === "string") {
      texts.push(b.text);
    } else if (b.type === "tool_use" && typeof b.name === "string") {
      tools.push({
        name: b.name,
        input: (b.input ?? {}) as Record<string, unknown>,
        ...(typeof b.id === "string" ? { id: b.id } : {}),
      });
    } else if (b.type === "tool_result" && typeof b.tool_use_id === "string") {
      outcomes.push({ id: b.tool_use_id, failed: b.is_error === true });
    }
  }
  const turn: SessionTurn = {
    turnId,
    timestamp,
    role,
    ...(texts.length > 0 ? { text: texts.join("\n") } : {}),
    ...(tools.length > 0 ? { toolCalls: tools } : {}),
    ...(outcomes.length > 0 ? { toolOutcomes: outcomes } : {}),
    ...marks,
  };
  return turn;
}

/** The turn of one line, or null for a line that is none; `index` names a turn without an id. */
function turnOfLine(line: string, index: number): SessionTurn | null {
  const trimmed = line.trim();
  if (trimmed === "") return null;
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return null; // malformed line: skipped silently; doctor / report can flag.
  }
  return turnFromLine(obj, index);
}

export const claudeAdapter: SessionAdapter = {
  id: "claude",
  detect(firstLine: string): boolean {
    let obj: unknown;
    try {
      obj = JSON.parse(firstLine);
    } catch {
      return false;
    }
    if (obj === null || typeof obj !== "object") return false;
    const o = obj as Record<string, unknown>;
    if (o["type"] === "queue-operation") return true;
    const hasClaudeShape = "parentUuid" in o && "sessionId" in o && "entrypoint" in o;
    return hasClaudeShape;
  },
  async *iterate(path: string): AsyncIterable<SessionTurn> {
    let i = 0;
    for await (const line of readLines(path)) {
      i++;
      const turn = turnOfLine(line, i);
      if (turn) yield turn;
    }
  },
  readOn(path: string, place: TranscriptPlace | null): TranscriptRead {
    const read = readLinesOn(path, place);
    if (read.state !== "read") return read;
    const { lines, ...rest } = read;
    const turns: PlacedTurn[] = [];
    for (const { offset, text } of lines) {
      const turn = turnOfLine(text, offset);
      if (turn !== null) turns.push({ offset, turn });
    }
    return { ...rest, turns };
  },
  readTurnAt(path: string, offset: number): SessionTurn | null {
    const line = readLineAt(path, offset);
    return line === null ? null : turnOfLine(line, offset);
  },
};
