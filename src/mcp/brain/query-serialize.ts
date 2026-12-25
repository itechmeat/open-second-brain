/**
 * The payload shaping of the query family (task 3.19): the delivery
 * wrappers that fence a preference, signal and contribution payload at
 * the caller's reach, the record serializers beneath them, and the
 * source-page resolution a mention names. Split from `query-tools.ts`.
 */

import {
  type BrainPreference,
  type BrainRetired,
  type BrainSignal,
} from "../../core/brain/types.ts";
import type { BrainLogEntry } from "../../core/brain/log.ts";
import type {
  AgentSourceQueryOptions,
  queryAgentSources,
} from "../../core/audit/agent-source/query.ts";
import type { AgentSourceContribution } from "../../core/audit/agent-source/types.ts";
import { preferenceOwner } from "../../core/paths/index.ts";
import { reachView } from "../../core/sources/reach-view.ts";
import { contextReach, type ServerContext } from "../tool-contract.ts";
import { recordDelivery, type RecordDelivery, UNPROBED_DELIVERY_REL } from "./reach-events.ts";
import type { EvidenceFigures, RulesRecordReadsGroup } from "../../core/rules/index.ts";

/**
 * The page an agent contribution's provenance is probed from, or null
 * when there is none to ask: a `log` row is a log event's own text,
 * which the delivery-shaping boundary deliberately leaves untouched.
 * A rule or a signal is prepared for the page it was read from, which the
 * query tells below local reach; one it does not tell is not probed.
 * A note with no page of its own probes the guaranteed-absent page -
 * null means "leave untouched" for log rows only, because a fenced
 * delivery is the fail-closed answer for note text whose provenance
 * nothing can name.
 */
function contributionDeliveryRel(c: AgentSourceContribution): string | null {
  switch (c.kind) {
    case "note":
      return c.path ?? UNPROBED_DELIVERY_REL;
    case "preference":
    case "signal":
      return c.readFrom ?? UNPROBED_DELIVERY_REL;
    default:
      return null;
  }
}

/**
 * Serialize one preference payload with its principle shaped.
 *
 * Delivery boundary (delivery-trust, lane A): `principle` is the payload's
 * stored-record body and fences; a retired payload's `retired_reason` does
 * NOT, because it is not free text - `parseRetired` refuses any value
 * outside the closed `BRAIN_RETIRED_REASON` vocabulary (and every writer
 * passes an enum member), so the field is a machine-readable token, not
 * stored prose, and fencing it would break the closed-vocabulary reading
 * remote consumers do. The free text the retire path actually collects
 * lands in `user_rejected_reason`, which no MCP surface delivers.
 */
export function shapePreferencePayload(
  { shape, records }: RecordDelivery,
  p: BrainPreference | BrainRetired,
  log: ReadonlyArray<BrainLogEntry>,
  readFrom: string,
): Record<string, unknown> {
  if (records === null) return serializePreference(p);
  return records.fields({
    ...serializePreference(records.rule(p, log)),
    principle: shape(p.principle, readFrom),
  });
}

/** Serialize one signal payload with its principle and raw body shaped. */
export function shapeSignalPayload(
  { shape, records }: RecordDelivery,
  s: BrainSignal,
  readFrom: string,
): Record<string, unknown> {
  const payload = serializeSignal(s);
  if (records === null) return payload;
  return records.fields({
    ...payload,
    principle: shape(s.principle, readFrom),
    ...(s.raw !== undefined ? { raw: shape(s.raw, readFrom) } : {}),
  });
}

/** The page parsers a contribution is made with. */
type RecordParsers = Pick<
  RulesRecordReadsGroup,
  "parsePreferenceMeta" | "parseRetiredMeta" | "parseSignalPage"
>;

/**
 * The parsers of an agent query for this caller: the references, the topic,
 * the figures and the standing of each record are judged as it is read, so the roster and
 * the topics put together from them are too. `log` is the whole log.
 */
function recordParsers(
  { records }: RecordDelivery,
  parsers: RecordParsers,
  log: () => ReadonlyArray<BrainLogEntry>,
): RecordParsers {
  const { parsePreferenceMeta, parseRetiredMeta, parseSignalPage } = parsers;
  if (records === null) return { parsePreferenceMeta, parseRetiredMeta, parseSignalPage };
  // The principle and the raw text are judged in `shapeContribution`: a private
  // region is found in them by the words of the page.
  const judged = <T extends { readonly principle: string; readonly raw?: string }>(
    record: T,
  ): T => {
    const { principle, raw, ...fields } = record;
    return { ...records.fields(fields), principle, ...(raw === undefined ? {} : { raw }) } as T;
  };
  const rule = <T extends BrainPreference | BrainRetired>(record: T): T =>
    judged(records.rule(record, log()));
  return {
    parsePreferenceMeta: (meta, path) => rule(parsePreferenceMeta(meta, path)),
    parseRetiredMeta: (meta, path) => rule(parseRetiredMeta(meta, path)),
    parseSignalPage: (meta, body, path) => judged(parseSignalPage(meta, body, path)),
  };
}

/** What the core reads the records and the log of an agent query with. */
type AgentQueryDeps = Parameters<typeof queryAgentSources>[1];

/**
 * What both agent queries hand to the core for this caller, and the shape of
 * a row they answer. One place for the two, since the parts protect a reader
 * on another machine only together: the view that withholds pages and log rows,
 * the parsers that judge each record, and the text filter over what is shown.
 * `log` is the whole log.
 */
export async function agentQueryReads(
  ctx: ServerContext,
  reads: RecordParsers & Pick<AgentQueryDeps, "memoryFolderPages">,
  log: ReadonlyArray<BrainLogEntry>,
): Promise<{
  readonly deps: AgentQueryDeps;
  readonly atReach: Pick<AgentSourceQueryOptions, "view" | "asShown">;
  readonly shape: (contribution: AgentSourceContribution) => AgentSourceContribution;
}> {
  const { vault } = ctx;
  const view = reachView(vault, contextReach(ctx));
  const delivery = await recordDelivery(ctx, view, vault);
  const shape = (c: AgentSourceContribution) => shapeContribution(delivery, c);
  return {
    deps: {
      readAllLogEntries: () => log,
      memoryFolderPages: reads.memoryFolderPages,
      ...recordParsers(delivery, reads, () => log),
      preferenceOwner,
    },
    atReach: { view, ...(delivery.records === null ? {} : { asShown: shape }) },
    shape,
  };
}

/**
 * Shape one contribution row: its `text` body, and the principle the
 * structured `data` block echoes beside it - the same stored text, so a
 * fenced body with an unfenced copy in `data` would not be a fence. A link to
 * a withheld page in the text of a record goes with them. Log rows pass
 * through untouched.
 */
function shapeContribution(
  { shape, records }: RecordDelivery,
  c: AgentSourceContribution,
): AgentSourceContribution {
  if (records === null) return c;
  const { readFrom: _page, ...shown } = c;
  const rel = contributionDeliveryRel(c);
  if (rel === null) return shown;
  if (c.kind === "note") return { ...shown, text: shape(c.text, rel) };
  const shaped = (text: string): string => records.text(shape(text, rel));
  const { principle } = c.data;
  return {
    ...shown,
    text: shaped(c.text),
    data: { ...c.data, ...(typeof principle === "string" ? { principle: shaped(principle) } : {}) },
  };
}

export function serializeSignal(s: BrainSignal): Record<string, unknown> {
  return {
    kind: s.kind,
    id: s.id,
    created_at: s.created_at,
    topic: s.topic,
    signal: s.signal,
    agent: s.agent,
    principle: s.principle,
    tags: [...s.tags],
    ...(s.scope !== undefined ? { scope: s.scope } : {}),
    ...(s.source !== undefined ? { source: [...s.source] } : {}),
    ...(s.raw !== undefined ? { raw: s.raw } : {}),
    ...(s.expiration_date !== undefined ? { expiration_date: s.expiration_date } : {}),
  };
}

export function serializePreference(p: BrainPreference | BrainRetired): Record<string, unknown> {
  if (p.kind === "brain-retired") {
    return {
      kind: p.kind,
      id: p.id,
      status: p.status,
      retired_at: p.retired_at,
      retired_reason: p.retired_reason,
      retired_by: p.retired_by,
      ...(p.superseded_by !== undefined ? { superseded_by: p.superseded_by } : {}),
      created_at: p.created_at,
      topic: p.topic,
      ...(p.scope !== undefined ? { scope: p.scope } : {}),
      principle: p.principle,
      evidenced_by: [...p.evidenced_by],
      applied_count: p.applied_count,
      violated_count: p.violated_count,
      last_evidence_at: p.last_evidence_at,
      confidence: p.confidence,
      confidence_value: p.confidence_value,
      pinned: p.pinned,
      tags: [...p.tags],
      ...(p.aliases !== undefined ? { aliases: [...p.aliases] } : {}),
    };
  }
  return {
    kind: p.kind,
    id: p.id,
    created_at: p.created_at,
    confirmed_at: p.confirmed_at,
    unconfirmed_until: p.unconfirmed_until,
    topic: p.topic,
    ...(p.scope !== undefined ? { scope: p.scope } : {}),
    status: p.status,
    principle: p.principle,
    evidenced_by: [...p.evidenced_by],
    applied_count: p.applied_count,
    violated_count: p.violated_count,
    last_evidence_at: p.last_evidence_at,
    confidence: p.confidence,
    confidence_value: p.confidence_value,
    pinned: p.pinned,
    tags: [...p.tags],
    ...(p.supersedes !== undefined ? { supersedes: p.supersedes } : {}),
    ...(p.aliases !== undefined ? { aliases: [...p.aliases] } : {}),
    ...(p.expiration_date !== undefined ? { expiration_date: p.expiration_date } : {}),
  };
}

export function serializeLogEntry(e: BrainLogEntry): Record<string, unknown> {
  // Preserve the structured payload verbatim (array values stay arrays).
  // JSON.stringify handles `ReadonlyArray<string>` and string values
  // identically. `Object.entries` widens the value type to `unknown` for
  // generic-keyed records under `verbatimModuleSyntax`; narrow explicitly.
  const body: Record<string, string | ReadonlyArray<string>> = {};
  for (const [k, v] of Object.entries(e.body) as ReadonlyArray<
    readonly [string, string | ReadonlyArray<string>]
  >) {
    body[k] = Array.isArray(v) ? [...v] : v;
  }
  return {
    timestamp: e.timestamp,
    event_type: e.eventType,
    body,
  };
}

// ----- Misc ----------------------------------------------------------------
