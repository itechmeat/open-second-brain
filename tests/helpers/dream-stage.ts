/** Test adapter for the staged dream pipeline: every call receives the production pass host. */
import { testTopicStep } from "./topic-operations.ts";
import { testPlace } from "./dream-place.ts";
import { VIEW_PASS_HOST } from "../../src/core/maintenance/pulse-operations.ts";
import * as real from "../../src/core/dream/dream-stage.ts";
import { testBoard } from "./board-dream.ts";
import { dreamPassHost } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { collectBetweenSteps } from "../../src/core/runtime/collect-garbage.ts";
import { testDreamOperations } from "./dream-operations.ts";
import { loadedBoardPageStep } from "./board-page-step.ts";
import { TRANSITION_IMPORT } from "./store-migration-operations.ts";
import { DREAM_GROUPS } from "./view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "./pulse-operations.ts";

export const { DREAM_STAGE_SCHEMA_VERSION, listDreamBundles } = real;

export function discardDreamBundle(
  vault: string,
  configPath: string | undefined,
  runId: string,
): ReturnType<typeof real.discardDreamBundle> {
  return real.discardDreamBundle(vault, testPlace(configPath), runId);
}

type DreamStageOptions = Omit<real.DreamStageOptions, "operations" | "place"> &
  Partial<Pick<real.DreamStageOptions, "operations" | "place">> & { readonly configPath?: string };

function options({ configPath, ...opts }: DreamStageOptions): real.DreamStageOptions {
  return {
    operations: testDreamOperations,
    place: testPlace(configPath),
    ...opts,
    host:
      opts.host ??
      dreamPassHost(
        testBoard(configPath),
        VIEW_PULSE,
        VIEW_BOARD,
        VIEW_PASS_HOST,
        loadedBoardPageStep(),
        DREAM_GROUPS,
        testTopicStep,
        collectBetweenSteps,
        TRANSITION_IMPORT,
      ),
  };
}

export function stageDream(
  vault: string,
  opts: DreamStageOptions,
): ReturnType<typeof real.stageDream> {
  return real.stageDream(vault, options(opts));
}
export function validateDreamBundle(
  vault: string,
  runId: string,
  opts: DreamStageOptions,
): ReturnType<typeof real.validateDreamBundle> {
  return real.validateDreamBundle(vault, runId, options(opts));
}
export function applyDreamBundle(
  vault: string,
  runId: string,
  opts: DreamStageOptions,
): ReturnType<typeof real.applyDreamBundle> {
  return real.applyDreamBundle(vault, runId, options(opts));
}
export function retriageDreamBundle(
  vault: string,
  runId: string,
  opts: DreamStageOptions,
): ReturnType<typeof real.retriageDreamBundle> {
  return real.retriageDreamBundle(vault, runId, options(opts));
}
