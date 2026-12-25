import { defaultConfigPath } from "../../core/config.ts";
/**
 * Read-only lookups: preference/topic/log queries, per-agent views, backlinks, audit trail, sources dashboard, and unlinked mentions.
 *
 * Extracted from the former brain-tools.ts monolith; registration
 * happens through the aggregator, which preserves the public
 * BRAIN_TOOLS surface.
 */

import { parseIsoUtc } from "../../core/text/index.ts";
import { queryAgentSources } from "../../core/audit/agent-source/query.ts";
import { AGENT_SOURCE_CONTRIBUTION_KINDS } from "../../core/audit/agent-source/types.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { contextReach, contextVault } from "../tool-contract.ts";
import { laneVaultRoot } from "../../core/store/lane-pages.ts";
import type { ServerContext, ToolDefinition } from "../tool-contract.ts";
import { MCP_PREVIEW_BUDGET } from "../preview-budget.ts";
import {
  coerceAgentScope,
  coerceStr,
  coerceStrList,
  coerceBoolOptional,
  coerceIsoDate,
  coerceFormat,
  coerceInt,
  coerceStringOptional,
  pickSelector,
  type Selector,
} from "../coerce.ts";
import { emitGatedTelemetry } from "../../core/audit/continuity/emit.ts";
import { RECALL_CHANNEL } from "../../core/audit/gate-telemetry.ts";
import { openSettingReads } from "../tool-contract.ts";
import { normalizeAgentScope } from "../../core/paths/index.ts";
import { isPreferenceVisible, preferenceOwner, NOTE_WRITE_OPS } from "../../core/paths/index.ts";
import { reachView } from "../../core/sources/reach-view.ts";
import { logEntriesAtReach, recordRefs } from "../../core/brain/log-events-at-reach.ts";
import { pageSlice } from "../../core/answers/offset-cursor.ts";
import { deliveryView, signalDeliveryRel } from "./reach-events.ts";
import { cursorOffsetArg, CURSOR_SCHEMA } from "./pagination.ts";
import {
  serializeLogEntry,
  shapeContribution,
  shapePreferencePayload,
  shapeSignalPayload,
} from "./query-serialize.ts";
import {
  coerceAgentContributionKind,
  toolBrainAgentDiff,
  toolBrainAudit,
  toolBrainBacklinks,
  toolBrainSources,
} from "./query-agent-tools.ts";
import {
  BRAIN_WRITES_ACTIONS,
  toolBrainWriteDestinations,
  toolBrainWrites,
} from "./query-writes-tools.ts";
import { toolBrainUnlinkedMentions } from "./query-unlinked-tools.ts";
import { openRules } from "../../core/rules/index.ts";

// ----- delivery shaping (delivery-trust, lane A) ----------------------------
//
// The report-shaped reads share one binding per request
// (`deliveryView`, beside `requestRefView` in reach-events.ts): local
// reach is a byte-identical no-op, remote reach probes the named page's
// provenance through the binding's shared cache and fences through the
// K1 shaper. These helpers only decide WHICH vault-relative page a
// payload's provenance is probed from.

/** Accepted `at` forms, named in every refusal so the exit is actionable. */
const AS_OF_FORMS = "an ISO-8601 instant or YYYY-MM-DD date";

/**
 * The as-of instant the expiration filter is evaluated against.
 *
 * `queryByRuleTopic` has taken a `now` option since C5 and this handler
 * dropped it, so an agent could ask to SEE lapsed memories
 * (`show_expired`) but never to ask what the brain held at an instant.
 * Only topic mode runs that filter, so an `at` supplied without a
 * `topic` is refused, and beside one that is not applied the receipt
 * names it, rather than quietly ignored. An unparseable one is refused
 * rather than coerced to the wall clock - which would answer a different
 * question without saying so.
 */
const EXPIRY_ARG_SCOPE = "only applies to topic mode (the expiration filter runs there)";

/**
 * `show_expired` shares `at`'s scope: both steer the one expiration
 * filter, and that filter runs in topic mode alone. Its schema already
 * said so while the handler read it in topic mode and ignored it
 * everywhere else, so a caller asking to see lapsed memories beside
 * `preference` got the documented answer's opposite in silence. Two
 * arguments with one scope now refuse on the same terms.
 */
function assertExpiryArgScope(args: Record<string, unknown>, topicMode: boolean): void {
  if (topicMode) return;
  if (coerceBoolOptional(args, "show_expired") === undefined) return;
  throw new MCPError(INVALID_PARAMS, `brain_query: 'show_expired' ${EXPIRY_ARG_SCOPE}`);
}

function coerceAsOf(args: Record<string, unknown>, topicMode: boolean): Date | null {
  const raw = coerceStr(args, "at", false);
  if (raw === null) return null;
  if (!topicMode) {
    throw new MCPError(INVALID_PARAMS, `brain_query: 'at' ${EXPIRY_ARG_SCOPE}`);
  }
  const atMs = parseIsoUtc(raw);
  if (!Number.isFinite(atMs)) {
    throw new MCPError(INVALID_PARAMS, `brain_query: 'at' must be ${AS_OF_FORMS}; got ${raw}`);
  }
  return new Date(atMs);
}

/** The most ids one call reads. */
const QUERY_IDS_MAX = 20;

/** The asked ids, `null` when none is sent. An empty list counts as not sent, as an empty text does. */
function coerceIds(args: Record<string, unknown>): ReadonlyArray<string> | null {
  const ids = coerceStrList(args, "ids");
  if (ids.length > QUERY_IDS_MAX) {
    throw new MCPError(
      INVALID_PARAMS,
      `brain_query: 'ids' takes at most ${QUERY_IDS_MAX} ids; got ${ids.length}`,
    );
  }
  return ids.length > 0 ? ids : null;
}

/** What the read of one selector gives. */
interface QueryOutcome {
  /** The caller gets something out of it. */
  readonly found: boolean;
  /** The rows the telemetry counts. */
  readonly count: number;
  /** The answer, or for a preference that is not there its refusal. */
  readonly answer: Record<string, unknown> | Error;
}

async function toolBrainQuery(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const preference = coerceStr(args, "preference", false);
  const ids = coerceIds(args);
  const topic = coerceStr(args, "topic", false);
  const since = coerceIsoDate(args, "since");
  // `format` is accepted for forward-compat (design doc §9.2 names it),
  // but the structured response shape is identical regardless — the
  // caller serialises however they want. We validate the value to catch
  // typos early.
  coerceFormat(args);

  if (preference === null && ids === null && topic === null && since === null) {
    throw new MCPError(
      INVALID_PARAMS,
      "brain_query requires one of: preference, ids, topic, since",
    );
  }

  assertExpiryArgScope(args, topic !== null);
  const asOf = coerceAsOf(args, topic !== null);
  // Expiration opt-in (C5): default drops memories past their
  // expiration_date; show_expired re-includes them for audit, and
  // `at` moves the clock that filter compares against.
  const showExpired = coerceBoolOptional(args, "show_expired");

  // Recall telemetry (t_405b8053): per-call opt-in mirroring
  // brain_search. The payload carries the query KIND only - never the
  // supplied ids / topic slug / timestamp value.
  const telemetry = coerceBoolOptional(args, "telemetry") ?? false;
  const telemetrySessionId = coerceStringOptional(args, "session_id", 512);
  const telemetryTurnId = coerceStringOptional(args, "turn_id", 512);
  const {
    recallTelemetryEnvelope,
    emitRecallTelemetry,
    BrainNotFoundError,
    queryByIds,
    queryByPreference,
    queryByRuleTopic,
    queryByLogSince,
  } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .groups("recallTelemetry", "records");
  const telemetryEnvelope = recallTelemetryEnvelope({
    host: coerceStringOptional(args, "telemetry_host", 200) ?? RECALL_CHANNEL.mcp,
    channel: RECALL_CHANNEL.mcp,
    ...(telemetrySessionId !== undefined ? { sessionId: telemetrySessionId } : {}),
    ...(telemetryTurnId !== undefined ? { turnId: telemetryTurnId } : {}),
  });
  // The lookups read the brain store's folds where the machine keeps its
  // brain there, so they work with no vault and on a switched machine
  // whose vault cannot be reached (`servedVault`), from the no-vault
  // stand-in root; the telemetry row has no vault to land in then.
  const served = contextVault(ctx);
  const vault = laneVaultRoot(served);

  // Owner-scoped fact recall (Knowledge Provenance suite, v1.7). Off by
  // default: when the guardrail flag is off (or no scope is requested) the
  // scope is null and every fact is visible exactly as before.
  // The scope is authorized against the vault the lookups read, never the
  // vault getter, which refuses here with no vault and on such a machine;
  // the caller's identity is still read lazily, only for a scoped call.
  const requestedScope = coerceAgentScope(
    {
      vault,
      get agentName() {
        return ctx.agentName;
      },
    },
    args,
    false,
  );
  const { loadGuardrailsConfigSafe } = await openSettingReads();
  const ownerScope = loadGuardrailsConfigSafe(vault, defaultConfigPath()).owner_scoped_facts
    ? normalizeAgentScope(requestedScope)
    : null;

  // Root C's rule over the reference-shaped rows this tool returns:
  // a signal, a log event and a preference each NAME an artifact, and a
  // row naming one the caller may not see discloses it by naming it.
  const queryView = reachView(vault, contextReach(ctx));
  // The delivery binding (delivery-trust, lane A): one reach resolution
  // and one frontmatter cache for every payload body this tool returns.
  const delivery = deliveryView(ctx);

  // Fail closed: an owner-private fact outside the requested scope is
  // indistinguishable from absent, so it cannot leak across owners.
  // Retirement KEEPS ownership (context-integrity-gates, A7), so a
  // retired record is read through the same predicate as an active
  // one - retiring a memory must not publish it.
  const isOwnedInScope = ({ owner }: { readonly owner?: string }): boolean =>
    ownerScope === null || isPreferenceVisible({ owner }, ownerScope);
  /** One rule with its evidence as this caller may see it, `null` when it may not. */
  const shapeRule = ({ preference: rule, evidence }: ReturnType<typeof queryByPreference>) =>
    isOwnedInScope(rule) && queryView.visible(rule.id)
      ? {
          preference: shapePreferencePayload(delivery, rule),
          evidence: logEntriesAtReach(queryView, evidence).map(serializeLogEntry),
        }
      : null;

  /**
   * The rule `id` names. The owner of a page that cannot be read is unknown,
   * so under an owner scope it is `null`, as a rule of another owner is.
   */
  const lookUpRule = (id: string, records: Parameters<typeof queryByPreference>[2]) => {
    if (ownerScope === null) return queryByPreference(vault, id, records, queryView);
    const memory = queryByIds(vault, [id.trim()], records, queryView)[0];
    return typeof memory === "object" && memory !== null && "evidence" in memory ? memory : null;
  };

  const readPreference = async (id: string): Promise<QueryOutcome> => {
    const { recordReadOperations } = await import("../rule-claims-operations.ts");
    const records = await recordReadOperations();
    try {
      // Asked before the page is parsed: a withheld page that fails to
      // parse would otherwise answer with the parser's error, which
      // names the page an absent id never could.
      const memory = queryView.row(...recordRefs(id)) ? lookUpRule(id, records) : null;
      const rule = memory === null ? null : shapeRule(memory);
      // Every refusal carries the CALLER'S OWN ARGUMENT, which is what
      // `queryByPreference` throws for a preference that does not
      // exist. `BrainNotFoundError` formats the sentence itself, so
      // passing a sentence to it produced "...found for id 'preference
      // not found: pref-x'" against the absent form's "...for id
      // 'pref-x'" - two messages, over a `pref-<slug>` key space a
      // caller can enumerate, which is exactly the existence oracle the
      // comment claimed was closed.
      if (rule === null) throw new BrainNotFoundError(id);
      return { found: true, count: rule.evidence.length, answer: { mode: "preference", ...rule } };
    } catch (exc) {
      // Without an owner scope a damaged page is no absence: its error ends
      // the call, also when another selector could be answered.
      if (!(exc instanceof BrainNotFoundError)) throw exc;
      return { found: false, count: 0, answer: new Error(exc.message, { cause: exc }) };
    }
  };

  const readIds = async (asked: ReadonlyArray<string>): Promise<QueryOutcome> => {
    const { recordReadOperations } = await import("../rule-claims-operations.ts");
    // A withheld id is asked for as an empty one, so its page is never
    // parsed and its row is the row of an id that names nothing.
    const readable = asked.map((id) => {
      const key = id.trim();
      return queryView.row(...(key.startsWith("sig-") ? [key] : recordRefs(key))) ? key : "";
    });
    const memories = queryByIds(vault, readable, await recordReadOperations(), queryView);
    const items = memories.map((memory, index): Record<string, unknown> => {
      const id = asked[index]!;
      // The owner of a damaged page is unknown, so under an owner scope
      // its row says no more than the one of a foreign fact.
      if (memory === "unparseable" && ownerScope === null) {
        return { id, found: false, reason: memory };
      }
      if (memory === null || memory === "unparseable") return { id, found: false };
      if ("evidence" in memory) {
        const rule = shapeRule(memory);
        return rule === null ? { id, found: false } : { id, found: true, ...rule };
      }
      return { id, found: true, signal: shapeSignalPayload(delivery, vault, memory) };
    });
    const count = items.filter((item) => item["found"] === true).length;
    return { found: count > 0, count, answer: { mode: "ids", items } };
  };

  const readTopic = async (slug: string): Promise<QueryOutcome> => {
    const { recordReadOperations } = await import("../rule-claims-operations.ts");
    const res = queryByRuleTopic(vault, slug, await recordReadOperations(), {
      showExpired: showExpired ?? false,
      // The rule is selected under the owner scope, so a foreign one is
      // absent: it neither hides a readable rule nor brings its log rows.
      ownerScope,
      transportReach: contextReach(ctx),
      ...(asOf !== null ? { now: asOf } : {}),
    });
    // Filter BEFORE the count, as the `since` read below does. The
    // count is written to the vault's recall-telemetry log and handed
    // back verbatim by `brain_recall_telemetry`, so a pre-filter number
    // tells the caller how many rows it was not shown - a count oracle
    // reached through a second tool rather than this one.
    // The signals come judged by their own pages. The page a signal is
    // shaped for is asked as well: a copy behind a page this caller may not
    // read is left out.
    const signals = queryView.keep(res.signals, (sig) => [
      sig.id,
      signalDeliveryRel(vault, sig.id),
    ]);
    const logEvents = logEntriesAtReach(queryView, res.all_log_events);
    const count = signals.length + logEvents.length;
    const rule =
      res.preference !== null && isOwnedInScope(res.preference)
        ? shapePreferencePayload(delivery, res.preference)
        : null;
    return {
      found: count > 0 || rule !== null,
      count,
      answer: {
        mode: "topic",
        topic: slug,
        signals: signals.map((s) => shapeSignalPayload(delivery, vault, s)),
        preference: rule,
        all_log_events: logEvents.map(serializeLogEntry),
      },
    };
  };

  const readSince = (from: Date): QueryOutcome => {
    const events = logEntriesAtReach(queryView, queryByLogSince(vault, from));
    return {
      found: events.length > 0,
      count: events.length,
      answer: { mode: "since", since: from.toISOString(), events: events.map(serializeLogEntry) },
    };
  };

  // The selector being read, which the telemetry names; a failing read
  // leaves its own name here.
  let queryKind = "";
  const selector = (name: string, read: Selector<QueryOutcome>["read"]) => ({
    name,
    read: () => {
      queryKind = name;
      return read();
    },
  });
  // The documented order of the selectors, narrowest first.
  const [first, ...others] = [
    ...(preference !== null ? [selector("preference", () => readPreference(preference))] : []),
    ...(ids !== null ? [selector("ids", () => readIds(ids))] : []),
    ...(topic !== null ? [selector("topic", () => readTopic(topic))] : []),
    ...(since !== null ? [selector("since", () => readSince(since))] : []),
  ];

  const startedAtMs = Date.now();
  const emitQueryTelemetry = (status: "ok" | "empty" | "error", resultCount: number): void => {
    // Lazy emit kernel (t_5d7aa7c5): gate off = thunk never runs; a
    // throwing continuity write can never fail the query itself.
    emitGatedTelemetry(telemetry || undefined, () =>
      emitRecallTelemetry(served, {
        ...telemetryEnvelope,
        mode: "query",
        status,
        durationMs: Date.now() - startedAtMs,
        resultCount,
        gaps:
          status === "error" ? ["query_error"] : status === "empty" ? ["no_matching_context"] : [],
        metadata: { query_kind: queryKind },
      }),
    );
  };

  try {
    const { applied, outcome, ignored } = await pickSelector([first!, ...others]);
    queryKind = applied;
    if (outcome.answer instanceof Error) throw outcome.answer;
    emitQueryTelemetry(outcome.count > 0 ? "ok" : "empty", outcome.count);
    if (ignored.length === 0) return outcome.answer;
    // What steers a topic alone goes unused with it, and is named with it.
    const topicArguments = [
      ...(asOf !== null ? ["at"] : []),
      ...(showExpired !== undefined ? ["show_expired"] : []),
    ];
    return {
      ...outcome.answer,
      selector: {
        applied,
        ignored: ignored.map((entry) =>
          entry.name === "topic" && topicArguments.length > 0
            ? { ...entry, arguments: topicArguments }
            : entry,
        ),
      },
    };
  } catch (exc) {
    emitQueryTelemetry("error", 0);
    throw exc;
  }
}

// ----- brain_agent_query / brain_agent_diff --------------------------------

async function toolBrainAgentQuery(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { parseSignalPage } = await openRules().recordReads();
  const { parsePreferenceMeta, parseRetiredMeta } = await openRules().recordReads();
  const { memoryFolderPages } = await openRules().recordReads();
  const topic = coerceStr(args, "topic", false);
  const query = coerceStr(args, "query", false);
  const kind = coerceAgentContributionKind(args, "kind");
  // Owner-scope isolation (context-integrity-gates, Unit A): the
  // provenance view reads the same preference and retired pages the
  // delivery surfaces do, so it honours the same ownership rule.
  const ownerScope = coerceAgentScope(ctx, args, false);
  const limit = coerceInt(args, "limit", 50, 1, 500);
  const offset = cursorOffsetArg("brain_agent_query", args);
  const { readAllLogEntries } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .records();
  // Cursor paging is cut at this layer: the core query slices from the
  // first match, so the full matched set is fetched (the collection pass
  // already reads every page) and one offset window is taken here.
  const full = queryAgentSources(
    ctx.vault,
    {
      readAllLogEntries,
      memoryFolderPages,
      parseSignalPage,
      parsePreferenceMeta,
      parseRetiredMeta,
      preferenceOwner,
    },
    {
      agents: coerceStrList(args, "agents"),
      ...(topic !== null ? { topic } : {}),
      ...(query !== null ? { query } : {}),
      ...(kind !== null ? { kind } : {}),
      ...(ownerScope !== undefined ? { ownerScope } : {}),
      // A note contribution echoes the write event's body, which carries
      // the page's digest and size: a page the caller may not read at its
      // reach is withheld exactly as an absent one.
      view: reachView(ctx.vault, contextReach(ctx)),
      limit: Number.MAX_SAFE_INTEGER,
    },
  );
  const page = pageSlice(full.contributions, offset, limit);
  // Delivery shaping (delivery-trust, lane A): the note-write bodies and
  // the principle echoes ride the request's one binding; log rows pass
  // through untouched.
  const delivery = deliveryView(ctx);
  return {
    mode: full.mode,
    // `filters.limit` echoes the PAGE size the caller asked for, not the
    // internal fetch-all width the core query ran at.
    filters: { ...full.filters, limit },
    available_agents: full.available_agents,
    unknown_agents: full.unknown_agents,
    total_matched: full.total_matched,
    returned: page.items.length,
    contributions: page.items.map((c) => shapeContribution(delivery, ctx.vault, c)),
    // The core already computed the summary over the WHOLE matched set
    // (the fetch-all above), so it does not move between pages - the
    // same whole-set semantics the sibling `brain_agent_diff` keeps.
    summary: full.summary,
    next_cursor: page.next_cursor,
  };
}

const BRAIN_QUERY_OUTPUT_SCHEMA: NonNullable<ToolDefinition["outputSchema"]> = {
  type: "object",
  required: ["mode"],
  properties: {
    mode: { type: "string", enum: ["preference", "ids", "topic", "since"] },
  },
};

// ----- brain_operator_summary (v0.10.16) -----------------------------------

export const QUERY_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: "brain_query",
    kind: "read",
    previewBudget: MCP_PREVIEW_BUDGET,
    description:
      "Read-only lookup by one selector: `preference` (with its evidence), `ids` (up to 20 memories), `topic` (all under it) or `since` (log events). Of several, the first in that order that finds something is applied; `selector` in the answer names the ignored ones.",
    inputSchema: {
      type: "object",
      properties: {
        preference: {
          type: "string",
          description:
            "Preference id (`pref-...` or `ret-...`) to look up with its evidence trail.",
        },
        ids: {
          type: "array",
          items: { type: "string" },
          maxItems: QUERY_IDS_MAX,
          description:
            "Up to 20 ids (`pref-...`, `ret-...`, `sig-...`), one row each in order; a missing one is `found: false`.",
        },
        topic: {
          type: "string",
          description: "Topic slug to aggregate signals + active/retired preference + log events.",
        },
        show_expired: {
          type: "boolean",
          description:
            "Topic mode only: include memories past their `expiration_date`. Default false (expired memories are silently dropped from the result).",
        },
        at: {
          type: "string",
          description:
            "Topic mode only: evaluate `expiration_date` as of this instant, so a memory that lapsed after it comes back. ISO-8601 instant or YYYY-MM-DD. Default now.",
        },
        since: {
          type: "string",
          description: "ISO-8601 timestamp; returns every Brain log event with timestamp >= since.",
        },
        format: {
          type: "string",
          enum: ["markdown", "json"],
          description:
            "Reserved for forward-compat; the structured response is the same regardless.",
        },
        telemetry: {
          type: "boolean",
          description:
            "Opt-in recall telemetry: emit one continuity record (mode 'query', kind-only payload) for this call.",
        },
        telemetry_host: {
          type: "string",
          maxLength: 200,
          description: "Optional host/client label recorded on the telemetry record.",
        },
        session_id: {
          type: "string",
          maxLength: 512,
          description: "Optional session correlation id recorded on the telemetry record.",
        },
        turn_id: {
          type: "string",
          maxLength: 512,
          description: "Optional turn correlation id recorded on the telemetry record.",
        },
        agent_scope: {
          type: "string",
          description:
            "Optional owner scope: with owner_scoped_facts on, an owner-tagged fact returns only to its own scope; ownerless facts always match. Absent = no filtering.",
        },
      },
      additionalProperties: false,
    },
    outputSchema: BRAIN_QUERY_OUTPUT_SCHEMA,
    handler: toolBrainQuery,
  },
  {
    name: "brain_agent_query",
    kind: "read",
    previewBudget: MCP_PREVIEW_BUDGET,
    description:
      "Read-only source-agent retrieval over Brain provenance. Filters by agents, topic, free-text query, contribution kind, and limit; returns deterministic matched contributions plus a summary.",
    inputSchema: {
      type: "object",
      properties: {
        agents: {
          type: "array",
          items: { type: "string" },
          description: "Agent ids to query. Omit or pass [] to query all known agents.",
        },
        topic: {
          type: "string",
          description: "Exact Brain topic filter.",
        },
        query: {
          type: "string",
          description:
            "Case-insensitive substring matched against deterministic contribution text.",
        },
        kind: {
          type: "string",
          enum: [...AGENT_SOURCE_CONTRIBUTION_KINDS],
          description: "Contribution kind filter.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 500,
          description: "Maximum contributions returned. Defaults to 50.",
        },
        cursor: CURSOR_SCHEMA,
        agent_scope: {
          type: "string",
          description:
            "Optional owner scope: a contribution whose page declares an `owner:` returns only to its own scope; ownerless ones always match. Absent = no filtering.",
        },
      },
      additionalProperties: false,
    },
    handler: toolBrainAgentQuery,
  },
  {
    name: "brain_writes",
    kind: "read",
    previewBudget: MCP_PREVIEW_BUDGET,
    description:
      "List recorded note writes (create, update, append, revert), newest first, with the agent, the device the log shard names, the target path and the content digest on each side. Filters by agent, device, path, op and time window. plan_revert returns the sealed plan for undoing them. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [...BRAIN_WRITES_ACTIONS],
          description:
            "list returns recorded writes. plan_revert returns the sealed undo plan; applying it is CLI-only.",
        },
        agent: {
          type: "string",
          description: "Exact agent identity that recorded the write.",
        },
        device: {
          type: "string",
          description: "Exact device id; the empty string is the legacy un-sharded log.",
        },
        path: {
          type: "string",
          description: "Exact vault-relative target path of the note.",
        },
        since: {
          type: "string",
          description: "Inclusive lower bound: YYYY-MM-DD or an ISO-8601 UTC timestamp.",
        },
        until: {
          type: "string",
          description: "Inclusive upper bound, same two spellings; a bare date covers its day.",
        },
        op: {
          type: "string",
          enum: [...NOTE_WRITE_OPS],
          description: "Operation filter.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 500,
          description: "Maximum writes returned. Defaults to 50.",
        },
        cursor: CURSOR_SCHEMA,
      },
      additionalProperties: false,
    },
    handler: toolBrainWrites,
  },
  {
    name: "brain_write_destinations",
    kind: "read",
    description:
      "One row per vault-relative destination the note-write and write-session events " +
      "name, with per-kind counts, contributing agents and devices, newest touch, and a " +
      "kinds coverage field (derived write sites emit neither kind). Filters: agent, " +
      "device, path, since/until; default 7-day window. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        agent: {
          type: "string",
          description: "Exact agent identity that recorded the write.",
        },
        device: {
          type: "string",
          description: "Exact device id; the empty string is the legacy un-sharded log.",
        },
        path: {
          type: "string",
          description: "Exact vault-relative target path of the note.",
        },
        since: {
          type: "string",
          description:
            "Inclusive lower bound: YYYY-MM-DD or an ISO-8601 UTC timestamp. Default window is the last 7 days.",
        },
        until: {
          type: "string",
          description: "Inclusive upper bound, same two spellings; a bare date covers its day.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 500,
          description: "Maximum destination rows returned. Defaults to 50.",
        },
        cursor: CURSOR_SCHEMA,
      },
      additionalProperties: false,
    },
    handler: toolBrainWriteDestinations,
  },
  {
    name: "brain_agent_diff",
    kind: "read",
    description:
      "Read-only comparison between source agents using the same provenance foundation as brain_agent_query. Supports browse, search, diff, and map modes.",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["browse", "search", "diff", "map"],
          description:
            "Comparison mode. Defaults to search when query is supplied, otherwise browse.",
        },
        agents: {
          type: "array",
          items: { type: "string" },
          description: "Agent ids to compare. Omit or pass [] to compare all known agents.",
        },
        topic: {
          type: "string",
          description: "Exact Brain topic filter.",
        },
        query: {
          type: "string",
          description:
            "Case-insensitive substring matched against deterministic contribution text.",
        },
        kind: {
          type: "string",
          enum: [...AGENT_SOURCE_CONTRIBUTION_KINDS],
          description: "Contribution kind filter.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 500,
          description:
            "Maximum contributions returned per page; the per-agent and topic aggregates always cover the whole matched set, not just this page. Defaults to 50.",
        },
        cursor: CURSOR_SCHEMA,
      },
      additionalProperties: false,
    },
    handler: toolBrainAgentDiff,
  },
  {
    name: "brain_backlinks",
    kind: "read",
    previewBudget: MCP_PREVIEW_BUDGET,
    description:
      "List inbound references to a Brain artifact id (preference, retired, or signal). Returns every source that points at the id via wikilink, in any preference/retired frontmatter field, body prose, signal source, or log payload. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description:
            "Target id (e.g. `pref-foo`, `ret-bar`, `sig-2026-05-14-baz`). Wikilink decoration is stripped if present.",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    handler: toolBrainBacklinks,
  },
  {
    name: "brain_audit",
    kind: "read",
    previewBudget: MCP_PREVIEW_BUDGET,
    description:
      "Return a preference's full mutation audit trail (create / promote / update / retire / merge), oldest first, with agent, reason, and revisions. Accepts pref-/ret-/bare/wikilink ids. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        pref_id: {
          type: "string",
          description:
            "Preference id (e.g. `pref-foo`). `ret-foo`, bare `foo`, and `[[pref-foo]]` all resolve to the same trail.",
        },
      },
      required: ["pref_id"],
      additionalProperties: false,
    },
    handler: toolBrainAudit,
  },
  {
    name: "brain_sources",
    kind: "read",
    description:
      "Read-only dashboard of the brain's signals grouped by (agent, source_type) with active/processed and distinct-topic counts plus totals.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    handler: toolBrainSources,
  },
  {
    name: "brain_unlinked_mentions",
    kind: "read",
    previewBudget: MCP_PREVIEW_BUDGET,
    description:
      "Raw-text mentions of a target's title / aliases not already inside `[[...]]`; walks the active and retired preferences. Boundaries are Unicode-aware and language-agnostic. `total` is exact once the walk exhausts; mid-walk it reports the page's scan bound, never a silent cap. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description:
            "Target id (e.g. `pref-foo`, `ret-bar`). Wikilink decoration is stripped if present.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          description:
            "Maximum mentions on one page. Defaults to 100; walk further with the returned `next_cursor`.",
        },
        cursor: CURSOR_SCHEMA,
      },
      required: ["id"],
      additionalProperties: false,
    },
    handler: toolBrainUnlinkedMentions,
  },
]);
