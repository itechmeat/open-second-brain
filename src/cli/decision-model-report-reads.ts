/**
 * The subject reads the decision-model use reports join against
 * (`ReportReads` in `core/decision-model/reports/index.ts`), supplied by
 * the commands that build those reports: `o2b decision-model report` and
 * the decision-model arm of the rerank evaluation. One definition, so the
 * two reports read their subjects the same way.
 */

import { listContextPackOutcomes } from "../core/delivery/context-pack-outcome.ts";
import { normalizeEntityName } from "../core/claims/entities/canonical.ts";
import { buildEntityIndex } from "../core/claims/entities/index-builder.ts";
import { ENTITY_STATUS_SCOPE, entityStatusInScope } from "../core/claims/entities/status-scope.ts";
import { preferencePresence } from "../core/rules/preference.ts";
import { joinSkillInvocationsToOffers } from "../core/surface/skill-usage.ts";
import { showTension } from "../core/claims/tensions.ts";
import type { ReportReads } from "../core/decision-model/reports/index.ts";

export const REPORT_READS: ReportReads = {
  pair: {
    normalizeEntityName,
    buildEntities: (vault) =>
      buildEntityIndex(vault).entities.map((e) => ({
        id: e.id,
        name: e.name,
        status: e.status,
        aliases: e.aliases,
      })),
    isCanonicalStatus: (status) => entityStatusInScope(status, ENTITY_STATUS_SCOPE.canonical),
    preferencePresence,
    // A tension that cannot be read counts as absent, never as a failed report.
    tensionStatus: (vault, id) => {
      try {
        return showTension(vault, id)?.status ?? null;
      } catch {
        return null;
      }
    },
  },
  answerable: { listContextPackOutcomes },
  skills: { joinSkillInvocationsToOffers },
};
