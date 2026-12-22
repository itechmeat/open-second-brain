/** Test adapter for the staged dream pipeline: every call receives the production pass host. */
import {
  PULSE_VIEW_OPERATIONS,
  VIEW_PASS_HOST,
} from "../../src/core/maintenance/pulse-operations.ts";
import * as real from "../../src/core/dream/dream-stage.ts";
import { dreamPassHost } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { BOARD_HOST } from "../../src/core/install/board-host.ts";
import { loadedBoardPageStep } from "./board-page-step.ts";
import type { DreamStageOptions } from "../../src/core/dream/dream-stage.ts";
import { DREAM_GROUPS } from "./view-ports.ts";

export const { DREAM_STAGE_SCHEMA_VERSION, discardDreamBundle, listDreamBundles } = real;

function options(opts: DreamStageOptions): DreamStageOptions {
  return {
    ...opts,
    host:
      opts.host ??
      dreamPassHost(
        BOARD_HOST,
        PULSE_VIEW_OPERATIONS,
        VIEW_PASS_HOST,
        loadedBoardPageStep(),
        DREAM_GROUPS,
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
