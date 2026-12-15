/**
 * Inspection and the read-only open (design Decisions 2 and 3).
 *
 * Both check the location lexically before any disk access, read the
 * identity of every partition, refuse a store whose partitions name
 * different ids or that lost a partition this machine held (by the markers
 * under the explicit stores state directory), refuse a reserved vault
 * folder that is a link, and follow one relocation and never a second.
 * Neither creates, refreshes, records or binds anything: the read-only
 * open needs no device, and its handle never writes.
 *
 * A handle keeps its state in a private field. A copied descriptor, a
 * forged brand or a mutated `partitions` set confers no authority: every
 * operation authenticates the live instance and checks membership against
 * the handle's private copy of the held partitions.
 */

import {
  RelocatedStoreUnavailableError,
  HeldPartitionLostError,
  NoStoreError,
  StoreClosedError,
  StoreOpenError,
} from "./errors.ts";
import { refreshFormatDoc } from "./format.ts";
import { heldPartitions, lostHeldPartitions, recordHeldPartitions } from "./identity.ts";
import { isUsableLocalDeviceId } from "./ids.ts";
import { deviceStateDirOf, partitionDir, type StorePartition } from "./layout.ts";
import { assertPaths } from "./location.ts";
import { followRelocation, relocationOf } from "./relocation.ts";
import { flushState, resourceState, type ResourceState } from "./resources.ts";
import type {
  PrefixTrustMode,
  ReadOnlyStoreContext,
  ReadOnlyStoreHandle,
  StoreContext,
  StoreHandle,
  StoreInspection,
  StoreLocation,
  StoreLockServices,
  StoreReadServices,
  StoreResources,
  WriteAdmission,
} from "./types.ts";

/** The root a redirect left and the store it expects to find where it goes. */
interface Redirect {
  readonly from: string;
  readonly storeId: string;
}

function checkedHeld(storesStateDir: string, root: string): ReturnType<typeof heldPartitions> {
  const found = heldPartitions(root);
  const lost = lostHeldPartitions(storesStateDir, root, found.held);
  if (lost.length > 0) throw new HeldPartitionLostError(root, lost);
  return found;
}

/** At the end of a redirect the store found must be the one the old root's marker moved there. */
function expectRedirected(root: string, found: string | null, redirect: Redirect | null): void {
  if (redirect === null || found === redirect.storeId) return;
  throw new RelocatedStoreUnavailableError(redirect.from, {
    kind: "unavailable",
    to: root,
    found: found === null ? "no brain store" : `another brain store (${found})`,
  });
}

/** The root the store moved to, or null when it did not; refuses a second hop. */
function movedTo(root: string, storeId: string, redirect: Redirect | null): string | null {
  if (redirect === null) {
    const followed = followRelocation(root, storeId);
    if (followed.kind === "refused") {
      throw new RelocatedStoreUnavailableError(followed.root, followed.state);
    }
    return followed.kind === "moved" && followed.to !== root ? followed.to : null;
  }
  const state = relocationOf(root, storeId);
  if (state.kind === "unavailable" || state.kind === "unreadable") {
    throw new RelocatedStoreUnavailableError(root, state);
  }
  if (state.kind !== "moved" || state.to === root) return null;
  throw new RelocatedStoreUnavailableError(redirect.from, {
    kind: "unavailable",
    to: root,
    found: `a copy of the store whose own relocation marker points on to ${state.to}`,
  });
}

/** The store at `root` as the identity files show it, one move followed; `null` when none. */
export function inspectAt(
  storesStateDir: string,
  root: string,
  redirect: Redirect | null,
): StoreInspection | null {
  const { held, storeId } = checkedHeld(storesStateDir, root);
  expectRedirected(root, storeId, redirect);
  if (storeId === null) return null;
  const moved = movedTo(root, storeId, redirect);
  if (moved !== null) return inspectAt(storesStateDir, moved, { from: root, storeId });
  return { root, storeId, partitions: held };
}

/** Check a location lexically, before any callback, disk access or resolution. */
export function assertLocation(location: StoreLocation): void {
  if (typeof location !== "object" || location === null) {
    throw new TypeError("a store location needs root and storesStateDir");
  }
  assertPaths([
    { name: "root", value: location.root },
    { name: "storesStateDir", value: location.storesStateDir },
  ]);
}

/**
 * The store at `location.root`, or `null` when no partition holds an
 * identity file. Creates, refreshes, binds and records nothing.
 */
export function inspectStore(location: StoreLocation): StoreInspection | null {
  assertLocation(location);
  const found = inspectAt(location.storesStateDir, location.root, null);
  return found === null
    ? null
    : { root: found.root, storeId: found.storeId, partitions: new Set(found.partitions) };
}

/** What a live handle holds. */
export interface HandleState {
  readonly mode: "read-only" | "read-write";
  /** The root the store was found at, after one followed relocation. */
  readonly root: string;
  /** The root handed to the open, before any relocation was followed. */
  readonly openedRoot: string;
  readonly storeId: string;
  readonly storesStateDir: string;
  readonly held: ReadonlySet<StorePartition>;
  readonly deviceStateDir: string;
  readonly resources: StoreResources;
  readonly prefixTrust: PrefixTrustMode;
  readonly now: () => number;
  readonly recordSeen: boolean;
  readonly onGcHint: (() => void) | undefined;
  readonly device?: string;
  readonly lock?: StoreLockServices;
  readonly admission?: WriteAdmission;
  readonly nextRecordId?: (physicalMs: number) => string;
  readonly onShardAppended?: (rel: string) => void;
}

class Handle {
  readonly root: string;
  readonly storeId: string;
  readonly partitions: ReadonlySet<StorePartition>;
  readonly mode: "read-only" | "read-write";
  readonly deviceStateDir: string;
  readonly device?: string;
  #state: HandleState | null;

  constructor(state: HandleState) {
    this.root = state.root;
    this.storeId = state.storeId;
    this.partitions = new Set(state.held);
    this.mode = state.mode;
    this.deviceStateDir = state.deviceStateDir;
    if (state.device !== undefined) this.device = state.device;
    this.#state = state;
  }

  close(): void {
    const state = this.#state;
    if (state !== null && state.mode === "read-write" && state.prefixTrust === "persistent") {
      try {
        flushState(resourceState(state.resources));
      } catch {
        // The resource object is already closed: nothing of it can flush.
      }
    }
    this.#state = null;
  }

  static stateOf(value: unknown): HandleState {
    if (typeof value !== "object" || value === null || !(#state in value)) {
      throw new TypeError("not a store handle opened by the store engine");
    }
    const state = (value as Handle).#state;
    if (state === null) throw new StoreClosedError("store handle");
    return state;
  }
}

/**
 * The live state of `handle` and of the resources it reads with: the
 * handle first, then its resource object, both before any other work.
 */
export function liveHandle(handle: unknown): { handle: HandleState; resources: ResourceState } {
  const state = Handle.stateOf(handle);
  return { handle: state, resources: resourceState(state.resources) };
}

const TRUST_MODES: ReadonlyArray<PrefixTrustMode> = ["off", "once", "persistent"];

function assertReadServices(context: StoreReadServices): void {
  if (typeof context.now !== "function") throw new TypeError("now must be a function");
  if (!TRUST_MODES.includes(context.prefixTrust)) {
    throw new TypeError(`prefixTrust must be one of ${TRUST_MODES.join(", ")}`);
  }
  if (context.onGcHint !== undefined && typeof context.onGcHint !== "function") {
    throw new TypeError("onGcHint must be a function");
  }
}

/**
 * Open the existing store at `context.root` for reading, without a device:
 * throws `NoStoreError` when no partition holds an identity file. Nothing
 * on disk changes, now or when the handle reads or closes.
 */
export function openStoreReadOnly(context: ReadOnlyStoreContext): ReadOnlyStoreHandle {
  assertLocation(context);
  const loose = context as { readonly device?: unknown; readonly recordSeen?: unknown };
  if (loose.device !== undefined) throw new TypeError("a read-only open takes no device");
  if (loose.recordSeen !== undefined && loose.recordSeen !== false) {
    throw new TypeError("a read-only handle never records seen shards");
  }
  assertReadServices(context);
  resourceState(context.resources);
  const found = inspectAt(context.storesStateDir, context.root, null);
  if (found === null) throw new NoStoreError(context.root);
  const handle = new Handle({
    mode: "read-only",
    root: found.root,
    openedRoot: context.root,
    storeId: found.storeId,
    storesStateDir: context.storesStateDir,
    held: found.partitions,
    deviceStateDir: deviceStateDirOf(context.storesStateDir, found.storeId),
    resources: context.resources,
    prefixTrust: context.prefixTrust,
    now: context.now,
    recordSeen: false,
    onGcHint: context.onGcHint,
  });
  return handle as unknown as ReadOnlyStoreHandle;
}

/** The device refusal of a writable open, in the words the legacy open used. */
const DEVICE_MESSAGE =
  "; set device_id in the machine config or O2B_DEVICE_ID to lowercase letters, digits and hyphens";

/** Check the writable services of `context` before any disk access beyond the location. */
function assertWriteServices(context: StoreContext): void {
  assertReadServices(context);
  if (context.recordSeen !== undefined && typeof context.recordSeen !== "boolean") {
    throw new TypeError("recordSeen must be a boolean");
  }
  if (typeof context.withLock !== "function") throw new TypeError("withLock must be a function");
  if (typeof context.processLockHeld !== "function") {
    throw new TypeError("processLockHeld must be a function");
  }
  if (typeof context.awaitProcessLock !== "function") {
    throw new TypeError("awaitProcessLock must be a function");
  }
  if (!Number.isSafeInteger(context.processId) || context.processId < 0) {
    throw new TypeError("processId must be a nonnegative integer");
  }
  if (typeof context.assertWriteAllowed !== "function") {
    throw new TypeError("assertWriteAllowed must be a function");
  }
  if (typeof context.nextRecordId !== "function") {
    throw new TypeError("nextRecordId must be a function");
  }
  if (context.onShardAppended !== undefined && typeof context.onShardAppended !== "function") {
    throw new TypeError("onShardAppended must be a function");
  }
}

/**
 * Open the existing store at `context.root` for writing as
 * `context.device`: throws `NoStoreError` when no partition holds an
 * identity file and `StoreOpenError` when the device is not usable here,
 * before anything is refreshed. On success the held partitions are
 * recorded and the format document of the root and every held partition
 * is refreshed (never downgraded).
 */
export function openStore(context: StoreContext): StoreHandle {
  assertLocation(context);
  if (
    typeof context.device !== "string" ||
    !isUsableLocalDeviceId(context.device, process.platform)
  ) {
    throw new StoreOpenError(
      `the brain store needs a device id, got "${String(context.device)}"${DEVICE_MESSAGE}`,
    );
  }
  assertWriteServices(context);
  resourceState(context.resources);
  const found = inspectAt(context.storesStateDir, context.root, null);
  if (found === null) throw new NoStoreError(context.root);
  recordHeldPartitions(context.storesStateDir, found.root, found.partitions);
  refreshFormatDoc(found.root);
  for (const partition of found.partitions) {
    refreshFormatDoc(partitionDir(found.root, partition));
  }
  const handle = new Handle({
    mode: "read-write",
    root: found.root,
    openedRoot: context.root,
    storeId: found.storeId,
    storesStateDir: context.storesStateDir,
    held: found.partitions,
    deviceStateDir: deviceStateDirOf(context.storesStateDir, found.storeId),
    resources: context.resources,
    prefixTrust: context.prefixTrust,
    now: context.now,
    recordSeen: context.recordSeen ?? true,
    onGcHint: context.onGcHint,
    device: context.device,
    lock: {
      withLock: context.withLock,
      processLockHeld: context.processLockHeld,
      awaitProcessLock: context.awaitProcessLock,
      processId: context.processId,
    },
    admission: { assertWriteAllowed: context.assertWriteAllowed },
    nextRecordId: context.nextRecordId,
    ...(context.onShardAppended !== undefined ? { onShardAppended: context.onShardAppended } : {}),
  });
  return handle as unknown as StoreHandle;
}
