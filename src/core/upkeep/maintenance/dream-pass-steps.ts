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
import type { ViewDreamPorts, ViewDreamStepGroup, ViewPassHost } from "../../view/index.ts";
import { collectBetweenSteps } from "../../runtime/collect-garbage.ts";
import { runAutoTransition } from "../../store-migration/auto-transition.ts";
import type { DreamHost } from "../../dream/dream-types.ts";

/** The groups of the rules and the human view the steps of a dream pass run. */
export interface DreamPassGroups {
  readonly rules: ViewDreamPorts["rules"];
  readonly view: ViewDreamStepGroup;
}

/** Opens the groups {@link dreamPassHost} takes, at the start of a dream pass. */
export async function openDreamPassGroups(): Promise<DreamPassGroups> {
  const rules = await (await import("../../rules/index.ts")).openRules().subjects();
  const { viewDreamPassStep } = await (await import("../../view/index.ts")).openView().dreamStep();
  return {
    // Named one by one: the censuses of what a tool reaches follow members, not a group.
    rules: {
      PERSON_FACETS: rules.PERSON_FACETS,
      foldRuleSubjects: rules.foldRuleSubjects,
      heldBackFromAboutMe: rules.heldBackFromAboutMe,
      holdBackMisfiled: rules.holdBackMisfiled,
      writeRuleSummary: rules.writeRuleSummary,
    },
    view: { viewDreamPassStep },
  };
}

/**
 * The host record of a live dream pass: topic, board and view steps, and
 * heal enrichment. `viewHost` resolves the values of the host the view reads;
 * `boardPage` is the board page step as the entry loaded
 * it (`PulseViewOperations.boardPage`), or `null` when the store has no page;
 * `opened` holds the groups of the rules and the view the steps run, opened
 * by the entry ({@link openDreamPassGroups}), because a pass is synchronous.
 */
export function dreamPassHost(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  viewHost: ViewPassHost,
  boardPage: BoardPageStep | null,
  opened: DreamPassGroups,
): DreamHost {
  const view: ViewDreamPorts = {
    pulse,
    host: viewHost,
    steps: { importLateWrites: runAutoTransition, collectGarbage: collectBetweenSteps },
    rules: opened.rules,
  };
  return {
    passSteps: [
      topicDreamPassStep(),
      boardDreamPassStep(),
      opened.view.viewDreamPassStep(view, boardPage),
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
  viewHost: ViewPassHost,
  configPath: string,
): () => Promise<DreamHost> {
  return async () =>
    dreamPassHost(
      boardHost,
      pulse,
      viewHost,
      await pulse.boardPage.load(configPath),
      await openDreamPassGroups(),
    );
}
