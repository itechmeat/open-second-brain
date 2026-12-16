/**
 * The human view folder, seen from the note-write tools (spec
 * `human-view`): when the operator places the view folder inside the
 * vault, the note tools must leave it alone, the same way they leave
 * `Brain/` alone.
 *
 * The pure guard and its portable refusal live in the rules module
 * (`brain/gates/view-guard.ts`); this module keeps the host wrappers and
 * re-exports the public names by name so every importer keeps its path.
 */

import { inVault, isInViewFolder, viewFolderRefusalFor } from "../brain/gates/view-guard.ts";
import { viewFolderInVaultFrom } from "../board/state-destination.ts";
import { configuredViewTargetDir } from "./target.ts";

export { isInViewFolder };

/**
 * The configured view folder as a forward-slash path relative to `vault`
 * (`""` for the vault root), or `null` when no view folder is configured,
 * it lies outside the vault, or the machine config cannot be read.
 */
export function viewFolderInVault(vault: string, configPath?: string): string | null {
  try {
    return viewFolderInVaultFrom(vault, configuredViewTargetDir(configPath));
  } catch {
    return null;
  }
}

/**
 * The refusal reason when `relPath` is in the configured view folder of
 * `vault`, or `null` when the path is free to write.
 */
export function viewFolderRefusal(
  vault: string,
  relPath: string,
  surface: string,
  opts: { readonly container?: boolean; readonly configPath?: string } = {},
): string | null {
  let dir: string | null;
  try {
    dir = configuredViewTargetDir(opts.configPath);
  } catch (err) {
    return (
      `the machine config cannot be read, so ${surface} cannot check the path against the ` +
      `human view folder: ${relPath} (${err instanceof Error ? err.message : String(err)})`
    );
  }
  return viewFolderRefusalFor(vault, relPath, surface, dir, opts);
}
