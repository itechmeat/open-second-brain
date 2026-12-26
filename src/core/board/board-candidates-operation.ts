/**
 * The `board-candidates` operation of the dream work queue and the
 * production of its items over the scan ledger (change task-board, WP14
 * 14.1b and 14.1c; design D8 item 1, D8.1, "One terminal path", D7.1, L1,
 * L7).
 *
 *  - **Production** ({@link offerSessionLogs}). The ledger's open offers
 *    are reconciled with the queue's fold first (`reconcileOffers`; a
 *    parked item is a returned offer); then each admitted log with turns
 *    after its `completed` turn and no open offer gets one item for its
 *    next range (`offerRange`), made by the board's one producer
 *    (`produceBoardItem`), and the ledger records it as the log's open
 *    offer. A log the ledger records no open offer for whose open item the
 *    fold holds (a ledger write lost after the item was made) gets that
 *    item recorded instead of a second; a log the ledger does not name at
 *    all (a ledger lost) has its `completed` seeded from its finished
 *    offers (review of WP14, rulings 2 and 3). A log keeps the spelling its
 *    progress was recorded under (its ledger key, else its offers' subject,
 *    else its path now), matched by real path when a root now spells it
 *    otherwise, so a sibling profile folder found first is neither offered
 *    again from its first turn nor given a second open offer, and nothing
 *    is rewritten (change session-log-profiles, review round 2, finding
 *    16). Each open offer whose log
 *    the pass could not read counts one more unread pass, and one whose
 *    log it read counts none; at {@link OFFER_UNREAD_PASSES} the offer is
 *    closed as stale: its recheck answers `null`, an accepted one is
 *    rechecked by the pass, a waiting one at its next take (ruling 4).
 *    While the queue's fold is not whole nothing is cleared and nothing is
 *    produced.
 *  - **The serve** ({@link readPointedLog}): the item holds a pointer, not
 *    the session's text (lead ruling on the report of WP14's second part,
 *    part B); when the item is handed to the launched agent, the log's
 *    byte count and hash are checked and its turns of the range are read
 *    and served. On another device, where the private partition is not
 *    held, or for a log gone or changed, nothing is served.
 *  - **The answer** is the value `{ candidates: [ { title, quotes: [ {
 *    turn, role, quote, stance } ] } ] }` and nothing else. Its apply
 *    writes only through `intakeCandidates` on the `queue` channel, with
 *    the turns of the log as read before the pass as the source
 *    (`boardReads` of its context), never the item's: a log gone or
 *    changed ends the item `rejected:log-changed`, whose turns are offered
 *    again, and an apply with no reads leaves the item accepted: every quote is checked in the turn
 *    and role it claims, a candidate lands in Inbox with the project the
 *    producer found for the log, and the answer names no column, state,
 *    project or card. An answer that is malformed, holds an unknown field,
 *    names a turn outside the offered range, passes a bound
 *    ({@link BOARD_CANDIDATES_MAX}, {@link BOARD_CANDIDATE_QUOTES_MAX},
 *    {@link BOARD_CANDIDATES_ANSWER_MAX_CHARS}) or holds a quote the intake
 *    refuses writes nothing and ends its item with the single effect
 *    `rejected:<reason>`; nothing of it is cut and written. An item met on
 *    a device other than the one its payload names ends
 *    `rejected:other-device`, and its recheck there cancels it.
 *
 * The operation is built by `src/core/maintenance/board-dream-work.ts`, which registers it and
 * holds the prefix of the terminal effect.
 */

import type {
  DreamPlace,
  DreamWorkAnswer,
  DreamWorkContext,
  DreamWorkInput,
  DreamWorkItem,
  DreamWorkOperation,
} from "../dream/index.ts";
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";

import { readLineageLedger } from "../audit/lineage/ledger.ts";
import { resolveSessionLineage } from "../audit/lineage/resolve.ts";
import {
  requireBoardHost,
  requirePolicyOperations,
  requireSessionHost,
  type SessionHost,
} from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import type { StoreHandle } from "../store/store-open.ts";
import {
  BOARD_CANDIDATES_OPERATION,
  BOARD_TOPIC_READS,
  boardItemSpec,
  PRODUCE_DREAM,
  produceBoardItem,
  requireBoardDream,
  boardTopicsOf,
  requireBoardWorkDeps,
  requireDreamWork,
  servedTurns,
  type BoardDreamFunctions,
  type BoardTopicReads,
  type BoardWorkDeps,
} from "./board-item-spec.ts";
import { BOARD_TITLE_MAX_CHARS, type ProjectVia } from "./constants.ts";
import {
  INTAKE_GENERATED_SOURCE,
  INTAKE_QUOTE_MISSING,
  intakeCandidates,
  QUOTE_STANCES,
  type IntakeItem,
  type IntakeQuote,
} from "./intake.ts";
import { readSessionTurns, type SourceTurn } from "./provenance.ts";
import { boardHeld, configPathOption } from "./read.ts";
import { hashRegularPrefix, realPathKeyLookup, realPathResolver } from "../fs/index.ts";
import {
  OFFER_UNREAD_PASSES,
  offerOpen,
  offerRange,
  offerReturned,
  readScanLedger,
  reconcileOffers,
  writeScanLedger,
  type OfferQueueFold,
  type ScanLedger,
  type ScanOutstanding,
  type ScanEntry,
  type ScanPlace,
} from "./scan-ledger.ts";

/** The most candidates one answer holds (the most logs one pass offers, design D8). */
export const BOARD_CANDIDATES_MAX = 20;
/** The most quotes one candidate holds. */
export const BOARD_CANDIDATE_QUOTES_MAX = 10;
/** The most characters of one answer's JSON (as the rollup note's bound, `rollup-work.ts`). */
export const BOARD_CANDIDATES_ANSWER_MAX_CHARS = 64_000;

/** The fixed reasons of the terminal effect, besides the intake's own codes. */
export const CANDIDATES_REJECT = Object.freeze({
  malformed: "malformed-answer",
  unknownField: "unknown-field",
  outsideRange: "turn-outside-range",
  tooLarge: "answer-too-large",
  tooManyCandidates: "too-many-candidates",
  tooManyQuotes: "too-many-quotes",
  otherDevice: "other-device",
  /** The log was gone or changed at the apply: its turns are offered again (`OFFER_RETURNED_EFFECTS`). */
  logChanged: "log-changed",
});

/**
 * A log an item points to, as read now: its byte count, the hash of
 * those bytes and its turns through the session adapters, or `changed`
 * (gone, shorter than the item's bytes or its range, or other bytes);
 * `unreached` when its bytes are the same and the adapter's turns no
 * longer reach the range's last turn.
 */
export type BoardPointedLog =
  | {
      readonly size: number;
      readonly hash: string;
      readonly adapter: string;
      readonly turns: ReadonlyArray<SourceTurn>;
    }
  | { readonly changed: true; readonly unreached?: true };

/**
 * Read the log at `path` an item's `payload` points to: the byte count and
 * the hash first, then the turns up to the offer's last turn, which they
 * must reach, those of its range kept (a log grown since costs no more);
 * `null` while it cannot be read whole now, or once `stop` answers `true`.
 */
export async function readPointedLog(
  path: string,
  payload: Readonly<Record<string, unknown>>,
  sessions: SessionHost,
  stop?: () => boolean,
): Promise<BoardPointedLog | null> {
  const host = requireSessionHost(sessions, "readPointedLog", ["detectAdapterFromHead"]);
  const changed = { changed: true as const };
  const size = Number(payload["size"]);
  try {
    lstatSync(path);
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? changed : null;
  }
  const prefix = hashRegularPrefix(path, size);
  if (prefix === null) return null;
  if ("short" in prefix || prefix.hash !== payload["hash"]) return changed;
  const from = Number(payload["from"]);
  const to = Number(payload["to"]);
  const read = await readSessionTurns(path, host, {
    until: to,
    ...(stop !== undefined ? { stop } : {}),
  });
  if (read === null || read.cut === true) return null;
  if (!read.turns.some((t) => t.index === to)) return { changed: true, unreached: true };
  const turns = read.turns.filter((t) => t.index >= from);
  return { size, hash: prefix.hash, adapter: read.adapter, turns };
}

/** The most item ids {@link unreachedItems} keeps for one store; its oldest are dropped first. */
const UNREACHED_KEPT = 1000;

/**
 * The items, by the id of their store, whose log this process read with
 * the same bytes and fewer turns than their range (lead ruling on the
 * report of WP14's third part, part A point 3): they can never be served,
 * so their recheck answers `null` and the queue closes them as stale on
 * their own device. The recheck is synchronous and the session adapters
 * read only asynchronously, so the serve's read is kept here; it is a fact
 * of this build's adapters, true for the life of the process. A later
 * serve finds a dropped id again. Each store has its own bound, so the
 * items of one brain never drop those of another the same process serves.
 */
const unreachedItems = new Map<string, Set<string>>();

function markUnreached(storeId: string, id: string): void {
  const items = unreachedItems.get(storeId) ?? new Set<string>();
  unreachedItems.set(storeId, items);
  items.delete(id);
  items.add(id);
  if (items.size > UNREACHED_KEPT) items.delete(items.values().next().value!);
}

/** What the launched agent is handed for `item`: its pointer with the turns read from the log now. */
async function serveCandidates(
  item: DreamWorkItem,
  context: DreamWorkContext,
): Promise<Readonly<Record<string, unknown>> | null> {
  const boardHost = requireBoardHost(context.boardHost, "board-candidates serve", [
    "sessions.detectAdapterFromHead",
  ]);
  const payload = item.body.payload;
  if (payload["device"] !== context.store.device) return null;
  if (privateWithheld() || !boardHeld(context.store)) return null;
  const read = await readPointedLog(item.body.subject, payload, boardHost.sessions);
  if (read !== null && "unreached" in read) markUnreached(context.store.storeId, item.id);
  if (read === null || "changed" in read) return null;
  return { ...payload, ...servedTurns(read.turns, Number(payload["from"]), Number(payload["to"])) };
}

/** The intake's refusals that end an item: what the answer said cannot be applied. */
const TERMINAL_INTAKE_REASONS: ReadonlySet<string> = new Set([
  INTAKE_QUOTE_MISSING,
  INTAKE_GENERATED_SOURCE,
]);

/** The warning of a pass whose ledger could not be written. */
export const BOARD_SCAN_LEDGER_UNWRITTEN = "board-scan-ledger-unwritten";

/** The warning of a pass that reached no new turn of the log it gave the most time to. */
export const BOARD_LOG_NOT_REACHED = "board-log-not-reached";

/** One admitted log as read before the pass: what its offer is built from. */
export interface BoardOfferLog {
  readonly path: string;
  /** Where its turns were read, when not at `path` (the enumeration's `readPath`). */
  readonly readPath?: string;
  /** Its byte count as the enumeration found it; absent when not known. */
  readonly size?: number;
  readonly session: string;
  /** The runtime the log is of (`claude`, `codex`, ...). */
  readonly runtime: string;
  readonly project: string | null;
  readonly projectVia: ProjectVia | null;
  readonly turns: ReadonlyArray<SourceTurn>;
  /**
   * The read of its turns was cut by its share of the time, so more may
   * follow: `first` for the log the pass gave the largest share, whose turns
   * are offered as far as they were read; `later` for one after it, offered
   * only when what was read fills an offer. Absent: read whole.
   */
  readonly cut?: "first" | "later";
}

/** The `board-candidates` items of this device's log `path` in `fold`. */
function offersOf(fold: OfferQueueFold, path: string, device: string) {
  return [...fold.items.entries()].filter(
    ([, item]) =>
      item.body?.operation === BOARD_CANDIDATES_OPERATION &&
      item.body.subject === path &&
      item.body.payload["device"] === device,
  );
}

/** The logs this device's `board-candidates` items in `fold` name, as their subjects spell them. */
function offerSubjects(fold: OfferQueueFold, device: string): string[] {
  const out: string[] = [];
  for (const item of fold.items.values()) {
    if (item.body?.operation !== BOARD_CANDIDATES_OPERATION) continue;
    if (item.body.payload["device"] !== device) continue;
    out.push(item.body.subject);
  }
  return out;
}

/** The open offer of this device's log `path` in `fold`, as the ledger records one; `null` for none. */
function openOfferOf(fold: OfferQueueFold, path: string, device: string): ScanOutstanding | null {
  const found = offersOf(fold, path, device).find(([, item]) => offerOpen(item));
  if (found === undefined) return null;
  const [id, item] = found;
  return {
    item: id,
    from: Number(item.body!.payload["from"]),
    to: Number(item.body!.payload["to"]),
    hash: item.body!.input_hash,
  };
}

/**
 * The highest last turn of the finished offers of this device's log `path`
 * in `fold`, an offer whose effect returned its turns left out; `null` for
 * none (review of WP14, ruling 3).
 */
function completedOf(fold: OfferQueueFold, path: string, device: string): number | null {
  let completed: number | null = null;
  for (const [, item] of offersOf(fold, path, device)) {
    if (item.state !== "finished" || offerReturned(item)) continue;
    const to = Number(item.body!.payload["to"]);
    if (Number.isInteger(to) && (completed === null || to > completed)) completed = to;
  }
  return completed;
}

/** What {@link offerSessionLogs} calls of the pass. */
export const OFFER_DREAM = Object.freeze([...PRODUCE_DREAM, "recheckAccepted"] as const);

/**
 * Offer the next range of each of `logs` (see the module docblock); how
 * many items were produced, and the warnings. `pointed` is what the reads
 * before the pass found of each open offer's log, by item id: read (`true`)
 * or not readable now (`false`). `scanAfter` is where a scan of the logs cut
 * by its time ended, kept in the ledger for the next pass; `null` for none
 * to keep. Never throws past a read or a write that fails: the
 * caller guards it.
 */
export function offerSessionLogs(input: {
  readonly vault: string | null;
  readonly place: DreamPlace;
  readonly store: StoreHandle;
  readonly logs: ReadonlyArray<BoardOfferLog>;
  readonly pointed?: ReadonlyMap<string, boolean>;
  readonly scanAfter?: ScanPlace | null;
  readonly dream: Pick<BoardDreamFunctions, (typeof OFFER_DREAM)[number]>;
  readonly topics: BoardTopicReads;
}): {
  readonly produced: number;
  readonly warnings: ReadonlyArray<{ code: string; message: string }>;
} {
  const dream = requireBoardDream(input.dream, "offerSessionLogs", OFFER_DREAM);
  const { vault, place, store, logs, topics } = input;
  requirePolicyOperations(topics, BOARD_TOPIC_READS, "offerSessionLogs");
  const warnings: Array<{ code: string; message: string }> = [];
  const before = readScanLedger(store.storeId);
  const queued = dream.readDreamWork(store);
  let ledger = reconcileOffers(before, { items: queued.items, unreadable: queued.unreadable });
  let produced = 0;
  const stale: string[] = [];
  if (queued.unreadable.length === 0) {
    const entries: Record<string, ScanEntry> = { ...ledger.entries };
    const offered: Record<string, number> = { ...ledger.offered };
    // The open offers whose log the pass could or could not read (ruling 4).
    for (const [path, entry] of Object.entries(entries)) {
      const read =
        entry.outstanding === null ? undefined : input.pointed?.get(entry.outstanding.item);
      if (read === undefined) continue;
      const { unread: _unread, ...rest } = entry;
      const unread = read ? 0 : (entry.unread ?? 0) + 1;
      entries[path] = unread > 0 ? { ...rest, unread } : rest;
      if (unread >= OFFER_UNREAD_PASSES) stale.push(entry.outstanding!.item);
    }
    // A log is kept under the spelling its progress was recorded with: its
    // ledger entry's, else its offers' subject, else its path now. A root
    // this release newly finds (a sibling profile folder) can spell a log
    // an older release recorded otherwise; the old key still counts for it
    // by real path, each key resolved once a pass after a first miss, and
    // nothing is rewritten (change session-log-profiles, review round 2,
    // finding 16).
    const realOf = realPathResolver();
    const entryKey = realPathKeyLookup(Object.keys(entries), realOf);
    let subjectKey: ((path: string) => string | undefined) | null = null;
    const keyOf = (path: string): string => {
      const recorded = entryKey(path);
      if (recorded !== undefined) return recorded;
      subjectKey ??= realPathKeyLookup(offerSubjects(queued, store.device), realOf);
      return subjectKey(path) ?? path;
    };
    for (const log of logs) {
      const key = keyOf(log.path);
      let entry = entries[key];
      // A ledger lost: what was completed is seeded from the finished offers (ruling 3).
      if (entry === undefined) {
        const completed = completedOf(queued, key, store.device);
        if (completed !== null) entry = entries[key] = { completed, outstanding: null };
      }
      // An open offer: no second item for the log.
      if (entry !== undefined && entry.outstanding !== null) continue;
      // An open item the ledger lost the record of (ruling 2): recorded, nothing produced.
      const open = openOfferOf(queued, key, store.device);
      if (open !== null) {
        entries[key] = { completed: entry?.completed ?? null, outstanding: open };
        continue;
      }
      const range = offerRange(log, entry);
      if (range === null) {
        if (log.cut === "first") {
          warnings.push({
            code: BOARD_LOG_NOT_REACHED,
            message:
              "a session log of this machine is too long, or too slow to read, for the time the " +
              "pass had for it: its next turns were not reached and are not offered. Raise " +
              "safeguard_timeout_dream_seconds",
          });
        }
        continue;
      }
      // Whether the range ends where the read did, not where an offer is full or the log ends.
      const cutShort = log.cut !== undefined && range.to === log.turns.at(-1)?.index;
      if (cutShort && log.cut === "later") continue;
      const made = produceBoardItem(store, {
        vault,
        place,
        dream,
        topics,
        operation: BOARD_CANDIDATES_OPERATION,
        subject: key,
        offer: {
          ...range,
          // The item is hashed at the file its turns were read from, not at
          // the spelling it is kept under: a link in that spelling changed
          // since binds no other transcript, and the serve, which reads the
          // subject, finds such a change.
          read: log.readPath ?? log.path,
          session: log.session,
          runtime: log.runtime,
          project: log.project,
          projectVia: log.projectVia,
        },
      });
      if (made.status === "none") continue;
      const completed = entry?.completed ?? null;
      entries[key] =
        made.status === "finished"
          ? { completed: range.to, outstanding: null }
          : {
              completed,
              outstanding: { item: made.id, from: range.from, to: range.to, hash: made.inputHash },
            };
      // The log's size when the range reaches its last turn: every turn of it offered (ruling 5).
      if (!cutShort && range.to === log.turns.at(-1)?.index && log.size !== undefined) {
        offered[key] = log.size;
      } else {
        delete offered[key];
      }
      if (made.status === "produced") produced += 1;
    }
    const { offered: _offered, ...rest } = ledger;
    ledger = { ...rest, entries, ...(Object.keys(offered).length > 0 ? { offered } : {}) };
  }
  if (input.scanAfter !== undefined) {
    const { scanAfter: _scanAfter, ...rest } = ledger;
    ledger = input.scanAfter === null ? rest : { ...rest, scanAfter: input.scanAfter };
  }
  const written = (l: ScanLedger): string =>
    JSON.stringify([l.entries, l.offered ?? {}, l.scanAfter ?? null]);
  if (written(before) !== written(ledger)) {
    const answer = writeScanLedger(store.storeId, ledger);
    if (!answer.written)
      warnings.push({ code: BOARD_SCAN_LEDGER_UNWRITTEN, message: answer.warning });
  }
  // An accepted offer at the bound is rechecked now (its recheck reads the ledger just
  // written and answers null); a waiting one is closed by its next take (ruling 4).
  const accepted = stale.filter((id) => queued.items.get(id)?.state === "accepted");
  if (accepted.length > 0) {
    const owner = dream.readDreamOwner(store).owner;
    if (owner !== null && owner.device === store.device) {
      const queue = dream.dreamQueueForPass(store, owner, {
        vault,
        place,
        writer: "o2b",
        boardTopics: topics,
      });
      dream.recheckAccepted(queue, accepted);
    }
  }
  return { produced, warnings };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const CANDIDATE_FIELDS: ReadonlySet<string> = new Set(["title", "quotes"]);
const QUOTE_FIELDS: ReadonlySet<string> = new Set(["turn", "role", "quote", "stance"]);
const STANCES: ReadonlySet<string> = new Set(QUOTE_STANCES);

interface ParsedCandidate {
  readonly title: string;
  readonly quotes: ReadonlyArray<IntakeQuote>;
}

const reject = (reason: string) => ({ reject: reason });

/** The candidates of `answer` for the range `from` to `to`, or the reason it ends rejected. */
function parseAnswer(
  answer: DreamWorkAnswer,
  from: number,
  to: number,
): { readonly candidates: ReadonlyArray<ParsedCandidate> } | { readonly reject: string } {
  let value: unknown = answer.value;
  if (value === undefined && typeof answer.text === "string") {
    if (answer.text.length > BOARD_CANDIDATES_ANSWER_MAX_CHARS) {
      return reject(CANDIDATES_REJECT.tooLarge);
    }
    try {
      value = JSON.parse(answer.text);
    } catch {
      return reject(CANDIDATES_REJECT.malformed);
    }
  }
  if (JSON.stringify(value ?? null).length > BOARD_CANDIDATES_ANSWER_MAX_CHARS) {
    return reject(CANDIDATES_REJECT.tooLarge);
  }
  if (!isObject(value)) return reject(CANDIDATES_REJECT.malformed);
  if (Object.keys(value).some((key) => key !== "candidates")) {
    return reject(CANDIDATES_REJECT.unknownField);
  }
  const list = value["candidates"];
  if (!Array.isArray(list)) return reject(CANDIDATES_REJECT.malformed);
  if (list.length > BOARD_CANDIDATES_MAX) return reject(CANDIDATES_REJECT.tooManyCandidates);
  const candidates: ParsedCandidate[] = [];
  for (const raw of list as unknown[]) {
    if (!isObject(raw)) return reject(CANDIDATES_REJECT.malformed);
    if (Object.keys(raw).some((key) => !CANDIDATE_FIELDS.has(key))) {
      return reject(CANDIDATES_REJECT.unknownField);
    }
    const title = raw["title"];
    if (
      typeof title !== "string" ||
      title.trim() === "" ||
      /[\r\n]/u.test(title) ||
      title.length > BOARD_TITLE_MAX_CHARS
    ) {
      return reject(CANDIDATES_REJECT.malformed);
    }
    const quotes = raw["quotes"];
    if (!Array.isArray(quotes) || quotes.length === 0) return reject(CANDIDATES_REJECT.malformed);
    if (quotes.length > BOARD_CANDIDATE_QUOTES_MAX) return reject(CANDIDATES_REJECT.tooManyQuotes);
    const checked: IntakeQuote[] = [];
    for (const q of quotes as unknown[]) {
      if (!isObject(q)) return reject(CANDIDATES_REJECT.malformed);
      if (Object.keys(q).some((key) => !QUOTE_FIELDS.has(key))) {
        return reject(CANDIDATES_REJECT.unknownField);
      }
      const { turn, role, quote, stance } = q;
      if (
        !Number.isInteger(turn) ||
        (role !== "user" && role !== "assistant") ||
        typeof quote !== "string" ||
        typeof stance !== "string" ||
        !STANCES.has(stance)
      ) {
        return reject(CANDIDATES_REJECT.malformed);
      }
      if ((turn as number) < from || (turn as number) > to) {
        return reject(CANDIDATES_REJECT.outsideRange);
      }
      checked.push({
        turn: turn as number,
        role,
        quote,
        stance: stance as IntakeQuote["stance"] & string,
      });
    }
    candidates.push({ title: title.trim(), quotes: checked });
  }
  return { candidates };
}

/** The session's lineage root, trimmed and NFC: the vault's lineage ledger's, else the session; `null` for none. */
function lineageRootOf(
  vault: string | null,
  session: string,
  configPath: string | undefined,
): string | null {
  const id = session.normalize("NFC").trim();
  if (id === "") return null;
  if (vault === null) return id;
  try {
    const ledger = readLineageLedger(vault, configPathOption(configPath));
    const root = resolveSessionLineage({ sessionId: id }, { ledger })
      .rootId.normalize("NFC")
      .trim();
    return root === "" ? null : root;
  } catch {
    return id;
  }
}

/** The fixed words of an apply whose log was not read before the pass: the item stays accepted. */
const NOT_READ = `${BOARD_CANDIDATES_OPERATION}: the session log was not read before this pass; the item waits for the next`;

/** The retry key of the `n`th candidate of `item`: from the item id and its quotes (design D6.4.1). */
function retryOf(item: DreamWorkItem, candidate: ParsedCandidate): string {
  const digest = createHash("sha256")
    .update(`${item.id}\u0000${JSON.stringify(candidate.quotes)}`)
    .digest("hex");
  return `dream:${digest.slice(0, 32)}`;
}

/** The `board-candidates` operation, its terminal effect spelled by `rejected`. */
export function boardCandidatesOperation(deps: BoardWorkDeps): DreamWorkOperation {
  requireBoardWorkDeps(deps, "boardCandidatesOperation");
  return {
    name: BOARD_CANDIDATES_OPERATION,
    closedPredecessor: "release",
    text: true,
    deviceBound: true,
    checksInputItself: true,
    serve: serveCandidates,
    // Every answer reaches apply, which ends one it cannot apply in the one terminal path.
    validate: () => null,
    currentInput(item: DreamWorkItem, context: DreamWorkContext): DreamWorkInput | null {
      const { dreamWorkInputHash } = requireDreamWork(context.work, "board-candidates input");
      const topics = boardTopicsOf(context, "board-candidates input");
      const payload = item.body.payload;
      if (payload["device"] !== context.store.device) return null;
      // A read that cannot be made now is no subject gone (review of WP14, ruling 8).
      if (privateWithheld() || !boardHeld(context.store)) {
        return { unavailable: true, input_hash: item.body.input_hash };
      }
      // The same bytes, read into turns that no longer reach the range: never served.
      if (unreachedItems.get(context.store.storeId)?.has(item.id) === true) return null;
      // A log no pass could read three times running: closed as stale (ruling 4).
      const entry = readScanLedger(context.store.storeId).entries[item.body.subject];
      if (entry?.outstanding?.item === item.id && (entry.unread ?? 0) >= OFFER_UNREAD_PASSES) {
        return null;
      }
      const built = boardItemSpec(
        context.store,
        BOARD_CANDIDATES_OPERATION,
        item.body.subject,
        topics,
        {
          from: Number(payload["from"]),
          to: Number(payload["to"]),
          size: Number(payload["size"]),
        },
      );
      if (built === null) return null;
      if ("unavailable" in built) return { unavailable: true, input_hash: item.body.input_hash };
      return dreamWorkInputHash(built.input) === item.body.input_hash
        ? { input_hash: item.body.input_hash }
        : null;
    },
    apply(item: DreamWorkItem, answer: DreamWorkAnswer, context: DreamWorkContext): string[] {
      const boardHost = requireBoardHost(context.boardHost, "board-candidates apply", [
        "sessions.detectAdapterFromHead",
        "view.configuredViewTargetDir",
      ]);
      const { foldTopics } = boardTopicsOf(context, "board-candidates apply");
      const payload = item.body.payload;
      if (payload["device"] !== context.store.device) {
        return [deps.rejected(CANDIDATES_REJECT.otherDevice)];
      }
      const from = Number(payload["from"]);
      const to = Number(payload["to"]);
      const parsed = parseAnswer(answer, from, to);
      if ("reject" in parsed) return [deps.rejected(parsed.reject)];
      // The turns come from the log as read before the pass, never from the item.
      const read =
        context.boardReads?.storeId === context.store.storeId
          ? context.boardReads.applied?.get(item.id)
          : undefined;
      if (read === undefined) throw new Error(NOT_READ);
      if (
        "changed" in read ||
        read.size !== Number(payload["size"]) ||
        read.hash !== payload["hash"]
      ) {
        return [deps.rejected(CANDIDATES_REJECT.logChanged)];
      }
      const project = typeof payload["project"] === "string" ? payload["project"] : null;
      const via = payload["project_via"];
      const runtime = typeof payload["runtime"] === "string" ? payload["runtime"] : "session";
      const items: IntakeItem[] = parsed.candidates.map((candidate) => ({
        title: candidate.title,
        debtor: candidate.quotes.some((q) => q.stance === "request")
          ? "user"
          : candidate.quotes.some((q) => q.stance === "promise")
            ? `agent:${runtime}`
            : "user",
        quotes: candidate.quotes,
        origin: "candidate",
        ...(project !== null ? { project } : {}),
        ...(project !== null && (via === "linked" || via === "repository")
          ? { projectVia: via }
          : {}),
        retry: retryOf(item, candidate),
      }));
      const session = typeof payload["session"] === "string" ? payload["session"] : "";
      const intake = intakeCandidates(
        context.vault,
        {
          kind: "session",
          session,
          path: item.body.subject,
          turns: read.turns.filter((t) => t.index >= from && t.index <= to),
          adapter: read.adapter,
          lineageRoot: lineageRootOf(context.vault, session, context.place.configPath),
        },
        items,
        {
          channel: "queue",
          agent: answer.agent,
          readable: () => false,
          store: context.store,
          boardHost,
          configPath: context.place.configPath,
          foldTopics,
        },
      );
      if (intake.refused !== null && intake.written.length === 0) {
        if (TERMINAL_INTAKE_REASONS.has(intake.refused.reason)) {
          return [deps.rejected(intake.refused.reason)];
        }
        // Not the answer's fault (a shard that cannot be read, a write that failed):
        // the item stays accepted and the next pass applies it again.
        throw new Error(`${BOARD_CANDIDATES_OPERATION}: ${intake.refused.reason}`);
      }
      return [...intake.written];
    },
  };
}
