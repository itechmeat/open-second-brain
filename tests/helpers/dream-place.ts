/** The machine record a test hands the dream module: the production one of a config, with members replaced. */
import { dreamAgentStateDir } from "../../src/core/dream/queue/agent-verified.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { machinePlace } from "../../src/core/config.ts";
import type { DreamPlace } from "../../src/core/dream/place.ts";

export function testPlace(configPath?: string, own: Partial<DreamPlace> = {}): DreamPlace {
  return { ...machinePlace(configPath), ...own };
}

/** The folder of this machine's dream agent state, as the production callers name it. */
export function testAgentStateDir(): string {
  return dreamAgentStateDir(processDirsEnv());
}
