/**
 * The door of the store engine exposes exactly the complete surface of
 * design Decision 2: the same names at run time and to the type checker,
 * the same kinds, the same signatures, and a type contract that rejects a
 * location or a service left out, a legacy descriptor passed as a live
 * handle and an append through a read-only handle.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import * as door from "../../../src/core/store-engine/index.ts";
import {
  DOOR,
  ENGINE_TYPES,
  diagnosticsOf,
  doorExports,
  lineOf,
  programWith,
} from "./surface-program.ts";

/** The values of the complete door, from the design's table. */
const VALUES = [
  "AUTHORITY_FIELD",
  "BLOB_REF_BYTES_KEY",
  "BLOB_REF_KEY",
  "BLOB_TEMP_PREFIX",
  "COMPACTED_KIND",
  "DEVICE_RETIRE_KIND",
  "ENVELOPE_FIELDS",
  "GC_HINT_EVERY",
  "LEDGER_STREAM",
  "SEEN_SHARDS_FILE",
  "STORE_BLOBS_DIR",
  "STORE_BLOB_MAX_BYTES",
  "STORE_BODY_MAX_DEPTH",
  "STORE_CLOCK_DIR",
  "STORE_FORMAT_FILE",
  "STORE_FORMAT_VERSION",
  "STORE_IDENTITY_FILE",
  "STORE_LINE_CAP_BYTES",
  "STORE_LOCKS_DIR",
  "STORE_PARTITIONS",
  "STORE_RECORD_KINDS",
  "STORE_RELOCATED_FILE",
  "STORE_SHARD_EXT",
  "STORE_STREAMS",
  "STORE_TMP_DIR",
  "isKnownStoreFormat",
  "BODY_TOO_DEEP_REASON",
  "ENVELOPE_RULES_VERSION",
  "EnvelopeError",
  "HLC_MAX_DRIFT_MS",
  "HLC_ZERO",
  "HeldPartitionLostError",
  "LinkedVaultStoreFolderError",
  "LockBusyError",
  "NoStoreError",
  "PartitionUnavailableError",
  "RECONCILIATION_OUTCOME",
  "RECONCILIATION_OUTCOMES",
  "RECORD_KIND_RE",
  "ReconciliationReportError",
  "RecordTooLargeError",
  "RelocatedStoreUnavailableError",
  "StoreClockDamagedError",
  "StoreClosedError",
  "StoreFormatError",
  "StoreIdentityError",
  "StoreInitRefusal",
  "StoreOpenError",
  "StoreUnsafePathError",
  "VERIFIED_PREFIXES_BLOCK_BYTES",
  "VERIFIED_PREFIXES_EAGER_LINES",
  "VERIFIED_PREFIXES_LAYOUT",
  "VERIFIED_PREFIXES_VERIFIER",
  "appendRecord",
  "appendRecords",
  "appendedBeforeFailure",
  "appendedByThisProcess",
  "bodyChecksum",
  "bodyTooDeep",
  "buildReconciliationReport",
  "buildRecord",
  "canonicalBodyText",
  "compareHlc",
  "compareRecords",
  "createFileOnce",
  "createStoreResources",
  "deriveReconciliationOutcome",
  "flushVerifiedPrefixes",
  "formatHlc",
  "initPreflight",
  "initStore",
  "inspectStore",
  "isBlobRef",
  "isReconciliationOutcome",
  "isRecordLabel",
  "isTornObjectPrefix",
  "isUlid",
  "latestRetirements",
  "listShardFiles",
  "listShards",
  "maxHlc",
  "noteObservedClock",
  "openStore",
  "openStoreReadOnly",
  "ownAppendCount",
  "observedClockFloor",
  "parseHlc",
  "partitionDir",
  "prepareRecords",
  "readRelocationMarker",
  "readSavedClock",
  "readShard",
  "readShardFile",
  "readStreamRecords",
  "receiveHlc",
  "receiveRaises",
  "scanShard",
  "scanShardFile",
  "sendHlc",
  "shardRelPath",
  "verifiedPrefixStats",
  "unusableStamp",
  "verifyEnvelope",
  "writeBlob",
];

/** The types of the complete door, from the design's table. */
const TYPES = [
  "AppendInput",
  "AppendResult",
  "AppendStamp",
  "BodyState",
  "Compaction",
  "EnvelopeCheck",
  "Hlc",
  "IdConflict",
  "InitStoreOptions",
  "InitStoreResult",
  "PrefixTrustMode",
  "PreparedRecords",
  "ReadOnlyStoreContext",
  "ReadOnlyStoreHandle",
  "ReadRecord",
  "ReadShardOptions",
  "ReconciliationOutcome",
  "ReconciliationReport",
  "RecordBody",
  "RelocationRefused",
  "ShardDiagnostic",
  "ShardDiagnosticKind",
  "ShardEntry",
  "ShardFileOptions",
  "ShardFileTrust",
  "ShardRead",
  "ShardScan",
  "StoreContext",
  "StoreDescriptor",
  "StoreHandle",
  "StoreInitRefusalReason",
  "StoreInspection",
  "StoreLocation",
  "StoreLockServices",
  "StorePartition",
  "StoreReadServices",
  "StoreRecord",
  "StoreResources",
  "StoreStream",
  "StreamRead",
  "StreamReadOptions",
  "StreamRef",
  "VerifiedPrefixStats",
  "WriteAdmission",
];

/** The signature of every function of the door, as the type checker prints it. */
const SIGNATURES: Record<string, string> = {
  appendRecord: "(handle: StoreHandle, input: AppendInput) => AppendResult",
  appendRecords: "(handle: StoreHandle, inputs: readonly AppendInput[]) => AppendResult[]",
  appendedBeforeFailure: "(error: unknown) => readonly (AppendResult | undefined)[] | null",
  appendedByThisProcess:
    "(resources: StoreResources, path: string, from: AppendStamp | null, to: AppendStamp) => boolean",
  bodyChecksum: "(body: RecordBody) => string",
  bodyTooDeep: "(body: unknown) => boolean",
  buildReconciliationReport: "(input: ReconciliationReportInput) => ReconciliationReport",
  buildRecord: "(input: RecordBuildInput, id: string | (() => string)) => StoreRecord",
  canonicalBodyText: "(body: RecordBody) => string",
  compareHlc: "(a: Hlc, b: Hlc) => number",
  compareRecords: "(a: StoreRecord, b: StoreRecord) => number",
  createFileOnce:
    "(path: string, bytes: Buffer<ArrayBufferLike>, options: WriteBlobOptions) => boolean",
  createStoreResources: "() => StoreResources",
  deriveReconciliationOutcome:
    "(report: ReconciliationReport, recordedClaim?: ReconciliationRecordedClaim | undefined) => ReconciliationOutcome",
  flushVerifiedPrefixes: "(resources: StoreResources) => void",
  formatHlc: "(clock: Hlc) => string",
  initPreflight:
    '(root: string, requested: readonly ("shared" | "private")[]) => { readonly held: ReadonlySet<"shared" | "private">; readonly storeId: string | null; }',
  initStore: "(location: StoreLocation, options: InitStoreOptions) => InitStoreResult",
  inspectStore: "(location: StoreLocation) => StoreInspection | null",
  isBlobRef: "(body: RecordBody) => boolean",
  isKnownStoreFormat: "(format: unknown) => boolean",
  isReconciliationOutcome: "(value: unknown) => value is ReconciliationOutcome",
  isRecordLabel: "(value: unknown) => value is string",
  isTornObjectPrefix: "(text: string) => boolean",
  isUlid: "(value: unknown) => value is string",
  latestRetirements: "(records: readonly StoreRecord[]) => Map<string, StoreRecord>",
  listShardFiles: "(partitionRoot: string, ref: StreamRef) => ShardEntry[]",
  listShards:
    '(handle: StoreHandle | ReadOnlyStoreHandle, partition: "shared" | "private", ref: StreamRef) => ShardEntry[]',
  maxHlc: "(a: Hlc, b: Hlc) => Hlc",
  noteObservedClock:
    "(resources: StoreResources, store: StoreLocation & { readonly storeId: string; }, clock: Hlc) => void",
  observedClockFloor:
    "(resources: StoreResources, store: StoreLocation & { readonly storeId: string; }) => Hlc | null",
  openStore: "(context: StoreContext) => StoreHandle",
  openStoreReadOnly: "(context: ReadOnlyStoreContext) => ReadOnlyStoreHandle",
  ownAppendCount: "(resources: StoreResources) => number",
  parseHlc: "(text: string) => Hlc | null",
  partitionDir: '(root: string, partition: "shared" | "private") => string',
  prepareRecords: "(input: Iterable<StoreRecord>) => PreparedRecords",
  readRelocationMarker: "(root: string) => RelocationMarkerRead",
  readSavedClock: "(deviceStateDir: string, device: string) => Hlc | null",
  readShard:
    '(handle: StoreHandle | ReadOnlyStoreHandle, partition: "shared" | "private", rel: string, options?: ReadShardOptions | undefined) => ShardRead',
  readShardFile: "(path: string, options?: ShardFileOptions | undefined) => ShardRead",
  readStreamRecords:
    '(handle: StoreHandle | ReadOnlyStoreHandle, partition: "shared" | "private", ref: StreamRef, options?: StreamReadOptions) => StreamRead',
  receiveHlc: "(local: Hlc, remote: Hlc, wallMs: number) => Hlc",
  receiveRaises: "(local: Hlc, remote: Hlc, wallMs: number) => boolean",
  scanShard:
    '(handle: StoreHandle | ReadOnlyStoreHandle, partition: "shared" | "private", rel: string, options: ReadShardOptions, onRecord: (record: ReadRecord) => void) => ShardScan',
  scanShardFile:
    "(path: string, options: ShardFileOptions, onRecord: (record: ReadRecord) => void) => ShardScan",
  sendHlc: "(local: Hlc, wallMs: number) => Hlc",
  shardRelPath: "(ref: StreamRef, device: string, month: string) => string",
  unusableStamp: "(clock: Hlc) => string | null",
  verifiedPrefixStats: "(resources: StoreResources) => VerifiedPrefixStats",
  verifyEnvelope: "(value: unknown) => EnvelopeCheck",
  writeBlob: "(partitionRoot: string, text: string, options: WriteBlobOptions) => WrittenBlob",
};

const HERE = dirname(fileURLToPath(import.meta.url));
/** The synthetic consumer: served from memory, never written. */
const CONSUMER = resolve(HERE, "door-consumer.virtual.ts");

const ULID = "01HZX5K6V3N1A2B3C4D5E6F7G8";
const consumer = `import {
  appendRecord,
  appendRecords,
  appendedBeforeFailure,
  appendedByThisProcess,
  createStoreResources,
  flushVerifiedPrefixes,
  initStore,
  inspectStore,
  listShardFiles,
  listShards,
  noteObservedClock,
  observedClockFloor,
  openStore,
  openStoreReadOnly,
  ownAppendCount,
  partitionDir,
  readShard,
  readShardFile,
  readStreamRecords,
  scanShard,
  scanShardFile,
  verifiedPrefixStats,
  type AppendInput,
  type AppendResult,
  type AppendStamp,
  type Hlc,
  type InitStoreOptions,
  type InitStoreResult,
  type ReadOnlyStoreContext,
  type ReadOnlyStoreHandle,
  type ShardEntry,
  type ShardRead,
  type ShardScan,
  type StoreContext,
  type StoreDescriptor,
  type StoreHandle,
  type StoreInspection,
  type StoreLocation,
  type StoreResources,
  type StreamRead,
  type StreamReadOptions,
  type VerifiedPrefixStats,
} from "../../../src/core/store-engine/index.ts";
import type { StoreHandle as LegacyStoreHandle } from "../../../src/core/store/store-open.ts";

declare const legacy: LegacyStoreHandle;
const descriptor: StoreDescriptor = legacy;
const legacyAgain: LegacyStoreHandle = descriptor;
const folder: string = partitionDir(descriptor.root, "shared");
const resources: StoreResources = createStoreResources();
const location: StoreLocation = { root: "/s", storesStateDir: "/t" };
const readOnly: ReadOnlyStoreContext = { ...location, resources, now: () => 0, prefixTrust: "off" };
const handle: ReadOnlyStoreHandle = openStoreReadOnly(readOnly);
const writable: StoreContext = {
  ...location,
  resources,
  now: () => 0,
  prefixTrust: "off",
  device: "dev-a",
  withLock: (_target, fn) => fn(),
  processLockHeld: () => false,
  awaitProcessLock: () => {},
  processId: 1,
  assertWriteAllowed: () => true as const,
  nextRecordId: () => "${ULID}",
};
const wHandle: StoreHandle = openStore(writable);
const input: AppendInput = { partition: "shared", stream: "events", kind: "note", agent: "a", body: {} };
const result: AppendResult = appendRecord(wHandle, input);
const results: AppendResult[] = appendRecords(wHandle, [input]);
const failed: ReadonlyArray<AppendResult | undefined> | null = appendedBeforeFailure(new Error("x"));
const stamp: AppendStamp = { size: 1, mtimeNs: 2n, ctimeNs: 3n };
const own: boolean = appendedByThisProcess(resources, "/s/x.jsonl", null, stamp);
const ownCount: number = ownAppendCount(resources);
const streamOptions: StreamReadOptions = { device: "dev-a" };
const stream: StreamRead = readStreamRecords(wHandle, "shared", { stream: "events" }, streamOptions);
const streamRo: StreamRead = readStreamRecords(handle, "private", { stream: "settings" });
const initOptions: InitStoreOptions = { newStoreId: () => "${ULID}" };
const created: InitStoreResult = initStore(location, initOptions);
const found: StoreInspection | null = inspectStore(location);
const listed: ShardEntry[] = listShards(wHandle, "shared", { stream: "events" });
const read: ShardRead = readShard(wHandle, "shared", "events/dev-a/2026-01.jsonl");
const scanned: ShardScan = scanShard(handle, "private", "events/dev-a/2026-01.jsonl", {}, () => {});
const files: ShardEntry[] = listShardFiles("/s/shared", { stream: "events" });
const file: ShardRead = readShardFile("/s/x.jsonl", { trust: { resources, prefixTrust: "once" } });
const fileScan: ShardScan = scanShardFile("/s/x.jsonl", {}, () => {});
const store = { ...location, storeId: "${ULID}" };
noteObservedClock(resources, store, { physical: 1, counter: 0 });
const floor: Hlc | null = observedClockFloor(resources, store);
const stats: VerifiedPrefixStats = verifiedPrefixStats(resources);
flushVerifiedPrefixes(resources);
handle.close();
wHandle.close();
resources.close();
void [result, results, failed, own, ownCount, stream, streamRo, created, found, listed, read, scanned, files, file, fileScan, floor, stats, legacyAgain, folder];

// @ts-expect-error a location needs its root (case: missing-root)
inspectStore({ storesStateDir: "/t" });
// @ts-expect-error a read-only context needs its resources (case: missing-service)
openStoreReadOnly({ ...location, now: () => 0, prefixTrust: "off" });
// @ts-expect-error a read-only context takes no device (case: device)
openStoreReadOnly({ ...readOnly, device: "dev" });
// @ts-expect-error a legacy descriptor is no live handle (case: legacy)
readShard(legacy, "shared", "events/dev-a/2026-01.jsonl");
// @ts-expect-error a store descriptor is no live handle (case: descriptor)
readShard(descriptor, "shared", "events/dev-a/2026-01.jsonl");
// @ts-expect-error a store descriptor is no writable handle (case: descriptor-append)
appendRecord(descriptor, input);
// @ts-expect-error a read-only handle takes no append (case: read-only-append)
appendRecord(handle, input);
// @ts-expect-error a legacy descriptor is no writable handle (case: legacy-append)
appendRecord(legacy, input);
const { withLock: _omitLock, ...noLock } = writable;
// @ts-expect-error a writable context needs its lock service (case: missing-lock)
openStore(noLock);
// @ts-expect-error init needs its id source (case: missing-id-source)
initStore(location, {});
`;

describe("the door of the store engine", () => {
  test("exports exactly the complete values at run time", () => {
    expect(Object.keys(door).toSorted()).toEqual(VALUES.toSorted());
  });

  test("exports exactly the complete values and types to the type checker, with their signatures", () => {
    const program = programWith(CONSUMER, consumer);
    const found = doorExports(program);
    expect(found.values).toEqual(VALUES.toSorted());
    expect(found.types).toEqual(TYPES.toSorted());
    expect(found.signatures).toEqual(SIGNATURES);
  });

  test("a consumer of the whole surface compiles clean, every negative case where it is written", () => {
    expect(diagnosticsOf(programWith(CONSUMER, consumer), CONSUMER)).toEqual([]);
  });

  test("the door holds only named re-exports of files of the engine", () => {
    const text = readFileSync(DOOR, "utf8");
    const statements = text.split(/;\s*\n/).filter((s) => s.trim() !== "");
    for (const statement of statements) {
      expect(statement.trim()).toMatch(/^export (type )?\{[^}]*\} from "\.\/[a-z-]+\.ts"$/);
    }
  });
});

describe("a door that drifts fails the type check at the intended line", () => {
  const types = readFileSync(ENGINE_TYPES, "utf8");
  const unusedDirective = 2578;

  const mutated = (from: string, to: string, file = ENGINE_TYPES, text = types) => {
    expect(text).toContain(from);
    return new Map([[file, text.replace(from, to)]]);
  };

  test("an optional location field", () => {
    const program = programWith(
      CONSUMER,
      consumer,
      mutated("  readonly root: string;", "  readonly root?: string;"),
    );
    expect(diagnosticsOf(program, CONSUMER)).toContainEqual({
      line: lineOf(consumer, "(case: missing-root)"),
      code: unusedDirective,
    });
  });

  test("a service that became optional", () => {
    const program = programWith(
      CONSUMER,
      consumer,
      mutated(
        "  readonly resources: StoreResources;\n  readonly now",
        "  readonly resources?: StoreResources;\n  readonly now",
      ),
    );
    expect(diagnosticsOf(program, CONSUMER)).toContainEqual({
      line: lineOf(consumer, "(case: missing-service)"),
      code: unusedDirective,
    });
  });

  test("a live handle a legacy descriptor can stand for", () => {
    const program = programWith(
      CONSUMER,
      consumer,
      mutated(
        '  readonly [handleBrand]: true;\n  readonly mode: "read-only";\n  readonly deviceStateDir: string;\n  close(): void;',
        "  readonly deviceStateDir: string;",
      ),
    );
    expect(diagnosticsOf(program, CONSUMER)).toContainEqual({
      line: lineOf(consumer, "(case: legacy)"),
      code: unusedDirective,
    });
    expect(diagnosticsOf(program, CONSUMER)).toContainEqual({
      line: lineOf(consumer, "(case: descriptor)"),
      code: unusedDirective,
    });
  });

  test("a writable handle a legacy descriptor can stand for", () => {
    const program = programWith(
      CONSUMER,
      consumer,
      mutated(
        'export interface StoreHandle extends StoreInspection {\n  readonly [handleBrand]: true;\n  readonly mode: "read-write";\n  readonly device: string;\n  readonly deviceStateDir: string;\n  close(): void;\n}',
        "export interface StoreHandle extends StoreInspection {\n  readonly device: string;\n  readonly deviceStateDir: string;\n}",
      ),
    );
    expect(diagnosticsOf(program, CONSUMER)).toContainEqual({
      line: lineOf(consumer, "(case: legacy-append)"),
      code: unusedDirective,
    });
    expect(diagnosticsOf(program, CONSUMER)).toContainEqual({
      line: lineOf(consumer, "(case: descriptor-append)"),
      code: unusedDirective,
    });
  });

  test("a read-only handle that takes an append", () => {
    const program = programWith(
      CONSUMER,
      consumer,
      mutated(
        'export interface ReadOnlyStoreHandle extends StoreInspection {\n  readonly [handleBrand]: true;\n  readonly mode: "read-only";\n  readonly deviceStateDir: string;\n  close(): void;\n}',
        'export interface ReadOnlyStoreHandle extends StoreInspection {\n  readonly [handleBrand]: true;\n  readonly mode: "read-write";\n  readonly device: string;\n  readonly deviceStateDir: string;\n  close(): void;\n}',
      ),
    );
    expect(diagnosticsOf(program, CONSUMER)).toContainEqual({
      line: lineOf(consumer, "(case: read-only-append)"),
      code: unusedDirective,
    });
  });

  test("a lock service that became optional", () => {
    const program = programWith(
      CONSUMER,
      consumer,
      mutated(
        "  readonly withLock: <T>(target: string, fn: () => T, budgetMs?: number) => T;",
        "  readonly withLock?: <T>(target: string, fn: () => T, budgetMs?: number) => T;",
      ),
    );
    expect(diagnosticsOf(program, CONSUMER)).toContainEqual({
      line: lineOf(consumer, "(case: missing-lock)"),
      code: unusedDirective,
    });
  });

  test("an id source that became optional", () => {
    const program = programWith(
      CONSUMER,
      consumer,
      mutated("  readonly newStoreId: () => string;", "  readonly newStoreId?: () => string;"),
    );
    expect(diagnosticsOf(program, CONSUMER)).toContainEqual({
      line: lineOf(consumer, "(case: missing-id-source)"),
      code: unusedDirective,
    });
  });

  test("a removed result type", () => {
    const text = readFileSync(DOOR, "utf8");
    const program = programWith(CONSUMER, consumer, mutated("  ShardRead,\n", "", DOOR, text));
    const found = diagnosticsOf(program, CONSUMER);
    expect(found.some((d) => d.line === lineOf(consumer, "type ShardRead,"))).toBe(true);
  });
});
