import { defaultConfigPath } from "../../core/config.ts";
/**
 * The default context pack of the retrieval-plan tool: a read-only pack
 * over the whole vault with density ranking. Kept out of the tool file so
 * that file imports no note-content producer directly.
 */

import { packContext } from "../../core/delivery/context-pack.ts";
import type { OwnerProtection } from "../../core/brain/secrets/owner-protection.ts";
import type { PlatformDirsEnv } from "../../core/paths/index.ts";
import type { SearchGroupsOf } from "../../core/search/index.ts";

/**
 * Produce the read-only context pack `buildRetrievalPlan` measures.
 * `visible` is asked about each candidate page by its absolute path, before
 * ranking and budgeting; absent, every candidate is packed.
 */
export function defaultRetrievalPlanPack(
  vault: string,
  budget: number,
  agentScope: string | undefined,
  protectToOwner: OwnerProtection,
  platformDirsEnv: PlatformDirsEnv,
  {
    sessionFocusIsActive,
    scoreSessionFocusTarget,
    buildPackStamp,
    emitRecallTelemetry,
    recallTelemetryEnvelope,
  }: Pick<
    SearchGroupsOf<"recallTelemetry" | "focus" | "packStamp">,
    | "sessionFocusIsActive"
    | "scoreSessionFocusTarget"
    | "buildPackStamp"
    | "emitRecallTelemetry"
    | "recallTelemetryEnvelope"
  >,
  visible?: (path: string) => boolean,
) {
  return packContext(
    vault,
    {
      protectToOwner,
      platformDirsEnv,
      maxTokens: budget,
      densityRanking: true,
      ...(visible !== undefined ? { visible } : {}),
      ...(agentScope !== undefined ? { agentScope } : {}),
    },
    defaultConfigPath(),
    {
      sessionFocusIsActive,
      scoreSessionFocusTarget,
      buildPackStamp,
      emitRecallTelemetry,
      recallTelemetryEnvelope,
    },
  );
}
