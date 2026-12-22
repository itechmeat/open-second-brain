/**
 * The keyword search over session-recall continuity records.
 *
 * The search reads the same continuity rows and lineage scope as session
 * recall and ranks raw and summary hits with the shared snippet window.
 * It sits below both session recall and the anticipatory cache, which
 * read hits without importing the host-owned recall module.
 */

import { clipPayloadToBudget, listContinuityRecords } from "../../audit/continuity/store.ts";
import {
  compareRecords,
  expandedRawTurn,
  lineageLinks,
  transitiveRootOf,
  type ExpandedRawTurn,
} from "../../audit/continuity/session-turns.ts";
import { sessionIdOf, type ContinuityRecord } from "../../audit/continuity/types.ts";
import type { SearchGroupsOf } from "../../search/index.ts";

export interface SessionRecallSearchInput {
  readonly query: string;
  /**
   * Leave out continuity rows flagged `private` (a `<private>` region was
   * stripped from them), and the summary nodes built from them, as if they
   * did not exist. Set for a caller at remote reach; absent keeps every
   * row, the local behaviour.
   */
  readonly withholdPrivate?: boolean;
  readonly sessionId?: string;
  readonly limit?: number;
  readonly snippetChars?: number;
  /**
   * Conversation-chronology time bounds (S1 / t_347e8224). Inclusive
   * unix-ms lower / upper bounds on a record's effective instant (its
   * turn `timestamp`, falling back to `createdAt`). A record whose
   * instant falls outside the range is excluded; a record with no
   * parseable instant is kept only when no bound is set. Absent bounds
   * leave the search byte-identical to the pre-feature unbounded search.
   * Callers parse `since` / `before` strings through `time-range.ts`
   * before calling.
   */
  readonly sinceMs?: number;
  readonly untilMs?: number;
  /**
   * Inline-raw disclosure (C2 / t_ac1d36ea). When true, every returned hit
   * gains an `extracted` discriminator and a `raw` array carrying the
   * original raw captures beside the derived record (a distilled summary
   * node carries the source turns it was distilled from; a raw turn carries
   * itself). Omitted (the default) leaves hits byte-identical to the
   * pre-feature response.
   */
  readonly includeRaw?: boolean;
  /**
   * Per-raw-record output-budget clip in characters, applied only when
   * `includeRaw` is set. Each inlined raw capture's payload is clipped to
   * this many characters through the shared clip contract
   * ({@link clipPayloadToBudget}), so the protected identity keys
   * (session_id, agent_id) always survive while bulky fields such as the
   * turn text drop first. Omitted returns raw captures unclipped.
   */
  readonly rawBudgetChars?: number;
}

export interface SessionRecallHit {
  readonly id: string;
  readonly kind: "session_turn" | "session_summary_node";
  readonly score: number;
  readonly snippet: string;
  /**
   * 1-based line span of the matched text within the record, computed at
   * read time from the snippet match's char offset. Line-anchors the
   * char-offset snippet so a hit can be cited to exact lines, not just the
   * record as a whole; the stored text is never mutated.
   */
  readonly line_start: number;
  readonly line_end: number;
  readonly turn_id?: string;
  readonly role?: string;
  readonly depth?: number;
  readonly source_record_ids?: ReadonlyArray<string>;
  /**
   * Present only under `includeRaw` (C2): true for a derived/distilled
   * record (a summary node), false for a raw capture (a session turn).
   */
  readonly extracted?: boolean;
  /**
   * Present only under `includeRaw` (C2): the original raw captures
   * inlined beside this record, clip-contract-respecting when a raw
   * budget is set.
   */
  readonly raw?: ReadonlyArray<ExpandedRawTurn>;
}

export interface SessionRecallSearchResult {
  readonly hits: ReadonlyArray<SessionRecallHit>;
}

/**
 * The bounded default answer size of the search (and the MCP
 * `brain_session_grep` page when `limit` is omitted). Exported so the
 * paging tool keeps ONE spelling of its historical default instead of
 * minting a second 10.
 */
export const DEFAULT_LIMIT = 10;
const DEFAULT_SNIPPET_CHARS = 160;

export function searchSessionRecall(
  vault: string,
  input: SessionRecallSearchInput,
  {
    caseInsensitiveIndex,
    NO_MATCH_OFFSET,
    charSpanToLineSpan,
    snippetAround,
  }: Pick<
    SearchGroupsOf<"lines">,
    "caseInsensitiveIndex" | "NO_MATCH_OFFSET" | "charSpanToLineSpan" | "snippetAround"
  >,
): SessionRecallSearchResult {
  const needle = input.query.trim().toLowerCase();
  if (needle.length === 0) return Object.freeze({ hits: Object.freeze([]) });
  const limit = Math.max(1, input.limit ?? DEFAULT_LIMIT);
  const snippetChars = Math.max(1, input.snippetChars ?? DEFAULT_SNIPPET_CHARS);
  const records = sessionRecallRecords(vault, input.sessionId, input.withholdPrivate);
  const hits = records
    .filter((record) => recordInTimeRange(record, input.sinceMs, input.untilMs))
    .map((record) =>
      hitFor(record, needle, snippetChars, {
        caseInsensitiveIndex,
        NO_MATCH_OFFSET,
        charSpanToLineSpan,
        snippetAround,
      }),
    )
    .filter((hit): hit is SessionRecallHit => hit !== null)
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, limit);
  if (input.includeRaw !== true) return Object.freeze({ hits: Object.freeze(hits) });
  const byId = new Map(records.map((record) => [record.id, record]));
  const decorated = hits.map((hit) => decorateHitWithRaw(hit, byId, input.rawBudgetChars));
  return Object.freeze({ hits: Object.freeze(decorated) });
}

/**
 * Attach the `extracted` discriminator and inlined `raw` captures to one
 * hit (C2). A distilled summary node carries the raw turns it was distilled
 * from; a raw turn carries itself. Each raw payload is clip-contract
 * respecting when a budget is set.
 */
function decorateHitWithRaw(
  hit: SessionRecallHit,
  byId: ReadonlyMap<string, ContinuityRecord>,
  rawBudgetChars: number | undefined,
): SessionRecallHit {
  const record = byId.get(hit.id);
  if (record === undefined) return hit;
  const raw = collectRawRecords(record, byId).map((source) =>
    expandedRawTurn(clipRawRecord(source, rawBudgetChars)),
  );
  return Object.freeze({
    ...hit,
    extracted: record.kind === "session_summary_node",
    raw: Object.freeze(raw),
  });
}

/**
 * Decorate already-fetched hits (C2) without re-running the search: the
 * record set is read once and each given hit passes through
 * {@link decorateHitWithRaw}. The paging MCP tool slices its page FIRST
 * and decorates only the page's items, so a cursor walk decorates each
 * hit exactly once instead of re-decorating the whole match set on
 * every page.
 */
export function decorateSessionRecallHits(
  vault: string,
  hits: ReadonlyArray<SessionRecallHit>,
  opts: {
    readonly sessionId?: string;
    readonly withholdPrivate?: boolean;
    readonly rawBudgetChars?: number;
  } = {},
): ReadonlyArray<SessionRecallHit> {
  if (hits.length === 0) return Object.freeze([]);
  const byId = new Map(
    sessionRecallRecords(vault, opts.sessionId, opts.withholdPrivate).map(
      (record) => [record.id, record] as const,
    ),
  );
  return Object.freeze(hits.map((hit) => decorateHitWithRaw(hit, byId, opts.rawBudgetChars)));
}

/**
 * A view of one raw record whose payload is clipped to `budgetChars`
 * through the shared clip contract (protected identity keys survive). No
 * budget returns the record unchanged, keeping the unclipped path
 * byte-identical.
 */
function clipRawRecord(
  record: ContinuityRecord,
  budgetChars: number | undefined,
): ContinuityRecord {
  const clipped = clipPayloadToBudget(record.payload, budgetChars);
  if (clipped === record.payload) return record;
  return { ...record, payload: clipped };
}

export function sessionRecallRecords(
  vault: string,
  sessionId?: string,
  withholdPrivate?: boolean,
): ContinuityRecord[] {
  const all = listContinuityRecords(vault).filter(
    (record) => record.kind === "session_turn" || record.kind === "session_summary_node",
  );
  const records = withholdPrivate === true ? withoutPrivateRecords(all) : all;
  let scoped = records;
  if (sessionId !== undefined) {
    const scope = lineageScope(vault, records, sessionId);
    // A record naming no session is excluded from a scoped read: the scope
    // set only ever holds real ids (the lineage ledger omits blank
    // declarations), so matching against a coerced "" or a stringified
    // non-string could only ever exclude by accident or match by invention.
    // Unscoped reads still return the record.
    scoped = records.filter((record) => {
      const sid = sessionIdOf(record.payload);
      return sid !== undefined && scope.has(sid);
    });
  }
  return scoped.sort((left, right) => compareRecords(left, right));
}

/**
 * `records` without the rows flagged `private` and without every summary
 * node built, at any depth, from one of them: a summary copies the text of
 * the turns it summarizes, so keeping it would show what the row hides.
 */
function withoutPrivateRecords(records: ReadonlyArray<ContinuityRecord>): ContinuityRecord[] {
  const withheld = new Set(records.filter((record) => record.private).map((record) => record.id));
  let grew = withheld.size > 0;
  while (grew) {
    grew = false;
    for (const record of records) {
      if (withheld.has(record.id) || record.kind !== "session_summary_node") continue;
      if (sourceRecordIds(record).some((id) => withheld.has(id))) {
        withheld.add(record.id);
        grew = true;
      }
    }
  }
  return records.filter((record) => !withheld.has(record.id));
}

/**
 * Every session id belonging to the same conversation as `sessionId`:
 * the lineage root, all segments resolving to that root (transitively),
 * and the id itself. A flat session resolves to just itself, keeping
 * pre-lineage recall byte-identical.
 */
function lineageScope(
  vault: string,
  records: ReadonlyArray<ContinuityRecord>,
  sessionId: string,
): Set<string> {
  const links = lineageLinks(vault, records);
  const rootId = transitiveRootOf(sessionId, links);
  const scope = new Set<string>([sessionId, rootId]);
  for (const sid of links.keys()) {
    if (transitiveRootOf(sid, links) === rootId) scope.add(sid);
  }
  return scope;
}

export function hitFor(
  record: ContinuityRecord,
  needle: string,
  snippetChars: number,
  {
    caseInsensitiveIndex,
    NO_MATCH_OFFSET,
    charSpanToLineSpan,
    snippetAround,
  }: Pick<
    SearchGroupsOf<"lines">,
    "caseInsensitiveIndex" | "NO_MATCH_OFFSET" | "charSpanToLineSpan" | "snippetAround"
  >,
): SessionRecallHit | null {
  const text = recordText(record);
  const haystack = text.toLowerCase();
  const index = caseInsensitiveIndex(text, needle);
  if (index === NO_MATCH_OFFSET) return null;
  const score = (record.kind === "session_turn" ? 2 : 1) + occurrenceCount(haystack, needle);
  const span = charSpanToLineSpan(text, index, needle.length);
  const base = {
    id: record.id,
    kind: record.kind as "session_turn" | "session_summary_node",
    score,
    snippet: snippetAround(text, index, snippetChars),
    line_start: span.lineStart,
    line_end: span.lineEnd,
  };
  if (record.kind === "session_turn") {
    return Object.freeze({
      ...base,
      turn_id: String(record.payload["turn_id"] ?? ""),
      role: String(record.payload["role"] ?? ""),
    });
  }
  return Object.freeze({
    ...base,
    depth: numberValue(record.payload["depth"]) ?? 0,
    source_record_ids: sourceRecordIds(record),
  });
}

export function collectRawRecords(
  record: ContinuityRecord,
  byId: ReadonlyMap<string, ContinuityRecord>,
): ContinuityRecord[] {
  if (record.kind === "session_turn") return [record];
  const out: ContinuityRecord[] = [];
  for (const id of sourceRecordIds(record)) {
    const source = byId.get(id);
    if (source === undefined) continue;
    out.push(...collectRawRecords(source, byId));
  }
  return out.sort(compareRecords);
}

function recordText(record: ContinuityRecord): string {
  return String(record.payload[record.kind === "session_turn" ? "text" : "summary"] ?? "");
}

export function sourceRecordIds(record: ContinuityRecord): string[] {
  const raw = record.payload["source_record_ids"];
  return Array.isArray(raw)
    ? raw.filter((value): value is string => typeof value === "string")
    : [];
}

function occurrenceCount(text: string, needle: string): number {
  let count = 0;
  let index = text.indexOf(needle);
  while (index >= 0) {
    count += 1;
    index = text.indexOf(needle, index + needle.length);
  }
  return count;
}

/**
 * Whether a record's effective instant falls within the inclusive
 * `[sinceMs, untilMs]` bounds (conversation chronology, S1). The instant
 * is the turn `timestamp`, falling back to the record `createdAt` (the
 * same precedence `compareRecords` uses). A record with no parseable
 * instant is kept only when no bound is set - a bounded query is a
 * deliberate time filter, so an undatable record cannot silently pass it.
 */
function recordInTimeRange(
  record: ContinuityRecord,
  sinceMs: number | undefined,
  untilMs: number | undefined,
): boolean {
  if (sinceMs === undefined && untilMs === undefined) return true;
  const raw = String(record.payload["timestamp"] ?? record.createdAt);
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return false;
  if (sinceMs !== undefined && ms < sinceMs) return false;
  if (untilMs !== undefined && ms > untilMs) return false;
  return true;
}

export function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
