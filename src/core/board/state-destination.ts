/**
 * Where a device-local folder of the board's must not lie (change
 * task-board, closure review of WP18, finding 5; change
 * session-log-profiles, review round 1, findings 1 and 2): the vault, the
 * store or the view folder, links followed. The HTML publisher refuses its
 * page and stamp there (`boardStateRefused` in `html-state.ts`); the index
 * of transcript paths a hook was handed (`session-paths.ts`) is neither
 * read nor written there; and a log that index names is not offered from
 * there (`session-logs.ts`). A file inside the vault or the view is synced
 * to every device, and one inside the store is a file among records that
 * no reader knows. One rule answers for all three, so the refusals cannot
 * drift apart. A leaf: nothing under `board/` imports it from below.
 */

import { isPathInsideResolved } from "../store/store-paths.ts";
import { configuredViewTargetDir } from "../view/target.ts";

/**
 * The refusal of the store at `storeRoot`, the vault `vault` and the view
 * folder the machine config at `configPath` names, as a question asked of
 * one path at a time: whether that path (a folder, or a file), its real
 * path taken, lies inside one of them. The view folder is resolved once,
 * here, so a caller that asks of many paths reads the machine config once.
 * Never throws, and neither does the answer.
 */
export function destinationRefusal(
  storeRoot: string,
  vault: string | null,
  configPath: string | undefined,
): (path: string) => boolean {
  const platform = process.platform;
  let view: string | null = null;
  try {
    view = configuredViewTargetDir(configPath);
  } catch {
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
): boolean {
  return destinationRefusal(storeRoot, vault, configPath)(dir);
}
