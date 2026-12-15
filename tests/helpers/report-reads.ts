/**
 * The subject reads the decision-model use reports join against, wired
 * to the real vault reads for tests (cut-remaining-cycles group 2): the
 * reports take these as required inputs, supplied by the command that
 * runs them.
 */

import { listContextPackOutcomes } from "../../src/core/brain/context-pack-outcome.ts";
import { parsePreferenceMeta, parseRetiredMeta } from "../../src/core/brain/preference.ts";
import { memoryFolderPages } from "../../src/core/brain/memory-pages.ts";
import { preferenceOwner } from "../../src/core/brain/owner-scoped-facts.ts";
import { readAllLogEntries } from "../../src/core/brain/query.ts";
import { parseSignalPage } from "../../src/core/brain/signal.ts";
import { normalizeEntityName } from "../../src/core/brain/entities/canonical.ts";
import { buildEntityIndex } from "../../src/core/brain/entities/index-builder.ts";
import {
  ENTITY_STATUS_SCOPE,
  entityStatusInScope,
} from "../../src/core/brain/entities/status-scope.ts";
import { preferencePresence } from "../../src/core/brain/preference.ts";
import { joinSkillInvocationsToOffers } from "../../src/core/brain/skill-usage.ts";
import { showTension } from "../../src/core/brain/tensions.ts";
import type { ReportReads } from "../../src/core/decision-model/reports/index.ts";
import type { VaultProviderDeps } from "../../src/core/brain/agent-source/vault-provider.ts";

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

/** The vault reads the agent-source provider folds, wired for tests. */
export const VAULT_PROVIDER_DEPS: VaultProviderDeps = {
  readAllLogEntries,
  memoryFolderPages,
  parseSignalPage,
  parsePreferenceMeta,
  parseRetiredMeta,
  preferenceOwner,
};
