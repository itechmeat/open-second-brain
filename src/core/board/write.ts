/**
 * The only writer of the `board` stream (change task-board, WP2; design
 * L1, L2, L3, D2, D26 `writeBoardRecords`, D29 I1 and I7).
 *
 * One call is one store operation. In this order, before anything is
 * written:
 *
 *  1. **Local reach** (L3). Inside a caller's scope below local reach the
 *     write is refused `local-only` before anything is read: a second line
 *     of defence behind the tool's own refusal.
 *  2. **The private partition** (L2). On a store that does not hold
 *     `private`, and on a machine with no store, it is refused
 *     `needs-private` with the line `BOARD_NEEDS_PRIVATE`. A configured
 *     store that exists and cannot be inspected is not "no store": its own
 *     error is thrown. A store handle the caller gives passes the same
 *     store identity check as the configured store (review of WP2,
 *     findings 3 and 6).
 *     A frozen vault, or one a migration of this machine holds, is refused
 *     here by the errors the vault guard refuses with
 *     (`assertStoreNativeWrite`): the board lives in the store on every
 *     machine, so no vault guard stands before it.
 *  3. **The channel's authority** (D2). The authority follows the channel
 *     (`cli` human, `mcp` and `checkpoint` agent, `queue` model, `rule`
 *     the rule records, whose authority is `model`); a record that names
 *     another authority, a `rule` record outside the `rule` channel, or a
 *     record of the `rule` channel that names no rule is refused
 *     `authority-mismatch`.
 *  4. **The shape** (D2). An explicit project is keyed with
 *     `boardProjectKey` (`invalid-project` when it keys to nothing); every
 *     record is checked by `validateBoardRecord` (`malformed`).
 *  5. **The permission table** (D29 I7). The batch is folded after this
 *     device's records with `foldBoard`, the same fold that judges it
 *     again on every read, each record stamped with the time the appender
 *     will give it (this device's persisted clock as the
 *     appender's reservation steps it, read without advancing it; lead ruling on the report of WP8): a
 *     record the fold would refuse is refused with
 *     the fold's reason (`needs-relay`, `open-children`, `parent-closed`,
 *     `unknown-target`, ...). A `discovered_from` card or a topic the
 *     writer's fold does not hold is `unknown-target`. A shard that could
 *     not be read leaves its records out of the fold, so it is not true
 *     that a target the fold lacks is unknown: while a `private/board`
 *     shard of this device is not read in full, a record the fold would
 *     refuse `unknown-target` is refused `store-incomplete`, and so is a
 *     topic the fold lacks while a topic shard is not read in full (lead
 *     ruling on D29 "Readers of a fold"); and while a `private/board`
 *     shard is not read in full, a batch that creates a card or names a
 *     retry key is refused whole `store-incomplete`, since the unread part
 *     may hold its key (review of WP2, finding 2). A batch that acts only
 *     on cards the fold holds and names no retry key goes on.
 *
 * Then every record is marked `private: true` and handed to
 * `appendStoreRecords`, which puts the operation in `private` or throws
 * `PartitionUnavailableError` before its first append (L1); the board
 * never picks a partition by what this machine holds. Cards are written to the store whether or
 * not this machine has switched (D1), to the configured store or to the
 * store handle the caller gives. One refused record of a batch writes
 * nothing. The appender ticks the clock once for a batch, so every record
 * of one batch carries one physical time and lands in one shard, also at
 * a month's last millisecond (review of WP2, finding 5).
 *
 * `written` means appended, not applied: the judge reads the fold outside
 * the appender's lock, so two writers of this device may both append, and
 * the fold, which judges every record again on every read, decides
 * whether each is `applied` (review of WP2, finding 4).
 *
 * After an append that holds a record which can open a quiet question (a
 * `quiet` proposal, or an undo: of an ack, which gives back the question
 * the ack closed, or of an undo, which applies its target again), the
 * quiet notice's day state is removed, so the next session start reads the
 * board for its notice (`quiet-notice-day.ts`; lead ruling on the hook fix
 * report of WP20, item 2). A removal that fails changes nothing else.
 */

import { resolveDeviceId } from "../config.ts";
import { requireBoardHost, type BoardHost } from "../paths/index.ts";
import { PartitionUnavailableError, type AppendResult } from "../store/appender.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import type { Authority } from "../store/constants.ts";
import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import { appendStoreRecords, storeFor, type DualWriteRecord } from "../store/dual-write.ts";
import { buildRecord, type RecordBody, type StoreRecord } from "../store/envelope.ts";
import { observedClockFloor } from "../store/clock-floor.ts";
import { readClock } from "../store/clock-store.ts";
import { HLC_ZERO, receiveHlc, sendHlc, type Hlc } from "../store-engine/index.ts";
import { assertStoreIdentityForWrite } from "../store/store-identity.ts";
import { NoStoreError, type StoreHandle } from "../store/store-open.ts";
import { foldTopics } from "../topics/fold.ts";
import {
  BOARD_NEEDS_PRIVATE,
  BOARD_STREAM,
  BOARD_UNDO_KIND,
  CARD_CREATE_KIND,
  CARD_EDIT_KIND,
  CARD_PROPOSAL_KIND,
  PROPOSAL_QUIET,
  REFUSAL_AUTHORITY_MISMATCH,
  REFUSAL_INVALID_PROJECT,
  REFUSAL_LOCAL_ONLY,
  REFUSAL_MALFORMED,
  REFUSAL_NEEDS_PRIVATE,
  REFUSAL_NOT_PERMITTED,
  REFUSAL_STORE_INCOMPLETE,
  REFUSAL_UNKNOWN_TARGET,
  type BoardActor,
} from "./constants.ts";
import { foldBoard, type BoardHistoryEntry } from "./fold.ts";
import { boardProjectKey } from "./project.ts";
import { clearQuietNoticeDay } from "./quiet-notice-day.ts";
import {
  boardHeld,
  boardShardsUnread,
  lookAtConfiguredBoardStore,
  readBoardRecords,
  topicShardsUnread,
} from "./read.ts";
import { validateBoardRecord } from "./records.ts";

/** Where a board write comes from; each channel has one authority (design D2). */
export const BOARD_WRITE_CHANNELS = Object.freeze([
  "cli",
  "mcp",
  "checkpoint",
  "queue",
  "rule",
] as const);
export type BoardWriteChannel = (typeof BOARD_WRITE_CHANNELS)[number];

const CHANNEL_AUTHORITY: Readonly<Record<BoardWriteChannel, Authority>> = Object.freeze({
  cli: "human",
  mcp: "agent",
  checkpoint: "agent",
  queue: "model",
  rule: "model",
});

/** One board record to write: its kind and its body, `authority` optional. */
export interface BoardWrite {
  readonly kind: string;
  readonly body: RecordBody;
}

interface BoardWriteTarget {
  readonly channel: BoardWriteChannel;
  /** The store handle to write instead of the configured store (design D26). */
  readonly store?: StoreHandle;
  /** The machine config the configured store is resolved from. */
  readonly configPath?: string;
}

/** Who writes: the agent the caller names, or the name the host answers. */
export type BoardWriterName =
  | { readonly agent: string; readonly boardHost?: Pick<BoardHost, "agentName"> }
  | { readonly agent?: string; readonly boardHost: Pick<BoardHost, "agentName"> };

export type WriteBoardOptions = BoardWriteTarget & BoardWriterName;

/** The records written, in the order given. */
export interface BoardWriteDone {
  readonly written: ReadonlyArray<AppendResult>;
}

/** A refused write: nothing of the batch was written. */
export interface BoardWriteRefused {
  /** `local-only`, `needs-private`, `authority-mismatch`, `invalid-project`, `malformed`, or the fold's reason. */
  readonly refused: string;
  readonly message: string;
  /** The index in the batch of the record refused; `null` for the whole batch. */
  readonly index: number | null;
  /** The field a refused record names, when one does. */
  readonly field: string | null;
  /** What the refusal names: the open children of a refused close. */
  readonly names: ReadonlyArray<string>;
}

export type BoardWriteAnswer = BoardWriteDone | BoardWriteRefused;

/** The line of a write refused below local reach. */
const LOCAL_ONLY_MESSAGE = "brain_board: the board is written at local reach only";

function refuse(
  refused: string,
  message: string,
  index: number | null = null,
  field: string | null = null,
  names: ReadonlyArray<string> = [],
): BoardWriteRefused {
  return { refused, message, index, field, names };
}

/**
 * The configured store, opened for writing, or `null` when it does not
 * hold `private` or does not exist. A store that exists and cannot be
 * inspected throws its own error (review of WP2, finding 3).
 */
function configuredHandle(
  vault: string | null,
  configPath: string | undefined,
): StoreHandle | null {
  // A read-only look first: on a machine without the private partition the
  // store is not opened, so nothing is created or refreshed there.
  const look = lookAtConfiguredBoardStore(configPath);
  if ("error" in look) throw look.error;
  if (!boardHeld(look.store)) return null;
  const device = resolveDeviceId(configPath);
  try {
    const store = storeFor(device, { vault, ...(configPath !== undefined ? { configPath } : {}) });
    assertStoreIdentityForWrite(store.root, store.storeId, device);
    return store;
  } catch (err) {
    if (err instanceof NoStoreError) return null;
    throw err;
  }
}

/**
 * How the agent of this write is named: the caller's word, or the host's
 * answer, asked for when the records are built. A caller that gives
 * neither is refused here, before anything is read.
 */
function agentNaming(options: WriteBoardOptions): () => string {
  const named = options.agent?.trim();
  if (named !== undefined && named !== "") return () => named;
  const host = requireBoardHost(options.boardHost, "writeBoardRecords", ["agentName"]);
  return () => {
    try {
      return host.agentName(options.configPath);
    } catch {
      return "agent";
    }
  };
}

/** One write checked against its channel and its shape: the body to write, or the refusal. */
function checkWrite(
  write: BoardWrite,
  index: number,
  channel: BoardWriteChannel,
): RecordBody | BoardWriteRefused {
  const authority = CHANNEL_AUTHORITY[channel];
  const body = write.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return refuse(REFUSAL_MALFORMED, "a board record's body is an object", index, "body");
  }
  if (body["authority"] !== undefined && body["authority"] !== authority) {
    return refuse(
      REFUSAL_AUTHORITY_MISMATCH,
      `the ${channel} channel writes with ${authority} authority, not ${String(body["authority"])}`,
      index,
      "authority",
    );
  }
  if ((channel === "rule") !== (body["rule"] !== undefined)) {
    return refuse(
      REFUSAL_AUTHORITY_MISMATCH,
      channel === "rule"
        ? "a record of the rule channel names its rule"
        : `only the rule channel writes a rule record, not the ${channel} channel`,
      index,
      "rule",
    );
  }
  let out: RecordBody = { ...body, authority };
  if (
    (write.kind === CARD_CREATE_KIND || write.kind === CARD_EDIT_KIND) &&
    typeof body["project"] === "string"
  ) {
    const key = boardProjectKey(body["project"]);
    if (key === null) {
      return refuse(
        REFUSAL_INVALID_PROJECT,
        "a project is one line of at most 200 characters that keys to a name",
        index,
        "project",
      );
    }
    out = { ...out, project: key };
  }
  const actor: BoardActor = channel === "rule" ? "rule" : authority;
  const problem = validateBoardRecord(write.kind, out, actor);
  if (problem === null) return out;
  if (problem.field === "project" && problem.reason === REFUSAL_INVALID_PROJECT) {
    return refuse(REFUSAL_INVALID_PROJECT, "the project keys to nothing", index, "project");
  }
  return refuse(
    REFUSAL_MALFORMED,
    `${write.kind}: ${problem.field}: ${problem.reason}`,
    index,
    problem.field,
  );
}

const isRefused = (value: RecordBody | BoardWriteRefused): value is BoardWriteRefused =>
  typeof value["refused"] === "string" && typeof value["message"] === "string";

/**
 * The stamps the appender will give a batch of `count` records, read
 * without advancing the clock (lead ruling on the report of WP8): this
 * device's persisted clock, raised by what this process read from the
 * store, then one send per record at the wall clock, exactly as
 * the appender's reservation steps it, with no bump of its own (lead ruling 2 on the
 * review of the WP8 fixes): where the appender stamps behind the newest
 * record (a record more than the drift bound ahead of the wall clock),
 * the fold orders the batch there and the judge sees that order. So a rule
 * that depends on time (an expiry) is judged on the record that will be
 * written, also when the device's clock is ahead of the wall clock. A
 * clock file that cannot be read throws, as the append would. The store
 * gives no lock around a judgement and its append: a caller that names
 * what was done reads it from the fold after the write.
 */
function stampsAhead(store: StoreHandle, count: number): Hlc[] {
  const wall = Date.now();
  const local = readClock(store.deviceStateDir, store.device) ?? HLC_ZERO;
  const floor = observedClockFloor(store.root);
  let at = floor === null ? local : receiveHlc(local, floor, wall);
  const out: Hlc[] = [];
  for (let i = 0; i < count; i += 1) {
    at = sendHlc(at, wall);
    out.push(at);
  }
  return out;
}

/**
 * Judge the batch as the fold will (design D29 I7): fold it after this
 * device's records and refuse the first record the fold does not apply,
 * or that names a `discovered_from` card or a topic the fold does not
 * hold. `null` when every record is permitted.
 */
function judgeBatch(
  store: StoreHandle,
  writes: ReadonlyArray<BoardWrite>,
  bodies: ReadonlyArray<RecordBody>,
  agent: string,
): BoardWriteRefused | null {
  const read = readBoardRecords(store);
  // A create, or a record naming a retry key, may be one the unread part of
  // this device's board already holds (a second card under one key): it is
  // refused whole while a `private/board` shard is not read in full (review
  // of WP2, finding 2), `store-incomplete`, as is every target the fold
  // lacks then (lead ruling on design D29 "Readers of a fold").
  const incomplete = boardShardsUnread(read.unreadable);
  const notRead = `this device's board is not read in full (${incomplete.join(", ")})`;
  if (
    incomplete.length > 0 &&
    writes.some((write) => write.kind === CARD_CREATE_KIND || write.body["retry"] !== undefined)
  ) {
    return refuse(
      REFUSAL_STORE_INCOMPLETE,
      `${notRead}: a create or a retry key may already be held there`,
    );
  }
  // A target the fold lacks: unknown when the fold is whole, else not known to be absent.
  const missing = (message: string, index: number, field: string | null): BoardWriteRefused =>
    incomplete.length > 0
      ? refuse(REFUSAL_STORE_INCOMPLETE, `${notRead}: ${message}`, index, field)
      : refuse(REFUSAL_UNKNOWN_TARGET, message, index, field);
  const topicsUnread = topicShardsUnread(read.unreadable);
  const stamps = stampsAhead(store, bodies.length);
  const simulated: StoreRecord[] = [];
  for (const [index, body] of bodies.entries()) {
    try {
      simulated.push(
        buildRecord({
          hlc: stamps[index]!,
          device: store.device,
          agent,
          kind: writes[index]!.kind,
          body,
        }),
      );
    } catch (err) {
      return refuse(REFUSAL_MALFORMED, err instanceof Error ? err.message : String(err), index);
    }
  }
  const fold = foldBoard(
    [...read.placed, ...simulated.map((record) => ({ record, partition: "private" as const }))],
    { inboxExpiryDays: read.inboxExpiryDays, device: store.device },
  );
  const privateIds = new Set(
    read.placed.filter((p) => p.partition === "private").map((p) => p.record.id),
  );
  const topics = foldTopics(
    read.placed.map((p) => p.record),
    { privateIds },
  );
  const outcomes = new Map<string, BoardHistoryEntry>();
  for (const entries of fold.history.values()) {
    for (const entry of entries) outcomes.set(entry.record, entry);
  }
  for (const [index, record] of simulated.entries()) {
    const from = record.body["discovered_from"];
    if (typeof from === "string" && !fold.cards.has(from) && !fold.aliases.has(from)) {
      return missing(
        `discovered_from names a card this board does not hold: ${from}`,
        index,
        "discovered_from",
      );
    }
    const topic = record.body["topic"];
    if (typeof topic === "string" && topics.canonical(topic) === null) {
      const message = `topic names a topic this store does not hold: ${topic}`;
      if (topicsUnread.length > 0) {
        return refuse(
          REFUSAL_STORE_INCOMPLETE,
          `the topics are not read in full (${topicsUnread.join(", ")}): ${message}`,
          index,
          "topic",
        );
      }
      return refuse(REFUSAL_UNKNOWN_TARGET, message, index, "topic");
    }
    const entry = outcomes.get(record.id);
    if (entry === undefined && record.kind === BOARD_UNDO_KIND) {
      // The fold lists an undo of a record it does not hold under no key (review of WP1, finding 11).
      return missing(
        `board-undo names a record this board does not hold: ${String(record.body["target"])}`,
        index,
        "target",
      );
    }
    if (entry === undefined) {
      return refuse(REFUSAL_NOT_PERMITTED, `${record.kind} was not applied`, index);
    }
    if (entry.outcome === "refused") {
      const reason = entry.reason ?? REFUSAL_NOT_PERMITTED;
      if (reason === REFUSAL_UNKNOWN_TARGET) {
        return missing(`${record.kind} is refused: ${reason}`, index, entry.field);
      }
      return refuse(
        reason,
        `${record.kind} is refused: ${reason}`,
        index,
        entry.field,
        entry.names,
      );
    }
  }
  return null;
}

/** Whether `write` can open a quiet question: a `quiet` proposal or an undo. */
const opensQuietQuestion = (write: BoardWrite): boolean =>
  write.kind === BOARD_UNDO_KIND ||
  (write.kind === CARD_PROPOSAL_KIND && write.body["proposal"] === PROPOSAL_QUIET);

/**
 * Write `writes` to this device's `board` shard of the `private`
 * partition, as one store operation (see the module docblock). `vault`
 * may be `null`; it names the vault the records are stamped with.
 */
export function writeBoardRecords(
  vault: string | null,
  writes: ReadonlyArray<BoardWrite>,
  options: WriteBoardOptions,
): BoardWriteAnswer {
  const agentName = agentNaming(options);
  if (privateWithheld()) return refuse(REFUSAL_LOCAL_ONLY, LOCAL_ONLY_MESSAGE);
  const store = options.store ?? configuredHandle(vault, options.configPath);
  if (store === null || !boardHeld(store))
    return refuse(REFUSAL_NEEDS_PRIVATE, BOARD_NEEDS_PRIVATE);
  assertStoreNativeWrite({
    vault,
    ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
  });
  // A handle the caller gives passes the same identity check as the
  // configured store (review of WP2, finding 6).
  if (options.store !== undefined) {
    assertStoreIdentityForWrite(store.root, store.storeId, store.device);
  }
  if (writes.length === 0) return { written: [] };
  const bodies: RecordBody[] = [];
  for (const [index, write] of writes.entries()) {
    const checked = checkWrite(write, index, options.channel);
    if (isRefused(checked)) return checked;
    bodies.push(checked);
  }
  const agent = agentName();
  const judged = judgeBatch(store, writes, bodies, agent);
  if (judged !== null) return judged;
  const records: DualWriteRecord[] = bodies.map((body, index) => ({
    stream: BOARD_STREAM,
    kind: writes[index]!.kind,
    agent,
    body,
    private: true,
  }));
  try {
    const written = appendStoreRecords(store, records, {
      vault,
      ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
    });
    if (writes.some(opensQuietQuestion)) clearQuietNoticeDay(store.storeId);
    return { written };
  } catch (err) {
    if (err instanceof PartitionUnavailableError) {
      return refuse(REFUSAL_NEEDS_PRIVATE, BOARD_NEEDS_PRIVATE);
    }
    throw err;
  }
}
