import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { deviceLocalStateRoot, vaultKey } from "../state/layout.ts";
import { acquireProcessLock } from "../store/process-lock.ts";
import { atomicWriteFileSync } from "../fs-atomic.ts";
import { neutralizeSingleLine } from "../brain/policy/untrusted-source.ts";
import { logDayReader, WHOLE_LOG, wholeLogPassServes } from "../audit/log-days.ts";
import { findNewestEvent, type NewestEventQuestion } from "../store/read/newest-events.ts";
import { workrunPath, WORKRUN_PHASE } from "../dream/dream-workrun.ts";
import type { BrainLogEntry } from "../brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../paths/index.ts";
import type { QuietQuestion, BoardStoreSource, SessionBoardSource } from "../board/index.ts";
import {
  QUIET_QUESTIONS_MORE_COMMAND,
  quietCardQuestions,
  quietTitlesFence,
} from "../board/dream-step.ts";
import { quietNoticeShownToday, recordQuietNoticeDay } from "../board/quiet-notice-day.ts";
import { boardShardsUnread, requireBoardStoreSource } from "../board/read.ts";
import { MissingOperationError } from "../paths/index.ts";
import { boardSessionStore } from "../board/session-block.ts";
import { TRANSPORT_REACH, type TransportReach } from "../paths/index.ts";

const DELIVERED_LIMIT = 20;
const BRIEF_LIMIT = 600;
/** The most quiet questions the session-start notice names (lead ruling on the report of WP12, item 3a). */
export const QUIET_NOTICE_NAMED = 3;
/** The first words of the quiet questions in the notice. */
export const QUIET_NOTICE_HEAD = "Quiet cards on the board:";
const DREAM_EVENT_TYPES = new Set<string>([BRAIN_LOG_EVENT_KIND.dream]);
type ChangeKind = "new_unconfirmed" | "confirmed" | "retired";

export interface DreamDigestBrief {
  readonly key: string;
  readonly text: string;
  /**
   * Set when the notice holds the board's quiet questions (a local
   * reader's only, design L4.3): the store whose board they are of, and
   * the same notice without them, the pending dream digest or `null` when
   * only they make it pending.
   */
  readonly quiet?: {
    readonly storeId: string;
    readonly without: DreamDigestBrief | null;
  };
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return value.length > 0 ? [value] : [];
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
    : [];
}

export function renderDigestBrief(entry: BrainLogEntry): DreamDigestBrief | null {
  const key = entry.body["run_id"];
  if (
    entry.eventType !== BRAIN_LOG_EVENT_KIND.dream ||
    typeof key !== "string" ||
    key.length === 0
  ) {
    return null;
  }
  const groups: ReadonlyArray<readonly [ChangeKind, string]> = [
    ["new_unconfirmed", "New"],
    ["confirmed", "confirmed"],
    ["retired", "retired"],
  ];
  const changes = groups.flatMap(([field]) =>
    strings(entry.body[field]).map((value) => [field, value] as const),
  );
  if (changes.length === 0) return null;
  const counts = groups
    .map(([field, label]) => `${label} ${strings(entry.body[field]).length}`)
    .join(", ");
  const command = "full: o2b brain digest";
  const prefix = `Dream digest: ${counts}\n`;
  const lines: string[] = [];
  for (const [, raw] of changes.slice(0, 5)) {
    const room = BRIEF_LIMIT - prefix.length - command.length - lines.join("\n").length - 3;
    if (room < 8) break;
    const value = neutralizeSingleLine(raw).slice(0, room - 2);
    if (value.length > 0) lines.push(`- ${value}`);
  }
  const text = `${prefix}${lines.length > 0 ? `${lines.join("\n")}\n` : ""}${command}`;
  return { key, text: text.slice(0, BRIEF_LIMIT) };
}

function ledgerPath(vault: string, configPath?: string): string {
  return join(deviceLocalStateRoot(configPath), "dream-trigger", `${vaultKey(vault)}.digest.json`);
}

function readKeys(path: string): string[] {
  if (!existsSync(path)) return [];
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (
      typeof value !== "object" ||
      value === null ||
      !Array.isArray((value as { keys?: unknown }).keys)
    ) {
      return [];
    }
    return (value as { keys: unknown[] }).keys
      .filter((key): key is string => typeof key === "string")
      .slice(-DELIVERED_LIMIT);
  } catch {
    return [];
  }
}

/** The passes that changed rules, by their run. Raise `version` with every change of what a brief is made of. */
const CHANGED_DREAMS: NewestEventQuestion = {
  name: "changed-dreams",
  version: 1,
  range: WHOLE_LOG,
  eventTypes: DREAM_EVENT_TYPES,
  nameOf: (entry) => renderDigestBrief(entry)?.key ?? null,
};

/**
 * The digest of the newest pass that changed rules and is finished on this
 * device: from what the verified prefixes of the log yielded and what was
 * appended since (change lighter-faster-context, design D6.4), else from a
 * whole reading of the log. A session start reads the whole log for its
 * other digests, so there the line comes from that one reading: proving and
 * making the memory beside it would only add to the wait. Whether a pass is
 * finished is looked at anew each time.
 */
function latestChangedDigest(vault: string, configPath?: string): DreamDigestBrief | null {
  const newest = wholeLogPassServes(DREAM_EVENT_TYPES)
    ? null
    : findNewestEvent(CHANGED_DREAMS, (runId) => finalizedWorkrun(vault, runId), {
        vault,
        ...(configPath !== undefined ? { configPath } : {}),
      });
  if (newest !== null) return newest.entry === null ? null : renderDigestBrief(newest.entry);
  const reader = logDayReader(vault, {
    eventTypes: DREAM_EVENT_TYPES,
    ...(configPath !== undefined ? { configPath } : {}),
  });
  for (const date of [...reader.dates].toReversed()) {
    const entries = reader.day(date).entries;
    for (const entry of [...entries].toReversed()) {
      const brief = renderDigestBrief(entry);
      if (brief !== null && finalizedWorkrun(vault, brief.key)) return brief;
    }
  }
  return null;
}

function finalizedWorkrun(vault: string, runId: string): boolean {
  try {
    const lines = readFileSync(workrunPath(vault, runId), "utf8").split("\n").filter(Boolean);
    const last: unknown = JSON.parse(lines.at(-1) ?? "null");
    return (
      typeof last === "object" &&
      last !== null &&
      (last as { phase?: unknown }).phase === WORKRUN_PHASE.finalized
    );
  } catch {
    return false;
  }
}

/**
 * The key of a notice that holds quiet questions only. It is never recorded
 * in the delivered digests, so nothing derived from a card is persisted
 * there; the day such a notice was shown is kept apart, a date and nothing
 * else (`quiet-notice-day.ts`).
 */
export const BOARD_QUIET_DIGEST_KEY = "board-quiet";

/** The pointer every dream digest notice ends in. */
const DIGEST_POINTER = "full: o2b brain digest";

/**
 * `brief` (the pending dream digest, or none) with the board's quiet
 * questions after it, ending in the pointer to the full digest (change
 * task-board, design D10.1): their number; the first
 * {@link QUIET_NOTICE_NAMED} of them, their titles inside one
 * untrusted-content fence and one keep line per card that holds its
 * identity only, so no title stands beside a command (review of WP12,
 * ruling 4); one line with the number left and the command that shows
 * them all. The notice keeps within its limit by whole lines, never cut
 * inside one (review of WP13, finding 2): fewer questions are named
 * first, then the line with the number left goes, then the quiet head;
 * the dream digest's own text and the pointer always stay whole. The
 * brief's own pointer is taken off only when the brief ends with it, and
 * a brief that does not (its own cut took it) keeps every character, the
 * pointer after it. With no quiet line left the notice carries no `quiet`
 * part, so its delivery is not the day the questions were shown.
 */
export function withQuietQuestions(
  brief: DreamDigestBrief | null,
  questions: ReadonlyArray<QuietQuestion>,
  storeId: string,
): DreamDigestBrief {
  const own =
    brief === null
      ? ""
      : brief.text.endsWith(DIGEST_POINTER)
        ? brief.text.slice(0, -DIGEST_POINTER.length)
        : brief.text;
  const head = own.trimEnd() === "" ? [] : own.trimEnd().split("\n");
  /** The quiet part naming `named` questions, with the count line and the quiet head as asked. */
  const quiet = (named: number, countLine: boolean, quietHead: boolean): string[] => {
    if (!quietHead) return [];
    const shown = questions.slice(0, named);
    const left = questions.length - named;
    // A card deferred until a condition is kept or brought back, never deferred or closed.
    const deferred = questions.some((q) => q.reopen !== undefined);
    const asks = deferred
      ? "keep, defer or close each; keep or bring back a deferred one"
      : "keep, defer or close each";
    const line = (q: QuietQuestion): string =>
      q.reopen === undefined
        ? `- keep ${q.identity}: ${q.keep}`
        : `- keep ${q.identity}: ${q.keep}, or bring back: ${q.reopen}`;
    return [
      `${QUIET_NOTICE_HEAD} ${questions.length} (${asks})`,
      ...(named > 0 ? [quietTitlesFence(shown), ...shown.map(line)] : []),
      ...(countLine && left > 0 ? [`- ${left} more: ${QUIET_QUESTIONS_MORE_COMMAND}`] : []),
    ];
  };
  const render = (lines: ReadonlyArray<string>): string =>
    [...head, ...lines, DIGEST_POINTER].join("\n");
  const fits = (lines: ReadonlyArray<string>): boolean => render(lines).length <= BRIEF_LIMIT;
  let named = Math.min(QUIET_NOTICE_NAMED, questions.length);
  while (named > 0 && !fits(quiet(named, true, true))) named -= 1;
  const lines = fits(quiet(named, true, true))
    ? quiet(named, true, true)
    : fits(quiet(0, false, true))
      ? quiet(0, false, true)
      : [];
  // No quiet line left: the notice is the dream digest alone, and its
  // delivery does not count as the day the questions were shown.
  if (lines.length === 0 && brief !== null) return { key: brief.key, text: render(lines) };
  return {
    key: brief?.key ?? BOARD_QUIET_DIGEST_KEY,
    text: render(lines),
    quiet: { storeId, without: brief },
  };
}

/** The board of a local reader: read once by the caller, none, or the store to read it from. */
export type PendingBoard = SessionBoardSource | { readonly source: BoardStoreSource } | null;

/**
 * The pending quiet questions of this device's board for a local reader,
 * with the store they are of; `null` when there is none, below local
 * reach, where the board is not held (`board` given as `null`: the caller
 * found no board), and on any failure, which never takes the dream digest
 * down with it. With `onceADay` (no dream digest is pending, so only the
 * questions could make the notice pending), `null` on a day the day state
 * says, before the board is read (lead ruling on the hook cost report of
 * WP20, item 1). A read through the caller's source of the board (the
 * session start hook's) that finds this device's board whole with no quiet
 * question keeps today as the day state, so no later session start that
 * day reads the board for the notice (lead ruling on the hook fix report
 * of WP20, item 1); a board not read whole keeps nothing.
 */
function quietPart(
  vault: string,
  board: PendingBoard,
  now: Date,
  onceADay: boolean,
): { readonly questions: QuietQuestion[]; readonly storeId: string } | null {
  try {
    if (board === null) return null;
    const store = "source" in board ? boardSessionStore(board.source) : board.store;
    if (store === null) return null;
    if (onceADay && quietNoticeShownToday(store.storeId, now)) return null;
    const read = "source" in board ? undefined : board.readOnce();
    if (read === null) return null;
    const questions = quietCardQuestions(vault, {
      reach: TRANSPORT_REACH.local,
      now,
      store,
      ...("source" in board ? { source: board.source } : { foldTopics: board.foldTopics }),
      ...(read !== undefined ? { board: read } : {}),
    });
    if (questions.length > 0) return { questions, storeId: store.storeId };
    if (read !== undefined && boardShardsUnread(read.read.unreadable).length === 0) {
      recordQuietNoticeDay(store.storeId, now);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The dream digest notice not yet delivered, or `null`. `reach` is the
 * caller's (absent: below local reach): at `TRANSPORT_REACH.local` the
 * board's pending quiet questions join it and make it pending by
 * themselves; at any other reach they count for nothing (design L4.3). A
 * notice only the quiet questions make pending is pending once a UTC day
 * on this device: not again on a day the local hook already delivered it
 * or its read found nothing to ask (`quiet-notice-day.ts`), and on such a
 * day the board is not read.
 * `board` is the caller's source of this device's board (the session start
 * hook's, whose one read the ready titles share), `null` when the caller
 * found no board; a source of the store, the board is read here.
 */
export function pendingDreamDigest(
  vault: string,
  configPath?: string,
  reach?: TransportReach,
  board?: PendingBoard,
): DreamDigestBrief | null {
  const local = reach === TRANSPORT_REACH.local;
  if (local && board === undefined) {
    throw new MissingOperationError("pendingDreamDigest requires the board of a local reader");
  }
  if (local && board && "source" in board) {
    requireBoardStoreSource(board.source, "pendingDreamDigest", ["look"]);
  }
  let pending: DreamDigestBrief | null;
  try {
    const brief = latestChangedDigest(vault, configPath);
    pending =
      brief === null || readKeys(ledgerPath(vault, configPath)).includes(brief.key) ? null : brief;
  } catch {
    pending = null;
  }
  if (!local || board === undefined) return pending;
  const now = new Date();
  const quiet = quietPart(vault, board, now, pending === null);
  if (quiet === null) return pending;
  return withQuietQuestions(pending, quiet.questions, quiet.storeId);
}

export function recordDreamDigestDelivered(
  vault: string,
  key: string,
  configPath?: string,
): boolean {
  if (key === BOARD_QUIET_DIGEST_KEY) return true;
  const path = ledgerPath(vault, configPath);
  try {
    mkdirSync(dirname(path), { recursive: true });
    const release = acquireProcessLock(`${path}.lock`, {
      label: "dream digest delivery lock",
      remedy: "retry the session start or digest read",
    });
    try {
      const keys = readKeys(path);
      if (keys.includes(key)) return true;
      atomicWriteFileSync(
        path,
        JSON.stringify({ keys: [...keys, key].slice(-DELIVERED_LIMIT) }) + "\n",
      );
      return true;
    } finally {
      release();
    }
  } catch {
    return false;
  }
}
