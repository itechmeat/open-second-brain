/**
 * The vault binding of a store-only vault (design D14 items 8 and 13,
 * task 2.10).
 *
 * A legacy vault carries its identity marker inside the tree it guards
 * (`Brain/vault-id.json`, `../brain/vault-identity.ts`), and keeps it until
 * the legacy tree is removed (D11a). A store-only vault has no machine
 * file at all, so its identity is kept beside the store's own binding, in
 * the device-local state (never synced): for each store root, the vault's
 * real path and the identity of its root directory (device and inode on
 * POSIX, volume serial and file id on Windows, as `fs.statSync` reports
 * them).
 *
 * `o2b init --vault` binds, and the store migration binds when it
 * switches a machine (it calls {@link bindVaultToStore} with its store).
 * The note tools' write guard (`./index.ts`) compares the vault they were
 * handed against the binding and refuses a vault that is not the bound
 * one:
 *
 *  - the directory with the bound file id at the bound path is the bound
 *    vault, whatever its device number: macOS gives that number at mount
 *    time, and on Linux it follows the order the disks are found in, so a
 *    restart can change it;
 *  - the same directory (same device and file id) is the bound vault, even
 *    at another path (the vault was moved or is mounted elsewhere);
 *  - another directory at the bound path is a vault replaced under the
 *    binding (a restore, a sync tool recreating the folder);
 *  - another directory at another path is another vault.
 *
 * The rule is {@link isBoundFolder}. When the identity is unknown on either
 * side (a file system that reports no inode), the real paths decide. A
 * vault never bound passes: binding is what init and the migration add, and
 * an older install has none yet. The remedy a refusal names is
 * {@link bindingRemedy}.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { readDeviceId } from "../config.ts";
import { atomicWriteFileSync, sleepSync } from "../fs-atomic.ts";
import { noVaultRootFrom, type PlatformDirsEnv } from "../paths/index.ts";
import { processDirsEnv } from "../runtime/platform-dirs.ts";
import { vaultCommand } from "../text/index.ts";
import { holdsLegacyBrain } from "../brain/vault-identity.ts";
import { withLocalLock } from "../store/local-lock.ts";
import { inspectStore } from "../store/store-open.ts";
import {
  resolveConfiguredStoreRoot,
  stateDirsOf,
  storesStateDir,
  type StateDirs,
} from "../store/store-paths.ts";

/** Device-local file holding the vault bindings, beside the store bindings. */
export const VAULT_BINDING_FILE = "vault-binding.json";

/** One binding: the vault a store root is used with on this machine. */
export interface VaultBinding {
  readonly root: string;
  readonly store_id: string;
  readonly device: string;
  /** The vault's real path when it was bound. */
  readonly vault: string;
  /**
   * Device (volume) of the vault's root directory when it was last looked at
   * for a write, or null when unknown. A restart can change it.
   */
  readonly dev: string | null;
  /** Inode (file id) of the vault's root directory, or null when unknown. */
  readonly ino: string | null;
  readonly bound_at: string;
  /**
   * Vaults bound to the same store before this one. Their notes may still
   * name what the store's device-local state holds, so the payload gc reads
   * them. Absent when there was none.
   */
  readonly earlier?: ReadonlyArray<EarlierVault>;
}

/** A vault a store was bound to before another one was. */
export interface EarlierVault {
  readonly vault: string;
  readonly dev: string | null;
  readonly ino: string | null;
}

/** Whether the vault is the bound one. */
export type VaultBindingStatus =
  | { readonly state: "unbound" }
  /** The binding file exists but cannot be read: nothing can be checked. */
  | { readonly state: "unreadable"; readonly path: string }
  | { readonly state: "match"; readonly binding: VaultBinding }
  | {
      readonly state: "mismatch";
      readonly binding: VaultBinding;
      /** What differs, with both paths (for a local reader). */
      readonly detail: string;
      /** What differs, naming no path. */
      readonly reason: string;
    };

/** The refusal code of a note write to a vault that is not the bound one. */
export const VAULT_BINDING_MISMATCH_CODE = "vault_binding_mismatch";

/** Why a vault that is not the bound one is refused, naming no path. */
const OTHER_VAULT_REASON = "the vault is not the vault bound to the brain store";

/** How a vault becomes the bound one. */
export interface BindingRemedy {
  /** The command in backticks, its path quoted for the shell. */
  readonly command: string;
  /** The folder holds old brain files, which the command imports. */
  readonly imports: boolean;
}

/**
 * How `vault` becomes the bound one: `o2b init` leaves a vault with old brain
 * files of its own unbound, and the migration imports them and binds it. The
 * one choice for the refusal, the doctor and the notice of a session start.
 * `named` stands in the command for a reader who is not to see the path.
 */
export function bindingRemedy(vault: string, named: string = vault): BindingRemedy {
  const imports = holdsLegacyBrain(vault);
  const verb = imports ? "brain migrate-store" : "init";
  return { command: vaultCommand(verb, named, process.platform), imports };
}

/** What the doctor and a session start say of a vault that is not the bound one. */
export function unboundVaultText(what: string, { command }: BindingRemedy): string {
  return (
    `${what}. Every write made for this vault is refused, and its session events wait. If it is ` +
    `the vault you mean to use, run ${command}; the events that wait are then captured. To keep a ` +
    "second vault, give it its own configuration or its own store"
  );
}

/**
 * A note write refused because the vault is not the one bound to the
 * store. The message names the vault handed in (the caller's own vault,
 * which every reach redacts) and never the bound one: that is another
 * vault's device path, which no redaction knows. `detail` keeps both for
 * a local reader.
 */
export class VaultBindingMismatchError extends Error {
  readonly code = VAULT_BINDING_MISMATCH_CODE;
  /** The command that binds the vault ({@link bindingRemedy}). */
  readonly command: string;
  constructor(
    readonly vault: string,
    readonly detail: string,
    reason: string = OTHER_VAULT_REASON,
  ) {
    const { command } = bindingRemedy(vault);
    super(
      `refusing to write: ${reason}. If this is the vault you mean to use, run ${command} ` +
        "to bind it.",
    );
    this.command = command;
    this.name = "VaultBindingMismatchError";
  }
}

export interface VaultBindingOptions {
  /** The machine config the store root and the device id come from. */
  readonly configPath?: string;
  /** The platform folders the binding file lies in (default: this process's). */
  readonly dirs?: PlatformDirsEnv;
}

/** The binding file of this machine. */
export function vaultBindingPath(dirs: StateDirs = processDirsEnv()): string {
  return join(storesStateDir(dirs), VAULT_BINDING_FILE);
}

interface DirIdentity {
  readonly path: string;
  readonly dev: string | null;
  readonly ino: string | null;
}

/** The real path of `vault`, or its absolute path when it cannot be looked at. */
export function realPathOf(vault: string): string {
  try {
    return realpathSync(vault);
  } catch {
    return resolve(vault);
  }
}

/** The vault's real path and root directory identity. */
function identityOf(vault: string): DirIdentity {
  const path = realPathOf(vault);
  try {
    const stat = statSync(path, { bigint: true });
    if (stat.ino === 0n) return { path, dev: null, ino: null };
    return { path, dev: stat.dev.toString(), ino: stat.ino.toString() };
  } catch {
    return { path, dev: null, ino: null };
  }
}

function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Whether `vault` is the stand-in folder for no vault (`noVaultRootFrom`): a
 * write made for it is a write without a vault, so it is held against no
 * binding, and it never becomes the bound one.
 */
function isStandIn(vault: string): boolean {
  return samePath(resolve(vault), noVaultRootFrom(processDirsEnv()));
}

/**
 * Whether the folder `now` is the one kept as `bound`: the one rule by which
 * a vault is known again.
 *
 * With a file id on both sides the ids are the same, and so is the path or
 * the device number. The path may also be another spelling of the kept one
 * (letter case, a link): then the kept path leads to this very folder now.
 * Without a file id the real paths decide.
 *
 * One case the file id cannot tell: the root folder of a file system has the
 * same id on every disk, so another disk mounted at the bound path passes.
 * That is accepted. The caller compared the id of the store before, so no
 * other brain is written to, and a vault that is the root of an external disk
 * would otherwise be refused after each restart. What deletes by the
 * answer asks more ({@link vaultsBoundToStore}).
 */
function isBoundFolder(bound: EarlierVault, now: DirIdentity): boolean {
  const atBoundPath = samePath(bound.vault, now.path);
  if (bound.ino === null || now.ino === null) return atBoundPath;
  if (bound.ino !== now.ino) return false;
  if (atBoundPath || bound.dev === now.dev) return true;
  const there = identityOf(bound.vault);
  return there.ino === now.ino && there.dev === now.dev;
}

function nullableString(x: unknown): boolean {
  return x === null || typeof x === "string";
}

function isBinding(value: unknown): value is VaultBinding {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v["root"] === "string" &&
    typeof v["store_id"] === "string" &&
    typeof v["device"] === "string" &&
    typeof v["vault"] === "string" &&
    nullableString(v["dev"]) &&
    nullableString(v["ino"]) &&
    typeof v["bound_at"] === "string"
  );
}

/**
 * The binding file exists but cannot be read or parsed. It shares the
 * mismatch's wire code on purpose: either way the vault cannot be shown
 * to be the bound one, and `o2b init --vault <path>` is the remedy of
 * both (it rebinds the vault, and moves a damaged file aside); the
 * message tells the two apart.
 */
export class VaultBindingsUnreadableError extends Error {
  readonly code = VAULT_BINDING_MISMATCH_CODE;
  /**
   * `damaged`: the file was read and is not a binding file (the bind
   * moves it aside); `io`: it could not be read at all (a lock, a denied
   * permission), so it is left as it is.
   */
  constructor(
    readonly path: string,
    readonly failure: "damaged" | "io" = "damaged",
  ) {
    super(
      failure === "io"
        ? "refusing to write: this machine's vault binding file cannot be read right now, so " +
            "the vault cannot be checked against the one bound to the brain store. Check the " +
            "file's permissions, or try again once no other program holds it."
        : "refusing to write: this machine's vault binding file cannot be read, so the vault " +
            "cannot be checked against the one bound to the brain store. Run `o2b init --vault " +
            "<path>` to bind the vault again (the unreadable file is kept beside the new one).",
    );
    this.name = "VaultBindingsUnreadableError";
  }
}

/** Attempts and pause of a binding file read that hits an I/O error (a short sharing lock). */
const READ_ATTEMPTS = 3;
const READ_RETRY_MS = 25;

/**
 * The bindings on file. An absent file holds none; a file that exists but
 * cannot be read or parsed is a {@link VaultBindingsUnreadableError}, so a
 * damaged file neither reads as "no vault bound" (the note guard would
 * pass any vault) nor is overwritten with the bindings of other stores
 * lost.
 */
export function readVaultBindings(path: string = vaultBindingPath()): VaultBinding[] {
  return readBindingEntries(path).filter(isBinding);
}

/** Every entry of the binding file, valid or not (see {@link readVaultBindings}). */
function readBindingEntries(path: string): unknown[] {
  let text: string | null = null;
  for (let attempt = 0; attempt < READ_ATTEMPTS && text === null; attempt++) {
    if (attempt > 0) sleepSync(READ_RETRY_MS);
    try {
      text = readFileSync(path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    }
  }
  if (text === null) throw new VaultBindingsUnreadableError(path, "io");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new VaultBindingsUnreadableError(path);
  }
  const bindings = (parsed as { bindings?: unknown } | null)?.bindings;
  if (!Array.isArray(bindings)) throw new VaultBindingsUnreadableError(path);
  return bindings;
}

const isEarlierVault = (value: unknown): value is EarlierVault => {
  const v = value as Record<string, unknown> | null;
  return (
    typeof v === "object" &&
    typeof v?.["vault"] === "string" &&
    nullableString(v["dev"]) &&
    nullableString(v["ino"])
  );
};

/** The vaults `binding` lists as bound before it, or null when the list is damaged. */
function earlierOf(binding: VaultBinding): ReadonlyArray<EarlierVault> | null {
  const earlier: unknown = binding.earlier ?? [];
  return Array.isArray(earlier) && earlier.every(isEarlierVault) ? earlier : null;
}

/** A vault bound to a store on this machine, now or before, and what is wrong with it. */
export interface BoundVault {
  readonly vault: string;
  /** Set when the folder bound under that path is not there now. */
  readonly gone: string | null;
  /** Whether any folder is at that path, the bound one or another. */
  readonly there: boolean;
}

/** Whether two known ids differ; one not recorded or not to be had says nothing. */
const differs = (one: string | null | undefined, other: string | null): boolean =>
  typeof one === "string" && other !== null && one !== other;

/**
 * Every vault this machine bound to the store at `root`: the bound one and
 * those bound before it. For a caller that must not miss one, so a file
 * that cannot be read, or an entry in it that is no binding, is a
 * {@link VaultBindingsUnreadableError}.
 */
export function vaultsBoundToStore(
  root: string,
  storeId: string | null,
  dirs?: StateDirs,
): BoundVault[] {
  const path = vaultBindingPath(dirs);
  const { dev: ownDisk } = identityOf(dirname(path));
  const found = new Map<string, EarlierVault>();
  for (const entry of readBindingEntries(path)) {
    if (!isBinding(entry)) throw new VaultBindingsUnreadableError(path);
    if (!sameStore(entry, root, storeId)) continue;
    const earlier = earlierOf(entry);
    if (earlier === null) throw new VaultBindingsUnreadableError(path);
    for (const one of [entry, ...earlier]) if (!found.has(one.vault)) found.set(one.vault, one);
  }
  return [...found.values()].map(({ vault, dev, ino }) => {
    const there = existsSync(vault);
    // An unmounted disk leaves an empty folder with another file id.
    const now = there ? identityOf(vault) : null;
    let gone: string | null = null;
    if (!there) {
      gone = "it is a vault bound to this brain store, and it is not there now";
    } else if (now !== null && differs(ino, now.ino)) {
      gone = "another folder is there now than the vault bound to this brain store";
    } else if (now !== null && differs(dev, now.dev) && now.dev !== ownDisk) {
      // A restart can change the number of a disk. On the disk that holds the
      // binding file the file id is proof all the same. Any other disk may
      // have been put in the place of the bound one, with the same file id in
      // the same place, and the caller deletes what the vaults do not name.
      gone =
        "its disk has another number than when the vault was bound to this brain store; " +
        "if it is the same vault, bind it again, and the vault in use after it";
    }
    return { vault, gone, there };
  });
}

/** Where a damaged binding file, or a copy of it, is kept. */
const setAsidePath = (path: string): string => `${path}.unreadable-${Date.now()}`;

/**
 * Names of the damaged binding files kept beside the binding file. A vault
 * only one of them lists is known to nothing else on this machine.
 */
export function bindingFilesSetAside(path: string = vaultBindingPath()): string[] {
  try {
    return readdirSync(dirname(path)).filter((name) =>
      name.startsWith(`${basename(path)}.unreadable-`),
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/**
 * The bindings an explicit bind keeps: the file's, or none once a damaged
 * file is moved aside (`<file>.unreadable-<time>`), so the bind repairs
 * the file and the damaged one is kept for a look. A file with a damaged
 * entry the bind drops is copied aside for the same reason. A file that
 * cannot be read at all is not moved (it may be whole, behind a short
 * lock): the refusal is rethrown.
 */
function bindingsToKeep(path: string, drops: (binding: VaultBinding) => boolean): VaultBinding[] {
  let entries: unknown[];
  try {
    entries = readBindingEntries(path);
  } catch (err) {
    if (!(err instanceof VaultBindingsUnreadableError) || err.failure === "io") throw err;
    renameSync(path, setAsidePath(path));
    return [];
  }
  const damaged = (entry: unknown): boolean =>
    !isBinding(entry) || (drops(entry) && earlierOf(entry) === null);
  if (entries.some(damaged)) copyFileSync(path, setAsidePath(path));
  return entries.filter(isBinding);
}

/**
 * Whether two store roots name the same store: the same store id when
 * both stores can be inspected, else the same real path (case folded on
 * Windows). A store recreated at the same root has a new id, so the
 * binding of the old one no longer applies.
 */
function sameStore(binding: VaultBinding, root: string, storeId: string | null): boolean {
  if (storeId !== null) return binding.store_id === storeId;
  return samePath(realPathOf(binding.root), realPathOf(root));
}

function storeIdAt(root: string, dirs?: StateDirs): string | null {
  try {
    return inspectStore(root, dirs)?.storeId ?? null;
  } catch {
    return null;
  }
}

/**
 * The store a binding is for: an explicit one, or the configured store. A
 * store handle (`StoreHandle`, as the migration holds it) also names the
 * device that binds.
 */
export interface VaultBindingStore {
  readonly root: string;
  readonly storeId: string;
  readonly device?: string;
  readonly deviceStateDir?: string;
}

/**
 * Bind `vault` to the store on this machine, replacing any earlier binding
 * of that store root. The store is `store` when given, else the configured
 * one. Returns `null`, binding nothing, when there is no store or this
 * machine has no device id: the binding is device-local state, and a
 * machine without a device id keeps none (it cannot write store records
 * either). The stand-in folder for no vault is not bound either.
 *
 * The store migration's integration point: once it has switched this
 * machine it calls `bindVaultToStore(vault, { store })` with its own
 * store handle, so the vault it migrated is the bound one.
 */
export function bindVaultToStore(
  vault: string,
  options: VaultBindingOptions & { readonly store?: VaultBindingStore } = {},
): VaultBinding | null {
  if (isStandIn(vault)) return null;
  const device = options.store?.device ?? readDeviceId(options.configPath ?? null);
  if (device === null || device === "") return null;
  let store: VaultBindingStore | null = options.store ?? null;
  if (store === null) {
    const root = resolveConfiguredStoreRoot(options.configPath, undefined, options.dirs).root;
    const found = inspectStore(root, options.dirs);
    if (found === null) return null;
    store = { root, storeId: found.storeId };
  }
  const identity = identityOf(vault);
  const bound = {
    root: store.root,
    store_id: store.storeId,
    device,
    vault: identity.path,
    dev: identity.dev,
    ino: identity.ino,
    bound_at: new Date().toISOString(),
  };
  let binding: VaultBinding = bound;
  const path = vaultBindingPath(options.dirs ?? stateDirsOf(store));
  mkdirSync(dirname(path), { recursive: true });
  withLocalLock(path, () => {
    const replaced = (b: VaultBinding): boolean => sameStore(b, store.root, store.storeId);
    const known = bindingsToKeep(path, replaced);
    const kept = known.filter((b) => !replaced(b));
    const earlier = new Map<string, EarlierVault>();
    for (const old of known) {
      if (kept.includes(old)) continue;
      for (const one of [old, ...(Array.isArray(old.earlier) ? old.earlier : [])]) {
        if (!isEarlierVault(one) || samePath(one.vault, identity.path)) continue;
        // The same folder under a new path was moved, not replaced. A file
        // id alone does not say so: another volume may use the same one.
        const same = one.ino !== null && one.ino === identity.ino && one.dev === identity.dev;
        if (same && !existsSync(one.vault)) continue;
        earlier.set(one.vault, { vault: one.vault, dev: one.dev, ino: one.ino });
      }
    }
    if (earlier.size > 0) binding = { ...bound, earlier: [...earlier.values()] };
    const bindings = [...kept, binding];
    atomicWriteFileSync(path, `${JSON.stringify({ bindings }, null, 2)}\n`);
  });
  return binding;
}

/**
 * Drop the binding of the store root `root` on this machine: a rollback
 * took the vault back to the legacy layout, where its identity marker
 * guards it again. A root never bound is a no-op. A file that cannot be
 * read is left as it is: it keeps refusing note writes until an explicit
 * bind repairs it, and the other stores' bindings it may hold are not
 * dropped with it.
 */
export function unbindVaultFromStore(root: string, dirs?: StateDirs): void {
  const path = vaultBindingPath(dirs);
  if (!existsSync(path)) return;
  const storeId = storeIdAt(root, dirs);
  withLocalLock(path, () => {
    let known: VaultBinding[];
    try {
      known = readVaultBindings(path);
    } catch (err) {
      if (err instanceof VaultBindingsUnreadableError) return;
      throw err;
    }
    const bindings = known.filter((b) => !sameStore(b, root, storeId));
    if (bindings.length === known.length) return;
    atomicWriteFileSync(path, `${JSON.stringify({ bindings }, null, 2)}\n`);
  });
}

/** Whether `binding` names `vault`, by the rule {@link vaultBindingStatus} matches a vault by. */
export function bindingNamesVault(binding: VaultBinding, vault: string): boolean {
  return isBoundFolder(binding, identityOf(vault));
}

/**
 * Write the device number of `now` into `binding` on file, and nothing else.
 * Only while the entry still names the same store, path and file id. Waits
 * for the lock for `budgetMs` (default: as every store lock), then throws.
 */
function writeDeviceNumber(
  path: string,
  binding: VaultBinding,
  now: DirIdentity,
  budgetMs?: number,
): void {
  withLocalLock(
    path,
    () => {
      let changed = false;
      const bindings = readBindingEntries(path).map((entry) => {
        const isIt =
          isBinding(entry) &&
          entry.store_id === binding.store_id &&
          entry.vault === binding.vault &&
          entry.ino === now.ino &&
          entry.dev !== now.dev;
        changed ||= isIt;
        return isIt ? { ...entry, dev: now.dev } : entry;
      });
      if (changed) atomicWriteFileSync(path, `${JSON.stringify({ bindings }, null, 2)}\n`);
    },
    budgetMs,
  );
}

/**
 * Keep the device number `vault` has now in the `binding` it matched, on any
 * disk: the operator named the vault, which is the proof {@link
 * keepDeviceNumber} lacks. The vaults bound before it stay listed, which a
 * new binding could take for this one at its new number.
 */
export function confirmDeviceNumber(vault: string, binding: VaultBinding, dirs?: StateDirs): void {
  const now = identityOf(vault);
  if (now.dev === null || now.dev === binding.dev) return;
  writeDeviceNumber(vaultBindingPath(dirs), binding, now);
}

/**
 * Keep the device number the bound vault has now, once a restart changed it,
 * so that a vault moved later is still known by it. Asked by a store write
 * about to land, for the binding its vault matched, and never by a read. Only
 * for a vault on the disk that holds the binding file, where the file id
 * proves the folder ({@link vaultsBoundToStore}). Nothing waits for it and
 * nothing fails with it: a list that is held or takes no write keeps the old
 * number, and the next write asks again.
 */
export function keepDeviceNumber(
  vault: string,
  binding: VaultBinding,
  options: VaultBindingOptions = {},
): void {
  const now = identityOf(vault);
  if (binding.ino === null || now.dev === null || now.dev === binding.dev) return;
  const path = vaultBindingPath(options.dirs);
  if (!samePath(binding.vault, now.path) || identityOf(dirname(path)).dev !== now.dev) return;
  try {
    writeDeviceNumber(path, binding, now, 0);
  } catch {
    // The old number stays: the vault is known by its path all the same.
  }
}

/**
 * Whether `vault` is the vault bound to the configured store on this machine.
 * No vault, as its stand-in folder says it, is bound to none.
 */
export function vaultBindingStatus(
  vault: string,
  options: VaultBindingOptions = {},
): VaultBindingStatus {
  if (isStandIn(vault)) return { state: "unbound" };
  let root: string;
  try {
    root = resolveConfiguredStoreRoot(options.configPath, undefined, options.dirs).root;
  } catch {
    return { state: "unbound" };
  }
  const storeId = storeIdAt(root, options.dirs);
  let bindings: VaultBinding[];
  try {
    bindings = readVaultBindings(vaultBindingPath(options.dirs));
  } catch (err) {
    if (err instanceof VaultBindingsUnreadableError) return { state: "unreadable", path: err.path };
    throw err;
  }
  const binding = bindings.find((b) => sameStore(b, root, storeId));
  if (binding === undefined) return { state: "unbound" };
  const current = identityOf(vault);
  if (isBoundFolder(binding, current)) return { state: "match", binding };
  const atBoundPath = samePath(binding.vault, current.path);
  return {
    state: "mismatch",
    binding,
    detail: atBoundPath
      ? `the vault directory at ${current.path} was replaced since it was bound to the brain store`
      : `the vault ${current.path} is not the vault ${binding.vault} bound to the brain store`,
    reason: atBoundPath
      ? "the vault directory was replaced since it was bound to the brain store"
      : OTHER_VAULT_REASON,
  };
}

/** Refuse a note write to a vault that is not the one bound to the store. */
export function assertVaultBindingForWrite(vault: string, options: VaultBindingOptions = {}): void {
  const status = vaultBindingStatus(vault, options);
  if (status.state === "unreadable") throw new VaultBindingsUnreadableError(status.path);
  if (status.state === "mismatch") {
    throw new VaultBindingMismatchError(vault, status.detail, status.reason);
  }
}
