/**
 * The ports of the human view as production fills them, for tests that
 * start a pass themselves.
 */
import {
  PULSE_VIEW_OPERATIONS,
  VIEW_PASS_HOST,
} from "../../src/core/maintenance/pulse-operations.ts";
import { openDreamPassGroups } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { collectBetweenSteps } from "../../src/core/runtime/collect-garbage.ts";
import { runAutoTransition } from "../../src/core/store-migration/auto-transition.ts";

/** The groups a dream pass runs, opened as its entry opens them. */
export const DREAM_GROUPS = await openDreamPassGroups();

/** The rule operations of a render and of the step of a dream pass. */
export const VIEW_RULES = DREAM_GROUPS.rules;

/** The topic operations of a render and of the reads of one page. */
export const VIEW_TOPICS = DREAM_GROUPS.topics;

/** What an automatic pass, or the step of a dream pass, takes from its caller. */
export const VIEW_PORTS = {
  pulse: PULSE_VIEW_OPERATIONS,
  host: VIEW_PASS_HOST,
  steps: { importLateWrites: runAutoTransition, collectGarbage: collectBetweenSteps },
  rules: VIEW_RULES,
  topics: VIEW_TOPICS,
};

/** What the pulse page takes from the host when a test writes it directly. */
export const PULSE_PAGE_PORTS = { ...PULSE_VIEW_OPERATIONS, ...VIEW_PASS_HOST };
