/**
 * Where the human view is written (spec `human-view` "Configurable
 * target"): a folder inside the vault, any other folder, or none.
 *
 * The pure resolution and its types live in the rules module
 * (`brain/gates/view-target.ts`); this module keeps the host wrappers
 * and re-exports the moved names by name so every importer keeps its
 * path.
 */

import { homedir } from "node:os";

import { defaultConfigPath, discoverConfig } from "../config.ts";
import {
  configuredViewTarget,
  resolveViewTargetFrom,
  type ViewTarget,
  type ViewTargetOrigin,
  type ViewTargetSource,
} from "../brain/gates/view-target.ts";
import { ViewTargetError } from "../brain/gates/view-target.ts";

export {
  configuredViewTarget,
  resolveViewTargetFrom,
  ViewTargetError,
  type ViewTarget,
  type ViewTargetOrigin,
  type ViewTargetSource,
};

/** {@link resolveViewTargetFrom} for this process and the machine config at `configPath`. */
export function resolveViewTarget(
  storeRoot: string,
  configPath?: string,
  vault: string | null = null,
): ViewTarget | null {
  const path = configPath ?? defaultConfigPath();
  return resolveViewTargetFrom(
    {
      platform: process.platform,
      home: homedir(),
      env: process.env,
      config: discoverConfig(path).data,
      configPath: path,
    },
    storeRoot,
    vault,
  );
}

/**
 * The view folder this process and the machine config at `configPath`
 * name, without the store check: what a caller-facing redaction needs to
 * recognise the folder as a host path. `null` when none is configured.
 */
export function configuredViewTargetDir(configPath?: string): string | null {
  const path = configPath ?? defaultConfigPath();
  return (
    configuredViewTarget({
      platform: process.platform,
      home: homedir(),
      env: process.env,
      config: discoverConfig(path).data,
      configPath: path,
    })?.dir ?? null
  );
}
