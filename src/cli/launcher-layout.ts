/**
 * The list of bin folders that hold entries leading to the launcher
 * (design D2.9), which the publication step keeps under the launcher
 * folder's lock and `o2b uninstall --remove-cli` reads. The scripts never
 * read it. The rest of the launcher's layout, which the installation
 * check reads as well, lies in `src/core/install/launcher-layout.ts`.
 */

import { isAbsolute, join, resolve } from "node:path";

import { readOwnRegularFile } from "../core/board/regular-file.ts";
import { LAUNCHER_FILE_MAX_BYTES } from "../core/install/launcher-layout.ts";

/**
 * The file that lists the bin folders holding entries that lead to the
 * launcher, one absolute path per line, written under the folder's lock
 * by the step that publishes an entry: `o2b uninstall --remove-cli` keeps
 * the folder while a listed bin folder still holds such an entry. The
 * scripts never read it.
 */
export const BINDIRS_NAME = "bindirs";

/** The bin folders the launcher folder `dir` lists; empty when it lists none. */
export function readLauncherBindirs(dir: string): string[] {
  // Only a regular file under the cap: the session start reads it in a hook.
  const text = readOwnRegularFile(join(dir, BINDIRS_NAME), LAUNCHER_FILE_MAX_BYTES, {
    whole: true,
  });
  if (text === null) return [];
  return text.split(/\r?\n/).filter((line) => line.length > 0 && isAbsolute(line));
}

/** The text of the list with `bindir` added: sorted, each folder once. */
export function bindirsWith(dir: string, bindir: string): string {
  const all = new Set([...readLauncherBindirs(dir), resolve(bindir)]);
  return `${[...all].toSorted().join("\n")}\n`;
}
