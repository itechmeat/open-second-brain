/**
 * The device-local fingerprint that makes the idle check of the content
 * repairs cost a few milliseconds.
 *
 * A fingerprint is the product version, the registry's hash and the
 * names, sizes and modification times of the shards the registered store
 * rules read (plus the device-local files the local rules watch). The
 * last pass writes the fingerprint it ended on. A start compares: the same
 * fingerprint means nothing changed since the rules last converged, and
 * nothing runs. A changed shard (another machine, perhaps on an older
 * version, synced records in), a new release or a changed registry makes
 * the rules look again; idempotent detection repairs only what is new.
 *
 * Shards change all the time on a machine in use (every agent write
 * appends), so a change of the shards alone makes the rules look again
 * at most once per {@link RECHECK_MS}; a new release or a changed
 * registry makes them look at once.
 *
 * The fingerprint is never a record and never synced: "done" is not a
 * flag anyone can carry to another machine, it is what detection finds.
 */

import { createHash } from "node:crypto";
import { lstatSync, statSync } from "node:fs";
import { join } from "node:path";

import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import type { StorePartition, StoreStream } from "../store-engine/index.ts";
import { listShards } from "../store/shard-list.ts";
import { partitionDir } from "../store-engine/index.ts";
import { FINGERPRINT_FILE, writeJsonObject } from "./local-state.ts";
import { readJsonObject, repairsPath } from "../store/device-state-files.ts";
import type { RepairRule } from "./types.ts";

/** How often a change of the shards alone starts a pass. */
export const RECHECK_MS = 60 * 60_000;

export interface Fingerprint {
  readonly version: string;
  readonly registry: string;
  readonly shards: string;
}

/** What the last pass left. */
export interface StoredFingerprint extends Fingerprint {
  /** Store rules still owed work (over budget, a failure in back-off). */
  readonly pending: boolean;
  /** Epoch ms from which a pending pass may run again. */
  readonly retryAt: number;
  /** Epoch ms of the pass that wrote it. */
  readonly passAt: number;
}

/** The hash of the registry: every rule's id, version, cost and reads. */
export function registryHash(rules: ReadonlyArray<RepairRule>): string {
  const text = JSON.stringify(
    rules.map((r) => [r.id, r.since, r.cost, r.reads, r.writes, r.after]).toSorted(),
  );
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** The streams the store rules of `rules` read, plus `settings` (the kill switch). */
export function watchedStreams(rules: ReadonlyArray<RepairRule>): StoreStream[] {
  const streams = new Set<StoreStream>(["settings"]);
  for (const rule of rules) for (const read of rule.reads) streams.add(read.stream);
  return [...streams].toSorted();
}

/** The device-local paths the local rules of `rules` watch. */
function watchedLocal(rules: ReadonlyArray<RepairRule>): string[] {
  return [...new Set(rules.flatMap((r) => r.writes.local))].toSorted();
}

/**
 * The fingerprint of the store at `root` now: one directory listing per
 * stream and one stat per shard.
 */
export function currentFingerprint(input: {
  readonly root: string | null;
  readonly partitions: ReadonlyArray<StorePartition>;
  readonly deviceStateDir: string;
  readonly rules: ReadonlyArray<RepairRule>;
  readonly version?: string;
}): Fingerprint {
  const hash = createHash("sha256");
  if (input.root !== null) {
    for (const partition of input.partitions.toSorted()) {
      const dir = partitionDir(input.root, partition);
      for (const stream of watchedStreams(input.rules)) {
        for (const shard of listShards(dir, { stream }).toSorted((a, b) =>
          a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0,
        )) {
          try {
            const st = statSync(shard.path);
            hash.update(`${partition}/${shard.rel}:${st.size}:${Math.trunc(st.mtimeMs)}\n`);
          } catch {
            hash.update(`${partition}/${shard.rel}:gone\n`);
          }
        }
      }
    }
  }
  for (const rel of watchedLocal(input.rules)) {
    try {
      const st = lstatSync(join(input.deviceStateDir, rel));
      hash.update(`local/${rel}:${st.size}:${Math.trunc(st.mtimeMs)}\n`);
    } catch {
      hash.update(`local/${rel}:absent\n`);
    }
  }
  return {
    version: input.version ?? OPEN_SECOND_BRAIN_VERSION,
    registry: registryHash(input.rules),
    shards: hash.digest("hex").slice(0, 32),
  };
}

export function readFingerprint(deviceStateDir: string): StoredFingerprint | null {
  const raw = readJsonObject(repairsPath(deviceStateDir, FINGERPRINT_FILE));
  if (raw === null) return null;
  const { version, registry, shards, pending, retryAt, passAt } = raw;
  if (typeof version !== "string" || typeof registry !== "string" || typeof shards !== "string") {
    return null;
  }
  return {
    version,
    registry,
    shards,
    pending: pending === true,
    retryAt: typeof retryAt === "number" ? retryAt : 0,
    passAt: typeof passAt === "number" ? passAt : 0,
  };
}

export function writeFingerprint(deviceStateDir: string, value: StoredFingerprint): void {
  writeJsonObject(repairsPath(deviceStateDir, FINGERPRINT_FILE), { ...value });
}

/**
 * Whether a start has nothing to do: the same release and registry, and
 * either the same shards with no pending work due, or changed shards
 * within {@link RECHECK_MS} of the last pass. With `recheckMs` (the
 * soonest {@link timeRecheckMs} of the rules), the same shards look again
 * once that long has passed since the last pass, so a rule whose verdict
 * changes with time alone runs on a store nothing changed.
 */
export function idle(
  stored: StoredFingerprint | null,
  now: Fingerprint,
  at: number,
  recheckMs?: number,
): boolean {
  if (stored === null) return false;
  if (stored.version !== now.version || stored.registry !== now.registry) return false;
  if (stored.shards !== now.shards)
    return at - stored.passAt >= 0 && at - stored.passAt < RECHECK_MS;
  if (recheckMs !== undefined && (at - stored.passAt >= recheckMs || at < stored.passAt)) {
    return false;
  }
  return !stored.pending || at < stored.retryAt;
}

/** The soonest time-driven recheck of `rules` (`RepairRule.recheckMs`), or `undefined`. */
export function timeRecheckMs(rules: ReadonlyArray<RepairRule>): number | undefined {
  const times = rules.flatMap((r) => (r.recheckMs === undefined ? [] : [r.recheckMs]));
  return times.length === 0 ? undefined : Math.min(...times);
}
