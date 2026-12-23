/**
 * Where a device-local folder must not lie: the vault, the store or the
 * view folder, links followed. The board's HTML publisher, the index of
 * transcript paths a hook was handed and the logs that index names all
 * ask one rule, so the refusals cannot drift apart. The platform comes
 * from the view target host record the caller supplies.
 */

import { isPathInsideResolved } from "../fs/index.ts";
import { requireViewTargetHost } from "./board-host.ts";
import type { ViewTargetHost } from "./view-target.ts";

/** How a refusal answers when the view folder cannot be resolved. */
export interface DestinationRefusalOptions {
  /**
   * `true`: every path is refused while the machine config that may name
   * the view folder cannot be read, since a path that cannot be judged is
   * neither offered nor written (the index of transcript paths and the
   * logs it names; change session-log-profiles). `false`,
   * the default: the view is taken as none, and only the vault and the
   * store are asked of (the HTML publisher, whose page a refusal would
   * otherwise stop on every machine whose config is broken).
   */
  readonly failClosed?: boolean;
}

/**
 * The refusal of the store at `storeRoot`, the vault `vault` and the view
 * folder the machine config at `configPath` names, as a question asked of
 * one path at a time: whether that path (a folder, or a file), its real
 * path taken, lies inside one of them. The view folder is resolved once,
 * here, so a caller that asks of many paths reads the machine config once;
 * when it cannot be resolved, `options.failClosed` decides. Never throws,
 * and neither does the answer.
 */
export function destinationRefusal(
  storeRoot: string,
  vault: string | null,
  configPath: string | undefined,
  viewTargets: ViewTargetHost,
  options: DestinationRefusalOptions = {},
): (path: string) => boolean {
  const viewHost = requireViewTargetHost(viewTargets, "destinationRefusal", [
    "configuredViewTargetDir",
  ]);
  const platform = viewHost.platform;
  let view: string | null = null;
  try {
    view = viewHost.configuredViewTargetDir(configPath);
  } catch {
    if (options.failClosed === true) return () => true;
    view = null;
  }
  return (path: string): boolean => {
    try {
      if (vault !== null && isPathInsideResolved(path, vault, platform)) return true;
      if (isPathInsideResolved(path, storeRoot, platform)) return true;
      return view !== null && isPathInsideResolved(path, view, platform);
    } catch {
      // A path that cannot be judged is not offered and not written.
      return true;
    }
  };
}

/**
 * Whether the folder `dir` (or the file at `dir`), its real path taken,
 * lies inside the vault, the store root or the view folder the machine
 * config at `configPath` names: {@link destinationRefusal} asked once.
 * Never throws.
 */
export function destinationRefused(
  dir: string,
  storeRoot: string,
  vault: string | null,
  configPath: string | undefined,
  viewTargets: ViewTargetHost,
  options: DestinationRefusalOptions = {},
): boolean {
  return destinationRefusal(storeRoot, vault, configPath, viewTargets, options)(dir);
}
