/**
 * Test helper for the Inbox intake (task-board WP8; shared by the dream's
 * intake tests of WP14): session transcripts in two host formats written
 * into a test's temp directory, read back through the session adapters,
 * and intake items built from their turns. Nothing here keeps state
 * between tests.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { BOARD_HOST } from "../../../../src/core/install/board-host.ts";
import { dirname, join } from "node:path";

import type { IntakeItem, IntakeQuote, IntakeSource } from "../../../../src/core/board/intake.ts";
import { readSessionTurns } from "../../../../src/core/board/provenance.ts";

/** The module that reads a session's turns, for a test that holds a read back. */
export * as provenance from "../../../../src/core/board/provenance.ts";

/** One turn of a fixture transcript: what a person, the agent or a tool said. */
export interface FixtureTurn {
  readonly role: "user" | "assistant" | "tool";
  readonly text: string;
  /**
   * A user line the host or a model wrote (Claude only): `meta` is a line
   * marked `isMeta` (a command's expansion, a skill's body), `summary` one
   * marked `isCompactSummary` (a compaction's summary), `notification` one
   * whose `origin.kind` is a background task's.
   */
  readonly inserted?: "meta" | "summary" | "notification";
  /**
   * A line of a sub-agent's transcript (Claude only): `isSidechain: true`
   * and the sub-agent's `agentId`, as Claude Code writes them in
   * `<session>/subagents/agent-<id>.jsonl`; either mark alone when only one
   * is given.
   */
  readonly delegated?: { readonly sidechain?: boolean; readonly agentId?: string };
}

/** How the host marks each kind of line it wrote itself. */
const INSERTED_MARKS: Readonly<
  Record<NonNullable<FixtureTurn["inserted"]>, Readonly<Record<string, unknown>>>
> = {
  meta: { isMeta: true },
  summary: { isCompactSummary: true },
  notification: { origin: { kind: "task-notification" } },
};

const STAMP = "2026-11-02T12:00:00.000Z";

/** A Claude Code transcript of `turns` at `path`; a tool turn is a tool result in a user line. */
export function writeClaudeTranscript(
  path: string,
  session: string,
  turns: ReadonlyArray<FixtureTurn>,
): string {
  const lines = turns.map((turn, i) => {
    const base = {
      parentUuid: i === 0 ? null : `u-${i - 1}`,
      sessionId: session,
      entrypoint: "cli",
      uuid: `u-${i}`,
      timestamp: STAMP,
      ...(turn.delegated?.sidechain !== undefined ? { isSidechain: turn.delegated.sidechain } : {}),
      ...(turn.delegated?.agentId !== undefined ? { agentId: turn.delegated.agentId } : {}),
    };
    if (turn.role === "user") {
      const mark = turn.inserted === undefined ? {} : INSERTED_MARKS[turn.inserted];
      return { ...base, ...mark, type: "user", message: { role: "user", content: turn.text } };
    }
    if (turn.role === "assistant") {
      return {
        ...base,
        type: "assistant",
        message: { role: "assistant", content: [{ type: "text", text: turn.text }] },
      };
    }
    return {
      ...base,
      type: "user",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: `t-${i}`, content: turn.text }],
      },
    };
  });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join("\n") + "\n", "utf8");
  return path;
}

/** A Hermes Agent transcript of `turns` at `path`; a tool turn is a `tool` row. */
export function writeHermesTranscript(path: string, turns: ReadonlyArray<FixtureTurn>): string {
  const lines = [
    { role: "session_meta", tools: [] },
    ...turns.map((turn) => ({ role: turn.role, content: turn.text, timestamp: STAMP })),
  ];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join("\n") + "\n", "utf8");
  return path;
}

/** The hosts whose transcript formats carry no mark of a sub-agent's turns. */
export type UnmarkedHost = "codex" | "opencode" | "hermes" | "grok";

/**
 * A transcript of one user turn saying `text`, in the format `host` writes
 * (the shapes of `tests/fixtures/sessions/<host>-minimal.jsonl`): a Codex
 * rollout, an opencode spool of this repository's plugin, a Hermes Agent
 * transcript, or a Grok `updates.jsonl` of ACP session updates.
 */
export function writeHostTranscript(
  host: UnmarkedHost,
  path: string,
  session: string,
  text: string,
): string {
  if (host === "hermes") return writeHermesTranscript(path, [{ role: "user", text }]);
  const lines =
    host === "codex"
      ? [
          {
            timestamp: STAMP,
            type: "session_meta",
            payload: {
              id: session,
              timestamp: STAMP,
              cwd: "/tmp",
              originator: "codex_exec",
              source: "exec",
            },
          },
          {
            timestamp: STAMP,
            type: "response_item",
            payload: { type: "message", role: "user", content: [{ type: "input_text", text }] },
          },
        ]
      : host === "opencode"
        ? [
            {
              type: "session_meta",
              originator: "open-second-brain-opencode-plugin",
              format: 1,
              session_id: session,
              directory: "/tmp/project",
            },
            { type: "turn", turnId: "msg-user-1", timestamp: STAMP, role: "user", text },
          ]
        : [
            {
              timestamp: 1781213003,
              method: "session/update",
              params: {
                sessionId: session,
                update: { sessionUpdate: "user_message_chunk", content: { type: "text", text } },
              },
            },
          ];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join("\n") + "\n", "utf8");
  return path;
}

/**
 * The intake source of the transcript at `path`, its turns read through the
 * session adapters, with the name of the adapter that read them.
 */
export async function sessionSource(
  path: string,
  session: string,
  lineageRoot: string | null,
): Promise<IntakeSource> {
  const read = await readSessionTurns(path, BOARD_HOST.sessions);
  if (read === null) throw new Error(`no session adapter reads ${path}`);
  return { kind: "session", session, path, turns: read.turns, adapter: read.adapter, lineageRoot };
}

/** A quote of turn `turn` with the role it claims, and the stance the answering agent gave it. */
export function quote(
  text: string,
  turn: number | null,
  role: IntakeQuote["role"],
  stance?: IntakeQuote["stance"],
): IntakeQuote {
  return { quote: text, turn, role, ...(stance !== undefined ? { stance } : {}) };
}

/** An item titled `title`, owed by the user, backed by `quotes`. */
export function item(
  title: string,
  quotes: ReadonlyArray<IntakeQuote>,
  over: Partial<IntakeItem> = {},
): IntakeItem {
  return { title, debtor: "user", quotes, ...over };
}

/** A transcript file under `dir`. */
export function transcriptPath(dir: string, name: string): string {
  return join(dir, "transcripts", `${name}.jsonl`);
}
