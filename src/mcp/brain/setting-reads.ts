/**
 * The setting reads of `core/brain/policy` for a tool that answers from the
 * vault and configuration path of its own call. The handle keeps no answer
 * for the next call, since each one opens its own.
 */

import type { PolicySettingReadsGroup } from "../../core/brain/policy/index.ts";

/** Open the read group; it loads no settings writer. */
export async function openSettingReads(): Promise<PolicySettingReadsGroup> {
  const { openPolicy } = await import("../../core/brain/policy/index.ts");
  return openPolicy({ vault: null, configPath: "unused" }).settingReads();
}
