/**
 * The one predicate "this machine writes to the store only" (design D14
 * item 1, task 2.10).
 *
 * A machine is store-only when either holds:
 *
 *  - **Switched.** It holds its own `device-switched` record (D14 item 1):
 *    the migration writes one on every machine it switches, the first
 *    machine included (beside its `migration-done`), and `o2b init` writes
 *    one on a fresh install once the store exists (`fresh-switch.ts`). The
 *    record is read by `isDeviceSwitched` (`../store-migration/
 *    migration-records.ts`); a `migration-done` alone does not switch.
 *  - **Fresh install.** There is no legacy tree to keep writing: no vault
 *    is configured, or the vault has no `Brain/` directory. Such a machine
 *    is store-only from its first write.
 *
 * Every other machine is unswitched: the legacy writers keep the legacy
 * tree and dual-write behind the flag exactly as in phase 1.
 *
 * A machine that is not switched and cannot examine `<vault>/Brain` (the
 * vault cannot be traversed, an I/O error) cannot tell which it is: a
 * failed look is not an absent folder. {@link storeOnlyAnswer} says so
 * (`undetermined`), and {@link storeOnlyMode} and {@link isStoreOnly}
 * throw {@link StoreOnlyUndeterminedError}, so no writer lands in the store
 * on a guess and no reader answers "nothing here" from an empty store.
 *
 * The switch is sticky per machine. The migration records it in a
 * device-local marker beside the stores' state as it switches the device
 * ({@link recordSwitchMarker}), and the first answer that sees a switch
 * record writes it too. From then on the marker alone answers switched:
 * a store that cannot be read (a sync tool rewriting `store.json`) and a
 * `settings` shard that is absent or unreadable while sync delivers it
 * never send the machine back into the legacy tree; its writes fail with
 * the store's reason instead. Only a rollback (`--rollback`, D11) removes
 * the marker, with the switch. Callers that ask whether THIS device
 * switched use {@link deviceSwitchedHere}, which reads the same marker.
 */

import { lstatSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { readDeviceId, resolveVault } from "../config.ts";
import { atomicWriteFileSync } from "../fs-atomic.ts";
import {
  DEVICE_SWITCHED_KIND as MIGRATION_DEVICE_SWITCHED_KIND,
  isDeviceSwitched,
  migratedVaultIds,
  MIGRATION_STREAM,
  recordedVaultId,
  sharedSettings,
  switchedDevices,
} from "./switch-facts.ts";
import { processDirsEnv } from "../runtime/platform-dirs.ts";
import { isPathInsideResolved, lookAtDirectory, VaultUnexaminableError } from "../fs/index.ts";
import { withLocalLock } from "./local-lock.ts";
import { streamRefs } from "./digest-streams.ts";
import { readStreamRecords } from "./read/stream-read.ts";
import { listShards } from "./shard-list.ts";
import { inspectStore } from "./store-inspect.ts";
import type { ReadableStore } from "./store-handle.ts";
import {
  partitionDir,
  STORE_PARTITIONS,
  type StorePartition,
  type StoreInspection,
} from "../store-engine/index.ts";
import {
  resolveConfiguredStoreRoot,
  stateDirsOf,
  storesStateDir,
  type StateDirs,
} from "./store-paths.ts";

/** Kind of the record that switches the device that wrote it (D11, D14 item 1). */
export const DEVICE_SWITCHED_KIND = MIGRATION_DEVICE_SWITCHED_KIND;

/** Device-local file listing the (store root, device) pairs seen switched. */
const SWITCH_MARKER_FILE = "store-only.json";

/** Whether `deviceId` holds its own switch record in `store`. */
export type DeviceSwitchedReader = (store: StoreInspection, deviceId: string) => boolean;

/** Where the store-only answer comes from. */
export interface StoreOnlyContext {
  /**
   * The vault the caller works on: a path, `null` for none, or absent to
   * resolve the configured one.
   */
  readonly vault?: string | null;
  /** The machine config the vault, the device id and the store root come from. */
  readonly configPath?: string;
}

export interface StoreOnlyOptions {
  /** A read-only preview must not persist a newly observed switch. */
  readonly persistSwitch?: boolean;
  /**
   * The switch-record reader (default: {@link readSwitchRecords}); no
   * production caller sets it. It stays for the read-facade parity tests,
   * which read ONE dual-written vault both as an unswitched and as a
   * switched machine: a real switch record is sticky (the device-local
   * marker), so the same vault could not be read the legacy way again.
   */
  readonly readSwitched?: DeviceSwitchedReader;
}

/** Why the machine is, or is not, store-only. */
export type StoreOnlyReason = "device-switched" | "no-legacy-tree" | "legacy";

export interface StoreOnlyMode {
  readonly storeOnly: boolean;
  readonly reason: StoreOnlyReason;
  /** The vault the answer was given for (`null`: none configured). */
  readonly vault: string | null;
}

/**
 * The default reader: this device's own `device-switched` record in the
 * `settings` stream of `shared`, as the migration reads it.
 */
export const readSwitchRecords: DeviceSwitchedReader = (store, deviceId) =>
  isDeviceSwitched(store, deviceId);

/** The answer when this machine cannot tell whether it is store-only. */
export interface StoreOnlyUndetermined {
  readonly reason: "undetermined";
  readonly vault: string;
  /** The error the look at `<vault>/Brain` failed with. */
  readonly cause: Error;
}

/**
 * This machine is not switched and cannot tell whether `vault` holds a
 * legacy tree: `<vault>/Brain` could not be examined. Thrown by
 * {@link storeOnlyMode} and {@link isStoreOnly}; a caller that branches on
 * the mode fails with it instead of reading or writing either layout.
 */
export class StoreOnlyUndeterminedError extends VaultUnexaminableError {
  constructor(vault: string, cause: Error) {
    const code = (cause as NodeJS.ErrnoException).code;
    super(
      vault,
      cause,
      `cannot tell whether ${vault} holds a ${BRAIN_ROOT_REL}/ tree: ${join(vault, BRAIN_ROOT_REL)} ` +
        `cannot be examined (${code ?? cause.message}); nothing is read from or written to ` +
        "the store or the vault until the vault can be read (check its permissions)",
    );
    this.name = "StoreOnlyUndeterminedError";
  }
}

/** Whether `<vault>/Brain` exists, is absent, or cannot be examined. */
type LegacyTreeLook = "present" | "absent" | { readonly failed: Error };

function lookAtLegacyTree(vault: string | null): LegacyTreeLook {
  if (vault === null || vault.trim() === "") return "absent";
  // A missing vault or folder, or a name no file can have: no tree. A look
  // that fails otherwise (EACCES, EPERM, ELOOP, EIO, ENOTDIR through a
  // file), a Brain/ that is no directory, or one this process cannot list
  // and traverse (mode 000) says nothing (`lookAtDirectory`).
  return lookAtDirectory(join(vault, BRAIN_ROOT_REL));
}

/**
 * Whether `vault` holds a `Brain/` folder: an unswitched machine with one
 * writes the legacy tree. Whether that folder holds anything to migrate is
 * `legacy-tree.ts`; a bootstrap-only folder becomes store-only through the
 * fresh-install switch (`fresh-switch.ts`). Throws
 * {@link StoreOnlyUndeterminedError} when the folder cannot be examined.
 */
export function hasLegacyTree(vault: string | null): boolean {
  const look = lookAtLegacyTree(vault);
  if (typeof look === "object") throw new StoreOnlyUndeterminedError(vault ?? "", look.failed);
  return look === "present";
}

function markerPath(dirs: StateDirs = processDirsEnv()): string {
  return join(storesStateDir(dirs), SWITCH_MARKER_FILE);
}

/** How {@link switchMarkerStamp} ends when no marker can be seen. */
const ABSENT_STAMP = "\u0000absent";

/**
 * The sticky marker as it is now: what a memory of this machine's switch is
 * checked against. The marker is only ever replaced through a rename, so a
 * change always shows in these fields.
 */
export function switchMarkerStamp(dirs?: StateDirs): string {
  const path = markerPath(dirs);
  try {
    const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
    if (stat !== undefined) {
      return `${path}\u0000${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    }
  } catch {
    // Said as absent: a marker that cannot be read takes no switch back.
  }
  return `${path}${ABSENT_STAMP}`;
}

function markerKey(root: string, device: string): string {
  return `${root}\u0000${device}`;
}

/** What the marker holding `text` names, or null when it is no marker. */
function parseMarker(text: string): Set<string> | null {
  try {
    const parsed = JSON.parse(text) as { switched?: unknown };
    if (!Array.isArray(parsed.switched)) return null;
    return new Set(
      parsed.switched
        .filter(
          (e): e is { root: string; device: string } =>
            typeof e === "object" &&
            e !== null &&
            typeof (e as { root?: unknown }).root === "string" &&
            typeof (e as { device?: unknown }).device === "string",
        )
        .map((e) => markerKey(e.root, e.device)),
    );
  } catch {
    return null;
  }
}

/** What the marker names, or null when it is absent or cannot be read. */
function readMarkerFile(path: string = markerPath()): Set<string> | null {
  try {
    return parseMarker(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function readMarker(path: string = markerPath()): Set<string> {
  return readMarkerFile(path) ?? new Set();
}

/**
 * What the marker names, for a change that writes it whole. Throws when a
 * marker that is there cannot be read: the change would drop the switches of
 * other stores. One that holds no marker names nothing that could be kept.
 */
function readMarkerForChange(path: string): Set<string> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw err;
  }
  return parseMarker(text) ?? new Set();
}

/** The marker as last parsed, for {@link markedKey}. */
let markerRead: { readonly stamp: string; readonly named: Set<string> | null } | null = null;

/**
 * Change the marker under its device-local lock, so two processes never
 * lose each other's entries. Never throws: the marker only makes a switch
 * survive an unreadable store, and the switch record in the store stays
 * the source of truth.
 */
function updateMarker(
  change: (known: Set<string>) => boolean,
  strict = false,
  dirs?: StateDirs,
): void {
  try {
    const path = markerPath(dirs);
    withLocalLock(path, () => {
      const known = readMarkerForChange(path);
      if (!change(known)) return;
      const switched = [...known].map((key) => {
        const [r, d] = key.split("\u0000") as [string, string];
        return { root: r, device: d };
      });
      atomicWriteFileSync(path, `${JSON.stringify({ switched }, null, 2)}\n`);
    });
  } catch (err) {
    // see above; a strict update (a clear) reports its failure
    if (strict) throw err;
  }
}

/**
/**
 * Switches seen in this process, so a switched machine reads its store once,
 * each with the marker's stamp when it was last known to hold. Kept per marker
 * file: a switch recorded in one state folder is no answer for another.
 */
const seenSwitched = new Map<string, string>();

function seenKey(key: string, dirs?: StateDirs): string {
  return `${markerPath(dirs)}\u0000${key}`;
}

function writeMarker(root: string, device: string, strict = false, dirs?: StateDirs): void {
  const key = markerKey(root, device);
  updateMarker(
    (known) => {
      if (known.has(key)) return false;
      known.add(key);
      return true;
    },
    strict,
    dirs,
  );
}

/**
 * Record on this machine that `device` switched to the store at `root`
 * (the sticky marker). The migration calls it as it switches the device;
 * it throws when the marker cannot be written, so a run that cannot make
 * its switch durable is finished by the next `migrate-store`. The marker
 * lies in the state folder of `dirs` (default: this process's), here and in
 * the two functions below that take it.
 */
export function recordSwitchMarker(root: string, device: string, dirs?: StateDirs): void {
  // As in `isSwitched`: taken before the write.
  const stamp = switchMarkerStamp(dirs);
  writeMarker(root, device, true, dirs);
  seenSwitched.set(seenKey(markerKey(root, device), dirs), stamp);
}

/**
 * Whether `device` switched on this machine: the sticky marker names it,
 * or the store holds its own standing `device-switched` record. The
 * migration, the rollback, the status block and the doctor ask this, so
 * an absent or unreadable `settings` shard never reads as unswitched
 * where the marker says otherwise.
 */
export function deviceSwitchedHere(
  store: ReadableStore,
  device: string,
  dirs: StateDirs | undefined = stateDirsOf(store),
): boolean {
  return (
    readMarker(markerPath(dirs)).has(markerKey(store.root, device)) ||
    isDeviceSwitched(store, device, dirs)
  );
}

/**
 * The vault `context` names: the one given, else the configured one. Throws
 * what resolving the configured one throws, for a caller that must not take
 * a config it cannot read for a machine without a vault.
 */
export function namedVault(context: StoreOnlyContext): string | null {
  return context.vault !== undefined ? context.vault : resolveVault(context.configPath);
}

function vaultOf(context: StoreOnlyContext): string | null {
  try {
    return namedVault(context);
  } catch {
    return null;
  }
}

/** This machine's (configured store root, device), or null when either cannot be resolved. */
function configuredSwitchKey(configPath?: string): { root: string; device: string } | null {
  try {
    const device = readDeviceId(configPath ?? null);
    const root = resolveConfiguredStoreRoot(configPath).root;
    return device === null ? null : { root, device };
  } catch {
    return null;
  }
}

/**
 * Whether the sticky marker (or this process) names `key` switched. The
 * memory of this process yields to a marker that changed since and does not
 * name it: another process rolled the machine back. An absent or unreadable
 * marker takes nothing back, and neither does one this process could not
 * write its switch to.
 */
function markedKey(key: string): boolean {
  const stamp = switchMarkerStamp();
  // A failed read of a marker that is there is not kept: the next one may succeed.
  const retry = markerRead?.named === null && !stamp.endsWith(ABSENT_STAMP);
  if (markerRead?.stamp !== stamp || retry) {
    markerRead = { stamp, named: readMarkerFile() };
  }
  const { named } = markerRead;
  const seen = seenKey(key);
  if (named?.has(key) === true) seenSwitched.set(seen, stamp);
  else if (named !== null && seenSwitched.get(seen) !== stamp) seenSwitched.delete(seen);
  return seenSwitched.has(seen);
}

/**
 * Whether the sticky marker says this machine's device switched to the
 * configured store, without opening the store. A protection reader asks
 * this when the store cannot be opened: on such a machine that is a
 * failure to fail closed on, never "no store, no rules"
 * (`read/protection-store.ts`).
 */
export function markedSwitched(context: Pick<StoreOnlyContext, "configPath"> = {}): boolean {
  const at = configuredSwitchKey(context.configPath);
  return at !== null && markedKey(markerKey(at.root, at.device));
}

function isSwitched(context: StoreOnlyContext, options: StoreOnlyOptions): boolean {
  const at = configuredSwitchKey(context.configPath);
  if (at === null) return false;
  const { root, device } = at;
  const key = markerKey(root, device);
  // The marker first: once this machine recorded its switch, nothing the
  // synced store shows right now (no partition, an unreadable store, an
  // absent or unreadable `settings` shard) takes it back to the legacy
  // tree. Only a rollback clears it.
  if (markedKey(key)) return true;
  // Taken before the store is read: a rollback after that read changes the
  // marker, and the memory below yields to it. A write of the marker names
  // the switch, so the next look takes the new stamp.
  const stamp = switchMarkerStamp();
  let store: StoreInspection | null;
  try {
    store = inspectStore(root);
  } catch {
    return false;
  }
  if (store === null) return false;
  let switched: boolean;
  try {
    switched = (options.readSwitched ?? readSwitchRecords)(store, device);
  } catch {
    switched = false;
  }
  if (switched && options.persistSwitch !== false) {
    writeMarker(root, device);
    seenSwitched.set(seenKey(key), stamp);
  }
  return switched;
}

/**
 * Whether, and why, this machine writes to the store only, or that it
 * cannot tell (`undetermined`): for a caller that reports the answer (a
 * status or doctor line) rather than branching on it.
 */
export function storeOnlyAnswer(
  context: StoreOnlyContext = {},
  options: StoreOnlyOptions = {},
): StoreOnlyMode | StoreOnlyUndetermined {
  const vault = vaultOf(context);
  if (isSwitched(context, options)) return { storeOnly: true, reason: "device-switched", vault };
  const look = lookAtLegacyTree(vault);
  if (typeof look === "object")
    return { reason: "undetermined", vault: vault!, cause: look.failed };
  if (look === "absent") return { storeOnly: true, reason: "no-legacy-tree", vault };
  return { storeOnly: false, reason: "legacy", vault };
}

/**
 * Whether the store at `root` holds anything beside its own set-up. Setting
 * up a store writes only `settings` records (the view writer, the dream
 * owner, the switch of a device), so any shard of another stream is the
 * brain's. Asked of the folders, not of the partitions an open would hold:
 * a store still arriving by sync has its shards before its identity file.
 */
function holdsBrainRecords(root: string): boolean {
  return holdsShards(root, (stream) => stream !== MIGRATION_STREAM);
}

/** Whether a folder of `partitions` in the store at `root` has a shard of a stream that `counts`. */
function holdsShards(
  root: string,
  counts: (stream: string) => boolean,
  partitions: ReadonlyArray<StorePartition> = STORE_PARTITIONS,
): boolean {
  return partitions.some((partition) => {
    const dir = partitionDir(root, partition);
    return streamRefs(dir).some((ref) => counts(ref.stream) && listShards(dir, ref).length > 0);
  });
}

const stillArriving = (root: string): Error =>
  new Error(`${root} holds records and no store.json yet; let sync finish`);

/**
 * Throws when a partition of the store at `root` other than those `held`
 * has shards: they arrived before its identity file, and nobody can read
 * them yet. An empty or absent root holds nothing.
 */
export function refuseArrivingShards(root: string, held: ReadonlySet<StorePartition>): void {
  const unread = STORE_PARTITIONS.filter((p) => !held.has(p));
  if (!holdsShards(root, () => true, unread)) return;
  if (held.size === 0) throw stillArriving(root);
  // Beside a partition that is here in full, the files may as well be what
  // `o2b store partition leave --force` left on disk.
  const dirs = unread.map((p) => partitionDir(root, p)).join(", ");
  throw new Error(
    `${dirs} holds records and no store.json yet; let sync finish, or, if this machine left ` +
      "that partition for good, move that folder out of the store. Stop syncing that folder here " +
      "first, or it is deleted on the other machines too",
  );
}

/** Whether `a` and `b` are one folder, with the links on their way followed. */
function sameFolder(a: string, b: string): boolean {
  return (
    isPathInsideResolved(a, b, process.platform) && isPathInsideResolved(b, a, process.platform)
  );
}

interface VaultOnMachine {
  readonly vault: string;
  readonly configPath?: string | undefined;
}

/**
 * The store of `vault` when it holds records of a brain, or `null`; with
 * `orSwitched`, also when it holds none yet and a device has recorded its
 * switch there, so its next record goes to the store. A store outside the
 * vault is that vault's only when the vault is the configured one. Throws
 * when the store cannot be read.
 */
function vaultStoreInUse(
  { vault, configPath }: VaultOnMachine,
  orSwitched: boolean,
): string | null {
  const { root, placement } = resolveConfiguredStoreRoot(configPath, vault);
  if (placement !== "vault") {
    const configured = resolveVault(configPath);
    if (configured === null || !sameFolder(configured, vault)) {
      return null;
    }
  }
  const store = inspectStore(root);
  if (!holdsBrainRecords(root)) {
    if (!orSwitched) return null;
    // Settings without the identity file of their partition cannot be read
    // yet, and may be the switch of another device.
    const unread = STORE_PARTITIONS.filter((p) => store?.partitions.has(p) !== true);
    if (holdsShards(root, () => true, unread)) throw stillArriving(root);
    if (store === null) return null;
    return switchedDevices(sharedSettings(store)).size > 0 ? root : null;
  }
  if (store === null) throw stillArriving(root);
  return root;
}

function reasonOn({ vault, configPath }: VaultOnMachine): StoreOnlyReason {
  return storeOnlyMode({ vault, ...(configPath !== undefined ? { configPath } : {}) }).reason;
}

/** `Brain/` is a link whose target is not there: what the vault holds cannot be told, so nothing may stand in for it. */
export class DeadTreeLinkError extends Error {
  override readonly name = "DeadTreeLinkError";
  constructor(tree: string) {
    super(
      `${tree} is a link whose target is not there, so it cannot be told what it holds; ` +
        "nothing was changed. Connect the disk it leads to, or remove the link, then try again",
    );
  }
}

/** Refuse a vault whose `Brain` is a link that leads nowhere ({@link DeadTreeLinkError}). */
export function refuseDeadTreeLink(vault: string): void {
  const tree = join(vault, BRAIN_ROOT_REL);
  if (lookAtDirectory(tree) !== "absent") return;
  if (lstatSync(tree, { throwIfNoEntry: false }) !== undefined) throw new DeadTreeLinkError(tree);
}

/**
 * The store that holds the brain of `vault` on a machine that has not
 * recorded its switch, or `null`: the vault is there and has no `Brain/`,
 * and its store holds records or another machine's switch. A second machine that received the vault by
 * sync is in this state until `o2b init --vault` connects it. It reads the
 * store only because the folder is absent (`no-legacy-tree`), so whatever
 * creates `Brain/` there makes it lose sight of those records.
 *
 * Throws when it cannot be told: `Brain/` cannot be examined
 * ({@link StoreOnlyUndeterminedError}) or is a link that leads nowhere
 * ({@link DeadTreeLinkError}), or the store cannot be read.
 */
export function unconnectedStoreRoot(at: VaultOnMachine): string | null {
  if (lookAtDirectory(at.vault) === "absent") return null;
  refuseDeadTreeLink(at.vault);
  return reasonOn(at) === "no-legacy-tree" ? vaultStoreInUse(at, true) : null;
}

/**
 * The store whose records this machine does not read, because the vault has
 * a `Brain/` folder and the machine has not switched; `null` when there is
 * none or it cannot be told. That is also the state of every machine still
 * to migrate, so a caller asks it where the folder holds no memory of its
 * own: `_brain.yaml` is missing, or nothing in it is legacy data.
 */
export function storeSetAside(at: VaultOnMachine): string | null {
  try {
    return reasonOn(at) === "legacy" ? vaultStoreInUse(at, false) : null;
  } catch {
    return null;
  }
}

/**
 * What stands before {@link describeStoreSetAside} where `_brain.yaml` is
 * missing: a machine that keeps its memory in files on purpose may only
 * have lost that file.
 */
export const RESTORE_SETTINGS_FIRST =
  "if this machine keeps its memory in files and the file was lost, restore it from sync or a " +
  "backup. Otherwise:";

/** What a diagnostic says of a store {@link storeSetAside} names. */
export function describeStoreSetAside(root: string): string {
  return (
    `the brain store at ${root} holds records this machine does not read, because the vault has ` +
    `a ${BRAIN_ROOT_REL}/ folder and this machine has not switched to the store; run ` +
    "`o2b brain migrate-store`, which imports what the folder holds and makes this machine use " +
    "the store"
  );
}

/**
 * What a vault with a `Brain/` folder and no identity marker finds in its
 * store: null when no migration is on record there, and the marker alone is
 * missing. Else `detail` says what to run: a new marker would make the
 * migrated items look like another vault's, and import them again. `detail`
 * is null where nothing is to be done, on a switched machine whose store
 * tells which vault this is.
 */
export function unmarkedBesideStore(at: VaultOnMachine): { readonly detail: string | null } | null {
  try {
    const reason = reasonOn(at);
    if (reason !== "legacy" && reason !== "device-switched") return null;
    const { root } = resolveConfiguredStoreRoot(at.configPath, at.vault);
    const store = inspectStore(root);
    if (store === null) return null;
    const settings = sharedSettings(store);
    if (migratedVaultIds(settings).size === 0) return null;
    if (reason === "device-switched" && recordedVaultId(store, at.vault, settings) !== null) {
      return { detail: null };
    }
    return {
      detail:
        `the vault carries no identity marker, and the brain store at ${root} records a ` +
        "migration that gave its vault one; run `o2b brain migrate-store`, which goes on under " +
        "that vault's id when the store tells it, and says what is missing when it does not",
    };
  } catch {
    return null;
  }
}

/**
 * The refusal for a vault a switched machine cannot reach, or `null` when
 * the vault is there to read or the machine has not switched.
 *
 * On a switched machine the brain lives in the store, and the vault is
 * only the human view and the user's notes (design D14 items 2 and 8): a
 * vault folder that cannot be examined (its permissions, an I/O error) or
 * is gone (an unmounted disk) leaves the store readers and writers working
 * as on a machine with no vault, and only what needs the vault refuses,
 * with this error. A machine that has not switched answers `null` here and
 * keeps its refusal of every read and write ({@link storeOnlyMode}).
 *
 * A machine that has not switched and whose vault is gone is store-only
 * too (`no-legacy-tree`): it reads its brain from the store, its READ
 * answers keep their own checks, and a WRITE into the vault refuses
 * where it writes - a note write never creates the folder that is missing
 * (`../vault-unexaminable.ts`).
 */
export function switchedVaultUnreachable(
  vault: string,
  context: Pick<StoreOnlyContext, "configPath"> = {},
): VaultUnexaminableError | null {
  const look = lookAtDirectory(vault);
  if (look === "present") return null;
  // A look, never a write: every surface asks this before it does
  // anything, a dry run and a hook included, so it never records a newly
  // observed switch (the writers and readers that follow do).
  if (!isSwitched({ vault, ...context }, { persistSwitch: false })) return null;
  if (look === "absent") {
    const gone = Object.assign(new Error(`ENOENT: no such directory, '${vault}'`), {
      code: "ENOENT",
    });
    return new VaultUnexaminableError(
      vault,
      gone,
      `the vault ${vault} is not there (ENOENT); this machine's brain is in the store, so ` +
        "the brain tools keep working, and a tool that needs the vault answers once the folder " +
        "is back (mount or restore it, or point the machine config at the vault)",
    );
  }
  return new VaultUnexaminableError(
    vault,
    look.failed,
    `the vault ${vault} cannot be examined (${
      (look.failed as NodeJS.ErrnoException).code ?? look.failed.message
    }); this machine's brain is in the store, so the brain tools keep working, and a tool ` +
      "that needs the vault answers once it can be read (make it and every parent directory " +
      "traversable, chmod u+rx)",
  );
}

/** A switched machine's vault that cannot be reached, and why. */
export interface UnreachableVault {
  /** The configured vault. */
  readonly vault: string;
  /** The refusal a step that needs the vault answers with. */
  readonly error: VaultUnexaminableError;
  /** The short reason: the vault and what the look at it failed with. */
  readonly reason: string;
}

/** The vault a caller works on, after the reachability decision. */
export interface ServedVault {
  /** The vault to work on; `null` serves the brain from the store, as with no vault. */
  readonly vault: string | null;
  /** Set when a switched machine's vault cannot be reached. */
  readonly unreachable: UnreachableVault | null;
}

/**
 * The one decision every surface (MCP, the command line, the hooks)
 * takes about a configured vault: on a switched machine whose vault
 * folder is gone or cannot be examined the brain is served from the
 * store, as on a machine with no vault, and a step that needs vault files
 * refuses with {@link UnreachableVault.error}. Every other vault is served
 * as it is ({@link switchedVaultUnreachable}).
 */
export function servedVault(
  vault: string | null,
  context: Pick<StoreOnlyContext, "configPath"> = {},
): ServedVault {
  if (vault === null || vault.trim() === "") return { vault, unreachable: null };
  const error = switchedVaultUnreachable(vault, context);
  if (error === null) return { vault, unreachable: null };
  const code = error.code ?? (error.cause as Error | undefined)?.message;
  const reason =
    code === "ENOENT"
      ? `the vault ${vault} is not there (ENOENT)`
      : `the vault ${vault} cannot be examined (${code})`;
  return { vault: null, unreachable: { vault, error, reason } };
}

/**
 * The notice a machine that has NOT switched gives when the vault its
 * machine config names is gone: the folder may sit on a disk that is not
 * mounted, and initialising a new brain beside it hides the real one.
 */
export interface ConfiguredVaultMissing {
  /** The configured vault, whose folder is not there. */
  readonly vault: string;
  /** The notice, in words: what is missing and what to do about it. */
  readonly notice: string;
}

/**
 * The notice for a configured vault whose folder is not there, or `null`
 * when there is nothing to report.
 *
 * It answers only on a machine that has NOT switched: a switched machine's
 * brain is in the store, and its vault is only the human view, so
 * {@link servedVault} already answers that case (and its folder being gone
 * is not a fault there). A machine with no vault configured never reaches
 * it - there is no folder to be missing - and a machine whose vault folder
 * is there never reaches it either.
 *
 * A failed look is not an absence: a vault this process cannot examine
 * (mode 000, an I/O error) is answered by {@link switchedVaultUnreachable}
 * on a switched machine and refused by the readers otherwise. Only a
 * folder that is simply not there is this notice.
 */
export function configuredVaultMissing(
  vault: string | null,
  context: Pick<StoreOnlyContext, "configPath"> = {},
): ConfiguredVaultMissing | null {
  if (vault === null || vault.trim() === "") return null;
  if (lookAtDirectory(vault) !== "absent") return null;
  // A look, never a write, as in `switchedVaultUnreachable`.
  if (isSwitched({ vault, ...context }, { persistSwitch: false })) return null;
  return {
    vault,
    notice:
      `the configured vault folder ${vault} is missing; it may be on a disk that is not ` +
      "mounted: mount it, or point the machine config at the vault, before initialising " +
      "a new brain.",
  };
}

/**
 * Whether, and why, this machine writes to the store only. Throws
 * {@link StoreOnlyUndeterminedError} when it cannot tell.
 */
export function storeOnlyMode(
  context: StoreOnlyContext = {},
  options: StoreOnlyOptions = {},
): StoreOnlyMode {
  const answer = storeOnlyAnswer(context, options);
  if (answer.reason === "undetermined") {
    throw new StoreOnlyUndeterminedError(answer.vault, answer.cause);
  }
  return answer;
}

/** Whether this machine writes to the store only; see the module docblock. Throws when it cannot tell. */
export function isStoreOnly(
  context: StoreOnlyContext = {},
  options: StoreOnlyOptions = {},
): boolean {
  return storeOnlyMode(context, options).storeOnly;
}

/**
 * Whether a shared setting of the store at `root` may hold one of `fields`:
 * `true` too when the records cannot be read in full. A cheap look for a
 * caller that opens the reader of the settings only where there is something
 * to say; a record another one replaced counts as well.
 */
export function storedSettingMayHold(root: string, fields: ReadonlyArray<string>): boolean {
  const store = inspectStore(root);
  if (store === null || !store.partitions.has("shared")) return true;
  const { records, unreadable } = readStreamRecords(store.root, "shared", { stream: "settings" });
  if (unreadable.length > 0) return true;
  const texts = records.map(({ body }) => JSON.stringify(body));
  return fields.some((field) => texts.some((text) => text.includes(field)));
}

/**
 * Drop `(root, device)` from the sticky marker and from this process's
 * memory of switches: a rollback took the device back to the legacy
 * layout (design D11 "Rollback"), so an unreadable store must no longer
 * answer store-only for it. Unlike a write of the marker, a clear that
 * fails throws (a lock that stays busy, a failed read or write): a rollback must
 * not report success while the marker still names the device. The marker is
 * written also when it does not name the device, so that another process
 * that knows the switch from the store alone sees a change and looks again.
 */
export function clearSwitchMarker(root: string, device: string, dirs?: StateDirs): void {
  const key = markerKey(root, device);
  seenSwitched.delete(seenKey(key, dirs));
  updateMarker(
    (known) => {
      known.delete(key);
      return true;
    },
    true,
    dirs,
  );
}
