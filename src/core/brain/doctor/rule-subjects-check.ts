/**
 * The rules in the doctor. Whom they are about (`rule-subject.ts`): how many
 * rules about the person are held back from About me, and the strikes
 * each agent carries. Read-only, silent when there is nothing to say or no
 * store to read. The count of rules not yet classified is in the hygiene
 * report (`hygiene/scan.ts`) and the session start, not here: it is the
 * normal state of a store until its rules are classified.
 *
 * And the rules the nightly pass retired that `o2b brain rules restore` would
 * bring back: their number and the command. The count is the caller's
 * (`restorableRules`), who loads the plan only where such a rule could be.
 * Silent below local reach, where a private rule would show in the number.
 */

import { MissingOperationError } from "../../paths/index.ts";
import { isDualWriteEnabled } from "../../store/dual-write.ts";
import { resolveConfiguredStoreRoot } from "../../store/store-paths.ts";
import type { DoctorIssue } from "../types.ts";
import type {
  DoctorFindings,
  DoctorPolicy,
  StoreSideCheckContext,
  StoreSideDoctorCheck,
} from "./check.ts";
import { withholdsPrivate } from "./store-check.ts";

/** Rules about the person held back from About me. */
export const RULES_HELD_BACK_CODE = "rules-held-back";
/** An agent's strikes for misfiled rules about the person. */
export const RULES_STRIKES_CODE = "rules-strikes";
/** Rules the pass retired that can come back. */
export const RULES_RESTORABLE_CODE = "rules-restorable";

export const ruleSubjectsCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run(ctx: StoreSideCheckContext, out: DoctorFindings): void {
    let read: ReturnType<DoctorPolicy["readRuleSubjects"]>;
    try {
      // Silent like the store section when the store is not in use here.
      const root = resolveConfiguredStoreRoot(ctx.configPath);
      if (root.origin === "default" && !isDualWriteEnabled(ctx.configPath)) return;
      read = ctx.policy.readRuleSubjects(ctx.configPath);
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      return;
    }
    if (read === null) return;
    const summary = ctx.policy.ruleSummaryOf(read, ctx.now);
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

export const ruleRestoreCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run(ctx: StoreSideCheckContext, out: DoctorFindings): void {
    if (ctx.restorableRules === undefined || withholdsPrivate(ctx)) return;
    const count = ctx.restorableRules();
    if (count === 0) return;
    out.issues.push({
      severity: "warning",
      code: RULES_RESTORABLE_CODE,
      message: `${count} rule(s) the pass retired can come back; o2b brain rules restore lists them`,
    });
  },
};
