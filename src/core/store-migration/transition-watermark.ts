/**
 * The legacy-file watermark of the automatic transition import (task 2.4,
 * design D11a), kept in the device-local migration state: the stamp
 * (`stampKey`, `fs-stamp.ts`: device, inode, size, mtime, ctime) of
 * every legacy file a record mapping reads, as they were when an import
 * last read the tree whole. A file changed so recently that its stamp
 * cannot vouch for the bytes (a same-size rewrite in the same tick of
 * the volume's clock keeps every field; FAT keeps mtime to 2 s) gets a
 * key that matches nothing, so the next run reads the tree again.
 *
 * A stamp is taken BEFORE the pass that reads the files, so the content a
 * watermark describes was imported: a file that changed after its stamp
 * no longer matches it and is read again. The migration (first and later
 * machine) and the transition that binds a vault record it at their final
 * delta pass, so the automatic import's first run on this machine starts
 * from a point whose content is in the store (`auto-transition.ts`).
 */

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { stampKey } from "../fs/index.ts";
import { atomicWriteFileSync } from "../fs-atomic.ts";
import { canonicalVault } from "../migration-gate.ts";
import { vaultKey } from "../state/layout.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { legacyRootNames, migrationCatalogue, recordDestination } from "./catalogue.ts";
import type { Locator } from "./destinations.ts";
import { migrationDir, RUN_RECORD_MODE, WATERMARK_FILE } from "./journal.ts";
import { claims } from "./legacy-claims.ts";
import { findSyncLeftovers, SYNC_COPY_RULE } from "./sync-leftovers.ts";

/**
 * The device-local file `stem` of `vault`: a store may serve several
 * vaults, and each has its own baseline and its own throttle.
 */
export function vaultFile(stem: string, vault: string): string {
  return `${stem}-${vaultKey(canonicalVault(vault))}.json`;
}

/**
 * `stem` as `vault` keeps it, else the one file for all vaults an earlier
 * release wrote; null when neither can be read.
 */
export function readVaultFile<T>(dir: string, stem: string, vault: string): T | null {
  return readJson<T>(join(dir, vaultFile(stem, vault))) ?? readJson<T>(join(dir, `${stem}.json`));
}

export interface Watermark {
  /** Vault-relative path to the file's `stampKey`. */
  readonly files: Record<string, string>;
  /** Device ids seen in legacy shard names at the last import. */
  readonly devices: ReadonlyArray<string>;
  /**
   * The partitions this machine held when the last import held items back
   * for a missing one; absent when nothing was held back. While they are
   * unchanged, the held-back items cannot be imported and an unchanged
   * tree idles.
   */
  readonly held_partitions?: ReadonlyArray<string>;
}

/** The partitions `store` holds, sorted. */
export function heldPartitions(store: StoreHandle): string[] {
  return [...store.partitions].toSorted();
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Write `value` whole, for the owner alone: a watermark names every page, the private ones too. */
export function writeJson(dir: string, name: string, value: unknown): void {
  atomicWriteFileSync(join(dir, name), `${JSON.stringify(value)}\n`, { mode: RUN_RECORD_MODE });
}

const OLDER_FILE = "older-than-store";

/**
 * The files of an import or a migration that are older than what the store
 * holds, by vault-relative path, for its report. They are written down before
 * their records are, so a run that goes on after a stopped one names the
 * files of both.
 */
export class OlderFiles {
  private readonly names: Set<string>;

  constructor(
    private readonly dir: string,
    private readonly vault: string,
  ) {
    const noted: unknown = readVaultFile(dir, OLDER_FILE, vault);
    this.names = new Set(Array.isArray(noted) ? noted.filter((x) => typeof x === "string") : []);
  }

  add(names: ReadonlyArray<string>): void {
    const before = this.names.size;
    for (const name of names) this.names.add(name);
    if (this.names.size > before) this.note([...this.names]);
  }

  /** The files of the run, which ends here. */
  finish(): { readonly older_than_store?: ReadonlyArray<string> } {
    if (this.names.size === 0) return {};
    this.note([]);
    return { older_than_store: [...this.names].toSorted() };
  }

  private note(names: ReadonlyArray<string>): void {
    writeJson(this.dir, vaultFile(OLDER_FILE, this.vault), names);
  }
}

/**
 * This machine's watermark of `vault`, or null when none was recorded. The
 * stamps of another vault, in the file of an earlier release, match none of
 * this vault's files, so that tree is read once more.
 */
export function readWatermark(store: StoreHandle, vault: string): Watermark | null {
  return readVaultFile<Watermark>(migrationDir(store), WATERMARK_FILE, vault);
}

export function writeWatermark(store: StoreHandle, vault: string, watermark: Watermark): void {
  writeJson(migrationDir(store), vaultFile(WATERMARK_FILE, vault), watermark);
}

/**
 * Record the watermark of an import that read the tree whole: `stamps`
 * taken before its final pass, the legacy devices it saw (added to those
 * the previous watermark knew), and the held partitions when it held an
 * item back. Only an import that converged may say "nothing new since";
 * otherwise the previous file stamps stay.
 */
export function recordImportWatermark(
  store: StoreHandle,
  vault: string,
  input: {
    readonly stamps: Record<string, string>;
    readonly devices: Iterable<string>;
    readonly converged: boolean;
    readonly heldBack: number;
    /** The files left for a later import: without a stamp, so the next one reads the tree again. */
    readonly waits?: ReadonlyArray<string>;
  },
): void {
  const previous = readWatermark(store, vault);
  const seen = new Set(previous?.devices ?? []);
  for (const device of input.devices) seen.add(device);
  const files = { ...input.stamps };
  for (const rel of input.waits ?? []) delete files[rel];
  writeWatermark(store, vault, {
    files: input.converged ? files : (previous?.files ?? {}),
    devices: [...seen].toSorted(),
    ...(input.heldBack > 0 ? { held_partitions: heldPartitions(store) } : {}),
  });
}

/** The stamp of every legacy file a record mapping reads, conflict copies of them included. */
export function legacyFileStamps(vault: string): Record<string, string> {
  const catalogue = migrationCatalogue(vault);
  const locators: Locator[] = catalogue
    .filter((entry) => recordDestination(entry) !== null)
    .flatMap((entry) => entry.locators);
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      let stat;
      // Captured before the stat; the pass that reads the files runs after.
      const observedAtMs = Date.now();
      try {
        stat = lstatSync(path, { bigint: true });
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        walk(path);
      } else if (stat.isFile() && locators.some((l) => claims(l, path, name))) {
        out[relative(vault, path).split(sep).join("/")] = stampKey(stat, observedAtMs);
      }
    }
  };
  for (const top of legacyRootNames(vault, catalogue)) walk(join(vault, top));
  // A conflict copy of a record-shaped file is imported like its original
  // (`sync-leftovers.ts`): one that appears or changes is new content too.
  for (const copy of findSyncLeftovers(vault, catalogue).copies) {
    if (copy.rule !== SYNC_COPY_RULE.rows && copy.rule !== SYNC_COPY_RULE.file) continue;
    try {
      const observedAtMs = Date.now();
      const stat = lstatSync(copy.path, { bigint: true });
      if (stat.isFile()) out[copy.rel] = stampKey(stat, observedAtMs);
    } catch {
      // gone since it was listed
    }
  }
  return out;
}
