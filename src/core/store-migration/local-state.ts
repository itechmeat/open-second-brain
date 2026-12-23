/**
 * Moving this machine's device-local surfaces into its device-local state
 * (design D11 "Later machines", D14 item 6): every surface the map sends
 * to `device-local` or `backup` is copied, file by file and verified by
 * hash, into `<device state>/migration/local/<vault-relative path>`, where
 * the store-only mode reads it. A backup-class surface (secrets, signing
 * keys, checkpoints, lockfiles) lives there after the switch as well as in
 * the verified backup. A rebuildable surface (the search index and the
 * caches) is not copied: the switched machine rebuilds it in its own place. The originals stay in the legacy tree, which
 * leaves the vault only through the removal step (task 2.5) and is
 * archived then, never deleted.
 */

import { lstatSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import { requireOwnerProtection } from "../paths/index.ts";
import type { OwnerProtection } from "../paths/index.ts";
import type { CatalogueEntry } from "./catalogue.ts";
import { DESTINATION_KIND } from "./destinations.ts";
import { MIGRATION_LOCAL_DIR as LOCAL_DIR } from "../state/layout.ts";
import {
  copyOwnerOnly,
  ensureOwnerOnlyRoot,
  secretFolderOf,
} from "../brain/secrets/owner-only-copy.ts";
import { atomicCopyFileSync } from "../fs-atomic.ts";
import { linkBelow, realpathInsideVault } from "../path-safety.ts";
import { sha256HexOfFile } from "../integrity/index.ts";
import { SWITCHED_SKILLS_DIR } from "../surface/skills-dir.ts";

function filesBelow(path: string): string[] {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return [];
  }
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  return readdirSync(path)
    .toSorted()
    .flatMap((name) => filesBelow(join(path, name)));
}

/** The hash of the file at `path`, or null when it is gone or cannot be read. */
function hashNow(path: string): string | null {
  try {
    return sha256HexOfFile(path);
  } catch {
    return null;
  }
}

/** A copy that did not verify. */
export class LocalStateMoveError extends Error {
  override readonly name = "LocalStateMoveError";
}

/**
 * Copy every device-local and backup-class surface of `vault`, except the
 * rebuildable ones, into `migrationDir/local`.
 * Returns the vault-relative paths copied; throws {@link LocalStateMoveError}
 * when a copy does not match its original.
 */
export function moveDeviceLocalState(
  vault: string,
  catalogue: ReadonlyArray<CatalogueEntry>,
  migrationDir: string,
  protectToOwner: OwnerProtection,
): string[] {
  requireOwnerProtection(protectToOwner);
  const copied: string[] = [];
  const root = join(migrationDir, LOCAL_DIR);
  let rootReady = false;
  for (const entry of catalogue) {
    const to = entry.mapping.destination.to;
    if (to !== DESTINATION_KIND.deviceLocal && to !== DESTINATION_KIND.backup) continue;
    if (entry.mapping.rebuildable === true) continue;
    for (const locator of entry.locators) {
      if (locator.shape !== "tree") continue;
      // A device-local locator with a grammar names rows, not files to copy;
      // a backup-class one is copied whole, as the backup copies it.
      if (to === DESTINATION_KIND.deviceLocal && locator.grammar !== undefined) continue;
      for (const file of filesBelow(locator.path)) {
        const rel = relative(vault, file).split(sep).join("/");
        const target = join(root, ...rel.split("/"));
        // Secrets and signing keys among them: owner-only whatever mode
        // the source had (`owner-only-copy.ts`).
        if (!rootReady) ensureOwnerOnlyRoot(root, protectToOwner);
        rootReady = true;
        copyOwnerOnly(file, target, root, protectToOwner);
        if (sha256HexOfFile(target) !== sha256HexOfFile(file)) {
          throw new LocalStateMoveError(`the device-local copy of ${rel} does not match it`);
        }
        copied.push(rel);
      }
    }
  }
  return copied;
}

/**
 * Copy one state file to `rel` below `root`, whole or not at all, and never
 * over a file that appeared there meanwhile (`FileDriftError`). Secrets
 * and signing keys land readable by their owner alone whatever mode the
 * original had; `prepared` holds the secret folders already restricted.
 */
export function copyStateFile(
  from: string,
  root: string,
  rel: string,
  protectToOwner: OwnerProtection,
  prepared: Set<string>,
): void {
  const to = join(root, ...rel.split("/"));
  const secret = secretFolderOf(rel);
  if (secret === null) {
    atomicCopyFileSync(from, to, {
      mode: statSync(from).mode & 0o777,
      exactMode: true,
      expectBefore: null,
    });
    return;
  }
  const folder = join(root, ...secret.split("/"));
  if (!prepared.has(folder)) {
    mkdirSync(dirname(folder), { recursive: true });
    ensureOwnerOnlyRoot(folder, protectToOwner);
    prepared.add(folder);
  }
  copyOwnerOnly(from, to, folder, protectToOwner, { expectBefore: null });
}

/** What {@link placeVaultFiles} did with each legacy file. */
export interface VaultFilesPlacement {
  /** Vault-relative paths written to their switched location. */
  readonly placed: ReadonlyArray<string>;
  /** Vault-relative paths left alone: the switched location already held a different file. */
  readonly kept: ReadonlyArray<string>;
}

/**
 * Copy every surface the map sends to `vault-files` (accepted skills) from
 * the legacy tree to its place in the user's vault, outside `Brain/`:
 * `Brain/skills/<rest>` lands at `<vault>/skills/<rest>`, verified by hash.
 * A file already there with the same bytes counts as placed; one with
 * different bytes is kept as the user's and named. The originals stay in
 * the legacy tree, which leaves the vault only through the removal step.
 */
export function placeVaultFiles(
  vault: string,
  catalogue: ReadonlyArray<CatalogueEntry>,
): VaultFilesPlacement {
  const placed: string[] = [];
  const kept: string[] = [];
  for (const entry of catalogue) {
    if (entry.mapping.destination.to !== DESTINATION_KIND.vaultFiles) continue;
    for (const locator of entry.locators) {
      if (locator.shape !== "tree") continue;
      for (const file of filesBelow(locator.path)) {
        const inLane = relative(locator.path, file);
        const target = join(vault, SWITCHED_SKILLS_DIR, inLane);
        const rel = relative(vault, file).split(sep).join("/");
        let present = false;
        try {
          present = lstatSync(target).isFile();
        } catch {
          present = false;
        }
        if (present) {
          (sha256HexOfFile(target) === sha256HexOfFile(file) ? placed : kept).push(rel);
          continue;
        }
        // Vault content syncs, so a link planted at `skills/` or below it
        // must not carry these writes out of the vault. A dangling link
        // slips past the real-path walk (it "does not exist"), so every
        // entry between the vault and the target is checked for a link too.
        if (linkBelow(target, vault) || !realpathInsideVault(target, vault)) {
          throw new LocalStateMoveError(
            `the vault place of ${rel} leads out of the vault by a link`,
          );
        }
        // Whole or not at all: a cut copy would be kept as the user's own.
        const written = atomicCopyFileSync(file, target, {
          mode: lstatSync(file).mode & 0o777,
          exactMode: true,
          expectBefore: null,
        });
        const stale = hashNow(file) !== written;
        const whole = hashNow(target) === written;
        if (stale || !whole) {
          // The page changed or went away under the copy: left there, the next
          // run would keep it as the user's own. An edit of the copy stays.
          if (stale && whole) rmSync(target, { force: true });
          throw new LocalStateMoveError(`the vault copy of ${rel} does not match it`);
        }
        placed.push(rel);
      }
    }
  }
  return { placed, kept };
}
