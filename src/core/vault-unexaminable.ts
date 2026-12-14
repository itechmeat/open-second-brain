/**
 * The one error class for "this process cannot examine the vault": its
 * directory, or the `Brain/` folder whose presence decides the layout,
 * answers a permission or I/O error to a look (a stat, a realpath).
 *
 * The class and the looks are defined in the kernel file module
 * (`fs/unexaminable.ts`, exported through its door), so the path-safety
 * check below every layer reaches them; this file keeps the refusal of a
 * missing vault and re-exports the rest, so no importer changes.
 */

import { lookAtDirectory, VaultUnexaminableError } from "./fs/index.ts";

export {
  isUnexaminableLook,
  lookAtDirectory,
  pathPresent,
  unexaminablePath,
  VaultUnexaminableError,
} from "./fs/index.ts";
export type { DirectoryLook } from "./fs/index.ts";

/**
 * The refusal for a vault root that is not there, or cannot be examined.
 *
 * A write must never MATERIALISE a vault: the folder is either an
 * unmounted disk or a mistyped path, and a fresh tree written in its
 * place hides the real vault. The refusal is the class this module
 * already owns, so every layer answers `vault_unreadable` for it.
 */
export function assertVaultPresent(vault: string): void {
  const look = lookAtDirectory(vault);
  if (look === "present") return;
  if (look === "absent") {
    const gone = Object.assign(new Error(`ENOENT: no such directory, '${vault}'`), {
      code: "ENOENT",
    });
    throw new VaultUnexaminableError(
      vault,
      gone,
      `the vault ${vault} is not there (ENOENT); a write never creates the vault folder ` +
        "(mount or restore it, or point the machine config at the vault)",
    );
  }
  throw new VaultUnexaminableError(vault, look.failed);
}
