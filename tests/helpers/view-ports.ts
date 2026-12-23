/**
 * The ports of the human view as production fills them, for tests that
 * start a pass themselves.
 */
import { VIEW_PASS_HOST } from "../../src/core/maintenance/pulse-operations.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { collectBetweenSteps } from "../../src/core/runtime/collect-garbage.ts";
import { TRANSITION_IMPORT } from "./store-migration-operations.ts";
import { VIEW_BOARD, VIEW_PULSE } from "./pulse-operations.ts";

/** The groups a dream pass runs, opened as its entry opens them. */
export const DREAM_GROUPS = await (await openUpkeep().dreamSteps()).openDreamPassGroups();

/** The rule operations of a render and of the step of a dream pass. */
export const VIEW_RULES = DREAM_GROUPS.rules;

/** The topic operations of a render and of the reads of one page. */
export const VIEW_TOPICS = DREAM_GROUPS.topics;

/** What an automatic pass, or the step of a dream pass, takes from its caller. */
export const VIEW_PORTS = {
  pulse: VIEW_PULSE,
  board: VIEW_BOARD,
  host: VIEW_PASS_HOST,
  steps: {
    importLateWrites: TRANSITION_IMPORT.importLateWrites,
    collectGarbage: collectBetweenSteps,
  },
  rules: VIEW_RULES,
  topics: VIEW_TOPICS,
};

/** What the pulse page takes from the host when a test writes it directly. */
export const PULSE_PAGE_PORTS = { ...VIEW_PULSE, ...VIEW_PASS_HOST };
