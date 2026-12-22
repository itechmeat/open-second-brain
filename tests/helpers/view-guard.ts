/**
 * What a writer of pages reads from its caller to ask the guard of the
 * human view folder, for tests. Read per call, never once for a file: the
 * environment names the configuration and the folder, and a test's
 * environment changes while its file runs.
 */

import { openPortability } from "../../src/core/brain/portability/index.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { testPortabilityPolicy } from "./portability-policy.ts";

const { importOkfBundle, uninstallKnowledgePack } = await openPortability().groups(
  "knowledgePack",
  "okf",
);

/** The guard's inputs as they stand now. */
export const viewGuardInputs = () => ({
  policy: testPortabilityPolicy,
  platformDirsEnv: processDirsEnv(),
  configPath: defaultConfigPath(),
});

/** The bundle import as a caller runs it, with the view folder guard. */
export const importOkfBundleGuarded = (
  vault: string,
  bundle: Parameters<typeof importOkfBundle>[1],
  opts: Partial<Parameters<typeof importOkfBundle>[2]> = {},
) => importOkfBundle(vault, bundle, { ...viewGuardInputs(), ...opts });

/** The pack uninstall as a caller runs it, with the view folder guard. */
export const uninstallKnowledgePackGuarded = (
  vault: string,
  name: string,
  gate: Parameters<typeof uninstallKnowledgePack>[2],
  opts: Partial<Parameters<typeof uninstallKnowledgePack>[3]> = {},
) => uninstallKnowledgePack(vault, name, gate, { ...viewGuardInputs(), ...opts });
