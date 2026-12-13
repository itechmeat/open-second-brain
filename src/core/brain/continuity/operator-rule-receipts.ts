/**
 * Which injection receipts and receipt items name the operator's rule
 * blocks, for every surface that shapes receipts by reach: the
 * `brain_context_receipts` tool and the provenance join of
 * `brain_truth` and `o2b brain truth events`.
 */

import { RECEIPT_ITEM_SCOPED_RULES, RECEIPT_ITEM_STANDING_RULES } from "../context-receipts.ts";
import type { ContinuityRecord } from "./types.ts";

/** Predicate: a receipt item whose `id` is one of `ids`. */
export const itemIdIn =
  (ids: ReadonlySet<string>) =>
  (item: unknown): boolean => {
    const id = (item as { id?: unknown } | null)?.id;
    return typeof id === "string" && ids.has(id);
  };

/** Receipt items naming the operator-rule blocks the SessionStart hook injected. */
export const OPERATOR_RULE_ITEM_IDS: ReadonlySet<string> = new Set([
  RECEIPT_ITEM_STANDING_RULES,
  RECEIPT_ITEM_SCOPED_RULES,
]);

/**
 * One operator-rule receipt item. Exported beside
 * {@link isRuleOnlyInjection} for the brain_truth provenance join, which
 * strips these items from a mixed receipt below local reach - the same
 * shaping `receiptAtReach` applies to the receipts `brain_context_receipts`
 * serves.
 */
export const isOperatorRuleItem = itemIdIn(OPERATOR_RULE_ITEM_IDS);

/**
 * A measured injection receipt whose every item was an operator-rule
 * block: the hook recorded it only because rules applied (a session with
 * no `active.md` body to inject). Below local reach it
 * is withheld whole - left out of list and summary, refused by show -
 * since even its empty remainder would say that rules applied.
 *
 * Exported for the surfaces that must answer the same question the
 * receipts surface answers: the brain_truth provenance join excludes
 * these receipts below local reach, so a claim's provenance confirms no
 * more about the operator's rules than `brain_context_receipts` does.
 */
export function isRuleOnlyInjection(record: ContinuityRecord): boolean {
  if (record.payload["trigger"] !== "session_inject") return false;
  // A degraded injection that served a cached body beside the rules is
  // recorded whether or not rules applied: it stays, emptied of them. One
  // with no cached body (`loader_source: "empty"`) exists only because the
  // rules were injected, so it is rule-only like a measured one.
  const injection = record.payload["injection"] as
    | { sources_measured?: unknown; loader_source?: unknown }
    | undefined;
  if (injection?.sources_measured === false && injection.loader_source !== "empty") return false;
  const items = record.payload["items"];
  return Array.isArray(items) && items.length > 0 && items.every(isOperatorRuleItem);
}
