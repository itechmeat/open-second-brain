/** The host record of a live pass as the entries build it, with members of a test's own in place. */
import { TRANSITION_IMPORT } from "./store-migration-operations.ts";
import { testTopicStep } from "./topic-operations.ts";
import { DREAM_GROUPS } from "./view-ports.ts";
import { VIEW_PASS_HOST } from "../../src/core/maintenance/pulse-operations.ts";
import { collectBetweenSteps } from "../../src/core/runtime/collect-garbage.ts";
import type { DreamHost } from "../../src/core/dream/dream-types.ts";
import { TEST_BOARD } from "./board-dream.ts";
import { VIEW_BOARD, VIEW_PULSE } from "./pulse-operations.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";

const { dreamPassHost } = await openUpkeep().dreamSteps();

export function testDreamHost(own: Partial<DreamHost> = {}): DreamHost {
  return {
    ...dreamPassHost(
      TEST_BOARD,
      VIEW_PULSE,
      VIEW_BOARD,
      VIEW_PASS_HOST,
      null,
      DREAM_GROUPS,
      testTopicStep,
      collectBetweenSteps,
      TRANSITION_IMPORT,
    ),
    ...own,
  };
}
