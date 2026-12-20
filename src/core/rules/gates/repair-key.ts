/**
 * The key of a repair and the owner's exemption test, which the rule
 * classification reads (`src/core/rules/rule-classify.ts`). The repair
 * records (`src/core/repairs/records.ts`) re-export both by name.
 */

import { createHash } from "node:crypto";

import type { RepairUndos } from "../../store/repair-records.ts";

/** The key of a repair of `target` by `rule`: the same on every machine. */
export function repairKey(rule: string, target: string): string {
  return createHash("sha256").update(`${rule}\u0000${target}`).digest("hex");
}

/** Whether the owner exempted `target` from `rule`. */
export function isExempt(undos: RepairUndos, rule: string, target: string): boolean {
  return undos.exempt.has(`${rule}\u0000${target}`);
}
