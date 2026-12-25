import { OWNER_SCOPE_DELIVERY_POLICY } from "../owner-scope-refusal.ts";
import { defaultConfigPath } from "../../core/config.ts";
/**
 * The context receipt tools of the pack family (task 3.19):
 * `brain_context_receipts` with its verify operation, the reach rules
 * the receipts answer under, the aggregation, and `brain_event_trace`.
 * Split from `pack-tools.ts`; registration happens through that
 * module's registry, which preserves the public PACK_TOOLS surface.
 */

import {
  assertContextReceiptWindowBound,
  getContextReceipt,
  listContextReceipts,
  lookupReceiptReplyPresence,
  RECEIPT_ITEM_ACTIVE_BODY,
  RECEIPT_ITEM_LESSONS_BODY,
  summarizeContextReceipt,
  summarizeContextReceiptSession,
} from "../../core/audit/context-receipts.ts";
import {
  CONTEXT_RECEIPT_TRIGGERS,
  isContextReceiptTrigger,
} from "../../core/audit/context-receipt-trigger.ts";
import { verifyContextReceipt } from "../../core/audit/context-receipts-verify.ts";
import type { ContinuityRecord } from "../../core/audit/continuity/types.ts";
import {
  isOperatorRuleItem,
  isRuleOnlyInjection,
  itemIdIn,
  receiptItemWithheld,
} from "../../core/audit/continuity/operator-rule-receipts.ts";
import { observedReuseRates } from "../../core/audit/observed-use.ts";
import { EventTraceSelectorError, resolveLogEventTraces } from "../../core/audit/event-trace.ts";
import { everyArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import { gatedOwnerScopeView } from "../../core/sources/owner-scope-view.ts";
import { pageSlice } from "../../core/answers/offset-cursor.ts";
import { cursorOffsetArg } from "./pagination.ts";
import { BRAIN_LOG_EVENT_KIND_SET, type BrainLogEventKind } from "../../core/brain/types.ts";
import { MCPError } from "../protocol.ts";
import { INTERNAL_ERROR, INVALID_PARAMS } from "../../core/serving/index.ts";
import type { ServerContext } from "../tool-contract.ts";
import { contextReach } from "../tool-contract.ts";
import { reachView } from "../../core/sources/reach-view.ts";
import { TRANSPORT_REACH } from "../../core/paths/index.ts";
import { loadVaultPathField } from "../../core/runtime/index.ts";
import { coerceBool, unknownOperationError } from "../coerce.ts";
import { coercePositiveInteger, optionalStringArg } from "./shared.ts";
import { sourceRefShown } from "./reach-events.ts";
import type { SourceShown } from "./reach-readable.ts";

// ----- brain_context_receipts ---------------------------------------------

export async function toolBrainContextReceipts(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { vaultPathField } = await loadVaultPathField();
  const operation = optionalStringArg("brain_context_receipts", args, "operation");
  if (operation === "list") {
    const trigger = optionalStringArg("brain_context_receipts", args, "trigger");
    if (trigger !== undefined && !isContextReceiptTrigger(trigger)) {
      throw new MCPError(
        INVALID_PARAMS,
        `brain_context_receipts: trigger must be one of ${CONTEXT_RECEIPT_TRIGGERS.join(", ")}`,
      );
    }
    const host = optionalStringArg("brain_context_receipts", args, "host");
    const sessionId = optionalStringArg("brain_context_receipts", args, "session_id");
    const limit = coercePositiveInteger("brain_context_receipts", "limit", args["limit"]);
    const offset = cursorOffsetArg("brain_context_receipts", args);
    const local = contextReach(ctx) === TRANSPORT_REACH.local;
    // The full filtered set is read and one page is cut here, so `total`
    // stays the exact count matching the filter across all pages and the
    // walk continues through `next_cursor` (null when exhausted).
    const receipts = listContextReceipts(ctx.vault, {
      ...(trigger !== undefined ? { trigger } : {}),
      ...(host !== undefined ? { host } : {}),
      ...(sessionId !== undefined ? { sessionId } : {}),
      ...(local ? {} : { exclude: isRuleOnlyInjection }),
    });
    const shown = receiptRefShown(ctx);
    // The join is show-only: summarizeContextReceipt's second parameter
    // is the presence join, so the summaries are mapped through an arrow
    // - a point-free `.map(summarizeContextReceipt)` would hand every
    // row's ARRAY INDEX to that parameter.
    const summaries = receipts
      .map((receipt) => receiptAtReach(receipt, shown))
      .map((receipt) => summarizeContextReceipt(receipt));
    const page = pageSlice(summaries, offset, limit ?? Math.max(summaries.length, 1));
    return {
      vault_path: vaultPathField(ctx),
      total: page.total,
      receipts: page.items,
      next_cursor: page.next_cursor,
    };
  }

  if (operation === "show") {
    const id = optionalStringArg("brain_context_receipts", args, "id");
    if (id === undefined) {
      throw new MCPError(INVALID_PARAMS, "brain_context_receipts: id is required for show");
    }
    const local = contextReach(ctx) === TRANSPORT_REACH.local;
    const stored = getContextReceipt(ctx.vault, id);
    // Below local reach a receipt that recorded only the operator rules
    // is answered as an unknown id: showing it would say rules applied.
    if (stored === null || (!local && isRuleOnlyInjection(stored))) {
      throw new MCPError(INVALID_PARAMS, `brain_context_receipts: receipt not found: ${id}`);
    }
    const receipt = receiptAtReach(stored, receiptRefShown(ctx));
    return {
      id: receipt.id,
      kind: receipt.kind,
      createdAt: receipt.createdAt,
      sourceRefs: receipt.sourceRefs,
      payload: receipt.payload,
      private: receipt.private,
      redacted: receipt.redacted,
      // The receipt's session reply-presence join (t_f8510c55): the
      // per-note verdicts of the session's latest reply_presence record,
      // or the named unjoined outcome - a receipt whose session checked
      // no turn, or that names no session at all, says so instead of
      // reading as silently absent. The lookup runs on the stored record
      // through the caller's reach view, so
      // a note row naming a page reserved below local reach drops from
      // `per_note` (counted in `withheld`) instead of disclosing its
      // path, range and verdict to a caller the page withheld itself from.
      reply_presence: lookupReceiptReplyPresence(
        ctx.vault,
        stored,
        reachView(ctx.vault, contextReach(ctx)),
      ),
    };
  }

  if (operation === "summary") return summarizeReceipts(ctx, args);

  if (operation === "verify") return verifyReceipt(ctx, args);

  throw unknownOperationError(
    "brain_context_receipts: operation must be list, show, summary, or verify",
  );
}

// ----- brain_context_receipts verify (t_4300e5fd) ---------------------------

/** The `operation` value a verify refusal names. */
export const RECEIPT_VERIFY_OPERATION = "verify" as const;

/** The refusal reason when the caller is below local reach. */
export const RECEIPT_VERIFY_REACH_REASON = "reach" as const;

/** The refusal reason when the receipt is flagged private or redacted. */
export const RECEIPT_VERIFY_WITHHELD_REASON = "receipt_withheld" as const;

export type ReceiptVerifyRefusalReason =
  | typeof RECEIPT_VERIFY_REACH_REASON
  | typeof RECEIPT_VERIFY_WITHHELD_REASON;

/**
 * A verify call that was not answered, in the shape the receipts
 * surfaces already use for a refused half (`ReceiptCompactRefusal`):
 * the operation names itself, `measured: false` says no item was
 * re-hashed, and the reason names which guard refused - never a partial
 * verification.
 */
export interface ReceiptVerifyRefusal {
  readonly operation: typeof RECEIPT_VERIFY_OPERATION;
  readonly measured: false;
  readonly reason: ReceiptVerifyRefusalReason;
  readonly detail: string;
}

/**
 * Re-hash verification of one stored receipt (t_4300e5fd).
 *
 * Read-only, and local-reach only: the kernel re-reads the vault pages
 * the receipt names, and page content is host-local, so a caller below
 * local reach gets the typed refusal instead of a partial answer - the
 * same posture the `brain_receipts` compact half takes. A receipt the
 * session fold withholds (`private` or `redacted`) is refused
 * symmetrically: the fold never unfolds it, and verify never re-hashes
 * it.
 */
export async function verifyReceipt(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const id = optionalStringArg("brain_context_receipts", args, "id");
  if (id === undefined) {
    throw new MCPError(INVALID_PARAMS, "brain_context_receipts: id is required for verify");
  }
  if (contextReach(ctx) !== TRANSPORT_REACH.local) {
    // Returned as the literal, `satisfies`-checked against the refusal
    // interface, mirroring the compact refusal's construction: the
    // handler's wire type is Record<string, unknown>, and a value held
    // in the interface's name would not carry the index signature.
    return {
      operation: RECEIPT_VERIFY_OPERATION,
      measured: false,
      reason: RECEIPT_VERIFY_REACH_REASON satisfies ReceiptVerifyRefusalReason,
      detail:
        "context receipt verification re-reads the vault pages the receipt names; " +
        "page content is host-local, so it answers at local reach only",
    } satisfies ReceiptVerifyRefusal;
  }
  const stored = getContextReceipt(ctx.vault, id);
  if (stored === null) {
    throw new MCPError(INVALID_PARAMS, `brain_context_receipts: receipt not found: ${id}`);
  }
  if (stored.private || stored.redacted) {
    return {
      operation: RECEIPT_VERIFY_OPERATION,
      measured: false,
      reason: RECEIPT_VERIFY_WITHHELD_REASON satisfies ReceiptVerifyRefusalReason,
      detail:
        "the receipt is flagged private or redacted and is refused symmetrically " +
        "with the session fold, which withholds it whole",
    } satisfies ReceiptVerifyRefusal;
  }
  // Spread, not returned in its own name: the kernel's frozen interface
  // carries no index signature, and the handler's wire type is
  // Record<string, unknown> (the members are unchanged by the spread).
  return { ...verifyContextReceipt(ctx.vault, stored, defaultConfigPath()) };
}

/** Receipt items charged against the injection budget besides the scoped rules. */
export const BUDGETED_BODY_ITEM_IDS: ReadonlySet<string> = new Set([
  RECEIPT_ITEM_ACTIVE_BODY,
  RECEIPT_ITEM_LESSONS_BODY,
]);

export const isBudgetedBodyItem = itemIdIn(BUDGETED_BODY_ITEM_IDS);

/** Payload fields of an injection receipt whose figures include the operator-rule blocks. */
export const INJECTION_TOTAL_FIELDS = ["final_text_hash", "final_text_chars"] as const;
export const INJECTION_EXTRA_TOTAL_FIELDS = ["total_bytes", "total_tokens"] as const;
export const BUDGET_RULE_FIELDS = ["scoped_rules_chars", "budgeted_source_count"] as const;

/** What the items of a receipt are judged by below local reach; nothing at local reach. */
export function receiptRefShown(ctx: ServerContext): SourceShown | undefined {
  return contextReach(ctx) === TRANSPORT_REACH.local ? undefined : sourceRefShown(ctx);
}

/** The figures of a pack receipt that count or measure its items as a whole. */
const ITEM_TOTAL_FIELDS = ["budget", "skipped_count"] as const;

/**
 * A stored receipt as the caller may see it at its reach.
 *
 * At local reach (`shown` absent) the record is returned unchanged. Below it
 * the items are judged when the receipt is read, whoever it was written for:
 * see {@link withoutHiddenItems} and {@link injectionWithoutRules}.
 */
export function receiptAtReach(record: ContinuityRecord, shown?: SourceShown): ContinuityRecord {
  if (shown === undefined) return record;
  return injectionWithoutRules(withoutHiddenItems(record, shown));
}

/**
 * The receipt without the items that name a page the caller may not read, by
 * path or by id, a page that is gone included: nobody can say any more whether
 * it was reserved. The evidence an item rests on and the item it repeats are
 * held to the same. When an item left, the figures over the whole pack (its
 * hash, its length, its budget, the entries it skipped) go with it, since they
 * measure the text of that page too.
 */
function withoutHiddenItems(record: ContinuityRecord, shown: SourceShown): ContinuityRecord {
  const hidden = receiptItemWithheld(shown);
  const stored = Array.isArray(record.payload["items"])
    ? (record.payload["items"] as ReadonlyArray<unknown>)
    : [];
  const kept = stored.filter((item) => !hidden(item));
  const items = kept.map((item) => itemRefsShown(item, shown));
  const sourceRefs = record.sourceRefs.filter((ref) => !hidden(ref));
  if (kept.length === stored.length && sourceRefs.length === record.sourceRefs.length) {
    return items.every((item, at) => item === stored[at])
      ? record
      : { ...record, payload: { ...record.payload, items } };
  }
  const payload: Record<string, unknown> = { ...record.payload };
  for (const field of [...INJECTION_TOTAL_FIELDS, ...ITEM_TOTAL_FIELDS]) delete payload[field];
  return {
    ...record,
    sourceRefs,
    payload: { ...payload, items: ranked(items), item_count: items.length },
  };
}

/** One item without the references of its own that the caller may not see. */
function itemRefsShown(item: unknown, shown: SourceShown): unknown {
  if (typeof item !== "object" || item === null) return item;
  const { evidence_refs: refs, deduped_from: first, ...rest } = item as Record<string, unknown>;
  const kept = Array.isArray(refs)
    ? refs.filter((ref) => typeof ref !== "string" || shown(ref))
    : [];
  const firstHidden = typeof first === "string" && !shown(first);
  if (!firstHidden && (!Array.isArray(refs) || kept.length === refs.length)) return item;
  return {
    ...rest,
    ...(kept.length > 0 ? { evidence_refs: kept } : {}),
    ...(first !== undefined && !firstHidden ? { deduped_from: first } : {}),
  };
}

/** Items numbered anew after some of them left. */
function ranked(items: ReadonlyArray<unknown>): ReadonlyArray<unknown> {
  return items.map((item, index) =>
    typeof item === "object" && item !== null ? { ...item, original_rank: index + 1 } : item,
  );
}

/**
 * An injection receipt that says nothing about the operator's standing and scoped rules:
 * their items and source references are dropped (the remaining items
 * re-ranked), and every figure that counts or measures them - the item
 * count, the whole-text hash and lengths, the scoped characters and the
 * budgeted source count - is removed, so a session that injected rules
 * answers like one that did not.
 */
function injectionWithoutRules(record: ContinuityRecord): ContinuityRecord {
  if (record.payload["trigger"] !== "session_inject") return record;
  const payload: Record<string, unknown> = { ...record.payload };
  if (Array.isArray(payload["items"])) {
    const items = (payload["items"] as ReadonlyArray<unknown>).filter(
      (item) => !isOperatorRuleItem(item),
    );
    payload["items"] = ranked(items);
    payload["item_count"] = items.length;
  }
  for (const field of INJECTION_TOTAL_FIELDS) delete payload[field];
  const injection = payload["injection"];
  if (typeof injection === "object" && injection !== null) {
    const kept: Record<string, unknown> = { ...(injection as Record<string, unknown>) };
    for (const field of INJECTION_EXTRA_TOTAL_FIELDS) delete kept[field];
    payload["injection"] = kept;
  }
  const budget = payload["budget"];
  const remaining = Array.isArray(payload["items"]) ? (payload["items"] as unknown[]) : [];
  if (!remaining.some(isBudgetedBodyItem)) {
    // The block exists only because the scoped rules were charged: with
    // no budgeted body left, a receipt without the rules carries none.
    delete payload["budget"];
  } else if (typeof budget === "object" && budget !== null) {
    const kept: Record<string, unknown> = { ...(budget as Record<string, unknown>) };
    for (const field of BUDGET_RULE_FIELDS) delete kept[field];
    payload["budget"] = kept;
  }
  return {
    ...record,
    sourceRefs: record.sourceRefs.filter((ref) => !isOperatorRuleItem(ref)),
    payload,
  };
}

/**
 * Session-scoped retrieval report (context-integrity-gates, Unit I): a
 * read-only fold over receipts that already exist, joined to the
 * observed-use verdicts for the same window.
 *
 * A window with no receipts reports exactly that. Receipt emission is
 * opt-in, so counters of zero would describe a mechanism nobody enabled
 * rather than a retrieval finding.
 */
export async function summarizeReceipts(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { vaultPathField } = await loadVaultPathField();
  const trigger = optionalStringArg("brain_context_receipts", args, "trigger");
  if (trigger !== undefined && !isContextReceiptTrigger(trigger)) {
    throw new MCPError(
      INVALID_PARAMS,
      `brain_context_receipts: trigger must be one of ${CONTEXT_RECEIPT_TRIGGERS.join(", ")}`,
    );
  }
  const host = optionalStringArg("brain_context_receipts", args, "host");
  const sessionId = optionalStringArg("brain_context_receipts", args, "session_id");
  const since = optionalStringArg("brain_context_receipts", args, "since");
  const until = optionalStringArg("brain_context_receipts", args, "until");
  // Both bounds are compared LEXICALLY against stored `createdAt`
  // strings. An uncomparable value (`"yesterday"`, a local-time stamp,
  // `2026-13-01`) silently filters the window to empty and the fold
  // reports "no receipts recorded for this filter" - "nothing happened"
  // for what is really malformed input. Refuse it instead.
  for (const [field, value] of [
    ["since", since],
    ["until", until],
  ] as const) {
    try {
      assertContextReceiptWindowBound(field, value);
    } catch (err) {
      throw new MCPError(
        INVALID_PARAMS,
        `brain_context_receipts: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  const maxReceipts = coercePositiveInteger(
    "brain_context_receipts",
    "max_receipts",
    args["max_receipts"],
  );
  const limit = coercePositiveInteger("brain_context_receipts", "limit", args["limit"]);

  const window = {
    ...(trigger !== undefined ? { trigger } : {}),
    ...(host !== undefined ? { host } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
  };
  const shown = receiptRefShown(ctx);
  const hidden = shown === undefined ? undefined : receiptItemWithheld(shown);
  const fold = summarizeContextReceiptSession(ctx.vault, {
    ...window,
    ...(maxReceipts !== undefined ? { maxReceipts } : {}),
    // Below local reach the operator-rule items leave the item figures,
    // and a receipt that recorded nothing else is not folded at all. An item
    // that names a page the caller may not read leaves them as well.
    ...(hidden === undefined
      ? {}
      : {
          exclude: isRuleOnlyInjection,
          excludeItem: (item: unknown) => isOperatorRuleItem(item) || hidden(item),
        }),
  });
  if (!fold.recorded) {
    return {
      vault_path: vaultPathField(ctx),
      recorded: false,
      max_receipts: fold.max_receipts,
      note: "no receipts recorded for this filter; receipt emission is opt-in per call",
    };
  }

  // Observed use is folded over the SAME window, so a per-item verdict
  // describes this session rather than the artifact's lifetime rate.
  const reuse = observedReuseRates(ctx.vault, {
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
  });
  const items = limit === undefined ? fold.items : fold.items.slice(0, limit);

  return {
    vault_path: vaultPathField(ctx),
    recorded: true,
    receipt_count: fold.receipt_count,
    item_total: fold.item_total,
    distinct_items: fold.distinct_items,
    withheld_receipts: fold.withheld_receipts,
    // Receipts that inflate `receipt_count` and contribute no items: an
    // injection that degraded to cache records `items: []` by design,
    // and a receipt with no item array at all cannot be unfolded. Both
    // used to vanish into the gap between `receipt_count` and
    // `item_total`.
    empty_receipts: fold.empty_receipts,
    malformed_receipts: fold.malformed_receipts,
    truncated: fold.truncated,
    max_receipts: fold.max_receipts,
    items: items.map((item) => {
      const observed = reuse.get(item.path ?? item.id);
      return {
        id: item.id,
        ...(item.path !== undefined ? { path: item.path } : {}),
        injections: item.injections,
        tokens: item.tokens,
        ...(observed !== undefined
          ? {
              observed: {
                used: observed.used,
                ignored: observed.ignored,
                contradicted: observed.contradicted,
                total: observed.total,
                score: observed.score,
              },
            }
          : {}),
      };
    }),
  };
}

// ----- brain_event_trace ---------------------------------------------------

export async function toolBrainEventTrace(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { vaultPathField } = await loadVaultPathField();
  const kind = optionalStringArg("brain_event_trace", args, "kind");
  if (kind !== undefined && !BRAIN_LOG_EVENT_KIND_SET.has(kind)) {
    throw new MCPError(INVALID_PARAMS, `brain_event_trace: unknown event kind '${kind}'`);
  }
  const date = optionalStringArg("brain_event_trace", args, "date");
  const at = optionalStringArg("brain_event_trace", args, "at");
  const sessionId = optionalStringArg("brain_event_trace", args, "session_id");
  const limit = coercePositiveInteger("brain_event_trace", "limit", args["limit"]);
  const offset = cursorOffsetArg("brain_event_trace", args);
  const keepPrivate = coerceBool(args, "keep_private");

  let events;
  try {
    // The scan early-exits one event past the page's reach
    // (`offset + limit + 1`, evaluated by the core before the
    // trace-attachment work): the lookahead proves whether a next page
    // exists, so `next_cursor` never lies and the full day's matching
    // set stays reachable by walking, while one page fetch never re-runs
    // the attachment scan past its own reach. (The cursor rollout
    // dropped the caller cap that bounded this scan, making every page
    // fetch attach traces for the whole day - a quadratic walk under
    // forged cursors; the bound restores the early exit without
    // reintroducing silent truncation.) `total`/`trace_total` are exact
    // once the walk exhausts; before that they report the bound the
    // page reached. A limit-less call still reads the day whole: its
    // page is the answer, not a step of a walk.
    const scanBound = limit !== undefined ? offset + limit + 1 : undefined;
    events = resolveLogEventTraces(ctx.vault, {
      ...(date !== undefined ? { date } : {}),
      ...(at !== undefined ? { at } : {}),
      ...(kind !== undefined ? { kind: kind as BrainLogEventKind } : {}),
      ...(sessionId !== undefined ? { sessionId } : {}),
      ...(scanBound !== undefined ? { limit: scanBound } : {}),
      ...(keepPrivate === true ? { keepPrivate: true } : {}),
      // The event body is echoed verbatim and log payloads carry
      // artifact paths (a-label-is-not-a-boundary, U3).
      view: everyArtifactRefView(
        gatedOwnerScopeView(
          ctx.vault,
          ctx.agentName,
          defaultConfigPath(),
          OWNER_SCOPE_DELIVERY_POLICY,
        ),
        // A note-write body carries the page's whole-file digest and byte
        // size, so an event naming a page the caller may not read at its
        // reach is dropped exactly as an event about an absent page is.
        reachView(ctx.vault, contextReach(ctx)),
      ),
    });
  } catch (err) {
    // A selector-validation error (bad date/at/kind, checked before any IO) is
    // a caller error (INVALID_PARAMS). ANY OTHER throw is a runtime IO failure -
    // e.g. an existing-but-unreadable log dir (EACCES/EIO/ENOTDIR) - and must be
    // an internal error, not a parameter error.
    if (err instanceof EventTraceSelectorError) {
      throw new MCPError(INVALID_PARAMS, `brain_event_trace: ${err.message}`);
    }
    throw new MCPError(INTERNAL_ERROR, `brain_event_trace: ${(err as Error).message}`);
  }

  const page = pageSlice(events, offset, limit ?? Math.max(events.length, 1));
  return {
    vault_path: vaultPathField(ctx),
    total: page.total,
    trace_total: events.reduce((sum, e) => sum + e.traceCount, 0),
    events: page.items,
    next_cursor: page.next_cursor,
  };
}
