/**
 * Whom the rules are about (`rule-subject.ts`), in the doctor: how many
 * rules about the person are held back from About me, and the strikes
 * each agent carries. Read-only, silent when there is nothing to say or no
 * store to read. The count of rules not yet classified is in the hygiene
 * report (`hygiene/scan.ts`) and the session start, not here: it is the
 * normal state of a store until its rules are classified.
 */

import { isDualWriteEnabled } from "../../store/dual-write.ts";
import { resolveConfiguredStoreRoot } from "../../store/store-paths.ts";
import { ruleSummaryOf } from "../../rules/rule-subject-summary.ts";
import { readRuleSubjects } from "../../rules/rule-subject-store.ts";
import type { DoctorIssue } from "../types.ts";
import type { DoctorFindings, StoreSideCheckContext, StoreSideDoctorCheck } from "./check.ts";

/** Rules about the person held back from About me. */
export const RULES_HELD_BACK_CODE = "rules-held-back";
/** An agent's strikes for misfiled rules about the person. */
export const RULES_STRIKES_CODE = "rules-strikes";

export const ruleSubjectsCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run(ctx: StoreSideCheckContext, out: DoctorFindings): void {
    let read: ReturnType<typeof readRuleSubjects>;
    try {
      // Silent like the store section when the store is not in use here.
      const root = resolveConfiguredStoreRoot(ctx.configPath);
      if (root.origin === "default" && !isDualWriteEnabled(ctx.configPath)) return;
      read = readRuleSubjects(ctx.configPath);
    } catch {
      return;
    }
    if (read === null) return;
    const summary = ruleSummaryOf(read, ctx.now);
    if (summary.held_back > 0) {
      out.issues.push({
        severity: "warning",
        code: RULES_HELD_BACK_CODE,
        message:
          `${summary.held_back} rule(s) recorded as about the person name a project or hold ` +
          "machine text and are held back from about-me.md; rules.md lists them with the reason",
      } satisfies DoctorIssue);
    }
    for (const [agent, count] of Object.entries(summary.strikes).toSorted()) {
      out.issues.push({
        severity: "warning",
        code: RULES_STRIKES_CODE,
        message:
          `agent ${agent} has ${count} strike(s) in 30 days for rules about the person that were ` +
          `refused or held back` +
          (count >= summary.limit
            ? `; its rules about the person need the owner's own sentence until they age out`
            : ""),
      } satisfies DoctorIssue);
    }
  },
};
