/**
 * Synthetic stores for the tests of the store engine's door. Every store
 * is made from plain files in a temp directory: identity files, shard
 * lines built by the legacy record builder, blobs and device-local
 * markers. Nothing here imports a file of the engine other than its door.
 */

import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import { dirname } from "node:path";

import { buildRecord } from "../../../src/core/store/envelope.ts";
import { canonicalBodyText } from "../../../src/core/store-engine/index.ts";
import { withLocalLock } from "../../../src/core/store/local-lock.ts";
import { processLockHeld } from "../../../src/core/store/process-lock.ts";
import { waitForRelocation } from "../../../src/core/store/relocation-marker.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import {
  createStoreResources,
  initStore,
  type InitStoreOptions,
  type InitStoreResult,
  type PrefixTrustMode,
  type ReadOnlyStoreContext,
  type StoreContext,
  type StorePartition,
  type StoreResources,
  type WriteAdmission,
} from "../../../src/core/store-engine/index.ts";

/** Two store ids and a third for a decoy. */
export const STORE_A = "01HZX5K6V3N1A2B3C4D5E6F7G8";
export const STORE_B = "01HZX5K6V3N1A2B3C4D5E6F7H0";
export const STORE_C = "01HZX5K6V3N1A2B3C4D5E6F7J1";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A record id of a fixed shape: `n` below 1024. */
export function recordId(n: number): string {
  return `01J0000000000000000000${ALPHABET[(n >> 5) & 31]}${ALPHABET[n & 31]}00`;
}

/** Write the identity file of each partition of the store `storeId` at `root`. */
export function makeStore(
  root: string,
  storeId: string,
  partitions: ReadonlyArray<StorePartition> = ["shared", "private"],
): void {
  for (const partition of partitions) {
    mkdirSync(join(root, partition), { recursive: true });
    writeFileSync(
      join(root, partition, "store.json"),
      `${JSON.stringify({ store_id: storeId, format: 1 })}\n`,
    );
  }
}

/** What one synthetic record is. */
export interface LineSpec {
  readonly device: string;
  readonly physical: number;
  readonly counter?: number;
  readonly id: number;
  readonly kind?: string;
  readonly body?: Record<string, unknown>;
}

/** The record of `spec` as the legacy writer builds it. */
export function record(spec: LineSpec) {
  return buildRecord({
    hlc: { physical: spec.physical, counter: spec.counter ?? 0 },
    device: spec.device,
    agent: "tester",
    kind: spec.kind ?? "note-set",
    body: spec.body ?? { text: `record ${spec.id}` },
    id: recordId(spec.id),
  });
}

/** One shard line, newline included. */
export function line(spec: LineSpec): string {
  return `${JSON.stringify(record(spec))}\n`;
}

/** Append `text` to the shard `rel` of `partition` under `root`; returns its path. */
export function appendShard(
  root: string,
  partition: StorePartition,
  rel: string,
  text: string,
): string {
  const path = join(root, partition, ...rel.split("/"));
  mkdirSync(join(path, ".."), { recursive: true });
  appendFileSync(path, text);
  return path;
}

/** A line whose body lives in a blob, and the blob's name and canonical text. */
export function blobLine(spec: LineSpec): { line: string; sum: string; text: string } {
  const full = record(spec);
  const text = canonicalBodyText(full.body);
  const sum = full.sum;
  const ref = { ...full, body: { $blob: sum, bytes: Buffer.byteLength(text) } };
  return { line: `${JSON.stringify(ref)}\n`, sum, text };
}

/** Deliver the blob `sum` with `text` into `partition` under `root`. */
export function deliverBlob(
  root: string,
  partition: StorePartition,
  sum: string,
  text: string,
): void {
  const dir = join(root, partition, "blobs", sum.slice(0, 2));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, sum), text);
}

/** Record, as this machine's held-partition ledger does, that it held `partition` at `root`. */
export function markHeld(storesStateDir: string, root: string, partition: StorePartition): void {
  const key = createHash("sha256").update(resolve(root)).digest("hex").slice(0, 32);
  mkdirSync(join(storesStateDir, "held-partitions"), { recursive: true });
  writeFileSync(join(storesStateDir, "held-partitions", `${key}.${partition}`), `${root}\n`);
}

/** Every file under `dir`, relative path to its bytes in hex, links as their kind. */
export function snapshot(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(dir)) return out;
  const walk = (at: string, rel: string): void => {
    for (const name of readdirSync(at).toSorted()) {
      const path = join(at, name);
      const key = rel === "" ? name : `${rel}/${name}`;
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) out.set(key, "link");
      else if (stat.isDirectory()) walk(path, key);
      else out.set(key, readFileSync(path).toString("hex"));
    }
  };
  walk(dir, "");
  return out;
}

/** A fresh layout: a store root, a stores state directory and a resource object. */
export interface Place {
  readonly root: string;
  readonly storesStateDir: string;
}

/** A temp-dir factory: `tempDirs()` of the calling test file. */
export type MakeTemp = (prefix: string) => string;

/** A store root and an explicit stores state directory in a new temp directory. */
export function place(mkTemp: MakeTemp, prefix: string): Place {
  const base = mkTemp(prefix);
  return { root: join(base, "store"), storesStateDir: join(base, "state", "stores") };
}

/** An admission that refuses nothing (a contract test's own door caller). */
export const allowAll: WriteAdmission = { assertWriteAllowed: () => true };

/** What a writable context of a test needs beyond its place. */
export interface WriteOptions {
  readonly resources?: StoreResources;
  readonly now?: () => number;
  readonly device?: string;
  readonly prefixTrust?: PrefixTrustMode;
  readonly recordSeen?: boolean;
  readonly admission?: WriteAdmission;
  readonly onShardAppended?: (rel: string) => void;
  readonly onGcHint?: () => void;
}

/**
 * A writable context for `where`: the host-side locking of the legacy
 * modules bound as the production composition binds it, a fresh ULID per
 * record from the legacy generator, and an admission that allows unless
 * the caller gave one.
 */
export function writeContext(where: Place, options: WriteOptions = {}): StoreContext {
  return {
    root: where.root,
    storesStateDir: where.storesStateDir,
    resources: options.resources ?? createStoreResources(),
    now: options.now ?? (() => 1_700_000_000_000),
    prefixTrust: options.prefixTrust ?? "off",
    ...(options.recordSeen !== undefined ? { recordSeen: options.recordSeen } : {}),
    ...(options.onGcHint !== undefined ? { onGcHint: options.onGcHint } : {}),
    device: options.device ?? "dev-a",
    withLock: (target, fn, budgetMs) => withLocalLock(target, fn, budgetMs),
    processLockHeld: (target) => processLockHeld(target),
    awaitProcessLock: (target) => waitForRelocation(dirname(target)),
    processId: process.pid,
    ...(options.admission ?? allowAll),
    nextRecordId: (physicalMs) => newUlid(physicalMs),
    ...(options.onShardAppended !== undefined ? { onShardAppended: options.onShardAppended } : {}),
  };
}

/** Initialise the store at `where` through the door, with a counting id source. */
export function initDoor(
  where: Place,
  options: { readonly partitions?: InitStoreOptions["partitions"]; readonly storeId?: string } = {},
  ids: { calls: number } = { calls: 0 },
): InitStoreResult {
  return initStore(
    { root: where.root, storesStateDir: where.storesStateDir },
    {
      ...(options.partitions !== undefined ? { partitions: options.partitions } : {}),
      ...(options.storeId !== undefined ? { storeId: options.storeId } : {}),
      newStoreId: () => {
        ids.calls += 1;
        return newUlid();
      },
    },
  );
}

/** A read-only context for `where`, with a fixed clock. */
export function readContext(
  where: Place,
  resources: StoreResources = createStoreResources(),
  prefixTrust: PrefixTrustMode = "off",
): ReadOnlyStoreContext {
  return {
    root: where.root,
    storesStateDir: where.storesStateDir,
    resources,
    now: () => 1_700_000_000_000,
    prefixTrust,
  };
}
