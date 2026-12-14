/**
 * The door of the store engine exposes exactly the Part 1 subset of design
 * Decision 2 (Decision 9): the same names at run time and to the type
 * checker, the same kinds, the same signatures, and a type contract that
 * rejects a location or a service left out, a legacy descriptor passed as
 * a live handle and an append, which this part does not have.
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

/** The values of the Part 1 door, from the design's table. */
const VALUES = [
  "ENVELOPE_RULES_VERSION",
  "EnvelopeError",
  "HLC_MAX_DRIFT_MS",
  "HLC_ZERO",
  "HeldPartitionLostError",
  "LinkedVaultStoreFolderError",
  "LockBusyError",
  "NoStoreError",
  "PartitionUnavailableError",
  "RecordTooLargeError",
  "RelocatedStoreUnavailableError",
  "StoreClosedError",
  "StoreIdentityError",
  "StoreInitRefusal",
  "StoreOpenError",
  "StoreUnsafePathError",
  "VERIFIED_PREFIXES_BLOCK_BYTES",
  "VERIFIED_PREFIXES_EAGER_LINES",
  "VERIFIED_PREFIXES_LAYOUT",
  "VERIFIED_PREFIXES_VERIFIER",
  "compareHlc",
  "compareRecords",
  "createStoreResources",
  "flushVerifiedPrefixes",
  "formatHlc",
  "inspectStore",
  "isTornObjectPrefix",
  "isUlid",
  "latestRetirements",
  "listShardFiles",
  "listShards",
  "maxHlc",
  "noteObservedClock",
  "observedClockFloor",
  "openStoreReadOnly",
  "parseHlc",
  "prepareRecords",
  "readShard",
  "readShardFile",
  "receiveHlc",
  "receiveRaises",
  "scanShard",
  "scanShardFile",
  "sendHlc",
  "shardRelPath",
  "verifiedPrefixStats",
  "verifyEnvelope",
];

/** The types of the Part 1 door, from the design's table. */
const TYPES = [
  "BodyState",
  "Compaction",
  "EnvelopeCheck",
  "Hlc",
  "IdConflict",
  "PrefixTrustMode",
  "PreparedRecords",
  "ReadOnlyStoreContext",
  "ReadOnlyStoreHandle",
  "ReadRecord",
  "ReadShardOptions",
  "RecordBody",
  "RelocationRefused",
  "ShardDiagnostic",
  "ShardDiagnosticKind",
  "ShardEntry",
  "ShardFileOptions",
  "ShardFileTrust",
  "ShardRead",
  "ShardScan",
  "StoreInitRefusalReason",
  "StoreInspection",
  "StoreLocation",
  "StorePartition",
  "StoreReadServices",
  "StoreRecord",
  "StoreResources",
  "StoreStream",
  "StreamRef",
  "VerifiedPrefixStats",
];

/** The signature of every function of the door, as the type checker prints it. */
const SIGNATURES: Record<string, string> = {
  compareHlc: "(a: Hlc, b: Hlc) => number",
  compareRecords: "(a: StoreRecord, b: StoreRecord) => number",
  createStoreResources: "() => StoreResources",
  flushVerifiedPrefixes: "(resources: StoreResources) => void",
  formatHlc: "(clock: Hlc) => string",
  inspectStore: "(location: StoreLocation) => StoreInspection | null",
  isTornObjectPrefix: "(text: string) => boolean",
  isUlid: "(value: unknown) => value is string",
  latestRetirements: "(records: readonly StoreRecord[]) => Map<string, StoreRecord>",
  listShardFiles: "(partitionRoot: string, ref: StreamRef) => ShardEntry[]",
  listShards:
    '(handle: ReadOnlyStoreHandle, partition: "shared" | "private", ref: StreamRef) => ShardEntry[]',
  maxHlc: "(a: Hlc, b: Hlc) => Hlc",
  noteObservedClock:
    "(resources: StoreResources, store: StoreLocation & { readonly storeId: string; }, clock: Hlc) => void",
  observedClockFloor:
    "(resources: StoreResources, store: StoreLocation & { readonly storeId: string; }) => Hlc | null",
  openStoreReadOnly: "(context: ReadOnlyStoreContext) => ReadOnlyStoreHandle",
  parseHlc: "(text: string) => Hlc | null",
  prepareRecords: "(input: Iterable<StoreRecord>) => PreparedRecords",
  readShard:
    '(handle: ReadOnlyStoreHandle, partition: "shared" | "private", rel: string, options?: ReadShardOptions | undefined) => ShardRead',
  readShardFile: "(path: string, options?: ShardFileOptions | undefined) => ShardRead",
  receiveHlc: "(local: Hlc, remote: Hlc, wallMs: number) => Hlc",
  receiveRaises: "(local: Hlc, remote: Hlc, wallMs: number) => boolean",
  scanShard:
    '(handle: ReadOnlyStoreHandle, partition: "shared" | "private", rel: string, options: ReadShardOptions, onRecord: (record: ReadRecord) => void) => ShardScan',
  scanShardFile:
    "(path: string, options: ShardFileOptions, onRecord: (record: ReadRecord) => void) => ShardScan",
  sendHlc: "(local: Hlc, wallMs: number) => Hlc",
  shardRelPath: "(ref: StreamRef, device: string, month: string) => string",
  verifiedPrefixStats: "(resources: StoreResources) => VerifiedPrefixStats",
  verifyEnvelope: "(value: unknown) => EnvelopeCheck",
};

const HERE = dirname(fileURLToPath(import.meta.url));
/** The synthetic consumer: served from memory, never written. */
const CONSUMER = resolve(HERE, "door-consumer.virtual.ts");

const consumer = `import {
  createStoreResources,
  flushVerifiedPrefixes,
  inspectStore,
  listShardFiles,
  listShards,
  noteObservedClock,
  observedClockFloor,
  openStoreReadOnly,
  readShard,
  readShardFile,
  scanShard,
  scanShardFile,
  verifiedPrefixStats,
  type Hlc,
  type ReadOnlyStoreContext,
  type ReadOnlyStoreHandle,
  type ShardEntry,
  type ShardRead,
  type ShardScan,
  type StoreInspection,
  type StoreLocation,
  type StoreResources,
  type VerifiedPrefixStats,
} from "../../../src/core/store-engine/index.ts";
import type { StoreHandle as LegacyStoreHandle } from "../../../src/core/store/store-open.ts";

declare const legacy: LegacyStoreHandle;
const resources: StoreResources = createStoreResources();
const location: StoreLocation = { root: "/s", storesStateDir: "/t" };
const context: ReadOnlyStoreContext = { ...location, resources, now: () => 0, prefixTrust: "off" };
const handle: ReadOnlyStoreHandle = openStoreReadOnly(context);
const found: StoreInspection | null = inspectStore(location);
const listed: ShardEntry[] = listShards(handle, "shared", { stream: "events" });
const read: ShardRead = readShard(handle, "shared", "events/dev/2026-01.jsonl");
const scanned: ShardScan = scanShard(handle, "private", "events/dev/2026-01.jsonl", {}, () => {});
const files: ShardEntry[] = listShardFiles("/s/shared", { stream: "events" });
const file: ShardRead = readShardFile("/s/x.jsonl", { trust: { resources, prefixTrust: "once" } });
const fileScan: ShardScan = scanShardFile("/s/x.jsonl", {}, () => {});
const store = { ...location, storeId: "01HZX5K6V3N1A2B3C4D5E6F7G8" };
noteObservedClock(resources, store, { physical: 1, counter: 0 });
const floor: Hlc | null = observedClockFloor(resources, store);
const stats: VerifiedPrefixStats = verifiedPrefixStats(resources);
flushVerifiedPrefixes(resources);
handle.close();
resources.close();
void [found, listed, read, scanned, files, file, fileScan, floor, stats];

// @ts-expect-error a location needs its root (case: missing-root)
inspectStore({ storesStateDir: "/t" });
// @ts-expect-error a read-only context needs its resources (case: missing-service)
openStoreReadOnly({ ...location, now: () => 0, prefixTrust: "off" });
// @ts-expect-error a read-only context takes no device (case: device)
openStoreReadOnly({ ...context, device: "dev" });
// @ts-expect-error a legacy descriptor is no live handle (case: legacy)
readShard(legacy, "shared", "events/dev/2026-01.jsonl");
// @ts-expect-error this part of the door has no append (case: append)
import { appendRecord } from "../../../src/core/store-engine/index.ts";
void appendRecord;
`;

describe("the door of the store engine", () => {
  test("exports exactly the Part 1 values at run time", () => {
    expect(Object.keys(door).toSorted()).toEqual(VALUES.toSorted());
  });

  test("exports exactly the Part 1 values and types to the type checker, with their signatures", () => {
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
  });

  test("a removed result type", () => {
    const text = readFileSync(DOOR, "utf8");
    const program = programWith(CONSUMER, consumer, mutated("  ShardRead,\n", "", DOOR, text));
    const found = diagnosticsOf(program, CONSUMER);
    expect(found.some((d) => d.line === lineOf(consumer, "type ShardRead,"))).toBe(true);
  });
});
