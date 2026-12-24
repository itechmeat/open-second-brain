/**
 * Pure fold helpers for single-record notice replacement (change
 * pulse-notices, design D9.1, D9.2).
 *
 * One record — the successor's own `pulse-raise` or `pulse-transition`
 * (`edited`) carrying `replaces` — is the whole replacement. When the
 * fold adds that record, each predecessor that is at that point an open,
 * unanswered notice of the successor's project is ended by it (`withdrawn`,
 * `replacedBy` = successor, record's time, agent authority) and frozen
 * into the successor's history; every other claim is recorded in
 * `replacesLost`.
 *
 * Kept in a leaf module beside `fold.ts` so `fold.ts` stays near its
 * baseline line count.
 */

import type { StoreRecord } from "../store-engine/index.ts";
import { isUlid } from "../store-engine/index.ts";
import {
  pulseOneLine,
  type PulseAuthority,
  type PulseCloseState,
  type PulseItemKind,
} from "./constants.ts";
import { isoOf } from "./format.ts";
import type { PulseDiffOp, SnapshotReplacedNotice } from "./types.ts";
import { statedLanguage } from "./language-rule.ts";

/** Why a replacement claim on a predecessor did not hold at fold time (design D9.1). */
export type ReplaceLostReason =
  | "self"
  | "unknown"
  | "other-project"
  | "not-notice"
  | "answered"
  | "already-replaced"
  | "closed";

/** One replacement claim that did not hold when the successor record was folded. */
export interface FoldedReplacedLoss {
  readonly item: string;
  readonly reason: ReplaceLostReason;
}

/** Internal accumulator for a held replacement claim before tokens are walked. */
export interface ReplacedAcc {
  readonly item: string;
  readonly seq: number;
  readonly summary: string;
  readonly details: string | null;
  readonly replacedAt: number;
  /** Letters of the predecessor's project at `seq`, or `null` for a 2.2.0 number item. */
  readonly lettersAt: string | null;
}

/** One held replacement entry after the fold finishes, with frozen texts and token at replacement. */
export interface FoldedReplacedNotice {
  readonly item: string;
  readonly tokenAt: string;
  readonly summary: string;
  readonly details: string | null;
  readonly replacedAt: number;
}

/** Minimal close accumulator shape touched when ending a predecessor. */
export interface ReplaceableCloseAcc {
  readonly id: string;
  readonly ref: string;
  readonly state: PulseCloseState;
  readonly authority: PulseAuthority;
  readonly answer: string | null;
  readonly keepUntil: string | null;
  readonly checkpoint: string | null;
  readonly replacedBy: string | null;
  readonly at: number;
  readonly device: string;
  readonly seq: number;
}

/** Minimal round accumulator shape checked and mutated by a replacement claim. */
export interface ReplaceableRoundAcc {
  readonly closes: ReplaceableCloseAcc[];
  winner: ReplaceableCloseAcc | null;
  lastCloseSeq: number;
}

/** Minimal item accumulator shape needed to fold a replacement claim. */
export interface ReplaceableItemAcc {
  readonly id: string;
  readonly fields: { get(name: string): { readonly value: unknown } | undefined };
  readonly rounds: ReadonlyArray<ReplaceableRoundAcc>;
  readonly replaces: ReplacedAcc[];
  readonly replacesLost: FoldedReplacedLoss[];
  readonly diff: Array<{
    readonly id: string;
    readonly at: number;
    readonly op: PulseDiffOp;
    readonly text: string | null;
    readonly spoken_text: string | null;
    readonly language: string | null;
    readonly device: string;
    /** The write's own authority: the ending is the agent's (design D9.1, change pulse-spoken-name). */
    readonly authority: PulseAuthority;
    /** Whether the sentence is the record's own; as in the fold's entries (change pulse-spoken-ear). */
    readonly fixed: boolean;
    /** The semantic marker of the record; a replacement carries none. */
    readonly via: "seen" | null;
    /** A replacement holds no answer and no reason. */
    readonly answer: string | null;
    readonly reason: string | null;
    readonly seq: number;
  }>;
  updatedAt: number;
  updatedDevice: string;
}

/** Minimal context `fold.ts` hands {@link applyReplaces} to keep `fold.ts` concise. */
export interface ReplaceFoldLookup {
  readonly items: ReadonlyMap<string, ReplaceableItemAcc>;
  readonly groupKeyOf: (acc: ReplaceableItemAcc) => string;
  readonly lettersOf: (acc: ReplaceableItemAcc) => string | null;
  readonly roundStatusOf: (round: ReplaceableRoundAcc) => "open" | "answered" | "closed";
}

/**
 * Apply an edit's `replaces` claims and advance `noticeChangedAt` when
 * displayed content changed or a claim held (finding 6).
 */
export function applyEditReplaces(
  acc: ReplaceableItemAcc & { noticeChangedAt: number },
  before: NoticeDisplayView,
  raw: unknown,
  record: StoreRecord,
  ms: number,
  seq: number,
  changeText: string | null,
  spokenText: string | null,
  fixed: boolean,
  lookup: ReplaceFoldLookup,
): void {
  const held = applyReplacesClaim(acc, raw, record, ms, seq, changeText, spokenText, fixed, lookup);
  if (noticeContentChanged(before, noticeDisplayOf(acc), held) && ms > acc.noticeChangedAt) {
    acc.noticeChangedAt = ms;
  }
}

/**
 * Apply the `replaces` claims of `record` on `successor` in merged record
 * order. Returns how many claims held.
 */
export function applyReplacesClaim(
  successor: ReplaceableItemAcc,
  raw: unknown,
  record: StoreRecord,
  ms: number,
  seq: number,
  changeText: string | null,
  spokenText: string | null,
  fixed: boolean,
  lookup: ReplaceFoldLookup,
): number {
  const predecessorIds = Array.isArray(raw) ? raw.filter(isUlid) : [];
  if (predecessorIds.length === 0) return 0;
  const successorGroup = lookup.groupKeyOf(successor);
  let held = 0;
  for (const predId of predecessorIds) {
    if (predId === successor.id) {
      successor.replacesLost.push({ item: predId, reason: "self" });
      continue;
    }
    const pred = lookup.items.get(predId);
    if (pred === undefined) {
      successor.replacesLost.push({ item: predId, reason: "unknown" });
      continue;
    }
    if (lookup.groupKeyOf(pred) !== successorGroup) {
      successor.replacesLost.push({ item: predId, reason: "other-project" });
      continue;
    }
    const kind = pred.fields.get("kind")?.value as PulseItemKind | undefined;
    if (kind !== "notice") {
      successor.replacesLost.push({ item: predId, reason: "not-notice" });
      continue;
    }
    const round = pred.rounds.at(-1)!;
    const status = lookup.roundStatusOf(round);
    if (status === "answered") {
      successor.replacesLost.push({ item: predId, reason: "answered" });
      continue;
    }
    if (status === "closed") {
      const reason: ReplaceLostReason =
        round.winner?.replacedBy != null ? "already-replaced" : "closed";
      successor.replacesLost.push({ item: predId, reason });
      continue;
    }
    // Predecessor is an open, unanswered notice of the successor's project:
    // end it with agent authority at the successor record's time and freeze its texts.
    const summary = pred.fields.get("summary")!.value as string;
    const details = pred.fields.get("details")!.value as string | null;
    const close: ReplaceableCloseAcc = {
      id: record.id,
      ref: record.id,
      state: "withdrawn",
      authority: "agent",
      answer: null,
      keepUntil: null,
      checkpoint: null,
      replacedBy: successor.id,
      at: ms,
      device: record.device,
      seq,
    };
    round.closes.push(close);
    round.lastCloseSeq = seq;
    round.winner = close;
    pred.diff.push({
      id: record.id,
      at: ms,
      op: "withdrawn",
      text: changeText,
      spoken_text: spokenText,
      // The tag the successor's writer stated, as on its raise.
      language: statedLanguage(record.body),
      device: record.device,
      authority: "agent",
      // The ending speaks the successor writer's sentence, or the fixed
      // one with the predecessor's summary after it (change pulse-spoken-ear).
      fixed,
      via: null,
      answer: null,
      reason: null,
      seq,
    });
    if (ms >= pred.updatedAt) {
      pred.updatedAt = ms;
      pred.updatedDevice = record.device;
    }
    successor.replaces.push({
      item: predId,
      seq,
      summary,
      details,
      replacedAt: ms,
      lettersAt: lookup.lettersOf(pred),
    });
    held += 1;
  }
  return held;
}

/** A token `(project, n)` captured at a replacement's `seq`. */
export interface TokenAtPoint {
  readonly project: string;
  readonly n: number;
}

const probeKey = (item: string, seq: number): string => `${item}\u0000${seq}`;

/**
 * Cursor that captures each replaced item's `(project, n)` during
 * `#walkTokens`, right before any later token claim changes it.
 */
export interface TokenProbe {
  before(
    claimSeq: number,
    shown: ReadonlyMap<string, TokenAtPoint>,
    legacy: ReadonlyMap<string, TokenAtPoint>,
  ): void;
  finish(
    shown: ReadonlyMap<string, TokenAtPoint>,
    legacy: ReadonlyMap<string, TokenAtPoint>,
  ): ReadonlyMap<string, TokenAtPoint>;
}

/** Build a {@link TokenProbe} for all held replacement entries across `items`. */
export function createTokenProbe(
  items: Iterable<{ readonly replaces: ReadonlyArray<ReplacedAcc> }>,
): TokenProbe {
  const queries: Array<{ readonly key: string; readonly item: string; readonly seq: number }> = [];
  for (const acc of items) {
    for (const entry of acc.replaces) {
      queries.push({ key: probeKey(entry.item, entry.seq), item: entry.item, seq: entry.seq });
    }
  }
  queries.sort((a, b) => a.seq - b.seq);
  const results = new Map<string, TokenAtPoint>();
  let cursor = 0;
  const capture = (
    shown: ReadonlyMap<string, TokenAtPoint>,
    legacy: ReadonlyMap<string, TokenAtPoint>,
  ): void => {
    const q = queries[cursor++]!;
    const hit = shown.get(q.item) ?? legacy.get(q.item);
    if (hit !== undefined) results.set(q.key, { project: hit.project, n: hit.n });
  };
  return {
    before(claimSeq, shown, legacy) {
      while (cursor < queries.length && queries[cursor]!.seq < claimSeq) capture(shown, legacy);
    },
    finish(shown, legacy) {
      while (cursor < queries.length) capture(shown, legacy);
      return results;
    },
  };
}

/** Resolve accumulated replacement entries into frozen {@link FoldedReplacedNotice} records. */
export function finishReplaces(
  entries: ReadonlyArray<ReplacedAcc>,
  probed: ReadonlyMap<string, TokenAtPoint>,
  lettersOfProject: (projectId: string) => string,
  fallbackNumber: (itemId: string) => string,
): FoldedReplacedNotice[] {
  return entries.map((entry) => {
    const hit = probed.get(probeKey(entry.item, entry.seq));
    const tokenAt =
      entry.lettersAt !== null && hit !== undefined
        ? `${entry.lettersAt}${hit.n}`
        : hit !== undefined
          ? `${lettersOfProject(hit.project)}${hit.n}`
          : fallbackNumber(entry.item);
    return {
      item: entry.item,
      tokenAt,
      summary: entry.summary,
      details: entry.details,
      replacedAt: entry.replacedAt,
    };
  });
}

/** Validate one serialized {@link SnapshotReplacedNotice} entry on disk. */
export function isSnapshotReplacedNotice(value: unknown): value is SnapshotReplacedNotice {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r["item"] === "string" &&
    typeof r["token_at"] === "string" &&
    typeof r["summary"] === "string" &&
    (r["details"] === null || typeof r["details"] === "string") &&
    typeof r["replaced_at"] === "string" &&
    Number.isFinite(Date.parse(r["replaced_at"]))
  );
}

/** Validate a serialized `replaces` list on a snapshot item (absent is valid for 2.3.1). */
export function isSnapshotReplacesList(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every(isSnapshotReplacedNotice));
}

/** Snapshot of the owner-visible fields of an item before or after an edit (finding 6). */
export interface NoticeDisplayView {
  readonly kind: PulseItemKind;
  readonly summary: string;
  readonly details: string | null;
}

/** Read the owner-visible fields of an accumulator for effective-change comparison. */
export function noticeDisplayOf(acc: {
  readonly fields: { get(name: string): { readonly value: unknown } | undefined };
}): NoticeDisplayView {
  return {
    kind: acc.fields.get("kind")!.value as PulseItemKind,
    summary: pulseOneLine(acc.fields.get("summary")!.value as string),
    details: acc.fields.get("details")!.value as string | null,
  };
}

/**
 * Whether an edit changed what the owner reads on an open notice (finding 6):
 * displayed summary or details changed, the item became a notice, or at least
 * one replacement claim held.
 */
export function noticeContentChanged(
  before: NoticeDisplayView,
  after: NoticeDisplayView,
  heldReplaces: number,
): boolean {
  return (
    before.summary !== after.summary ||
    before.details !== after.details ||
    (before.kind !== "notice" && after.kind === "notice") ||
    heldReplaces > 0
  );
}

/** Serialize frozen replacement entries for a snapshot item. */
export function snapshotReplaces(
  entries: ReadonlyArray<FoldedReplacedNotice>,
): SnapshotReplacedNotice[] {
  return entries.map((r) => ({
    item: r.item,
    token_at: r.tokenAt,
    summary: pulseOneLine(r.summary),
    details: r.details,
    replaced_at: isoOf(r.replacedAt),
  }));
}
