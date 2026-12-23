/**
 * The view writer role state and record fold (design D7, spec
 * `human-view` "One view writer"), shared below the view: topic planning
 * and the board's dream step read the role and settle a pending hand-over
 * before the view writer renders. The fold decides which one device
 * renders the human view, computed from records in the `settings` stream
 * of the `shared` partition so every machine agrees.
 *
 * Input records, in fold order (clock, device, id):
 *
 *  - `view-writer-claim` `{ authority: "human", device }`: written by the
 *    first machine that initialises or migrates the store, for itself.
 *    When no writer is known yet, the first claim in fold order takes the
 *    role, so of two machines that claimed at the same time the one with
 *    the lowest (clock, device) wins once both claims have synced. Every
 *    later claim is ignored.
 *  - `view-writer-request` `{ authority: "human", device, force }`: the
 *    user, on `device`, asks for the role. With no writer yet it takes the
 *    role at once. With `force` it takes the role at once even though the
 *    current writer has not released it (the old writer is unreachable).
 *    Otherwise it is pending until the current writer releases it; a newer
 *    request replaces a pending one, and a request by the current writer
 *    cancels it.
 *  - `view-writer-released` `{ request, device, to }`: written by the
 *    current writer itself after it saw the pending request `request`
 *    and finished any render in progress. The role passes to the device
 *    that request named.
 *
 * Only the user moves the role: claims and requests need `human`
 * authority, and a device claims or requests only for itself. A release
 * counts only when the current writer wrote it for the pending request.
 * Anything else is rejected and listed, never applied.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isValidDeviceId } from "../paths/index.ts";
import { appendRecord, type AppendResult } from "../store/appender.ts";
import {
  appendRecord as appendRecordEngine,
  appendRecords as appendRecordsEngine,
  isUlid,
  type StoreHandle as EngineStoreHandle,
} from "../store-engine/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { withLocalLock } from "../store/local-lock.ts";
import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import { observeClock } from "../store/clock-store.ts";
import { parseHlc } from "../store-engine/index.ts";
import { prepareRecords } from "../store-engine/index.ts";
import { recordAuthority, type RejectedRecord } from "../store/fold.ts";
import { forEachPartitionRecord } from "../store/state-digest.ts";
import { partitionDir } from "../store-engine/index.ts";
import {
  VIEW_CLAIM_SEEN_FILE,
  VIEW_RENDER_LOCK,
  VIEW_STATE_DIR,
  VIEW_WRITER_CLAIM_KIND,
  VIEW_WRITER_RELEASED_KIND,
  VIEW_WRITER_REQUEST_KIND,
} from "./constants.ts";

/** How the current writer got the role. */
export type ViewWriterVia = "claim" | "request" | "force" | "release";

export interface ViewWriterState {
  /** The device that renders the view, or `null` when no machine has the role yet. */
  readonly writer: string | null;
  /** The record that gave the current writer its role. */
  readonly since: StoreRecord | null;
  readonly via: ViewWriterVia | null;
  /** A move the current writer has not released yet. */
  readonly pending: StoreRecord | null;
  /** Every claim, valid or not, in fold order (the losers stay in the history). */
  readonly claims: ReadonlyArray<StoreRecord>;
  readonly rejected: ReadonlyArray<RejectedRecord>;
}

export const VIEW_WRITER_KINDS: ReadonlySet<string> = new Set([
  VIEW_WRITER_CLAIM_KIND,
  VIEW_WRITER_REQUEST_KIND,
  VIEW_WRITER_RELEASED_KIND,
]);

function rejection(record: StoreRecord): string | null {
  const device = record.body["device"];
  if (typeof device !== "string" || !isValidDeviceId(device)) return "missing or invalid device";
  if (record.kind === VIEW_WRITER_RELEASED_KIND) {
    if (!isUlid(record.body["request"])) return "missing or invalid request id";
    if (device !== record.device) return "a release names the device that wrote it";
    return null;
  }
  if (recordAuthority(record) !== "human") return "only the user moves the view writer role";
  if (device !== record.device) return "a device claims or requests the role only for itself";
  if (record.kind === VIEW_WRITER_REQUEST_KIND && typeof record.body["force"] !== "boolean") {
    return "force must be true or false";
  }
  return null;
}

/** Fold view writer records (any order, duplicates allowed; other kinds ignored). */
export function foldViewWriter(input: Iterable<StoreRecord>): ViewWriterState {
  const { records } = prepareRecords(input);
  let writer: string | null = null;
  let since: StoreRecord | null = null;
  let via: ViewWriterVia | null = null;
  let pending: StoreRecord | null = null;
  const claims: StoreRecord[] = [];
  const rejected: RejectedRecord[] = [];
  const take = (record: StoreRecord, how: ViewWriterVia, device: string): void => {
    writer = device;
    since = record;
    via = how;
    pending = null;
  };
  for (const record of records) {
    if (!VIEW_WRITER_KINDS.has(record.kind)) continue;
    if (record.kind === VIEW_WRITER_CLAIM_KIND) claims.push(record);
    const reason = rejection(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const device = record.body["device"] as string;
    if (record.kind === VIEW_WRITER_CLAIM_KIND) {
      if (writer === null) take(record, "claim", device);
    } else if (record.kind === VIEW_WRITER_REQUEST_KIND) {
      if (writer === null) take(record, "request", device);
      else if (device === writer) pending = null;
      else if (record.body["force"] === true) take(record, "force", device);
      else pending = record;
    } else {
      const open = pending as StoreRecord | null;
      if (open !== null && record.body["request"] === open.id && record.device === writer) {
        take(record, "release", open.body["device"] as string);
      }
    }
  }
  return { writer, since, via, pending, claims, rejected };
}

/** The device a pending request asks to move the role to. */
export function pendingTarget(state: ViewWriterState): string | null {
  return state.pending === null ? null : (state.pending.body["device"] as string);
}

export interface ViewWriterWriteOptions {
  /** Agent identity written on the record. */
  readonly agent: string;
  /**
   * Wall clock for the read that precedes the write, and for the write
   * itself through a legacy descriptor. An engine handle takes its
   * clock from its open context instead (the door takes no per-append
   * clock), so setting `now` with one is refused before anything is read
   * or written, rather than silently ignored for the write.
   */
  readonly now?: () => number;
}

/** Either handle shape a view-writer call accepts: the legacy descriptor or a live engine handle. */
export type AnyStoreHandle = StoreHandle | EngineStoreHandle;

/** Whether `store` is a live engine handle (it carries a mode and a close). */
function isEngineHandle(store: AnyStoreHandle): store is EngineStoreHandle {
  return typeof (store as { readonly close?: unknown }).close === "function" && "mode" in store;
}

/**
 * Refuse a closed engine handle, or one whose resources closed, with the
 * door's `StoreClosedError` before any read, lock or file of the view
 * writer: an empty append checks the handle and its resources and does
 * nothing else. A legacy descriptor has no such state.
 */
export function assertLive(store: AnyStoreHandle): void {
  if (isEngineHandle(store)) appendRecordsEngine(store, []);
}

/**
 * Refuse a closed engine handle ({@link assertLive}), then a per-call
 * clock with a live engine handle, which writes with the clock of its
 * open context: checked before any read, so a refused call observes no
 * clock and writes nothing.
 */
export function assertClockShape(store: AnyStoreHandle, options: ViewWriterWriteOptions): void {
  assertLive(store);
  if (options.now !== undefined && isEngineHandle(store)) {
    throw new TypeError(
      "now is honoured only through a legacy descriptor; an engine handle writes with the clock of its open context",
    );
  }
}

export function appendSetting(
  store: AnyStoreHandle,
  kind: string,
  body: Record<string, unknown>,
  options: ViewWriterWriteOptions,
): AppendResult {
  assertClockShape(store, options);
  const input = {
    partition: "shared" as const,
    stream: "settings" as const,
    kind,
    agent: options.agent,
    body,
  };
  // A live engine handle takes its clock from its open context; a legacy
  // descriptor takes the per-call clock here, as before.
  if (isEngineHandle(store)) return appendRecordEngine(store, input);
  return appendRecord(store, input, options.now !== undefined ? { now: options.now } : {});
}

/**
 * The view writer as this machine sees it after a catch-up. The held
 * partitions are read as a catch-up reads them, record by record: only
 * the view writer records of `shared` are kept (the fold reads no
 * other), and every record still raises the local clock (the receive
 * rule), so the store a migration just filled is never held whole.
 */
export function readViewWriter(store: AnyStoreHandle, now?: () => number): ViewWriterState {
  assertLive(store);
  const kept: StoreRecord[] = [];
  let newest: StoreRecord | undefined;
  for (const partition of store.partitions) {
    forEachPartitionRecord(
      partitionDir(store.root, partition),
      { onUnreadable: () => {} },
      {
        record: (_shard, record, pending) => {
          // A catch-up holds pending bodies out of the fold and the clock.
          if (pending) return;
          if (newest === undefined || compareRecords(record, newest) > 0) newest = record;
          if (partition === "shared" && VIEW_WRITER_KINDS.has(record.kind)) kept.push(record);
        },
      },
    );
  }
  if (newest !== undefined) {
    observeClock(store.deviceStateDir, store.device, parseHlc(newest.hlc)!, now);
  }
  return foldViewWriter(kept);
}

/** Device-local lock path held for a render pass and for a release. */
export function renderLockTarget(store: AnyStoreHandle): string {
  return join(store.deviceStateDir, VIEW_STATE_DIR, VIEW_RENDER_LOCK);
}

/**
 * Hand the role over when this device is the writer and a request for
 * another device is pending: the release is written under the render
 * lock, after any render in progress. Returns the device the role went to.
 */
export function releaseIfRequested(
  store: AnyStoreHandle,
  state: ViewWriterState,
  options: ViewWriterWriteOptions,
): string | null {
  assertClockShape(store, options);
  const to = pendingTarget(state);
  if (state.writer !== store.device || state.pending === null || to === null) return null;
  const pending = state.pending;
  mkdirSync(join(store.deviceStateDir, VIEW_STATE_DIR), { recursive: true });
  withLocalLock(renderLockTarget(store), () =>
    appendSetting(
      store,
      VIEW_WRITER_RELEASED_KIND,
      { request: pending.id, device: store.device, to },
      options,
    ),
  );
  return to;
}

function claimSeenPath(store: AnyStoreHandle): string {
  return join(store.deviceStateDir, VIEW_STATE_DIR, VIEW_CLAIM_SEEN_FILE);
}

/**
 * Whether {@link claimSettled} has already answered `true` for this
 * device's current claim, without noting anything: for a step that must
 * wait for the writer's settled claim but must not spend the render's own
 * wait (topic planning runs before the render in a dream pass).
 */
export function claimSeen(store: AnyStoreHandle, state: ViewWriterState): boolean {
  assertLive(store);
  if (state.via !== "claim" || state.since === null) return true;
  try {
    const seen = JSON.parse(readFileSync(claimSeenPath(store), "utf8")) as { claim?: unknown };
    return seen.claim === state.since.id;
  } catch {
    return false;
  }
}

/**
 * Whether this device, holding the role through its own claim, has
 * already caught up once since it first saw that: the first call for a
 * claim notes it in device-local state and answers `false`, every later
 * call answers `true`. Roles taken any other way are settled at once.
 */
export function claimSettled(store: AnyStoreHandle, state: ViewWriterState): boolean {
  assertLive(store);
  if (state.via !== "claim" || state.since === null) return true;
  const path = claimSeenPath(store);
  if (existsSync(path)) {
    try {
      const seen = JSON.parse(readFileSync(path, "utf8")) as { claim?: unknown };
      if (seen.claim === state.since.id) return true;
    } catch {
      // unreadable: note the claim again and wait one more pass
    }
  }
  mkdirSync(join(store.deviceStateDir, VIEW_STATE_DIR), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ claim: state.since.id })}\n`);
  return false;
}
