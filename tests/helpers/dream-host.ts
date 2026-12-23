/** The host record of a live pass as the entries build it, with members of a test's own in place. */
import { testTopicStep } from "./topic-operations.ts";
import { DREAM_GROUPS } from "./view-ports.ts";
import { VIEW_PASS_HOST } from "../../src/core/maintenance/pulse-operations.ts";
import type { DreamHost } from "../../src/core/dream/dream-types.ts";
import { TEST_BOARD } from "./board-dream.ts";
import { dreamPassHost } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { VIEW_BOARD, VIEW_PULSE } from "./pulse-operations.ts";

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
    ),
    ...own,
  };
}
