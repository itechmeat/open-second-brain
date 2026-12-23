/**
 * The freeze marker across a migration and its rollback. A freeze is the
 * operator's stop signal: only `o2b brain unfreeze` ends it, never the move
 * of this machine's writers to the store or back.
 *
 *  - The switch ({@link carryFreezeToDevice}) puts the marker of the vault
 *    into this machine's device-local state, where a switched machine reads
 *    it, before the switch is recorded: no moment lies between the two in
 *    which the machine writes. It runs that late, not with the other
 *    device-local files, so a freeze set or lifted during the import counts.
 *  - The rollback first keeps a freeze a machine on the legacy layout set in
 *    the vault since the switch ({@link keepLateFreeze}), because the restore
 *    replaces the tree; it then makes the marker of the vault the one of this
 *    machine while the machine is still switched ({@link freezeBackToVault}),
 *    and drops the device-local one once the switch is cleared.
 *
 * A marker nobody can examine counts as a freeze here as it does at the
 * write gate (`store/freeze-gate.ts`); its bytes cannot be copied, so a
 * marker that says so takes its place and `o2b brain unfreeze` lifts it.
 * Neither direction fails or waits because of a marker: only its regular
 * file is read, and one this account may not read is opened to it before an
 * archive or a copy of the tree would stop at it ({@link openFreezeMarker}).
 */

import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { BRAIN_INTERNAL_STATE_REL } from "../brain/path-constants.ts";
import { atomicWriteFileSync } from "../fs-atomic.ts";
import { linkBelow } from "../path-safety.ts";
import { MIGRATION_LOCAL_DIR } from "../state/layout.ts";
import { RUN_RECORD_MODE } from "./journal.ts";
import {
  FREEZE_MARKER_SCHEMA_VERSION,
  FREEZE_MARKER_UNREADABLE_REASON,
  FROZEN_MARKER_FILE,
  provesNoMarker,
} from "../store/freeze-gate.ts";

/** The freeze marker, relative to the vault and to the device-local state alike. */
export const FREEZE_MARKER_REL = `${BRAIN_INTERNAL_STATE_REL}/${FROZEN_MARKER_FILE}`;

/** What stands at a marker's place: nothing, its bytes, or something nobody can read. */
type Found = { readonly bytes: Buffer } | { readonly unreadable: string } | null;

const markerIn = (root: string): string => join(root, ...FREEZE_MARKER_REL.split("/"));

/**
 * A freeze of another machine a rollback has found and not yet made this
 * machine's: it waits here while the machine has a freeze of its own.
 */
const waitingIn = (migrationDir: string): string => join(migrationDir, "freeze-waiting.json");

const localRoot = (migrationDir: string): string => join(migrationDir, MIGRATION_LOCAL_DIR);

const sum = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");

function markerAt(root: string): Found {
  const path = markerIn(root);
  try {
    // A pipe or a device would hold the read for ever; it is no marker anyone wrote.
    if (!statSync(path).isFile()) return { unreadable: "not a file" };
    return { bytes: readFileSync(path) };
  } catch (error) {
    if (provesNoMarker(error)) return null;
    return { unreadable: (error as NodeJS.ErrnoException).code ?? "unknown" };
  }
}

/** The bytes that freeze as `found` does, at a place where they can be read. */
function carried(found: NonNullable<Found>, device: string): Buffer | string {
  if ("bytes" in found) return found.bytes;
  const marker = {
    schema: FREEZE_MARKER_SCHEMA_VERSION,
    frozen_at: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    by: "",
    device_id: device,
    reason: `${FREEZE_MARKER_UNREADABLE_REASON}: the marker could not be read (${found.unreadable}) when this machine changed its layout`,
  };
  return `${JSON.stringify(marker, null, 2)}\n`;
}

/**
 * Let this account read the marker of the vault when only its permissions
 * keep it out: the snapshot and the copies of the tree read every file and
 * would fail at this one. A marker of another account, or one that is no
 * file, is replaced by one that freezes as it does. Never throws; what cannot be opened is left to
 * the step that reads it.
 */
export function openFreezeMarker(vault: string, device: string): void {
  const path = markerIn(vault);
  try {
    const stat = lstatSync(path);
    // A link or a folder is copied as it is.
    if (stat.isSymbolicLink() || stat.isDirectory()) return;
    const found = markerAt(vault);
    if (found === null || "bytes" in found) return;
    try {
      if (stat.isFile()) chmodSync(path, 0o600);
    } catch {
      // Not this account's file: replaced below.
    }
    const now = markerAt(vault);
    if (now !== null && !("bytes" in now)) atomicWriteFileSync(path, carried(now, device));
  } catch {
    // Left as it is.
  }
}

/** What the run state notes of the marker it carried: enough to know it again, null for none. */
function printOf(found: Found): string | null {
  if (found === null) return null;
  return "bytes" in found ? sum(found.bytes) : `unreadable (${found.unreadable})`;
}

/**
 * Carry the freeze of the vault into the device-local state in `migrationDir`
 * as the last step before the switch. `noted` is what the run state holds of
 * an earlier attempt of this run, undefined when there was none: a marker
 * that attempt placed gives way to what the vault says now. A freeze the
 * device-local state held already stays. `note` is told what is carried
 * before anything is placed, and only once the marker of the earlier attempt
 * is gone: what the run state notes is always what a next attempt has to take
 * away. Returns whether a marker was placed.
 */
export function carryFreezeToDevice(
  vault: string,
  migrationDir: string,
  device: string,
  noted: string | null | undefined,
  note: (print: string | null) => void,
): boolean {
  const local = localRoot(migrationDir);
  const found = markerAt(vault);
  if (typeof noted === "string") rmSync(markerIn(local), { recursive: true, force: true });
  note(printOf(found));
  if (found === null || markerAt(local) !== null) return false;
  atomicWriteFileSync(markerIn(local), carried(found, device), { mode: RUN_RECORD_MODE });
  return true;
}

/**
 * Before a rollback replaces the legacy tree: a freeze that stands in the
 * vault and is not the one the switch carried was set since, by a machine
 * still on the legacy layout. It becomes this machine's, or waits beside the
 * freeze this machine has of its own and takes its place when that one is
 * lifted before the rollback is through. `noted` is undefined for a migration
 * of a release that carried no freeze; then every freeze in the vault stands.
 *
 * `settled` are the markers a stopped run of the same rollback noted: the one
 * it judged here, and the one of the snapshot its restore puts into the vault.
 * Neither was set since, so neither is taken again. `note` is told the list
 * with those of this run (`snapshotRoot` holds the extracted tree) once the
 * freeze is laid aside and before it is taken: one move takes it, so a stop at
 * any point neither loses it nor brings it back once it was lifted.
 */
export function keepLateFreeze(
  vault: string,
  migrationDir: string,
  device: string,
  noted: string | null | undefined,
  snapshotRoot: string,
  settled: ReadonlyArray<string>,
  note: (settled: ReadonlyArray<string>) => void,
): void {
  const found = markerAt(vault);
  const print = printOf(found);
  const late = print !== null && print !== noted && !settled.includes(print);
  // Nothing noted: what waits is of a rollback that was given up.
  if (settled.length === 0) rmSync(waitingIn(migrationDir), { force: true });
  if (found !== null && late && print !== printOf(markerAt(localRoot(migrationDir)))) {
    atomicWriteFileSync(waitingIn(migrationDir), carried(found, device), { mode: RUN_RECORD_MODE });
  }
  const now = [print, printOf(markerAt(snapshotRoot))].filter((p) => p !== null);
  note([...new Set([...settled, ...now])]);
  takeWaiting(migrationDir);
}

/** Make the freeze that waits this machine's, unless it has one. */
function takeWaiting(migrationDir: string): void {
  const target = markerIn(localRoot(migrationDir));
  if (!existsSync(waitingIn(migrationDir)) || markerAt(localRoot(migrationDir)) !== null) return;
  mkdirSync(dirname(target), { recursive: true });
  renameSync(waitingIn(migrationDir), target);
}

/**
 * Give the restored vault the freeze of this machine, while the machine is
 * still switched and reads its own. A freeze the switch carried and that was
 * lifted since does not come back with the snapshot. Below a linked folder
 * nothing is written: the write gate refuses such a vault by itself.
 */
export function freezeBackToVault(
  vault: string,
  migrationDir: string,
  device: string,
  noted: string | null | undefined,
): void {
  takeWaiting(migrationDir);
  const found = markerAt(localRoot(migrationDir));
  if (found === null && noted === undefined) return;
  const target = markerIn(vault);
  if (linkBelow(dirname(target), vault)) return;
  if (found !== null && printOf(markerAt(vault)) === printOf(found)) return;
  rmSync(target, { recursive: true, force: true });
  if (found !== null) atomicWriteFileSync(target, carried(found, device));
}

/**
 * Drop the device-local freeze: the vault holds it, or the switch that
 * carried it did not happen. It stays while a linked folder kept it out of
 * the vault, so the stop is not lost.
 */
export function dropDeviceFreeze(vault: string, migrationDir: string): void {
  if (linkBelow(dirname(markerIn(vault)), vault)) return;
  rmSync(markerIn(localRoot(migrationDir)), { recursive: true, force: true });
  rmSync(waitingIn(migrationDir), { force: true });
}
