/** The calls, requests and summaries of a finished session, from the transcripts the host kept. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { MAIN, type CallFact, type TurnFact } from "../facts.ts";

type Block = Readonly<Record<string, unknown>>;

interface Line {
  readonly type?: string;
  readonly timestamp?: string;
  readonly isSidechain?: boolean;
  readonly agentId?: string;
  readonly isCompactSummary?: boolean;
  readonly message?: {
    readonly id?: string;
    readonly model?: string;
    readonly usage?: unknown;
    readonly content?: unknown;
  };
}

export interface Transcripts {
  readonly calls: readonly CallFact[];
  /** Compactions of the main session. */
  readonly summaries: readonly string[];
  /** When the ends of background tasks were told to the main session. */
  readonly notices: readonly number[];
  readonly requests: number;
  readonly models: readonly string[];
}

/** The text of a message or of a tool result. */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as Block[])
    .map((block) => (typeof block["text"] === "string" ? block["text"] : ""))
    .join("\n");
}

function transcriptLines(folder: string): Line[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true })
    .map(String)
    .filter((name) => /^[^\\/]+[\\/][^\\/]+(?:\.jsonl|[\\/]subagents[\\/].*\.jsonl)$/.test(name))
    .toSorted()
    .flatMap((name) => readFileSync(join(folder, name), "utf8").split("\n"))
    .flatMap((line) => {
      if (!line.startsWith("{")) return [];
      try {
        return [JSON.parse(line) as Line];
      } catch {
        // The last line of a transcript whose session was killed.
        return [];
      }
    });
}

const NOTICE = "<task-notification>";

/**
 * Turns whose start is the one the host noted. An event of the stream is
 * timed when it is read, which is later while the reader is busy with
 * another session; a record of the turn would then seem to precede it.
 */
export function startAsTold(turns: readonly TurnFact[], notices: readonly number[]): TurnFact[] {
  return turns.map((turn, index) => {
    if (turn.trigger !== "notification") return turn;
    const before = turns[index - 1]?.start ?? 0;
    const told = notices.findLast((at) => at <= turn.start && at > before);
    return told === undefined ? turn : { ...turn, start: told };
  });
}

type OpenCall = { -readonly [K in keyof CallFact]: CallFact[K] };

/** Reads every transcript below the `projects` folder of a session's configuration. */
export function readTranscripts(folder: string): Transcripts {
  const calls = new Map<string, OpenCall>();
  const requests = new Map<string, string>();
  const summaries: string[] = [];
  const notices: number[] = [];
  for (const line of transcriptLines(folder)) {
    const { message } = line;
    const by = line.agentId ?? (line.isSidechain === true ? "a subagent" : MAIN);
    if (line.type === "assistant" && message?.id !== undefined && message.usage !== undefined) {
      if (message.model !== "<synthetic>") requests.set(message.id, message.model ?? "");
    }
    if (line.isCompactSummary === true && by === MAIN) summaries.push(textOf(message?.content));
    if (line.type === "user" && by === MAIN && textOf(message?.content).startsWith(NOTICE)) {
      notices.push(Date.parse(line.timestamp ?? "") || 0);
    }
    for (const block of Array.isArray(message?.content) ? (message.content as Block[]) : []) {
      const id = String(block["id"] ?? block["tool_use_id"] ?? "");
      // A transcript can hold one call twice.
      if (block["type"] === "tool_use" && !calls.has(id)) {
        calls.set(id, {
          name: String(block["name"]),
          input: (block["input"] ?? {}) as CallFact["input"],
          by,
          at: Date.parse(line.timestamp ?? "") || 0,
          result: "",
          error: false,
        });
      }
      const call = calls.get(id);
      if (block["type"] === "tool_result" && call !== undefined) {
        call.result = textOf(block["content"]);
        call.error = block["is_error"] === true;
      }
    }
  }
  return {
    calls: [...calls.values()].toSorted((a, b) => a.at - b.at),
    summaries,
    notices,
    requests: requests.size,
    models: [...new Set(requests.values())].toSorted(),
  };
}
