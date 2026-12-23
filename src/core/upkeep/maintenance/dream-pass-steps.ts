/**
 * The production pass steps and heal-enrichment operation that host or
 * entry code hands to a live dream pass. The portable dream module imports
 * none of these later modules; the caller builds this record at its call
 * point.
 */

import { runHealEnrichment } from "../heal-run.ts";
import { boardDreamPassStep } from "../../board/dream-step.ts";
import type { BoardHost } from "../../paths/index.ts";
import type { BoardPageStep, PulseViewOperations } from "../../pulse/view-operations.ts";
import type { RulesGroupsOf } from "../../rules/index.ts";
import { topicDreamPassStep } from "../../topics/dream-topic-step.ts";
import { viewDreamPassStep } from "../../view/dream-view-step.ts";
import type { DreamHost } from "../../dream/dream-types.ts";

/**
 * The host record of a live dream pass: topic, board and view steps, and
 * heal enrichment. `boardPage` is the board page step as the entry loaded
 * it (`PulseViewOperations.boardPage`), or `null` when the store has no page.
 * `preferenceText` is what the import of late legacy writes before the render
 * takes of the rules module, or `null` for a pass that renders no view.
 */
export function dreamPassHost(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  boardPage: BoardPageStep | null,
  preferenceText: RulesGroupsOf<"preferenceText"> | null,
): DreamHost {
  return {
    passSteps: [
      topicDreamPassStep(),
      boardDreamPassStep(),
      viewDreamPassStep(pulse, boardPage, preferenceText),
    ],
    healEnrichment: (vault, options) => runHealEnrichment(vault, options),
    boardHost,
  };
}

/**
 * The host record of a live dream pass whose board page step is loaded when
 * the pass is about to start, for an entry that runs other work before it
 * (the maintenance lane): the step looks for the page of the store
 * `configPath` names at that moment.
 */
export function dreamPassHostAtStart(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  configPath: string,
  preferenceText: () => Promise<RulesGroupsOf<"preferenceText">>,
): () => Promise<DreamHost> {
  return async () =>
    dreamPassHost(boardHost, pulse, await pulse.boardPage.load(configPath), await preferenceText());
}
