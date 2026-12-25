/**
 * A project linked to a vault as `o2b brain project link` links it: the
 * pointer file in the project and this machine's record of the link beside
 * the config file. A pointer without the record names nothing.
 */
import { configPathFromEnv } from "../../src/core/paths/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { openPortability } from "../../src/core/brain/portability/index.ts";
import { homeEnv } from "./platform.ts";

const { registerLinkedProject, writeVaultPointer } = await openPortability().groups("pointer");

/** The config file the code under test finds in this process (`tests/setup.ts`). */
const processConfig = (): string => process.env["OPEN_SECOND_BRAIN_CONFIG"]!;

/** The registries of links the code under test reads in this process. */
export const processLinks = (): ReadonlyArray<string> => [processConfig()];

/** The config file a process started with `homeEnv(home)` finds. */
export function homeConfig(home: string): string {
  return configPathFromEnv({ platform: process.platform, home, env: homeEnv(home) });
}

/** Record the link of `dir`, whose pointer file the test wrote itself. */
export function recordLink(dir: string, vault: string, configPath = processConfig()): void {
  registerLinkedProject(configPath, dir, vault);
}

export function linkProject(dir: string, vault: string, configPath = processConfig()): void {
  writeVaultPointer(dir, vault, { dirs: processDirsEnv(), configPath });
  recordLink(dir, vault, configPath);
}
