/**
 * Signal lifecycle writes (design D14 item 5, task 2.10): the one place a
 * signal's move between inbox folders, or a change of its frontmatter
 * after capture, becomes a `signal-state` record (`../store/fold-signals.ts`).
 *
 * Every lifecycle writer (the dream pass consuming and archiving signals,
 * `retireSignal`, the approval lane, `setExpiration`, the `authored_at`
 * backfill) hands its legacy file move and the state it means to
 * {@link routeSignalState}:
 *
 *  - on a store-only machine the record goes to the store only and the
 *    legacy move never runs, so nothing under `Brain/` changes;
 *  - on an unswitched machine the legacy move runs and the record is
 *    dual-written behind the flag, as every phase 1 writer does.
 *
 * Privacy: one verdict per operation. The signal's own privacy (its page
 * on an unswitched machine, its records in the store once switched) and
 * the fields the record carries are judged once; the verdict runs as the
 * operation's ambient scope, so the log event the writer appends lands in
 * the same partition as the state record.
 */

import { STORE_PARTITIONS, type StorePartition } from "../store-engine/index.ts";
import type { Authority } from "../store/constants.ts";
import { authorityFromOrigin, type DualWriteRecord } from "../store/dual-write.ts";
import { isPrivateFrontmatter } from "../store/private-page.ts";
import {
  foldSignals,
  SIGNAL_REMOVED_KIND,
  SIGNAL_STATE_KIND,
  type SignalStateValue,
} from "../store/fold-signals.ts";
import { operationPrivacy, SIGNAL_OPAQUE_FIELDS } from "../store/operation-privacy.ts";
import { withOperationPrivacy } from "../store/operation-scope.ts";
import { rowNamesPrivatePage } from "../store/reference-privacy.ts";
import {
  readStoreEntities,
  type HeldEntities,
  type StoreSignal,
} from "../store/read/store-entities.ts";
import { protectionStore, StoreUnavailableError } from "../store/read/protection-store.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { StoreInspection } from "../store-engine/index.ts";
import { isStoreOnly } from "../store/store-only.ts";
import { routeWrite, storeWrite, StoreWriteError, type RoutedWrite } from "../store/store-write.ts";

/** One lifecycle write of one signal. */
export interface SignalStateWrite<T> {
  /** The vault, or `null` with none (store-only, design D14). */
  readonly vault: string | null;
  readonly id: string;
  /** The move, or absent for a change of fields only. */
  readonly state?: SignalStateValue;
  /** Frontmatter fields the write sets (`null` removes one). */
  readonly fields?: Readonly<Record<string, unknown>>;
  /** Who decided; absent derives it from the process's origin channel. */
  readonly authority?: Authority;
  readonly agent?: string;
  readonly configPath?: string;
  /**
   * The signal's frontmatter as the legacy page holds it (or a reader of
   * it, called only when a record is judged, after the legacy move), for
   * the dual write of an unswitched machine. Ignored once switched: the
   * store judges the signal then.
   */
  readonly legacyFrontmatter?:
    | Readonly<Record<string, unknown>>
    | (() => Readonly<Record<string, unknown>> | undefined);
  /** The legacy file move; runs only on an unswitched machine. */
  readonly legacy: () => T;
  /** Runs inside the operation's privacy scope after the write (a log event). */
  readonly after?: (routed: RoutedWrite<T>) => void;
}

/** The `signal-state` record of one lifecycle write. */
export function signalStateRecord(input: {
  readonly id: string;
  readonly state?: SignalStateValue;
  readonly fields?: Readonly<Record<string, unknown>>;
  readonly authority: Authority;
  readonly agent?: string;
  readonly private: boolean;
}): DualWriteRecord {
  return {
    stream: "events",
    kind: SIGNAL_STATE_KIND,
    ...(input.agent !== undefined && input.agent.trim() !== "" ? { agent: input.agent } : {}),
    private: input.private,
    body: {
      authority: input.authority,
      signal: input.id,
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.fields !== undefined
        ? { fields: JSON.parse(JSON.stringify(input.fields)) as Record<string, unknown> }
        : {}),
    },
  };
}

/** Whether lifecycle writes for `vault` go to the store only. */
export function signalsStoreOnly(vault: string | null, configPath?: string): boolean {
  return isStoreOnly({ vault, ...(configPath !== undefined ? { configPath } : {}) });
}

/** The signal `id` as the store's signal fold holds it, or `undefined`. */
export function storeSignal(id: string, configPath?: string): StoreSignal | undefined {
  return readStoreEntities(configPath)?.signals.get(id);
}

/**
 * Route one lifecycle write: the record to the store only on a store-only
 * machine, else the legacy move plus the dual write. See the module
 * docblock.
 */
export function routeSignalState<T>(spec: SignalStateWrite<T>): RoutedWrite<T> {
  const storeOnly = signalsStoreOnly(spec.vault, spec.configPath);
  let legacyMeta: Readonly<Record<string, unknown>> | undefined | null = null;
  const legacyFrontmatter = (): Readonly<Record<string, unknown>> | undefined => {
    if (legacyMeta === null) {
      const given = spec.legacyFrontmatter;
      legacyMeta = typeof given === "function" ? given() : given;
    }
    return legacyMeta;
  };
  const privacy = operationPrivacy(spec.vault, {
    target: () => {
      if (storeOnly) return storeSignal(spec.id, spec.configPath)?.private ?? true;
      const meta = legacyFrontmatter();
      return meta !== undefined && isPrivateFrontmatter(meta);
    },
    // The page's content fields, judged as the signal writer judged them.
    inherit: [
      () =>
        !storeOnly &&
        rowNamesPrivatePage(spec.vault, legacyFrontmatter() ?? null, SIGNAL_OPAQUE_FIELDS),
    ],
    content:
      spec.fields !== undefined ? [{ value: spec.fields, opaque: SIGNAL_OPAQUE_FIELDS }] : [],
  });
  return withOperationPrivacy(privacy, () => {
    const routed = routeWrite({
      legacy: spec.legacy,
      store: () =>
        signalStateRecord({
          id: spec.id,
          ...(spec.state !== undefined ? { state: spec.state } : {}),
          ...(spec.fields !== undefined ? { fields: spec.fields } : {}),
          authority: spec.authority ?? authorityFromOrigin(),
          ...(spec.agent !== undefined ? { agent: spec.agent } : {}),
          private: privacy(),
        }),
      context: {
        vault: spec.vault,
        ...(spec.configPath !== undefined ? { configPath: spec.configPath } : {}),
      },
    });
    spec.after?.(routed);
    return routed;
  });
}

/** Records a store-only batch of signal moves appends at once. */
export const SIGNAL_STATE_BATCH = 500;

/** What {@link writeStoreSignalStates} wrote and what it could not. */
export interface SignalStateBatchResult {
  /** Ids whose record was appended. */
  readonly written: ReadonlyArray<string>;
  /** Ids whose record was not appended, with why. */
  readonly failed: ReadonlyArray<{ readonly id: string; readonly error: Error }>;
}

/**
 * Many lifecycle moves of a store-only machine (the dream pass consuming
 * and archiving signals) as batched appends: up to {@link SIGNAL_STATE_BATCH}
 * `signal-state` records per `appendRecords` batch, so a batch costs one
 * clock write and one synced write per shard instead of two synced writes
 * per signal (one batch per partition the chunk writes to). Each record is judged and placed exactly as
 * {@link routeSignalState} places a store-only move with no fields: by the
 * signal's own privacy in `held` (private when it is unknown), raised to
 * `private` by a `<private>` region. A signal whose partition this
 * machine does not hold fails alone, before its batch is written. A batch
 * that fails fails whole; a crash in one leaves a prefix of each shard's
 * lines, and the next pass, whose fold shows those signals moved, writes
 * only the rest. The moves of one batch are of distinct signals, so none
 * changes the verdict of another.
 */
export function writeStoreSignalStates(input: {
  readonly vault: string | null;
  readonly moves: ReadonlyArray<{ readonly id: string; readonly state: SignalStateValue }>;
  readonly authority: Authority;
  readonly held: HeldEntities;
  readonly agent?: string;
  readonly configPath?: string;
  /** Signals per batch; {@link SIGNAL_STATE_BATCH} when absent. */
  readonly batchSize?: number;
}): SignalStateBatchResult {
  const batch = Math.max(1, input.batchSize ?? SIGNAL_STATE_BATCH);
  const written: string[] = [];
  const failed: Array<{ id: string; error: Error }> = [];
  const context = {
    vault: input.vault,
    ...(input.configPath !== undefined ? { configPath: input.configPath } : {}),
  };
  for (let at = 0; at < input.moves.length; at += batch) {
    const chunk = input.moves.slice(at, at + batch);
    const entities = input.held.current();
    // One append per partition of the chunk, each under its verdict as an
    // operation scope, as routeSignalState writes one record.
    const groups = new Map<StorePartition, { records: DualWriteRecord[]; ids: string[] }>();
    for (const move of chunk) {
      const isPrivate = operationPrivacy(input.vault, {
        target: () => entities?.signals.get(move.id)?.private ?? true,
        content: [],
      })();
      const partition: StorePartition = isPrivate ? "private" : "shared";
      if (entities !== null && !entities.store.partitions.has(partition)) {
        failed.push({
          id: move.id,
          error: new Error(
            `this machine does not hold the ${partition} partition of the brain store`,
          ),
        });
        continue;
      }
      const group = groups.get(partition) ?? { records: [], ids: [] };
      group.records.push(
        signalStateRecord({
          id: move.id,
          state: move.state,
          authority: input.authority,
          ...(input.agent !== undefined ? { agent: input.agent } : {}),
          private: isPrivate,
        }),
      );
      group.ids.push(move.id);
      groups.set(partition, group);
    }
    for (const [partition, group] of groups) {
      try {
        withOperationPrivacy(
          () => partition === "private",
          () => storeWrite(() => group.records, context),
        );
        written.push(...group.ids);
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        for (const id of group.ids) failed.push({ id, error });
      }
    }
  }
  return { written, failed };
}

/**
 * Forget the signal `id` in the store (a user's request to forget,
 * `delete-by-source`): a `signal-removed` tombstone in every partition
 * that still shows the signal on its own, so every machine that can see
 * the signal also sees it forgotten (a machine holding only `shared` folds
 * the shared capture until a shared tombstone reaches it), after which the
 * fold drops the signal and its content from every read. A tombstone
 * carries only the id, which a partition holding a record of the signal
 * already holds, so it exposes nothing new there. Store-only machines
 * only: an unswitched machine deletes the page itself. `false` when no
 * partition shows such a signal.
 *
 * One tombstone per partition, so the removal is the documented exception
 * to "one operation, one partition" (FORMAT.md, `signal-removed`). The
 * `shared` one is written first, as it reaches the most machines, and the
 * partitions are judged one by one, not from the combined fold: a removal
 * whose `private` tombstone landed and whose `shared` one failed folds as
 * forgotten here, and a retry still writes the `shared` one.
 */
export function removeStoreSignal(vault: string, id: string, configPath?: string): boolean {
  const records = signalRemovals(configPath)(id);
  if (records.length === 0) return false;
  storeWrite(() => records, { vault, ...(configPath !== undefined ? { configPath } : {}) });
  return true;
}

/**
 * The tombstones that forget a signal ({@link removeStoreSignal}), `shared`
 * first, for a caller that appends those of many signals together. The
 * partitions are read once, at the first signal asked for: take a new builder
 * for every write. Empty when no partition shows the signal.
 */
export function signalRemovals(configPath?: string): (id: string) => DualWriteRecord[] {
  let read: ReadonlyArray<PartitionSignals> | undefined;
  return (id) => {
    const signal = storeSignal(id, configPath);
    read ??= partitionSignals(id, configPath);
    const partitions = new Set(partitionsShowingSignal(id, read));
    // A machine that holds `shared` alone writes there alone, or nothing would land.
    const holdsPrivate = read.some(({ partition }) => partition === "private");
    if (signal?.private === true && holdsPrivate && partitions.size > 0) partitions.add("private");
    const order = STORE_PARTITIONS.filter((partition) => partitions.has(partition));
    return order.map((partition) => ({
      stream: "events",
      kind: SIGNAL_REMOVED_KIND,
      private: partition === "private",
      body: { authority: authorityFromOrigin(), signal: id },
      located: { partition, content: false },
    }));
  };
}

/** The signals one held partition shows on its own, and the shards of it that could not be read. */
interface PartitionSignals {
  readonly partition: StorePartition;
  readonly shown: ReadonlySet<string>;
  readonly unreadable: ReadonlyArray<string>;
}

/** What each held partition, folded alone, shows; `id` is the signal a refusal names. */
function partitionSignals(id: string, configPath?: string): PartitionSignals[] {
  let store: StoreInspection | null;
  try {
    store = protectionStore(configPath, { needShared: true });
  } catch (err) {
    if (!(err instanceof StoreUnavailableError)) throw err;
    // The reach-safe twin of the error's message: the raw one can name a
    // held partition's file, and this refusal reaches callers at remote
    // reach.
    throw new StoreWriteError(
      "store-error",
      `the signal ${id} cannot be forgotten: ${err.publicMessage}`,
    );
  }
  if (store === null) return [];
  const { root, partitions } = store;
  return STORE_PARTITIONS.filter((partition) => partitions.has(partition)).map((partition) => {
    const { records, unreadable } = readStreamRecords(root, partition, { stream: "events" });
    return { partition, shown: new Set(foldSignals(records).signals.keys()), unreadable };
  });
}

/**
 * The held partitions whose own records, folded alone, still show the
 * signal `id`. A partition with an `events` shard that cannot be read, or
 * that is gone since this machine read it, may hold the signal unseen, so
 * the removal refuses (fail closed) rather than leave a copy unforgotten
 * or put a tombstone where the signal never was.
 */
function partitionsShowingSignal(
  id: string,
  read: ReadonlyArray<PartitionSignals>,
): StorePartition[] {
  return read.flatMap(({ partition, shown, unreadable }) => {
    if (unreadable.length > 0) {
      // The same publicMessage approach the store-open refusal takes: this
      // path carries no caller reach, so the private partition's shard
      // paths (which name a device) never go into the message, at any
      // reach. A shared shard names nothing private.
      const listed =
        partition === "private"
          ? `${unreadable.length} private events shard${unreadable.length === 1 ? "" : "s"}`
          : unreadable.map((rel) => `${partition}/${rel}`).join(", ");
      throw new StoreWriteError(
        "store-error",
        `the signal ${id} cannot be forgotten while an events shard cannot be read (${listed})`,
      );
    }
    return shown.has(id) ? [partition] : [];
  });
}
