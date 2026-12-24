/**
 * The server of a dream session (change `dream-launched-agent`, design
 * D3): the exact profile `dream-executor`, three tools and nothing else.
 *
 *  - `dream_work_take {}`: one ready item the run may take, with its
 *    bounded evidence and its answer shape, or none with the reason.
 *  - `dream_work_answer { id, generation, value | text, model,
 *    confidence? }`: the queue's answer rules; the agent recorded is the
 *    run's, the model is the session's statement.
 *  - `dream_work_finish {}`: every lease the run still holds is released.
 *
 * No capability tool, no resource, no prompt: a list is empty, a read is
 * refused, and initialize gives the fixed task as its instructions.
 *
 * The profile is not a value of the `tool_profile` setting and not an
 * install profile: it is reachable only as `o2b mcp --tool-profile
 * dream-executor`, and the server refuses to start without a live run
 * (the run id and token in its environment, `run-record.ts`). Every call
 * checks the run again; a refused call writes nothing. A call under a
 * live run appends one line to the run's call log.
 *
 * **The size of an answer.** The hosts a session runs in cut or put away a
 * tool answer that is too long, and a session has no tool to open a file
 * with. So a take's answer never passes {@link TAKE_ANSWER_MAX_BYTES}: a
 * batch ends before the item that does not fit, which is not leased, and an
 * item that is larger alone is handed out in parts by consecutive takes.
 * The tools also declare {@link MAX_RESULT_META} for the host that knows
 * it; nothing relies on that.
 */

import { machinePlace } from "../core/config.ts";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { withBackgroundLockWait } from "../core/store/local-lock.ts";
import type {
  AnswerInput,
  DreamExecutorGroup,
  DreamQueue,
  DreamRunLease,
  DreamRunRecord,
  DreamWorkContext,
  DreamWorkItem,
  DreamWorkReads,
  TakenItem,
} from "../core/dream/index.ts";
import {
  DREAM_EXECUTOR_SERVER_NAME,
  DREAM_EXECUTOR_TOOLS,
  DREAM_RUN_ENV,
  DREAM_TOKEN_ENV,
  DREAM_WORK_ANSWER,
  DREAM_WORK_FINISH,
  DREAM_WORK_TAKE,
  MissingOperationError,
  requirePolicyOperations,
} from "../core/paths/index.ts";
import type { StoreHandle } from "../core/store/store-handle.ts";
import { BOARD_HOST } from "../core/install/board-host.ts";
import { PROTOCOL_VERSION, SERVER_VERSION } from "./protocol.ts";

export const DREAM_EXECUTOR_PROFILE = "dream-executor";

/**
 * The most bytes of one take's answer, counted as the text of a JSON string
 * (quotes, line breaks and backslashes with their escapes), so that no way a
 * host counts gives more: Claude Code puts a text answer above 50,000
 * characters into a file, Gemini CLI cuts one above 40,000 characters, and
 * Codex keeps about 10,000 tokens of one, at four bytes each.
 */
export const TAKE_ANSWER_MAX_BYTES = 38_000;

/**
 * The most parts the text of one item fills. Beyond it the longest texts of
 * the item are shortened at a marked place: an item no session could read
 * whole would end every session it is handed to.
 */
export const TAKE_PARTS_MAX = 8;

/** An item that still needs more parts than {@link TAKE_PARTS_MAX} after its longest texts were shortened. */
export class TakePartsExceededError extends Error {
  readonly parts: number;
  constructor(parts: number) {
    super(
      `the item needs ${parts} parts, more than the ${TAKE_PARTS_MAX} parts of one handed-out item`,
    );
    this.name = "TakePartsExceededError";
    this.parts = parts;
  }
}

/** What Claude Code reads as the size up to which it leaves a tool's text answer in the conversation. */
const MAX_RESULT_META = { _meta: { "anthropic/maxResultSizeChars": 200_000 } } as const;

const TOOLS = [
  {
    name: DREAM_WORK_TAKE,
    ...MAX_RESULT_META,
    description: "Take the next ready work item, or learn that none is left.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: DREAM_WORK_ANSWER,
    ...MAX_RESULT_META,
    description: "Answer a taken item in its answer shape: `value` or `text`, with your model.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        generation: { type: "integer" },
        value: { description: "The answer value of a closed question." },
        text: { type: "string", description: "The answer text of a text item." },
        model: { type: "string", description: "The model that wrote the answer." },
        confidence: { type: "number", minimum: 0, maximum: 1 },
      },
      required: ["id", "generation", "model"],
      additionalProperties: false,
    },
  },
  {
    name: DREAM_WORK_FINISH,
    ...MAX_RESULT_META,
    description: "Release whatever this session still holds and end the work.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
] as const;

/**
 * The tools of a run with `batch` items per take: the one-item tools as
 * they are for 1, else a take that hands out up to `batch` items and an
 * answer that carries a list.
 */
function toolsFor(batch: number): ReadonlyArray<(typeof TOOLS)[number] | Record<string, unknown>> {
  if (batch <= 1) return TOOLS;
  return [
    {
      name: DREAM_WORK_TAKE,
      ...MAX_RESULT_META,
      description: `Take up to ${batch} ready work items at once, or learn that none is left.`,
      inputSchema: {
        type: "object",
        properties: {
          max: {
            type: "integer",
            minimum: 1,
            maximum: batch,
            description: `Take at most this many (default ${batch}).`,
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: DREAM_WORK_ANSWER,
      ...MAX_RESULT_META,
      description:
        "Answer taken items, each in its answer shape (`value` or `text`), in one call, with your model.",
      inputSchema: {
        type: "object",
        properties: {
          answers: {
            type: "array",
            minItems: 1,
            maxItems: batch,
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                generation: { type: "integer" },
                value: { description: "The answer value of a closed question." },
                text: { type: "string", description: "The answer text of a text item." },
                confidence: { type: "number", minimum: 0, maximum: 1 },
              },
              required: ["id", "generation"],
              additionalProperties: false,
            },
          },
          model: { type: "string", description: "The model that wrote the answers." },
        },
        required: ["answers", "model"],
        additionalProperties: false,
      },
    },
    TOOLS[2],
  ];
}

/**
 * What an item asks: its own prompt, else the question registered with its
 * operation (its ask, design D8 "The executor contract").
 */
function questionOf(
  dream: DreamExecutorGroup,
  item: { operation: string; payload: Readonly<Record<string, unknown>> },
): string {
  const prompt = item.payload["prompt"];
  if (typeof prompt === "string" && prompt !== "") return prompt;
  return dream.dreamWorkAsk(item.operation)?.question ?? "Answer the item in its answer shape.";
}

/** The answer shape of an item: the one its operation's ask registers, else its own schema. */
function answerShape(
  dream: DreamExecutorGroup,
  operation: string,
  schema: Readonly<Record<string, unknown>>,
): unknown {
  const ask = dream.dreamWorkAsk(operation);
  if (ask === null) {
    return { ...schema, answer_with: schema["type"] === "text" ? "text" : "value" };
  }
  if (ask.answer === "choice") {
    return {
      ...schema,
      answer_with: "value",
      value: "one of the options, as a string",
      confidence: "the probability of the chosen option, 0 to 1",
    };
  }
  return { ...schema, answer_with: "value", value: "p, the probability of yes, 0 to 1" };
}

// ----- The size of a take ----------------------------------------------------

/** The bytes of `value` in an answer: its JSON, as the text of a JSON string. */
export function answerBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(JSON.stringify(value) ?? "null"), "utf8") - 2;
}

/** What an answer holds around its items: braces, the field name, commas. */
const TAKE_FRAME_BYTES = 200;
/** Whether items of `size` bytes are more than one answer holds. */
const isLarge = (size: number): boolean => size > TAKE_ANSWER_MAX_BYTES - TAKE_FRAME_BYTES;

/** The room of one take's answer, and how many items it took so far. */
interface SizedRoom {
  readonly of: (
    item: DreamWorkItem,
    payload: Readonly<Record<string, unknown>>,
  ) => "take" | "later" | "stop";
  readonly taken: () => number;
}
/** What a part holds beside its piece of the item: the item's id, the counts and the note. */
const PART_FRAME_BYTES = 1_000;
/** What the mark of a cut entry takes. */
const CUT_MARK_BYTES = 50;
/** A field no longer than this is repeated in every piece of a listed entry, so each names its entry. */
const REPEATED_FIELD_BYTES = 200;
/** The least room worth cutting an entry for: with less left, the entry begins the next piece. */
const PIECE_LEAST_BYTES = 2_000;

/** `text` in slices of at most `room` bytes (the first of `first`), none ending inside a character of two units. */
function textPieces(text: string, room: number, first: number): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length;) {
    const most = out.length === 0 ? first : room;
    let low = 1;
    let high = Math.max(1, Math.min(most, text.length - at));
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (answerBytes(text.slice(at, at + middle)) <= most) low = middle;
      else high = middle - 1;
    }
    const last = text.charCodeAt(at + low - 1);
    if (at + low < text.length && last >= 0xd800 && last <= 0xdbff) low += low > 1 ? -1 : 1;
    out.push(text.slice(at, at + low));
    at += low;
  }
  return out;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Fill groups of at most `room` bytes with `entries` in their order: whole
 * where one fits a group, else in pieces ({@link valuePieces}). `base` is
 * what an empty group takes, `begun` what the first one holds already.
 */
function fillGroups<K>(
  entries: Iterable<readonly [K, unknown]>,
  room: number,
  base: number,
  begun: number,
  cost: (key: K) => number,
  listed: boolean,
): Array<Array<readonly [K, unknown]>> {
  const groups: Array<Array<readonly [K, unknown]>> = [[]];
  let used = base + begun;
  const next = (): void => {
    groups.push([]);
    used = base;
  };
  for (const [key, value] of entries) {
    const frame = cost(key);
    const size = frame + answerBytes(value);
    if (used + size > room) {
      const whole = base + size <= room;
      if (whole || (used > base && room - used - frame < PIECE_LEAST_BYTES)) next();
      if (!whole) {
        for (const [at, piece] of valuePieces(value, room - frame, used, listed).entries()) {
          if (at > 0) next();
          groups.at(-1)!.push([key, piece]);
          used += frame + answerBytes(piece);
        }
        continue;
      }
    }
    groups.at(-1)!.push([key, value]);
    used += size;
  }
  return groups;
}

/**
 * `value` in pieces of the same shape, each of at most `room` bytes and the
 * first with `begun` of them taken already, that hold together everything
 * it holds, in its order: a list by its entries, an object by its fields, a
 * text by slices. The pieces of one entry of a list (`listed`) repeat its
 * short fields and say with `cut` which piece they are.
 */
function valuePieces(value: unknown, room: number, begun: number, listed: boolean): unknown[] {
  if (typeof value === "string") return textPieces(value, room - 4, room - begun - 4);
  if (Array.isArray(value)) {
    const groups = fillGroups([...value.entries()], room, 2, begun, () => 1, true);
    return groups.map((group) => group.map(([, entry]) => entry));
  }
  if (!isRecord(value)) return [value];
  const fields = Object.entries(value);
  const short = listed ? fields.filter(([, v]) => answerBytes(v) <= REPEATED_FIELD_BYTES) : [];
  const size = answerBytes(Object.fromEntries(short));
  const repeated = short.length > 0 && size <= PIECE_LEAST_BYTES / 2 ? short : [];
  const again = new Set(repeated.map(([key]) => key));
  const groups = fillGroups(
    fields.filter(([key]) => !again.has(key)),
    room,
    // Beside the repeated fields, the mark of the piece.
    repeated.length > 0 ? size + CUT_MARK_BYTES : 2,
    begun,
    (key) => answerBytes(key) + 2,
    false,
  );
  return groups.map((group, at) => ({
    ...Object.fromEntries([...repeated, ...group]),
    ...(listed ? { cut: `piece ${at + 1} of ${groups.length}` } : {}),
  }));
}

/** The least a text outside a list is shortened to: what an item asks stays whole. */
const TEXT_LEAST_CHARS = 1_000;
/** The least a text of a list is shortened to: a long list of records shows the ends of each. */
const LISTED_TEXT_LEAST_CHARS = 50;

/**
 * `value` with every text longer than `keep` cut to its beginning and its
 * end, the place marked; one outside a list (`listed`) keeps at least
 * {@link TEXT_LEAST_CHARS}. A text the mark would make longer stays whole.
 */
function shortened(value: unknown, keep: number, listed = false): unknown {
  if (typeof value === "string") {
    const most = listed ? keep : Math.max(keep, TEXT_LEAST_CHARS);
    if (value.length <= most) return value;
    const half = Math.floor(most / 2);
    // Neither end keeps half of a character of two units.
    const head = value.slice(0, half).replace(/[\ud800-\udbff]$/, "");
    const tail = value.slice(value.length - half).replace(/^[\udc00-\udfff]/, "");
    const cut =
      `${head}\n[${value.length - head.length - tail.length} characters are left out here: ` +
      `the text is too long for one session]\n${tail}`;
    return cut.length < value.length ? cut : value;
  }
  if (Array.isArray(value)) return value.map((entry) => shortened(entry, keep, true));
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shortened(v, keep, listed)]));
}

/**
 * What a session is handed for an item larger than one answer: its parts in
 * order, each with the item's id and generation, which part it is and what
 * to do next. The first names the operation.
 */
export function takeParts(
  entry: Readonly<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const { id, generation, operation, ...rest } = entry;
  const payload = rest["payload"];
  // A prompt that is the question already is handed once.
  const body =
    isRecord(payload) && payload["prompt"] === rest["question"]
      ? { ...rest, question: "The `prompt` of the payload is the question." }
      : rest;
  const room = TAKE_ANSWER_MAX_BYTES - TAKE_FRAME_BYTES - PART_FRAME_BYTES;
  const cut = (value: unknown) =>
    valuePieces(value, room, 0, false) as Array<Record<string, unknown>>;
  let pieces = cut(body);
  // Halved until the item fits its parts; one that is long by the number of its entries still may not.
  for (
    let keep = room * TAKE_PARTS_MAX;
    pieces.length > TAKE_PARTS_MAX && keep > LISTED_TEXT_LEAST_CHARS;
  ) {
    pieces = cut(shortened(body, keep));
    keep = Math.floor(keep / 2);
  }
  if (pieces.length > TAKE_PARTS_MAX) throw new TakePartsExceededError(pieces.length);
  return pieces.map((piece, at) => ({
    id,
    generation,
    ...(at === 0 ? { operation } : {}),
    part: at + 1,
    parts: pieces.length,
    note:
      at + 1 < pieces.length
        ? `This item is too long for one answer. Call ${DREAM_WORK_TAKE} for its next part, and ` +
          "answer it once, after its last part. A text that is cut goes on in the next part."
        : "This is the last part of the item: answer it now, once, from all its parts.",
    ...piece,
  }));
}

export interface DreamExecutorOptions {
  /** The operations of the dream module the server serves with, loaded before it opens. */
  readonly dream: DreamExecutorGroup;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The machine config the store is resolved from. */
  readonly configPath?: string;
  /** The vault the run's brain is served from (null: none). */
  readonly vault: string | null;
  /** The prose reader an item of rule pages is reread with. */
  readonly preferencePageProse: NonNullable<DreamWorkContext["preferencePageProse"]>;
  /** What an item of the board is reread, served and applied with. */
  readonly boardTopics: NonNullable<DreamWorkContext["boardTopics"]>;
  readonly now?: () => number;
}

export type DreamExecutorOpen =
  | { readonly ok: true; readonly server: DreamExecutorServer }
  | { readonly ok: false; readonly reason: string };

/** Open the server of the run named in `options.env`, or say why it may not start. */
export function openDreamExecutor(options: DreamExecutorOptions): DreamExecutorOpen {
  requirePolicyOperations(options, ["preferencePageProse"], "openDreamExecutor");
  requirePolicyOperations(options.boardTopics, ["foldTopics", "readTopicsOf"], "openDreamExecutor");
  const run = options.env[DREAM_RUN_ENV];
  const token = options.env[DREAM_TOKEN_ENV];
  if (run === undefined || run === "" || token === undefined || token === "") {
    return {
      ok: false,
      reason: "no dream run: this profile starts only for a run the worker made",
    };
  }
  const opened = options.dream.openDreamOwnerStore(options.vault, machinePlace(options.configPath));
  if (opened.store === null) return { ok: false, reason: `no brain store (${opened.reason})` };
  const server = new DreamExecutorServer(opened.store, run, token, options);
  const check = server.check();
  if (!check.ok) return { ok: false, reason: check.reason };
  return { ok: true, server };
}

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

/**
 * The run's item and time budget, as its fair share per kind reads them
 * (`fair-share.ts`): the session's item budget, and its time from the run
 * record's creation to its expiry.
 */
function runShare(record: DreamRunRecord): { readonly items: number; readonly timeMs: number } {
  const timeMs = Date.parse(record.expires_at) - Date.parse(record.created_at);
  return {
    items: record.item_budget,
    timeMs: Number.isFinite(timeMs) && timeMs > 0 ? timeMs : 0,
  };
}

function result(value: unknown, isError = false): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    ...(isError ? { isError: true } : {}),
  };
}

interface PartsUnderway {
  readonly id: string;
  readonly lease_token: string;
  readonly left: Array<Record<string, unknown>>;
}

export class DreamExecutorServer {
  readonly #store: StoreHandle;
  readonly #run: string;
  readonly #token: string;
  readonly #options: DreamExecutorOptions;
  readonly #dream: DreamExecutorGroup;
  /**
   * The reads the server keeps for the life of the session: every take
   * and answer rechecks its item's input, and through these only what was
   * written since the previous call is read.
   */
  readonly #reads: DreamWorkReads;
  /** What the serve of the take being handled built, by item id (`handleAsync`, `serve.ts`). */
  #served: ReadonlyMap<string, Readonly<Record<string, unknown>>> | null = null;
  /** The parts of the item being handed out that no take answered yet. */
  #parts: PartsUnderway | null = null;
  /**
   * The parts state to commit once the take handing out a part has its
   * call log and run record written; `undefined` when no part was handed.
   */
  #pendingParts: PartsUnderway | null | undefined = undefined;
  /**
   * Items larger than one answer that were handed out before and came back
   * unanswered, met in this session: they give way to everything else that
   * is ready, so one that ends every session it is handed to holds up no
   * other, until the turn one of them has in each session ({@link #turnDue}).
   */
  readonly #later = new Set<string>();
  /** Such an item whose turn it is in the take being handled, or `null`. */
  #turn: string | null = null;
  /** Whether the session's turn for such an item is past: one was handed out, or none waits. */
  #turned = false;
  /** Whether the take being handled leaves one item of the budget to such an item. */
  #reserved = false;
  /** Such items that could not be leased when their turn came (closed since, or not readable now). */
  readonly #missed = new Set<string>();
  /** Whether the take being handled handed out nothing and may do so after another walk. */
  #again = false;
  /** What the walk of the take being handled chose outside a turn. */
  readonly #walked = new Set<string>();
  /** What earlier walks of the same take chose and the queue's recheck then refused. */
  readonly #refused = new Set<string>();

  constructor(store: StoreHandle, run: string, token: string, options: DreamExecutorOptions) {
    this.#store = store;
    this.#run = run;
    this.#token = token;
    this.#options = options;
    this.#dream = options.dream;
    this.#reads = options.dream.dreamWorkReads();
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  #ownerRevision(): string | null {
    const owner = this.#dream.readDreamOwner(this.#store).owner;
    return owner !== null && owner.device === this.#store.device ? owner.revision : null;
  }

  /** Items per take of the run (1 when its record cannot be read: the one-item protocol). */
  #batch(): number {
    const check = this.check();
    return check.ok ? check.record.batch : 1;
  }

  /** The run, checked against its record, the token and the owner's revision now. */
  check(): { ok: true; record: DreamRunRecord } | { ok: false; reason: string } {
    return this.#dream.checkDreamRun(this.#store.deviceStateDir, {
      run: this.#run,
      token: this.#token,
      ownerRevision: this.#ownerRevision(),
      now: this.#now(),
    });
  }

  #queue(record: DreamRunRecord): DreamQueue {
    return this.#dream.dreamQueueOn(this.#store, {
      vault: this.#options.vault,
      writer: record.agent,
      reads: this.#reads,
      boardHost: BOARD_HOST,
      boardTopics: this.#options.boardTopics,
      place: machinePlace(this.#options.configPath),
      preferencePageProse: this.#options.preferencePageProse,
      ...(this.#options.now !== undefined ? { now: this.#options.now } : {}),
    });
  }

  /** When the tool call being served began (`performance.now()`), or null between calls. */
  #callStarted: number | null = null;

  #log(tool: string, outcome: string, model?: string): void {
    this.#dream.appendDreamRunCallUnderLock(this.#store.deviceStateDir, this.#run, {
      tool,
      outcome,
      ...(model !== undefined ? { model } : {}),
      ...(this.#callStarted !== null ? { ms: this.#slice() } : {}),
      now: this.#now(),
    });
  }

  /** The ms since the call began or since its previous log line (a batch logs a line per item). */
  #slice(): number {
    const at = performance.now();
    const ms = Math.round(at - (this.#callStarted ?? at));
    this.#callStarted = at;
    return ms;
  }

  /** Log a protocol step while the run is live (a refused run logs nothing). */
  #logIfLive(step: string, outcome = "ok"): void {
    this.#dream.withAuthorizedDreamRun(
      this.#store.deviceStateDir,
      {
        run: this.#run,
        token: this.#token,
        ownerRevision: this.#ownerRevision(),
        now: this.#now(),
      },
      () => this.#log(step, outcome),
    );
  }

  /** {@link handle} for the stdio server: a take first serves what it may hand (`serve.ts`). */
  async handleAsync(message: unknown): Promise<Record<string, unknown> | null> {
    const check = this.#dream.isTakeCall(message) ? this.check() : null;
    if (check?.ok !== true) return this.handle(message);
    try {
      for (;;) {
        this.#again = false;
        // The next part of an item under way needs no walk of the queue.
        // oxlint-disable-next-line no-await-in-loop -- again only when what the walk chose could not be handed out
        if (!this.#partUnderWay()) await this.#serve(check.record);
        const answer = this.handle(message);
        if (!this.#again) return answer;
      }
    } finally {
      this.#served = null;
      this.#turn = null;
      this.#reserved = false;
      this.#refused.clear();
    }
  }

  /** Whether an item's next part is to be handed out: its lease is still live and this session's. */
  #partUnderWay(): boolean {
    const under = this.#parts;
    if (under === null) return false;
    const held = this.#workOnce()().items.get(under.id)?.lease;
    if (held?.lease_token === under.lease_token && held.run === this.#run) return true;
    this.#parts = null;
    return false;
  }

  /**
   * Walk the queue for a take: what it may hand out with the payload its
   * serve builds now. A large item that came back is walked for only in its
   * turn, and when nothing else is ready.
   */
  async #serve(record: DreamRunRecord): Promise<void> {
    const admits = this.#dream.runAdmits(record, this.#store.device);
    const walk = async (
      admit: (item: DreamWorkItem) => boolean,
      room: SizedRoom["of"],
      large: boolean,
    ): Promise<void> => {
      this.#served = await this.#dream.serveTake(this.#queue(record), {
        admits: (item) => admits(item) && admit(item),
        want: large ? 1 : record.batch,
        now: this.#now(),
        failed: () => this.#logIfLive(DREAM_WORK_TAKE, this.#dream.DREAM_WORK_SERVE_FAILED),
        share: { run: this.#run, ...runShare(record) },
        room,
        inTurn: large,
      });
    };
    const walkLarge = (admit: (item: DreamWorkItem) => boolean): Promise<void> =>
      walk(
        (item) => item.generation > 0 && !this.#missed.has(item.id) && admit(item),
        (item, payload) => {
          if (!isLarge(this.#size(item, payload))) return "later";
          this.#turn = item.id;
          return "take";
        },
        true,
      );
    this.#turn = null;
    this.#reserved = false;
    const taken = this.#taken();
    if (this.#turnDue(record, taken)) {
      await walkLarge(() => true);
      if (this.#turn === null) this.#turned = true;
      else if (taken > 0) return;
      // The first take of a session hands out something else where there is any.
      this.#reserved = this.#turn !== null;
      this.#turn = null;
    }
    const room = this.#room();
    this.#walked.clear();
    await walk(
      (item) => !this.#later.has(item.id) && !this.#passedOver(item),
      (item, payload) => {
        const verdict = room.of(item, payload);
        if (verdict === "take") this.#walked.add(item.id);
        return verdict;
      },
      false,
    );
    if (room.taken() === 0) await walkLarge((item) => this.#later.has(item.id));
  }

  /**
   * Whether an earlier walk of this take led to `item` in vain. A take
   * rechecks every item of an operation that serves nothing, not only the
   * ones walked, so after one that handed out nothing none of them is left.
   */
  #passedOver(item: DreamWorkItem): boolean {
    if (this.#refused.size === 0) return false;
    return this.#refused.has(item.id) || this.#dream.dreamWorkServe(item.body.operation) === null;
  }

  /**
   * Give back the items whose other parts went with an earlier server of
   * this run: they were kept in its memory only. Whether there was one.
   */
  #releaseLostParts(record: DreamRunRecord, leases: Map<string, DreamRunLease>): boolean {
    let lost = false;
    for (const [item, lease] of leases) {
      if (lease.parts_left === undefined || item === this.#parts?.id) continue;
      const { generation, lease_token } = lease;
      this.#dream.releaseWork(this.#queue(record), { item, generation, lease_token });
      leases.delete(item);
      lost = true;
    }
    return lost;
  }

  /** How many items the run has taken. */
  #taken(): number {
    return this.#dream
      .readDreamRunCalls(this.#store.deviceStateDir, this.#run)
      .filter((c) => c.tool === DREAM_WORK_TAKE && c.outcome === "item").length;
  }

  /**
   * Whether the session owes a large item that came back its turn: once half
   * of its items or of its time is used, and before a take could use up the
   * items. What else is ready keeps the first half, so an item that ends
   * every session it is handed to stops no other work.
   */
  #turnDue(record: DreamRunRecord, taken: number): boolean {
    if (this.#turned || record.item_budget < 2) return false;
    const { items, timeMs } = runShare(record);
    return (
      taken * 2 >= items ||
      taken + record.batch >= items ||
      (timeMs > 0 && this.#now() - Date.parse(record.created_at) >= timeMs / 2)
    );
  }

  /** Dispatch one JSON-RPC message; `null` for a notification. */
  handle(message: unknown): Record<string, unknown> | null {
    if (typeof message !== "object" || message === null) {
      return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } };
    }
    const m = message as { id?: unknown; method?: unknown; params?: unknown };
    const id = m.id;
    if (id === undefined) return null;
    const ok = (value: unknown) => ({ jsonrpc: "2.0", id, result: value });
    const fail = (code: number, msg: string) => ({
      jsonrpc: "2.0",
      id,
      error: { code, message: msg },
    });
    switch (m.method) {
      case "initialize": {
        this.#logIfLive("initialize");
        const requested = (m.params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
        return ok({
          protocolVersion: typeof requested === "string" ? requested : PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: DREAM_EXECUTOR_SERVER_NAME, version: SERVER_VERSION },
          instructions: this.#dream.dreamSessionTask(this.#run, this.#batch()),
        });
      }
      case "ping":
        return ok({});
      case "tools/list":
        this.#logIfLive("tools/list");
        return ok({ tools: toolsFor(this.#batch()) });
      case "resources/list":
        return ok({ resources: [] });
      case "resources/templates/list":
        return ok({ resourceTemplates: [] });
      case "prompts/list":
        return ok({ prompts: [] });
      case "resources/read":
        return fail(-32602, "this server serves no resources");
      case "tools/call": {
        const params = (m.params ?? {}) as { name?: unknown; arguments?: unknown };
        return ok(
          this.call(String(params.name), (params.arguments ?? {}) as Record<string, unknown>),
        );
      }
      default:
        return fail(-32601, `method not found: ${String(m.method)}`);
    }
  }

  /** One tool call. */
  call(name: string, args: Record<string, unknown>): ToolResult {
    if (!(DREAM_EXECUTOR_TOOLS as ReadonlyArray<string>).includes(name)) {
      return result({ refused: `unknown tool ${name}` }, true);
    }
    this.#callStarted = performance.now();
    this.#pendingParts = undefined;
    try {
      const called = this.#dream.withAuthorizedDreamRun(
        this.#store.deviceStateDir,
        {
          run: this.#run,
          token: this.#token,
          ownerRevision: this.#ownerRevision(),
          now: this.#now(),
        },
        (record, leases) => {
          try {
            // A call of a dream pass's session, not of a live one: its
            // queue work waits for a busy store lock as the pass does.
            // Scoped to this synchronous call; the run's own lock above
            // and every other lock of the process keep their bounds.
            return withBackgroundLockWait(() => {
              if (name === DREAM_WORK_TAKE) return this.#take(record, leases, args);
              if (name === DREAM_WORK_ANSWER) return this.#answer(record, leases, args);
              return this.#finish(record, leases);
            });
          } catch (err) {
            if (err instanceof MissingOperationError) throw err;
            this.#log(name, "error");
            return result({ refused: err instanceof Error ? err.message : String(err) }, true);
          }
        },
      );
      if (called.ok) {
        if (this.#pendingParts !== undefined) this.#parts = this.#pendingParts;
        return called.value;
      }
      return result({ refused: called.reason }, true);
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      return result({ refused: err instanceof Error ? err.message : String(err) }, true);
    } finally {
      this.#pendingParts = undefined;
      this.#callStarted = null;
    }
  }

  /** What a take hands out for `item` with `payload`. */
  #entry(
    item: Pick<TakenItem, "id" | "generation" | "operation" | "evidence" | "answer_schema">,
    payload: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> {
    return {
      id: item.id,
      generation: item.generation,
      operation: item.operation,
      question: questionOf(this.#dream, { operation: item.operation, payload }),
      payload,
      evidence: item.evidence,
      answer_shape: answerShape(this.#dream, item.operation, item.answer_schema),
    };
  }

  /** The bytes `item` takes in an answer with `payload`, its comma included. */
  #size(item: DreamWorkItem, payload: Readonly<Record<string, unknown>>): number {
    const { operation, evidence, answer_schema } = item.body;
    const generation = item.generation + 1;
    return (
      answerBytes(
        this.#entry({ id: item.id, generation, operation, evidence, answer_schema }, payload),
      ) + 1
    );
  }

  /**
   * The room of one take's answer: items in the take's order while they fit
   * together; one larger than a whole answer alone, in its place, or passed
   * over when it was handed out before and came back.
   */
  #room(): SizedRoom {
    let used = 0;
    let taken = 0;
    return {
      taken: () => taken,
      of: (item, payload) => {
        const size = this.#size(item, payload);
        if (isLarge(size) && item.generation > 0) {
          this.#later.add(item.id);
          return "later";
        }
        if (taken > 0 && isLarge(used + size)) return "stop";
        used += size;
        taken += 1;
        return "take";
      },
    };
  }

  /** The next part of the item under way, or `null` when none is (or its lease is gone). */
  #nextPart(record: DreamRunRecord, leases: Map<string, DreamRunLease>): ToolResult | null {
    const under = this.#parts;
    if (under === null || !this.#partUnderWay()) return null;
    const lease = leases.get(under.id);
    if (lease?.lease_token !== under.lease_token) {
      this.#parts = null;
      return null;
    }
    const part = under.left[0]!;
    const left = under.left.slice(1);
    this.#log(DREAM_WORK_TAKE, "part");
    const { parts_left: _left, ...rest } = lease;
    leases.set(under.id, left.length > 0 ? { ...rest, parts_left: left.length } : rest);
    this.#pendingParts = left.length > 0 ? { ...under, left } : null;
    return result(record.batch <= 1 ? { item: part } : { items: [part] });
  }

  /**
   * Take one item (batch 1), or up to the run's batch (or `max`, when
   * smaller) under one queue entry (`takeWorkBatch`): each item rechecked
   * and leased as one take of the one-item protocol, with its own call log
   * line. The items end where the answer is full ({@link TAKE_ANSWER_MAX_BYTES});
   * an item under way is handed its next part instead.
   */
  #take(
    record: DreamRunRecord,
    leases: Map<string, DreamRunLease>,
    args: Record<string, unknown>,
  ): ToolResult {
    const next = this.#nextPart(record, leases);
    if (next !== null) return next;
    // Without a walk before it (`handleAsync`) a take is not repeated.
    const walked = this.#served !== null;
    if (this.#releaseLostParts(record, leases) && walked) {
      this.#again = true;
      return result({});
    }
    const taken = this.#taken();
    const max = args["max"];
    const want =
      record.batch <= 1
        ? 1
        : typeof max === "number" && Number.isInteger(max) && max >= 1
          ? Math.min(max, record.batch)
          : record.batch;
    // An item of an operation that serves is handed only with what its serve built now.
    const admits = this.#dream.runAdmits(record, this.#store.device);
    // The large item whose turn it is, alone; else what the walk left it out of.
    const turn = this.#turn;
    const filter = (item: DreamWorkItem): boolean =>
      admits(item) &&
      (turn === null ? !this.#later.has(item.id) : item.id === turn) &&
      (this.#dream.dreamWorkServe(item.body.operation) === null || !!this.#served?.has(item.id));
    const items: Array<Record<string, unknown>> = [];
    let reason: string | null = null;
    let refusal: string | null = null;
    const keep = (item: TakenItem): void => {
      const entry = this.#entry(item, this.#served?.get(item.id) ?? item.payload);
      let parts: Array<Record<string, unknown>>;
      try {
        // Larger than an answer: it was taken alone, and the next takes hand out its other parts.
        parts = isLarge(answerBytes(entry) + 1) ? takeParts(entry) : [entry];
      } catch (err) {
        if (!(err instanceof TakePartsExceededError)) throw err;
        this.#log(DREAM_WORK_TAKE, "too-many-parts");
        this.#dream.failWork(this.#queue(record), {
          item: item.id,
          generation: item.generation,
          lease_token: item.lease_token,
          reason: err.message,
        });
        refusal = err.message;
        return;
      }
      this.#log(DREAM_WORK_TAKE, "item");
      const lease = { generation: item.generation, lease_token: item.lease_token };
      const [first, ...left] = parts;
      if (left.length > 0) {
        this.#pendingParts = { id: item.id, lease_token: item.lease_token, left };
      }
      leases.set(item.id, left.length > 0 ? { ...lease, parts_left: left.length } : lease);
      items.push(first!);
    };
    const takeNow = (): void => {
      const sized = this.#room();
      const room = (item: DreamWorkItem): ReturnType<SizedRoom["of"]> =>
        turn !== null ? "take" : sized.of(item, this.#served?.get(item.id) ?? item.body.payload);
      if (record.batch <= 1) {
        const got = this.#dream.takeWork(this.#queue(record), {
          run: this.#run,
          filter,
          share: runShare(record),
          room,
        });
        if (got.item === null) reason = got.reason;
        else keep(got.item);
        return;
      }
      // The batch under one queue entry: each item taken as one take takes it.
      const got = this.#dream.takeWorkBatch(this.#queue(record), {
        run: this.#run,
        max: Math.min(want, record.item_budget - taken - (this.#reserved ? 1 : 0)),
        filter,
        share: runShare(record),
        room,
      });
      for (const item of got.items) keep(item);
      reason = got.reason;
    };
    if (taken >= record.item_budget) {
      reason = "item-budget";
    } else {
      takeNow();
      if (turn !== null && items.length > 0) this.#turned = true;
      // Closed since the walk, or not readable now: the caller walks again without it.
      if (turn !== null && items.length === 0 && reason !== "busy") {
        this.#missed.add(turn);
        this.#again = true;
        return result({});
      }
      // The recheck refused all of it, and it kept other work out of the walk: without it, again.
      if (walked && turn === null && items.length === 0 && reason !== "busy") {
        // An item that was failed for its size says nothing about what else is ready.
        if (refusal === null) for (const id of this.#walked) this.#refused.add(id);
        this.#again = this.#walked.size > 0 || refusal !== null;
        if (this.#again) return result({});
      }
    }
    if (items.length === 0 && refusal !== null) {
      return result({ refused: refusal }, true);
    }
    if (items.length === 0) this.#log(DREAM_WORK_TAKE, reason ?? "empty");
    if (record.batch <= 1) {
      return result(items.length === 0 ? { item: null, reason } : { item: items[0] });
    }
    return result(items.length === 0 ? { items, reason } : { items });
  }

  #answer(
    record: DreamRunRecord,
    leases: Map<string, DreamRunLease>,
    args: Record<string, unknown>,
  ): ToolResult {
    const list = args["answers"];
    if (!Array.isArray(list)) return this.#answerOne(record, leases, args);
    const model = args["model"];
    if (typeof model !== "string" || model.trim() === "" || list.length === 0) {
      this.#log(DREAM_WORK_ANSWER, "invalid");
      return result({ refused: "answers (a non-empty list) and model are required" }, true);
    }
    // The run's batch is how many answers one call may carry: an agent
    // that took more items than its batch keeps the queue work of a
    // call under the configured limit.
    if (list.length > record.batch) {
      this.#log(DREAM_WORK_ANSWER, "invalid");
      return result({ refused: `answers (at most ${record.batch} per call) are required` }, true);
    }
    // Each entry gets the checks of one answer of the one-item protocol,
    // with the call's model, over one read of the queue; those that pass
    // are answered under one queue entry, each recheck, validation and
    // record as one answer's.
    const state = this.#workOnce();
    const results: Array<Record<string, unknown>> = [];
    const passed: Array<{ readonly at: number; readonly input: AnswerInput }> = [];
    list.forEach((entry: unknown, at: number) => {
      const one =
        typeof entry === "object" && entry !== null && !Array.isArray(entry)
          ? (entry as Record<string, unknown>)
          : {};
      const prepared = this.#prepareAnswer(record, leases, { ...one, model }, state);
      if ("refusal" in prepared) {
        results.push({ id: one["id"] ?? null, ...prepared.refusal });
      } else {
        results.push({ id: one["id"] ?? null });
        passed.push({ at, input: prepared.input });
      }
    });
    const outcomes = this.#dream.answerWorkBatch(
      this.#queue(record),
      passed.map((p) => p.input),
    );
    outcomes.forEach((outcome, k) => {
      const at = passed[k]!.at;
      results[at] = { ...results[at], ...outcome };
      this.#log(DREAM_WORK_ANSWER, outcome.status, model);
    });
    return result(
      { results },
      results.every((r) => r["status"] !== "accepted"),
    );
  }

  /** The queue as this session's reads hold it now, folded once, on first use. */
  #workOnce(): () => ReturnType<DreamExecutorGroup["readDreamWork"]> {
    let state: ReturnType<DreamExecutorGroup["readDreamWork"]> | undefined;
    return () =>
      (state ??= this.#dream.readDreamWork(this.#store, { now: this.#now(), reads: this.#reads }));
  }

  /**
   * The checks of one answer before the queue sees it: its fields, that
   * this session holds the lease (in the run's record and in the queue),
   * and the answer value of its operation. A refusal is logged as the
   * one-item protocol logs it.
   */
  #prepareAnswer(
    record: DreamRunRecord,
    leases: Map<string, DreamRunLease>,
    args: Record<string, unknown>,
    work: () => ReturnType<DreamExecutorGroup["readDreamWork"]>,
  ): { readonly refusal: Record<string, unknown> } | { readonly input: AnswerInput } {
    const id = args["id"];
    const generation = args["generation"];
    const model = args["model"];
    if (
      typeof id !== "string" ||
      typeof generation !== "number" ||
      typeof model !== "string" ||
      model.trim() === ""
    ) {
      this.#log(DREAM_WORK_ANSWER, "invalid");
      return { refusal: { status: "refused", reason: "id, generation and model are required" } };
    }
    const lease = leases.get(id);
    if (lease === undefined || lease.generation !== generation) {
      this.#log(DREAM_WORK_ANSWER, "not-this-run");
      return {
        refusal: { status: "refused", reason: "this session holds no lease on that item" },
      };
    }
    if (lease.parts_left !== undefined) {
      this.#log(DREAM_WORK_ANSWER, "parts-left");
      return {
        refusal: {
          status: "refused",
          reason:
            `${lease.parts_left} part(s) of this item were not handed out yet: call ` +
            `${DREAM_WORK_TAKE} for the next part and answer after the last one`,
        },
      };
    }
    const item = work().items.get(id);
    if (
      item === undefined ||
      item.lease === null ||
      item.lease.run !== this.#run ||
      item.lease.lease_token !== lease.lease_token
    ) {
      leases.delete(id);
      return { refusal: { status: "refused", reason: "this session no longer holds the lease" } };
    }
    const operation = item.body.operation;
    let answer: { value?: unknown; text?: string };
    if (this.#dream.dreamWorkAsk(operation) !== null) {
      answer = { value: closedValue(this.#dream, operation, args, record.agent, model) };
    } else if (typeof args["text"] === "string") {
      answer = { text: args["text"] };
    } else {
      answer = { value: args["value"] };
    }
    return {
      input: {
        item: id,
        generation,
        lease_token: lease.lease_token,
        ...answer,
        agent: record.agent,
        model,
      },
    };
  }

  #answerOne(
    record: DreamRunRecord,
    leases: Map<string, DreamRunLease>,
    args: Record<string, unknown>,
  ): ToolResult {
    const prepared = this.#prepareAnswer(record, leases, args, this.#workOnce());
    if ("refusal" in prepared) return result(prepared.refusal, true);
    const outcome = this.#dream.answerWork(this.#queue(record), prepared.input);
    this.#log(DREAM_WORK_ANSWER, outcome.status, String(args["model"]));
    return result(outcome, outcome.status !== "accepted");
  }

  #finish(record: DreamRunRecord, leases: Map<string, DreamRunLease>): ToolResult {
    let released: number;
    try {
      released = this.#dream.releaseRunWork(this.#queue(record), this.#run);
    } finally {
      leases.clear();
      this.#parts = null;
    }
    this.#log(DREAM_WORK_FINISH, `released ${released}`);
    return result({ released });
  }
}

/** The value of a closed answer as the queue's operation checks it. */
function closedValue(
  dream: DreamExecutorGroup,
  operation: string,
  args: Record<string, unknown>,
  agent: string,
  model: string,
): unknown {
  const raw = args["value"];
  const obj =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const confidence = args["confidence"] ?? obj["confidence"];
  if (dream.dreamWorkAsk(operation)?.answer === "choice") {
    const choice = typeof raw === "string" ? raw : obj["choice"];
    return {
      choice,
      ...(typeof confidence === "number" ? { confidence } : {}),
      provider: agent,
      model,
    };
  }
  const p = typeof raw === "number" ? raw : (obj["p"] ?? confidence);
  return { p, provider: agent, model };
}

/** Serve the profile over newline-delimited JSON on stdio until the input ends. */
export async function serveDreamExecutor(
  options: Omit<DreamExecutorOptions, "preferencePageProse" | "boardTopics" | "dream"> & {
    readonly stdin?: Readable;
    readonly stdout?: Writable;
    readonly stderr?: Writable;
  },
): Promise<number> {
  const stderr = options.stderr ?? process.stderr;
  const stdout = options.stdout ?? process.stdout;
  const { openRules } = await import("../core/rules/index.ts");
  const { openDream } = await import("../core/dream/index.ts");
  const { preferencePageProse } = await openRules().dreamPass();
  // Registered in the order a session is offered them: rollup, topics, board, agent check.
  const serving = await openDream().executor();
  const { openTopics } = await import("../core/topics/index.ts");
  const topics = await openTopics().groups("work", "fold", "reads");
  await topics.registerTopicWork();
  const { foldTopics, readTopicsOf } = topics;
  const { openMaintenance } = await import("../core/maintenance/index.ts");
  const { BOARD_DREAM_WORK } = await openMaintenance().board();
  // Without it a session would fold a board item with the traits of no operation.
  if (serving.dreamWorkAsk(BOARD_DREAM_WORK) === null)
    throw new MissingOperationError(
      "serveDreamExecutor: the work operations of the board must be registered",
    );
  serving.registerAgentCheckWork();
  const dream: DreamExecutorGroup = {
    openDreamOwnerStore: serving.openDreamOwnerStore,
    readDreamOwner: serving.readDreamOwner,
    dreamSessionTask: serving.dreamSessionTask,
    registerAgentCheckWork: serving.registerAgentCheckWork,
    dreamWorkAsk: serving.dreamWorkAsk,
    dreamWorkReads: serving.dreamWorkReads,
    dreamWorkServe: serving.dreamWorkServe,
    answerWork: serving.answerWork,
    answerWorkBatch: serving.answerWorkBatch,
    dreamQueueOn: serving.dreamQueueOn,
    readDreamWork: serving.readDreamWork,
    releaseRunWork: serving.releaseRunWork,
    releaseWork: serving.releaseWork,
    failWork: serving.failWork,
    takeWork: serving.takeWork,
    takeWorkBatch: serving.takeWorkBatch,
    appendDreamRunCallUnderLock: serving.appendDreamRunCallUnderLock,
    checkDreamRun: serving.checkDreamRun,
    readDreamRunCalls: serving.readDreamRunCalls,
    withAuthorizedDreamRun: serving.withAuthorizedDreamRun,
    DREAM_WORK_SERVE_FAILED: serving.DREAM_WORK_SERVE_FAILED,
    isTakeCall: serving.isTakeCall,
    runAdmits: serving.runAdmits,
    serveTake: serving.serveTake,
  };
  const opened = openDreamExecutor({
    ...options,
    dream,
    preferencePageProse,
    boardTopics: { foldTopics, readTopicsOf },
  });
  if (!opened.ok) {
    stderr.write(
      `o2b mcp: the ${DREAM_EXECUTOR_PROFILE} profile refuses to start: ${opened.reason}\n`,
    );
    return 2;
  }
  const reader = createInterface({ input: options.stdin ?? process.stdin, crlfDelay: Infinity });
  for await (const line of reader) {
    if (line.trim() === "") continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "parse error" },
        }) + "\n",
      );
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- one message after the other, in order
    const response = await opened.server.handleAsync(message);
    if (response !== null) stdout.write(JSON.stringify(response) + "\n");
  }
  return 0;
}
