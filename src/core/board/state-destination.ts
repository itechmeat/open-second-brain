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

import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { toPosix } from "../path-safety.ts";
import { isPathInsideResolved } from "../store/store-paths.ts";
import { configuredViewTargetDir } from "../view/target.ts";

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
  options: DestinationRefusalOptions = {},
): (path: string) => boolean {
  const platform = process.platform;
  let view: string | null = null;
  try {
    view = configuredViewTargetDir(configPath);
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
  options: DestinationRefusalOptions = {},
): boolean {
  return destinationRefusal(storeRoot, vault, configPath, options)(dir);
}

/**
 * The real path of `path`, or of its deepest existing ancestor with the
 * missing tail appended: a view folder that does not exist yet must be
 * spelled the way its vault is (a link on the way, `/var` that is really
 * `/private/var`), or the containment test would miss it.
 */
function realOrResolved(path: string): string {
  let head = resolve(path);
  const tail: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(head), ...tail.toReversed());
    } catch {
      const parent = dirname(head);
      if (parent === head) return resolve(path);
      tail.push(basename(head));
      head = parent;
    }
  }
}

/** The configured view folder relative to `vault`, as {@link viewFolderInVault} finds it. */
export function viewFolderInVaultFrom(vault: string, dir: string | null): string | null {
  if (dir === null) return null;
  const rel = relative(realOrResolved(vault), realOrResolved(dir));
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return toPosix(rel);
}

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
