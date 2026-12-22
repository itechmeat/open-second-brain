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
import { topicDreamPassStep } from "../../topics/dream-topic-step.ts";
import { viewDreamPassStep } from "../../view/dream-view-step.ts";
import type { ViewDreamPorts } from "../../view/ports.ts";
import { VIEW_PASS_HOST } from "../../maintenance/pulse-operations.ts";
import { openRules } from "../../rules/index.ts";
import { collectBetweenSteps } from "../../runtime/collect-garbage.ts";
import { runAutoTransition } from "../../store-migration/auto-transition.ts";
import type { DreamHost } from "../../dream/dream-types.ts";

/**
 * The host record of a live dream pass: topic, board and view steps, and
 * heal enrichment. `boardPage` is the board page step as the entry loaded
 * it (`PulseViewOperations.boardPage`), or `null` when the store has no page;
 * `rules` is the group `subjects` of the rules handle, opened by the entry.
 */
export function dreamPassHost(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  boardPage: BoardPageStep | null,
  rules: ViewDreamPorts["rules"],
): DreamHost {
  const view: ViewDreamPorts = {
    pulse,
    host: VIEW_PASS_HOST,
    steps: { importLateWrites: runAutoTransition, collectGarbage: collectBetweenSteps },
    rules,
  };
  return {
    passSteps: [topicDreamPassStep(), boardDreamPassStep(), viewDreamPassStep(view, boardPage)],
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
): () => Promise<DreamHost> {
  return async () =>
    dreamPassHost(
      boardHost,
      pulse,
      await pulse.boardPage.load(configPath),
      await openRules().subjects(),
    );
}
