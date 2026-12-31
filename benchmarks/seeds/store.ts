/**
 * The builder of synthetic stores: a year of a small brain, filled with a
 * history of the asked size. The shapes and the shares of the records
 * follow a store in daily use; the words are made up.
 */
import type { StoreSize } from "../lib/parts.ts";
import { PROJECT } from "../lib/place.ts";
import { RecordWriter, SEED_AGENT } from "./records.ts";
import {
  COMMIT_RULE,
  FILLER_RULES,
  FOREIGN_RULE,
  PERSON_RULES,
  UNKNOWN_PROJECT_RULE,
  writeRules,
} from "./rules.ts";

/** How many bytes of records each size holds. */
export const STORE_BYTES: Readonly<Record<StoreSize, number>> = {
  small: 4_000_000,
  medium: 16_000_000,
  large: 109_000_000,
};

/**
 * The note of the current task. The store holds it as builds before the
 * notes of projects read it; a seed that gives a start text writes it with
 * the tool of the build as well, so that each arm delivers it.
 */
export const PINNED_NOTE =
  "The trial balance of June is open. Next: the control totals of the export.";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** How far back the history reaches. */
const SPAN = 200 * DAY;
const LIFECYCLE = ["UserPromptSubmit", "Stop", "SessionStart", "SessionEnd", "SubagentStop"];
/** One milestone among so many events of a session. */
const NOTE_EVERY = 14;
/** One evidence record after so many log events. */
const EVIDENCE_EVERY = 25;

export interface StoreOptions {
  readonly seed: number;
  /** The end of the history, in milliseconds. */
  readonly now: number;
  readonly bytes: number;
}

const stamp = (at: number): string => `${new Date(at).toISOString().slice(0, 19)}Z`;
const hex = (writer: RecordWriter): string =>
  Math.floor(writer.random() * 2 ** 32)
    .toString(16)
    .padStart(8, "0");

function writeWork(writer: RecordWriter, now: number): void {
  writer.append("private/events", now - 2 * DAY, "pinned-set", {
    authority: "human",
    content: PINNED_NOTE,
    vault_id: null,
  });
  const topics = ["Rounding of amounts", "Export of the daily report", "Move of the users"];
  topics.forEach((title, index) => {
    const at = now - 9 * DAY + index * HOUR;
    const scope = `project:${PROJECT}`;
    const body = { title, scope, authority: "agent", vault_id: null };
    writer.append("shared/topics", at, "topic-create", body, { scope, topic: writer.id(at) });
  });
  const cards = ["Check the control totals", "Describe the export", "Remove the old report"];
  cards.forEach((title, index) => {
    const at = now - 5 * DAY + index * HOUR;
    writer.append("private/board", at, "card-create", {
      card: writer.id(at),
      title,
      column: "todo",
      origin: "next-step",
      source: "session:none",
      evidence: [
        {
          quote: title.toLowerCase(),
          session: null,
          turn: null,
          role: "assistant",
          span: null,
          lineage_root: "unknown",
          checked: false,
          generated: false,
        },
      ],
      debtor: "user",
      project: PROJECT,
      project_via: "repository",
      retry: `capture-seed-${index}/create`,
      authority: "agent",
      vault_id: null,
    });
  });
}

function writeBoard(writer: RecordWriter, now: number): void {
  const at = now - DAY;
  const project = writer.id(at);
  writer.append("shared/pulse", at, "pulse-project", {
    key: PROJECT,
    id: project,
    name: PROJECT,
    origin: "repository",
    letters: "hr",
    authority: "agent",
    vault_id: null,
  });
  const items = [
    ["question", "Half up or half even for exported amounts?", "Asks for the rounding mode"],
    ["notice", "The export of May is accepted", "The export of May is accepted"],
    ["notice", "The trial balance of June failed", "The trial balance of June failed"],
  ] as const;
  items.forEach(([kind, summary, text], index) => {
    writer.append("shared/pulse", at + (index + 1) * 1000, "pulse-raise", {
      item: writer.id(at + index),
      project_id: project,
      claim: { n: index + 1 },
      kind,
      summary,
      details: null,
      waiting: kind === "notice" ? null : "blocked",
      meanwhile: null,
      deadline: null,
      key: null,
      session: null,
      text,
      spoken_text: text,
      authority: "agent",
      vault_id: null,
    });
  });
}

const SPEND_RECORDS = 60;

/** Calls of a decision model over the last two days, the newest an hour old. */
function writeSpend(writer: RecordWriter, now: number): void {
  for (let index = 0; index < SPEND_RECORDS; index += 1) {
    const at = now - HOUR - (SPEND_RECORDS - index) * (HOUR / 2);
    writer.append("shared/ledgers/continuity", at, "ledger-row", {
      row: {
        schema: "o2b.continuity.v1",
        id: `ctn_${stamp(at).replaceAll(/\D/g, "")}_${hex(writer)}${hex(writer)}`,
        originChannel: "unset",
        kind: "decision_model_call",
        createdAt: new Date(at).toISOString(),
        sourceRefs: [],
        payload: {
          use: "rerank",
          mode: "on",
          provider: "synthetic",
          model: "synthetic-1",
          calibrated: false,
          question_count: 1,
          candidate_count: 2,
          input_tokens: 1000,
          output_tokens: 10,
          cost_usd: 0.00101,
          cost_source: "estimated",
          latency_ms: 40,
          outcome: "ok",
        },
        private: false,
        redacted: false,
      },
      vault_id: null,
    });
  }
}

function logBody(writer: RecordWriter, index: number, at: number): Record<string, unknown> {
  if (index % NOTE_EVERY === 0) {
    return {
      timestamp: stamp(at),
      event_type: "note",
      body: {
        text: `Milestone ${index}: ${"the ledger work went on as planned. ".repeat(8).trimEnd()}`,
        agent: SEED_AGENT,
        origin_channel: "mcp",
      },
      vault_id: null,
    };
  }
  const session = `${hex(writer)}-0000-4000-8000-${hex(writer)}0000`;
  return {
    timestamp: stamp(at),
    event_type: "session-lifecycle",
    body: {
      agent: SEED_AGENT,
      event: LIFECYCLE[index % LIFECYCLE.length],
      session_id: session,
      event_id: hex(writer).repeat(4),
      signals_created: "0",
      signals_deduped: "0",
      tool_replays: "0",
      malformed: "0",
      suppressed_messages: "0",
      facts_extracted: "0",
      facts_deduped: "0",
      origin_channel: "unset",
      transcript_path: `/home/dev/.sessions/projects/${PROJECT}/${session}.jsonl`,
    },
    vault_id: null,
  };
}

/** The history, spread evenly from the start of the span to an hour before its end. */
function writeHistory(writer: RecordWriter, now: number, upTo: number): void {
  const start = now - SPAN;
  const before = writer.written;
  const one = (index: number, at: number): void => {
    writer.append("shared/log", at, "log-event", logBody(writer, index, at));
    if (index % EVIDENCE_EVERY !== 0) return;
    const { topic } = FILLER_RULES[(index / EVIDENCE_EVERY) % FILLER_RULES.length]!;
    writer.append("shared/events", at, "preference-evidence", {
      preference: `pref-${topic}`,
      result: index % 9 === 0 ? "violated" : "applied",
      artifact: `[[src/harbor/part_${index % 300}.py]]`,
      at: stamp(at),
      vault_id: null,
    });
  };
  // One round of the pattern gives the size of a record, and so how many fit.
  const round = NOTE_EVERY * EVIDENCE_EVERY;
  for (let index = 0; index < round; index += 1) one(index, start + index * 1000);
  const rest = Math.floor(((upTo - before) * round) / (writer.written - before)) - round;
  const from = start + round * 1000;
  const step = (now - HOUR - from) / Math.max(1, rest);
  for (let index = 0; index < rest; index += 1) one(round + index, Math.floor(from + index * step));
}

/** Fills the folder `store`, which must not exist. */
export function buildStore(store: string, options: StoreOptions): void {
  const { seed, now, bytes } = options;
  const writer = new RecordWriter(store, seed, now - SPAN);
  try {
    writeRules(writer, FILLER_RULES, now, 190);
    writeRules(writer, [COMMIT_RULE, FOREIGN_RULE, UNKNOWN_PROJECT_RULE, ...PERSON_RULES], now);
    writeWork(writer, now);
    writeBoard(writer, now);
    writeSpend(writer, now);
    writeHistory(writer, now, bytes);
  } finally {
    writer.close();
  }
}
