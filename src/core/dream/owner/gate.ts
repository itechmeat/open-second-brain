/**
 * The dream owner gate (design D2, spec `dream-ownership` "Only the
 * owner's device runs a live pass"): one check every live dream path
 * runs before it asks a model or writes a record or a file.
 *
 *  - No owner record, a brain whose records still live in the legacy
 *    tree, no store or no device id here: `unbound`, and the caller
 *    behaves as before this capability (design D6).
 *  - A live call on a device that does not hold the `shared` partition,
 *    or whose settings there cannot be read: the owner is unknown, and the
 *    call is refused with {@link DreamNotOwnerError}.
 *  - A preview (a dry run): answered without reading or writing anything.
 *  - A live call on the owner's device: passes, after the owner's device
 *    has released a pending request (then it refuses: the role moved) and
 *    after its own fresh claim has waited one look.
 *  - A live call on any other device: refused with
 *    {@link DreamNotOwnerError} (`dream_not_owner`).
 *
 * The gate is the device: any agent on the owner's device may run the
 * pass, and the pass record names both.
 */

import {
  assertNoMigrationInProgress,
  GATE_RETRY,
  MigrationInProgressError,
  NOTHING_WRITTEN,
  readMigrationGate,
  StoppedAfterWriteError,
} from "../../migration-gate.ts";
import { readClock, savedClockReads } from "../../store/clock-store.ts";
import { assertStoreContentWrite } from "../../store/content-write-gates.ts";
import { FREEZE_NEXT_COMMAND, VaultFrozenError } from "../../store/freeze-gate.ts";
import { isStoreOnly } from "../../store/store-only.ts";
import { purgeLostBoardHtml } from "../../store/partition-leave.ts";
import { inspectStore, openStore, type StoreHandle } from "../../store/store-open.ts";
import { StoreOpenError } from "../../store-engine/index.ts";
import { resolveConfiguredStoreRoot } from "../../store/store-paths.ts";
import {
  DREAM_NOT_OWNER_CODE,
  requireOperationFacts,
  requirePolicyOperations,
} from "../../paths/index.ts";
import type { DreamPlace } from "../place.ts";
import { DREAM_OWNER_HERE_COMMAND } from "./constants.ts";
import type { DreamOwner, DreamOwnerState } from "./fold.ts";
import {
  claimSeen,
  claimSettled,
  DreamOwnerPartitionUnavailableError,
  DreamOwnerSettingsUnreadableError,
  readDreamOwner,
  releaseIfRequested,
  withDreamPassLock,
} from "./owner.ts";

/** The members of {@link DreamPlace} that are functions. */
const PLACE_OPERATIONS: ReadonlyArray<Exclude<keyof DreamPlace, "configPath" | "viewTarget">> = [
  "dirs",
  "config",
  "vault",
  "machineVault",
  "readDeviceId",
  "resolveDeviceId",
  "agentName",
  "retireSiblings",
  "resolveSecret",
  "writeWarning",
  "at",
];

/** `place`, or a refusal naming the member the caller left out, before any read or write. */
export function requireDreamPlace(place: DreamPlace | undefined, consumer: string): DreamPlace {
  requirePolicyOperations(place, PLACE_OPERATIONS, consumer);
  requireOperationFacts(place, ["configPath", "viewTarget"], consumer);
  return place!;
}

/** Why a live pass was refused. */
export type DreamNotOwnerReason =
  | "elsewhere"
  | "released"
  | "unsettled"
  | "unreadable"
  | "partition-unavailable"
  | "ownership-changed";

/** A live dream pass refused on a device that does not hold the role. */
export class DreamNotOwnerError extends Error {
  readonly code = DREAM_NOT_OWNER_CODE;
  readonly reason: DreamNotOwnerReason;
  readonly owner: { readonly device: string; readonly agent: string } | null;
  readonly device: string;

  constructor(
    reason: DreamNotOwnerReason,
    owner: DreamOwner | null,
    device: string,
    mine: boolean,
    state?: string,
  ) {
    super(notOwnerMessage(reason, owner, device, mine, state));
    this.name = "DreamNotOwnerError";
    this.reason = reason;
    this.owner = owner === null ? null : { device: owner.device, agent: owner.agent };
    this.device = device;
  }
}

/**
 * A staged bundle whose pass is done and whose archiving a freeze or a
 * migration stopped ({@link StoppedAfterWriteError}: the message is kept).
 */
export class DreamBundleNotArchivedError extends StoppedAfterWriteError {
  override readonly name = "DreamBundleNotArchivedError";
}

function notOwnerMessage(
  reason: DreamNotOwnerReason,
  owner: DreamOwner | null,
  device: string,
  mine: boolean,
  state?: string,
): string {
  if (reason === "partition-unavailable") {
    return (
      `dream: this device (${device}) refused the live pass because it does not hold the ` +
      "shared partition the dream owner is read from, so the owner is unknown here; " +
      "previews still run"
    );
  }
  if (reason === "unreadable") {
    return (
      `dream: this device (${device}) refused the live pass because the settings state the ` +
      `dream owner is read from is unreadable (${state}); previews still run`
    );
  }
  if (reason === "ownership-changed") {
    const now =
      owner === null
        ? "no device holds it now"
        : `the dream owner is now ${owner.device} (agent ${owner.agent})`;
    return (
      `dream: this device (${device}) refused the live pass because the dream owner role ` +
      `moved while the pass lock was being taken; ${now}`
    );
  }
  if (reason === "unsettled") {
    return (
      `dream: this device (${device}) took the dream owner role by its own claim, which waits ` +
      "one catch-up so a rival claim still in transit can arrive; run the pass again"
    );
  }
  const where =
    owner === null
      ? "no device holds the dream owner role"
      : `the dream owner is ${owner.device} (agent ${owner.agent})`;
  const lead =
    reason === "released"
      ? `dream: this device (${device}) has just handed the dream owner role over; ${where}`
      : `dream: this device (${device}) is not the dream owner; ${where}`;
  const next = mine
    ? "your request for the role is pending until that device releases it"
    : `run live passes there, or move the role here with \`${DREAM_OWNER_HERE_COMMAND}\``;
  return `${lead}; ${next}`;
}

/** Where this machine's brain records live, for the role. */
export type DreamOwnerStore =
  | { readonly store: StoreHandle }
  | { readonly store: null; readonly reason: "legacy-tree" | "no-store" | "no-device" };

/**
 * The store that holds the role for `vault` on this machine, or why there
 * is none: a vault whose brain is still in the legacy tree has no shared
 * partition to hold it (design D6).
 */
export function openDreamOwnerStore(vault: string | null, place: DreamPlace): DreamOwnerStore {
  const { configPath, viewTarget } = requireDreamPlace(place, "openDreamOwnerStore");
  if (vault !== null && !isStoreOnly({ vault, configPath }))
    return { store: null, reason: "legacy-tree" };
  const { root } = resolveConfiguredStoreRoot(configPath);
  // The board's page goes first when the private partition is lost (task-board, D20.7).
  purgeLostBoardHtml(root, vault, viewTarget);
  if (inspectStore(root) === null) return { store: null, reason: "no-store" };
  const device = place.readDeviceId();
  if (device === null) return { store: null, reason: "no-device" };
  try {
    return { store: openStore({ root, device }) };
  } catch (err) {
    if (err instanceof StoreOpenError) return { store: null, reason: "no-store" };
    throw err;
  }
}

export interface DreamOwnerGateOptions {
  /** A live pass (writes); `false` for a preview. */
  readonly live: boolean;
  readonly place: DreamPlace;
  readonly now?: () => number;
}

export type DreamOwnerGate =
  | { readonly status: "preview" }
  | { readonly status: "unbound"; readonly store: StoreHandle | null }
  | {
      readonly status: "owner";
      readonly owner: DreamOwner;
      readonly device: string;
      /** The store the role lives in: the pass lock is taken there. */
      readonly store: StoreHandle;
    };

/**
 * Look at the role (the owner's device hands a pending request over) and
 * report what this device is. The look is the "catch-up" of the claim
 * settle rule: the gate, the status command and the background
 * maintenance run it. On a stopped brain, and while a damaged saved clock
 * refuses every write of this device, it only reads: no role is handed
 * over, and a claim's one catch-up is not spent.
 */
export function lookAtDreamOwner(
  store: StoreHandle,
  options: {
    /** The vault whose freeze and migration stop the look, or null for the store alone. */
    readonly vault: string | null;
    readonly place: DreamPlace;
    readonly now?: () => number;
  },
): { readonly state: DreamOwnerState; readonly released: string | null; settled: boolean } {
  const writer = {
    writer: requireDreamPlace(options.place, "lookAtDreamOwner").agentName(),
    ...nowOf(options),
  };
  const state = readDreamOwner(store, options.now);
  if (dreamStopped(options.vault) || !savedClockReads(store.deviceStateDir, store.device)) {
    return { state, released: null, settled: claimSeen(store, state) };
  }
  const released = releaseIfRequested(store, state, writer);
  // Read again only when a request was pending: without one nothing was
  // written and no lock was waited for.
  const current = state.pending === null ? state : readDreamOwner(store, options.now);
  const settled = current.owner?.device === store.device ? claimSettled(store, current) : true;
  return { state: current, released, settled };
}

function nowOf(options: { readonly now?: () => number }): { now?: () => number } {
  return options.now !== undefined ? { now: options.now } : {};
}

/**
 * The look the background maintenance takes at session start and at MCP
 * server start (design D3, `src/core/maintenance/ensure-current.ts`): on
 * the owner's device it hands a pending request over (never during a pass:
 * the release waits for the pass lock) and notes its own fresh claim.
 * Returns the device the role went to, or `null`. Writes nothing on any
 * other device.
 */
export function maintainDreamOwner(vault: string | null, place: DreamPlace): string | null {
  const opened = openDreamOwnerStore(vault, place);
  if (opened.store === null) return null;
  const store = opened.store;
  // Without the shared partition this device cannot be the owner it knows
  // of, and has nothing to hand over: the live gate refuses there instead.
  if (!store.partitions.has("shared")) return null;
  if (readDreamOwner(store).owner?.device !== store.device) return null;
  return lookAtDreamOwner(store, { vault, place }).released;
}

/** The refusal a live pass gets when the owner could not be read here, or `err` as it is. */
function unknownOwner(err: unknown, device: string): unknown {
  if (err instanceof DreamOwnerPartitionUnavailableError) {
    return new DreamNotOwnerError("partition-unavailable", null, device, false);
  }
  if (err instanceof DreamOwnerSettingsUnreadableError) {
    return new DreamNotOwnerError("unreadable", null, device, false, err.state);
  }
  return err;
}

/**
 * The first check of everything a live pass writes: a frozen vault, and a
 * store migration, its rollback or the removal of its legacy tree holding
 * this machine's gate, refuse (`VaultFrozenError`,
 * `MigrationInProgressError`). It stands where every dream write comes
 * through: the owner gate, the start of what runs under the pass lock
 * ({@link underDreamPassLock}), every change of the work queue and every
 * replay record.
 *
 * With no vault the pass writes the store alone, which a migration of any
 * vault of this machine fills or empties, so any held gate refuses it.
 */
export function assertDreamMayWrite(vault: string | null): void {
  const gated = vault ?? readMigrationGate()?.vault ?? null;
  if (gated !== null) {
    try {
      assertNoMigrationInProgress(gated);
    } catch (err) {
      throw withWords(err, BEFORE_FIRST_WRITE);
    }
  }
  assertStoreContentWrite(vault);
}

/** Whether `err` is the refusal of a stopped brain ({@link assertDreamMayWrite}). */
export function isDreamStop(err: unknown): boolean {
  return err instanceof MigrationInProgressError || err instanceof VaultFrozenError;
}

/** Whether {@link assertDreamMayWrite} would refuse now. */
export function dreamStopped(vault: string | null): boolean {
  return dreamStopReason(vault) !== null;
}

/**
 * Why {@link assertDreamMayWrite} would refuse now, or `null`. In words of
 * its own: the owner status is served at every reach and names no host path,
 * which both refusals do.
 */
export function dreamStopReason(vault: string | null): string | null {
  try {
    assertDreamMayWrite(vault);
    return null;
  } catch (err) {
    if (err instanceof VaultFrozenError) {
      return err.next_command === FREEZE_NEXT_COMMAND
        ? `the brain is frozen here, and \`${err.next_command}\` lifts that`
        : "the freeze marker cannot be examined, so the brain counts as frozen here; " +
            `\`${err.next_command}\` names the place to make readable`;
    }
    if (err instanceof MigrationInProgressError) {
      if (err.retry === GATE_RETRY.recover) return stuckGateReason(err);
      return (
        "a store migration, its rollback or the removal of its legacy tree holds this machine; " +
        "the first look after it ends releases the role"
      );
    }
    throw err;
  }
}

/** {@link dreamStopReason} for a migration gate that does not open by itself. */
function stuckGateReason(err: MigrationInProgressError): string {
  if (err.next_command === null) {
    return (
      "this machine's migration gate cannot be read, so a store migration may hold it; fix the " +
      "permissions of its file, or remove the file if no migration is running"
    );
  }
  if (err.fault !== null) {
    return (
      "this machine's migration gate is damaged, so a store migration may hold it; if no " +
      `migration is running, \`${err.next_command}\` opens it`
    );
  }
  return (
    "a store migration, its rollback or the removal of its legacy tree stopped without finishing " +
    `and still holds this machine; \`${err.next_command}\` continues it, and the first look ` +
    "after it ends releases the role"
  );
}

/** True of the refused pass alone: a command may have filled the queue before it. */
const BEFORE_FIRST_WRITE = `${NOTHING_WRITTEN} by this dream operation`;

/** `err`, with what a migration's refusal says was written put as `words`. */
function withWords(err: unknown, words: string): unknown {
  if (err instanceof MigrationInProgressError) {
    err.message = err.message
      .replace(BEFORE_FIRST_WRITE, NOTHING_WRITTEN)
      .replace(NOTHING_WRITTEN, words);
  }
  return err;
}

/**
 * Run `fn`, the writing part of a live pass or step that `gate` let through,
 * under the pass lock of this device (none where the brain has no store).
 * What the gate found may have changed while the lock was waited for: a
 * freeze or a migration that began since, or a release that moved the role,
 * refuses here, before the first write. `fn` gets the owner as of now.
 */
export function underDreamPassLock<T>(
  vault: string | null,
  gate: Exclude<DreamOwnerGate, { status: "preview" }>,
  fn: (owner: DreamOwner | null) => T,
): T {
  const run = (): T => {
    assertDreamMayWrite(vault);
    let owner: DreamOwner | null = null;
    if (gate.status === "owner") owner = recheckDreamOwner(gate);
    else if (gate.store !== null) recheckUnboundDreamOwner(gate.store);
    try {
      return fn(owner);
    } catch (err) {
      // A migration that began while `fn` ran: earlier writes were made.
      throw withWords(err, "the write was refused, and what dream wrote before it stays");
    }
  };
  return gate.store === null ? run() : withDreamPassLock(gate.store, run);
}

/**
 * The gate. Throws {@link DreamNotOwnerError} for a live call on a device
 * that may not run one; otherwise reports what it found.
 */
export function assertDreamOwner(
  vault: string | null,
  options: DreamOwnerGateOptions,
): DreamOwnerGate {
  if (!options.live) return { status: "preview" };
  requireDreamPlace(options.place, "assertDreamOwner");
  // Before the look below, which may hand the role over or settle a claim.
  assertDreamMayWrite(vault);
  const opened = openDreamOwnerStore(vault, options.place);
  if (opened.store === null) return { status: "unbound", store: null };
  return assertDreamOwnerOn(opened.store, { ...options, vault });
}

/**
 * The live gate on a store already open on this device: the dream work
 * queue (`dream-queue/queue.ts`) gates every write through here.
 */
export function assertDreamOwnerOn(
  store: StoreHandle,
  options: Parameters<typeof lookAtDreamOwner>[1],
): Exclude<DreamOwnerGate, { status: "preview" }> {
  // The look answers over a damaged clock; a live pass is refused by it here,
  // before it asks a model or writes a file.
  readClock(store.deviceStateDir, store.device);
  let look: ReturnType<typeof lookAtDreamOwner>;
  try {
    look = lookAtDreamOwner(store, options);
  } catch (err) {
    throw unknownOwner(err, store.device);
  }
  const owner = look.state.owner;
  if (owner === null) return { status: "unbound", store };
  if (look.released !== null) throw new DreamNotOwnerError("released", owner, store.device, false);
  if (owner.device !== store.device) {
    const mine = look.state.pending?.device === store.device;
    throw new DreamNotOwnerError("elsewhere", owner, store.device, mine);
  }
  if (!look.settled) throw new DreamNotOwnerError("unsettled", owner, store.device, false);
  return { status: "owner", owner, device: store.device, store };
}

/** Recheck a known-unbound store under the pass lock before a live write. */
export function recheckUnboundDreamOwner(store: StoreHandle, now?: () => number): void {
  let state: DreamOwnerState;
  try {
    state = readDreamOwner(store, now);
  } catch (err) {
    throw unknownOwner(err, store.device);
  }
  if (state.owner !== null) {
    throw new DreamNotOwnerError("ownership-changed", state.owner, store.device, false);
  }
}

/**
 * The second look a live pass takes once it holds the pass lock: a release
 * written between the gate and the lock moved the role, so the pass must
 * not run on the stale answer. It also settles a new same-device claim
 * seen between the gate and the lock before deciding whether this pass may
 * run.
 */
export function recheckDreamOwner(
  gate: Extract<DreamOwnerGate, { status: "owner" }>,
  now?: () => number,
): DreamOwner {
  let state: DreamOwnerState;
  try {
    state = readDreamOwner(gate.store, now);
  } catch (err) {
    throw unknownOwner(err, gate.device);
  }
  const owner = state.owner;
  if (owner === null || owner.device !== gate.device) {
    throw new DreamNotOwnerError("ownership-changed", owner, gate.device, false);
  }
  if (
    owner.revision !== gate.owner.revision &&
    state.via === "claim" &&
    !claimSettled(gate.store, state)
  ) {
    throw new DreamNotOwnerError("unsettled", owner, gate.device, false);
  }
  return owner;
}
