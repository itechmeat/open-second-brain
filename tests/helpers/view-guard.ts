/**
 * What a writer of pages reads from its caller to ask the guard of the
 * human view folder, for tests. Read per call, never once for a file: the
 * environment names the configuration and the folder, and a test's
 * environment changes while its file runs.
 */

import {
  uninstallKnowledgePack,
  type UninstallKnowledgePackOptions,
} from "../../src/core/brain/portability/knowledge-pack.ts";
import { importOkfBundle, type OkfImportOptions } from "../../src/core/brain/portability/okf.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { testRulePolicy } from "./rule-policy.ts";

/** The guard's inputs as they stand now. */
export const viewGuardInputs = () => ({
  policy: testRulePolicy,
  platformDirsEnv: processDirsEnv(),
  configPath: defaultConfigPath(),
});

/** The bundle import as a caller runs it, with the view folder guard. */
export const importOkfBundleGuarded = (
  vault: string,
  bundle: Parameters<typeof importOkfBundle>[1],
  opts: Partial<OkfImportOptions> = {},
) => importOkfBundle(vault, bundle, { ...viewGuardInputs(), ...opts });

/** The pack uninstall as a caller runs it, with the view folder guard. */
export const uninstallKnowledgePackGuarded = (
  vault: string,
  name: string,
  gate: Parameters<typeof uninstallKnowledgePack>[2],
  opts: Partial<UninstallKnowledgePackOptions> = {},
) => uninstallKnowledgePack(vault, name, gate, { ...viewGuardInputs(), ...opts });
