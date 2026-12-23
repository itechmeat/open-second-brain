/** The host record of a live pass as the entries build it, with members of a test's own in place. */
import { testTopicStep } from "./topic-operations.ts";
import { DREAM_GROUPS } from "./view-ports.ts";
import { BOARD_HOST } from "../../src/core/install/board-host.ts";
import {
  PULSE_VIEW_OPERATIONS,
  VIEW_PASS_HOST,
} from "../../src/core/maintenance/pulse-operations.ts";
import type { DreamHost } from "../../src/core/dream/dream-types.ts";
import { dreamPassHost } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";

export function testDreamHost(own: Partial<DreamHost> = {}): DreamHost {
  return {
    ...dreamPassHost(
      BOARD_HOST,
      PULSE_VIEW_OPERATIONS,
      VIEW_PASS_HOST,
      null,
      DREAM_GROUPS,
      testTopicStep,
    ),
    ...own,
  };
}
