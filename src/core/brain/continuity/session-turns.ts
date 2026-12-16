/**
 * The per-session raw-turn view over the continuity store and its lineage.
 *
 * The turn index is a read fact of the continuity ledger, an earlier owner
 * than session recall, the mining ledger and the session mining census, so
 * all three read the same scope and ordering without importing one another.
 */

import { listContinuityRecords } from "./store.ts";
import {
  CONTINUITY_SESSION_ID_KEY,
  type ContinuityPayload,
  type ContinuityRecord,
} from "./types.ts";
import { readLineageLedger } from "../lineage/ledger.ts";

/** One raw turn of an imported session, as recall and mining read it. */
export interface ExpandedRawTurn {
  readonly id: string;
  readonly turn_id: string;
  readonly role: string;
  readonly timestamp: string;
  readonly text: string;
}

/** Per-session raw turn lists over one read of the continuity store. */
export interface SessionTurnIndex {
  /** Exactly what {@link listSessionRawTurns} answers for `sessionId`. */
  turnsFor(sessionId: string): ReadonlyArray<ExpandedRawTurn>;
}

export interface LineageLink {
  readonly rootId: string;
  readonly parentId: string | null;
}

/**
 * Code-unit string order: the same order on every host, where
 * `localeCompare` varies with the host locale and would make record and
 * facet order - and with it what survives a budget cut - depend on where
 * the process runs.
 */
export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function compareRecords(left: ContinuityRecord, right: ContinuityRecord): number {
  const leftTimestamp = String(left.payload["timestamp"] ?? left.createdAt);
  const rightTimestamp = String(right.payload["timestamp"] ?? right.createdAt);
  return compareCodeUnits(leftTimestamp, rightTimestamp) || compareCodeUnits(left.id, right.id);
}

export function expandedRawTurn(record: ContinuityRecord): ExpandedRawTurn {
  return Object.freeze({
    id: record.id,
    turn_id: String(record.payload["turn_id"] ?? ""),
    role: String(record.payload["role"] ?? ""),
    timestamp: String(record.payload["timestamp"] ?? ""),
    text: String(record.payload["text"] ?? ""),
  });
}

/**
 * Per-session lineage links visible to recall: stamped record payloads
 * first, then persisted ledger links for captured-but-unimported
 * segments. Flat sessions never appear in the map.
 */
export function lineageLinks(
  vault: string,
  records: ReadonlyArray<ContinuityRecord>,
): Map<string, LineageLink> {
  const links = new Map<string, LineageLink>();
  for (const record of records) {
    const sid = record.payload["session_id"];
    const root = record.payload["root_session_id"];
    if (typeof sid !== "string" || typeof root !== "string" || links.has(sid)) continue;
    const parent = record.payload["parent_session_id"];
    links.set(sid, {
      rootId: root,
      parentId: typeof parent === "string" ? parent : null,
    });
  }
  try {
    for (const [sid, entry] of readLineageLedger(vault)) {
      if (links.has(sid)) continue;
      if (entry.lineage === undefined || entry.lineage.source === "flat") continue;
      links.set(sid, {
        rootId: entry.lineage.rootId,
        parentId: entry.lineage.parentId,
      });
    }
  } catch {
    // Fail-soft: recall works from record payloads alone.
  }
  return links;
}

/**
 * Transitive root of one session id: follow recorded roots and parents
 * until a fixpoint, so a chain whose segments each recorded only their
 * direct predecessor (A -> B -> C with per-segment links) still
 * resolves every segment to the SAME root. Cycle-guarded.
 */
export function transitiveRootOf(
  sessionId: string,
  links: ReadonlyMap<string, LineageLink>,
): string {
  let current = sessionId;
  const seen = new Set<string>([current]);
  for (;;) {
    const link = links.get(current);
    const next = link === undefined ? null : link.rootId !== current ? link.rootId : link.parentId;
    if (next === null || seen.has(next)) return current;
    seen.add(next);
    current = next;
  }
}

/**
 * The session id a continuity payload names, or `undefined` when it names
 * no session: the key absent, a non-string value, or the empty string
 * (t_22d58fa7). Absence stays absence - the reader-side reading of the
 * orphan-session precedent, where `session:unknown` is a statement that
 * there was no session rather than a pointer to a missing one. The
 * `String(... ?? "")` coercion this replaces manufactured both a phantom
 * `""` identity for unattributed records and a string match for a
 * non-string one.
 */
export function sessionIdOf(payload: ContinuityPayload): string | undefined {
  const value = payload[CONTINUITY_SESSION_ID_KEY];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Every raw turn one imported session holds, in record order.
 *
 * `describeSessionRecall` counts them and `expandSessionRecall` pages
 * them from one node outward; neither hands a caller the turns of a
 * session as a list, which is what a batch lane reading an
 * already-imported transcript needs. An unknown session id returns an
 * empty array - "this session has no imported turns" is a fact about the
 * vault, and the caller decides whether it is a refusal.
 */
export function listSessionRawTurns(
  vault: string,
  sessionId: string,
): ReadonlyArray<ExpandedRawTurn> {
  return buildSessionTurnIndex(vault).turnsFor(sessionId);
}

/**
 * One pass over the continuity store and one lineage build, then any
 * number of per-session turn lists. A caller that walks many sessions
 * (the mining census, the mining ledger's prune) pays the store read once
 * instead of once per session, which is the difference between linear and
 * quadratic in the number of imported sessions. The lineage scope is the
 * one {@link listSessionRawTurns} applies - that function is this index
 * over a single session - so the census and the plan cannot drift in how
 * they scope a session.
 */
export function buildSessionTurnIndex(vault: string): SessionTurnIndex {
  const records = listContinuityRecords(vault).filter(
    (record) => record.kind === "session_turn" || record.kind === "session_summary_node",
  );
  const links = lineageLinks(vault, records);
  const rootMemo = new Map<string, string>();
  const rootOf = (sid: string): string => {
    let root = rootMemo.get(sid);
    if (root === undefined) {
      root = transitiveRootOf(sid, links);
      rootMemo.set(sid, root);
    }
    return root;
  };
  const segmentsByRoot = new Map<string, string[]>();
  for (const sid of links.keys()) {
    const root = rootOf(sid);
    const segments = segmentsByRoot.get(root);
    if (segments === undefined) segmentsByRoot.set(root, [sid]);
    else segments.push(sid);
  }
  const turnsBySession = new Map<string, ContinuityRecord[]>();
  for (const record of records) {
    if (record.kind !== "session_turn") continue;
    const sid = sessionIdOf(record.payload);
    if (sid === undefined) continue;
    const list = turnsBySession.get(sid);
    if (list === undefined) turnsBySession.set(sid, [record]);
    else list.push(record);
  }
  return {
    turnsFor(sessionId: string): ReadonlyArray<ExpandedRawTurn> {
      const rootId = rootOf(sessionId);
      const scope = new Set<string>([sessionId, rootId, ...(segmentsByRoot.get(rootId) ?? [])]);
      const scoped: ContinuityRecord[] = [];
      for (const sid of scope) scoped.push(...(turnsBySession.get(sid) ?? []));
      return Object.freeze(scoped.sort(compareRecords).map(expandedRawTurn));
    },
  };
}
