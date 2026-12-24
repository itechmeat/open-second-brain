/** Test adapter for the dream entry: live passes receive the production host record. */
import { TEST_BOARD } from "./board-dream.ts";
import { testTopicStep } from "./topic-operations.ts";
import { VIEW_PASS_HOST } from "../../src/core/maintenance/pulse-operations.ts";
import * as real from "../../src/core/dream/dream.ts";
import { dreamPassHost } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { collectBetweenSteps } from "../../src/core/runtime/process-alive.ts";
import { loadedBoardPageStep } from "./board-page-step.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { testPlace } from "./dream-place.ts";
import { testRulePolicy } from "./rule-policy.ts";
import { testDreamOperations } from "./dream-operations.ts";
import type { DreamHost, DreamOptions, DreamRunSummary } from "../../src/core/dream/dream-types.ts";
import { TRANSITION_IMPORT } from "./store-migration-operations.ts";
import { DREAM_GROUPS } from "./view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "./pulse-operations.ts";

export const { DreamPreviewReadableError, shouldGateRetireFromConfirmed } = real;
export type { DreamOptions, DreamRunSummary } from "../../src/core/dream/dream.ts";
export type { DreamWarning } from "../../src/core/brain/types.ts";

/** The options of a test's pass: a config path stands for this machine under that config. */
export type TestDreamOptions = Partial<DreamOptions> & { readonly configPath?: string };

export function dream(
  vault: string | null,
  { configPath, ...opts }: TestDreamOptions = {},
  host?: DreamHost,
): DreamRunSummary {
  const resolved = {
    operations: testDreamOperations,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    place: testPlace(configPath),
    ...opts,
  } as DreamOptions;
  return real.dream(
    vault,
    resolved,
    host ??
      (resolved.dryRun === true
        ? undefined
        : dreamPassHost(
            TEST_BOARD,
            VIEW_PULSE,
            VIEW_BOARD,
            VIEW_PASS_HOST,
            loadedBoardPageStep(),
            DREAM_GROUPS,
            testTopicStep,
            collectBetweenSteps,
            TRANSITION_IMPORT,
          )),
  );
}
