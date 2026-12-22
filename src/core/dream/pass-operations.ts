/**
 * What a pass and a scan take from the rules module and the settings, as
 * their callers hand it over. One composer, so that every caller runs with
 * the same bindings; each group is loaded before the pass starts, because
 * an installation replaced during a pass must not change its code half way.
 */

import { openPolicy } from "../brain/policy/index.ts";
import { openRules } from "../rules/index.ts";
import type { DreamScanOperations } from "./dream-scan.ts";
import type { DreamOperations } from "./dream-types.ts";

/** The operations of a pass, live or dry. */
export async function loadDreamOperations(): Promise<DreamOperations> {
  const [rules, settings] = await Promise.all([
    openRules().groups("dreamPass", "dreamScan"),
    // Every settings read of a pass names its vault and configuration itself.
    openPolicy({ vault: null, configPath: "unused" }).dreamSettings(),
  ]);
  return { ...rules, ...settings };
}

/** The operations of a scan of the memory pages alone. */
export async function loadDreamScanOperations(): Promise<DreamScanOperations> {
  return openRules().dreamScan();
}
