/** The outcome of the last planning pass, read with this process's own host facts. */
import { readDeviceId } from "../../src/core/config.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import {
  readTopicPlanOutcome as readWith,
  type TopicPlanOutcome,
} from "../../src/core/topics/plan-outcome.ts";

export function readTopicPlanOutcome(configPath?: string): TopicPlanOutcome | null {
  return readWith(configPath, {
    device: readDeviceId(configPath),
    platformDirsEnv: processDirsEnv(),
  });
}
