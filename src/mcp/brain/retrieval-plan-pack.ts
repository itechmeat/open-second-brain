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

/** Produce the read-only context pack `buildRetrievalPlan` measures. */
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
) {
  return packContext(
    vault,
    {
      protectToOwner,
      platformDirsEnv,
      maxTokens: budget,
      densityRanking: true,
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
