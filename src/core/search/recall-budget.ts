/**
 * The recall-budget facts live in `receipts/char-budget.ts` (audit-owned,
 * cut-remaining-cycles group 2); this file keeps its exports by name so
 * its importers are unchanged.
 */

export {
  type BudgetedEntry,
  type CharBudgetDegradationMode,
  type CharBudgetDegradationStage,
  type CharBudgetOptions,
  type CharBudgetResult,
  PACKING_POLICIES,
  type PackingPolicy,
  type RecallBudgetAllocation,
  type RecallBudgetEntry,
  type RecallBudgetLaneName,
  type RecallBudgetLaneResult,
  allocateRecallBudget,
  applyCharBudget,
  isPackingPolicy,
} from "../audit/receipts/char-budget.ts";
