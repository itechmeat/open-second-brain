/** Test adapter for the dream entry: live passes receive the production host record. */
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";
import * as real from "../../src/core/brain/dream.ts";
import { dreamPassHost } from "../../src/core/brain/maintenance/dream-pass-steps.ts";
import { BOARD_HOST } from "../../src/core/install/board-host.ts";
import { processDirsEnv } from "../../src/core/platform-dirs.ts";
import type { DreamHost, DreamOptions, DreamRunSummary } from "../../src/core/brain/dream-types.ts";

export const { DreamPreviewReadableError, shouldGateRetireFromConfirmed } = real;
export type { DreamOptions, DreamRunSummary, DreamWarning } from "../../src/core/brain/dream.ts";

export function dream(
  vault: string | null,
  opts: DreamOptions = { platformDirsEnv: processDirsEnv() },
  host?: DreamHost,
): DreamRunSummary {
  return real.dream(
    vault,
    opts,
    host ?? (opts.dryRun === true ? undefined : dreamPassHost(BOARD_HOST, PULSE_VIEW_OPERATIONS)),
  );
}
