/**
 * The production pass steps and heal-enrichment operation that host or
 * entry code hands to a live dream pass. The portable dream module imports
 * none of these later modules; the caller builds this record at its call
 * point.
 */

import { runHealEnrichment } from "../heal-run.ts";
import { boardDreamPassStep } from "../../board/dream-step.ts";
import type { BoardHost } from "../../paths/index.ts";
import type { PulseViewOperations } from "../../pulse/view-operations.ts";
import { topicDreamPassStep } from "../../topics/dream-topic-step.ts";
import { viewDreamPassStep } from "../../view/dream-view-step.ts";
import type { DreamHost } from "../dream-types.ts";

/** The host record of a live dream pass: topic, board and view steps, and heal enrichment. */
export function dreamPassHost(boardHost: BoardHost, pulse: PulseViewOperations): DreamHost {
  return {
    passSteps: [topicDreamPassStep(), boardDreamPassStep(), viewDreamPassStep(pulse)],
    healEnrichment: (vault, options) => runHealEnrichment(vault, options),
    boardHost,
  };
}
