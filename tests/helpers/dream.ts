/** Test adapter for the dream entry: live passes receive the production host record. */
import {
  PULSE_VIEW_OPERATIONS,
  VIEW_PASS_HOST,
} from "../../src/core/maintenance/pulse-operations.ts";
import * as real from "../../src/core/dream/dream.ts";
import { dreamPassHost } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { BOARD_HOST } from "../../src/core/install/board-host.ts";
import { loadedBoardPageStep } from "./board-page-step.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import { testRulePolicy } from "./rule-policy.ts";
import type { DreamHost, DreamOptions, DreamRunSummary } from "../../src/core/dream/dream-types.ts";
import { DREAM_GROUPS } from "./view-ports.ts";

export const { DreamPreviewReadableError, shouldGateRetireFromConfirmed } = real;
export type { DreamOptions, DreamRunSummary, DreamWarning } from "../../src/core/dream/dream.ts";

export function dream(
  vault: string | null,
  opts: Partial<DreamOptions> = {},
  host?: DreamHost,
): DreamRunSummary {
  const resolved = {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
    ...opts,
  } as DreamOptions;
  return real.dream(
    vault,
    resolved,
    host ??
      (resolved.dryRun === true
        ? undefined
        : dreamPassHost(
            BOARD_HOST,
            PULSE_VIEW_OPERATIONS,
            VIEW_PASS_HOST,
            loadedBoardPageStep(),
            DREAM_GROUPS,
          )),
  );
}
