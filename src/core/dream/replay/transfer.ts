/**
 * The replay across an owner transfer (design D8): the release of the
 * dream owner role names the last window the releasing device covered,
 * and the device that becomes the owner after that release runs no window
 * until its fold holds that window's coverage and every shard its
 * admission named is here up to the recorded offset. A forced takeover
 * has no release: the new owner continues from the newest coverage it
 * holds, and the status says that windows the previous owner covered may
 * not have arrived.
 */

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { readDeviceId } from "../../config.ts";
import type { StorePartition } from "../../store/constants.ts";
import { compareRecords } from "../../store-engine/index.ts";
import { readShard } from "../../store/reader.ts";
import { listShards } from "../../store/shard-list.ts";
import { readStreamRecords } from "../../store/read/stream-read.ts";
import { configuredStore } from "../../store/read/store-entities.ts";
import { partitionDir } from "../../store/store-paths.ts";
import { DREAM_OWNER_HERE_COMMAND } from "../owner/constants.ts";
import { DREAM_OWNER_KINDS, foldDreamOwner, type DreamOwnerState } from "../owner/fold.ts";
import { DreamReplayUnreadableError, foldDreamReplay, type DreamReplayState } from "./fold.ts";
import { DREAM_COVERAGE_KIND, DREAM_REPLAY_STREAM } from "./records.ts";

/** The window a release names as the last its device covered. */
export interface CoveredWindow {
  readonly day: string;
  readonly window: string;
  /** Record id of that window's admission. */
  readonly admission: string;
}

/**
 * The last covered window of the store, for a release record written by
 * `store.device`, the owner that `owner` describes. The next owner waits for
 * exactly this window, so an earlier one would let it start too soon:
 *
 *  - a line that may hold a later coverage record and cannot be read throws:
 *    a cut, damaged or set aside line, or a coverage record whose body has
 *    not arrived. A line that names another kind stops nothing, and neither
 *    does one this device wrote before a coverage record it can read, since
 *    windows are covered in order. So the refusal ends with the next window
 *    this device covers. The lines are looked at before the records are read,
 *    and a coverage record seen then has to be among the records, so a body
 *    or a line that arrives between the two never hides a later window;
 *  - the window the release before this one named is never undercut, whether
 *    or not its coverage has synced here.
 */
export function lastCoveredWindow(
  store: { readonly root: string; readonly device: string },
  owner: DreamOwnerState,
): CoveredWindow | null {
  const { root, device } = store;
  const seen = scanCoverage(root);
  const read = readStreamRecords(root, "shared", { stream: DREAM_REPLAY_STREAM });
  const coverage = read.records.filter((record) => record.kind === DREAM_COVERAGE_KIND);
  const named = coveredOf(owner.released?.body["covered"]);
  // What another device covered before this one took the role was read whole
  // by the release that named it, and is behind what this device covered since.
  const since = owner.since;
  const ownOnly =
    named !== null ||
    coverage.some((r) => r.device === device && since !== null && compareRecords(r, since) > 0);
  const held = new Set(coverage.map((record) => record.id));
  const unread = unreadCoverage(seen, read.unreadable, held).filter(
    (shard) => !ownOnly || shard.device === device,
  );
  if (unread.length > 0) {
    throw new DreamReplayUnreadableError(unread.map((shard) => `shared/${shard.rel}`));
  }
  let newest = named;
  for (const { body } of foldDreamReplay(coverage).coverage.values()) {
    const window = body.window ?? body.day;
    if (newest === null || compareWindows(window, newest.window) > 0) {
      newest = { day: body.day, window, admission: body.admission };
    }
  }
  return newest;
}

/** The order of two window names, `<day>` or `<day>#<n>`: by day, then by number. */
function compareWindows(a: string, b: string): number {
  const [dayA, seqA] = a.split("#") as [string, string?];
  const [dayB, seqB] = b.split("#") as [string, string?];
  if (dayA !== dayB) return dayA < dayB ? -1 : 1;
  return Number(seqA ?? 0) - Number(seqB ?? 0);
}

/** What one look at the shards of the replay stream found of its coverage. */
interface CoverageScan {
  /**
   * The device of each shard with a line that may hold a coverage record
   * nobody here can read, after the last one that can be read of that device.
   */
  readonly unread: Map<string, string>;
  readonly listed: ReadonlySet<string>;
  /** The coverage records that can be read, by id. */
  readonly readable: ReadonlyMap<string, { readonly rel: string; readonly device: string }>;
}

function scanCoverage(root: string): CoverageScan {
  const partitionRoot = partitionDir(root, "shared");
  const unread = new Map<string, string>();
  const listed = new Set<string>();
  const readable = new Map<string, { readonly rel: string; readonly device: string }>();
  let shards: ReturnType<typeof listShards>;
  try {
    shards = listShards(partitionRoot, { stream: DREAM_REPLAY_STREAM });
  } catch {
    // The stream's folder, or a device folder in it, cannot be listed.
    throw new DreamReplayUnreadableError([`shared/${DREAM_REPLAY_STREAM}`]);
  }
  // Sorted by path: the shards of one device follow each other by month.
  for (const { path, rel, device } of shards) {
    listed.add(rel);
    let read: ReturnType<typeof readShard>;
    try {
      read = readShard(path, { partitionRoot });
    } catch {
      unread.set(rel, device);
      continue;
    }
    let lastRead = -1;
    const holes = read.diagnostics.map((d) => (d.kind === "not-a-file" ? Infinity : d.offset));
    if (read.pendingTailBytes > 0) holes.push(read.nextOffset);
    for (const { record, bodyState, offset } of read.records) {
      if (record.kind !== DREAM_COVERAGE_KIND) continue;
      if (bodyState === "pending") holes.push(offset);
      else {
        lastRead = offset;
        readable.set(record.id, { rel, device });
      }
    }
    if (lastRead >= 0) {
      for (const [earlier, of] of unread) if (of === device) unread.delete(earlier);
    }
    if (holes.some((offset) => offset > lastRead)) unread.set(rel, device);
  }
  return { unread, listed, readable };
}

/**
 * The shards whose coverage the stream read may have missed: those `seen`
 * could not read whole, those it read a coverage record in that is not among
 * the ids `held` now, and those of `unreadable` (what the stream read could
 * not see) that are not listed: such a shard is gone, and counts whole.
 */
function unreadCoverage(
  seen: CoverageScan,
  unreadable: ReadonlyArray<string>,
  held: ReadonlySet<string>,
): Array<{ readonly rel: string; readonly device: string }> {
  const unread = new Map(seen.unread);
  for (const rel of unreadable) {
    if (!seen.listed.has(rel)) unread.set(rel, rel.split("/")[1] ?? "");
  }
  for (const [id, { rel, device }] of seen.readable) {
    if (!held.has(id)) unread.set(rel, device);
  }
  return [...unread].map(([rel, device]) => ({ rel, device }));
}

/**
 * The owner as the `settings` stream gives it. `whole` is for a caller that
 * reports: a part that cannot be read throws, since who the owner is and how
 * it became the owner are then unknown. A pass asks without `whole`: its
 * owner gate (`readDreamOwner`) decides before it which damage stops it.
 */
function ownerState(root: string, whole = false): DreamOwnerState {
  const read = readStreamRecords(root, "shared", { stream: "settings" });
  if (whole && read.unreadable.length > 0) {
    throw new DreamReplayUnreadableError(
      read.unreadable.map((shard) => `shared/${shard}`),
      "settings",
    );
  }
  return foldDreamOwner(read.records.filter((record) => DREAM_OWNER_KINDS.has(record.kind)));
}

function coveredOf(value: unknown): CoveredWindow | null {
  if (value === null || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  return typeof v["day"] === "string" &&
    typeof v["window"] === "string" &&
    typeof v["admission"] === "string"
    ? { day: v["day"], window: v["window"], admission: v["admission"] }
    : null;
}

const WAITS = "dream waits for sync";

/** {@link WAITS} where force ends it: on the owner's device, or after a release to nobody. */
const OWNER_WAITS =
  `${WAITS} (if the previous owner is gone for good, ` +
  `\`${DREAM_OWNER_HERE_COMMAND} --force\` here goes on without it)`;

/**
 * Why the owner on `store.device` must wait before it runs a window, or
 * null. A device that holds `private` waits for the private part every
 * admission it holds names: without it the late and clamped records of
 * that part would lose their admitted times. Beyond that, it waits for the
 * window the last release names, whether that release named this device or
 * nobody, until it covered a later one itself. A forced claim ends both
 * waits for what another device wrote, so an owner that is gone for good
 * never stops the brain. `withholdPrivate` is for an answer below local
 * reach: what waits for the `private` partition is not looked at.
 */
export function waitForSync(
  store: {
    readonly root: string;
    readonly device: string;
    readonly partitions: ReadonlySet<StorePartition>;
  },
  state: DreamReplayState,
  options: { readonly whole?: boolean; readonly withholdPrivate?: boolean } = {},
): string | null {
  const { root, device } = store;
  const owner = ownerState(root, options.whole);
  const isOwner = owner.owner?.device === device;
  // A claim on a brain that never had an owner ends no wait (`takeDreamOwner`).
  const forceEnds = isOwner || (owner.owner === null && owner.released !== null);
  const withheld = options.withholdPrivate === true;
  if (store.partitions.has("private") && !withheld) {
    const own = (window: string) => state.admissions.get(window)?.device === device;
    const lost = state.unmergedParts.filter(own);
    if (lost.length > 0) {
      return (
        `the private part of the admission of ${lost.join(", ")}, which this device wrote, is not ` +
        "here; dream waits until this device's shards of the private partition are restored"
      );
    }
    if (state.unmergedParts.length > 0 && !owner.forced) {
      return (
        `the private part of the admission of ${state.unmergedParts.join(", ")} has not synced ` +
        `here yet; ${forceEnds ? OWNER_WAITS : WAITS}`
      );
    }
  }
  if (!isOwner) return null;
  const covered = coveredOf(owner.released?.body["covered"]);
  if (covered === null) return null;
  for (const own of state.coverage.values()) {
    const window = own.body.window ?? own.body.day;
    if (own.device === device && compareWindows(window, covered.window) > 0) return null;
  }
  if (!state.coverage.has(covered.window)) {
    return (
      `this device became the dream owner after a release that names ${covered.window} as the ` +
      `last covered window, and that window's coverage has not synced here yet; ${OWNER_WAITS}`
    );
  }
  const admission = [...state.admissions.values()].find((a) => a.id === covered.admission);
  if (admission === undefined) {
    return `the admission of ${covered.window} has not synced here yet; ${OWNER_WAITS}`;
  }
  for (const position of admission.body.positions) {
    if (withheld && position.partition === "private") continue;
    const path = join(partitionDir(root, position.partition as StorePartition), position.shard);
    let size = -1;
    try {
      size = existsSync(path) ? statSync(path).size : -1;
    } catch {
      size = -1;
    }
    if (size < position.offset) {
      return (
        `${position.partition}/${position.shard} has not synced up to where ${covered.window} ` +
        `read it; ${OWNER_WAITS}`
      );
    }
  }
  return null;
}

/** `waitForSync` for the configured store and this device, for doctor and the status. */
export function replayWaitsForSync(
  vault: string | null,
  state: DreamReplayState,
  configPath?: string,
  options: { readonly withholdPrivate?: boolean } = {},
): string | null {
  void vault;
  const store = configuredStore(configPath);
  if (store === null) return null;
  const device = readDeviceId(configPath ?? null);
  if (device === null) return null;
  return waitForSync({ root: store.root, device, partitions: store.partitions }, state, {
    whole: true,
    ...options,
  });
}

/** Whether the owner goes on by force, without what the previous owner covered. */
export function ownerForced(root: string): boolean {
  return ownerState(root, true).forced;
}
