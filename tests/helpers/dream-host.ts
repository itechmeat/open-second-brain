/** The host record of a live pass as the entries build it, with members of a test's own in place. */
import { TRANSITION_IMPORT } from "./store-migration-operations.ts";
import { testTopicStep } from "./topic-operations.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { collectBetweenSteps } from "../../src/core/runtime/collect-garbage.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";
import type { DreamHost } from "../../src/core/dream/dream-types.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const { dreamPassHost } = await openUpkeep().dreamSteps();

export function testDreamHost(own: Partial<DreamHost> = {}): DreamHost {
  return {
    ...dreamPassHost(
      BOARD_HOST,
      PULSE_VIEW_OPERATIONS,
      null,
      testTopicStep,
      collectBetweenSteps,
      TRANSITION_IMPORT,
    ),
    ...own,
  };
}
