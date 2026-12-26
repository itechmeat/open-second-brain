/**
 * The continuity record envelope, pinned as a known answer.
 *
 * This file is what survives the caller-declared `scope` field that the
 * provenance-at-the-boundary wave built and then removed: the golden
 * fixture below was captured from the store BEFORE that field existed and
 * is unchanged by its removal, which is the exact property the removal had
 * to preserve. Nothing here mentions a scope, because nothing in the store
 * has one any more - what is pinned is the envelope every writer produces.
 *
 * Two properties carry it:
 *
 *   - the envelope is NINE fields in one order. `JSON.stringify` emits
 *     insertion order, so a field added anywhere - including at the end -
 *     changes the bytes on disk and fails here. That is the point: a new
 *     envelope field is a schema change, and this test is where it has to
 *     be argued for rather than slipped in. It was eight, and the ninth
 *     was argued: `originChannel` is the server-derived origin channel
 *     (Unit C of the nothing-writes-silently wave), stamped beside `id`
 *     because it is part of the record's header rather than its content.
 *     It reads `unset` in this fixture because a test harness is not one
 *     of the entry points that claims a channel, and `unset` is the
 *     explicit literal for that rather than a guessed `cli`. Per the
 *     evolution rule on `CONTINUITY_SCHEMA_VERSION` an additive optional
 *     field does not bump the version, so `o2b.continuity.v1` stands.
 *   - the dedup id is sha-256 over `kind`, `createdAt`, `sourceRefs` and
 *     `payload`, and NOTHING else. `docs/observability.md` documents that
 *     formula so a reader can reproduce an id; the second assertion below
 *     recomputes it from the documented inputs rather than from the
 *     implementation, so a hidden input silently joining the hash fails
 *     here instead of stranding everyone who reproduced it from the docs.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  appendContinuityRecord,
  buildContinuityRecord,
  continuityLogPath,
  listContinuityRecords,
} from "../../../../src/core/audit/continuity/store.ts";
import { CONTINUITY_SCHEMA_VERSION } from "../../../../src/core/audit/continuity/types.ts";
import { loadNormalizedContinuityRecords } from "../../../../src/core/audit/continuity/read-model.ts";
import type {
  AppendContinuityRecordInput,
  ContinuityRecord,
} from "../../../../src/core/audit/continuity/types.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-record-envelope-"));
  // A legacy Brain/ tree: an unswitched machine (a vault without one is store-only).
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

/** Month shard every fixture below lands in. */
const MONTH = "2026-06";

/** One fixed append input, so every assertion below describes the same write. */
const INPUT: AppendContinuityRecordInput = Object.freeze({
  kind: "recall_telemetry",
  createdAt: "2026-06-14T09:30:00Z",
  sourceRefs: Object.freeze([Object.freeze({ id: "note-a", path: "Brain/notes/a.md" })]),
  payload: Object.freeze({ status: "ok", session_id: "sess-1" }),
});

/**
 * The exact JSONL line {@link INPUT} produces. Pinned as a literal rather
 * than recomputed, because a test that derives its expectation from the
 * implementation cannot notice the implementation moving.
 */
const GOLDEN_LINE =
  '{"schema":"o2b.continuity.v1","id":"ctn_20260614093000_dfa03f037ab006d8",' +
  '"originChannel":"unset","kind":"recall_telemetry","createdAt":"2026-06-14T09:30:00Z",' +
  '"sourceRefs":[{"id":"note-a","path":"Brain/notes/a.md"}],' +
  '"payload":{"status":"ok","session_id":"sess-1"},"private":false,"redacted":false}';

/** The same golden fixture, parsed, for the field-by-field comparison. */
const GOLDEN_RECORD = JSON.parse(GOLDEN_LINE) as ContinuityRecord;

/** Field order of the envelope, in `JSON.stringify` order. */
const GOLDEN_KEYS: ReadonlyArray<string> = Object.freeze([
  "schema",
  "id",
  "originChannel",
  "kind",
  "createdAt",
  "sourceRefs",
  "payload",
  "private",
  "redacted",
]);

/** Read the month shard back as raw lines, so disk is checked, not memory. */
function shardLines(month: string = MONTH): ReadonlyArray<string> {
  return readFileSync(continuityLogPath(vault, month), "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0);
}

describe("continuity record envelope", () => {
  test("an append produces the golden envelope, in memory and byte for byte on disk", () => {
    const record = appendContinuityRecord(vault, INPUT);

    expect({ ...record }).toEqual({ ...GOLDEN_RECORD });
    expect(Object.keys(record)).toEqual([...GOLDEN_KEYS]);
    expect(shardLines()).toEqual([GOLDEN_LINE]);
  });

  test("the dedup id is reproducible from the formula the docs publish", () => {
    // `docs/observability.md`: sha-256 over kind + createdAt + sourceRefs
    // + payload, id-stamped with the digits of createdAt. Recomputed from
    // the documented inputs alone - if anything else enters the hash, an
    // operator reproducing an id from the documentation gets a miss and
    // this assertion is what tells us before they do. `schema` and
    // `originChannel` are both outside it, so neither the version stamp
    // nor the writing channel can re-identify an otherwise identical
    // record.
    const digest = createHash("sha256")
      .update(
        JSON.stringify({
          kind: INPUT.kind,
          createdAt: INPUT.createdAt,
          sourceRefs: INPUT.sourceRefs,
          payload: INPUT.payload,
        }),
        "utf8",
      )
      .digest("hex")
      .slice(0, 16);

    expect(buildContinuityRecord(INPUT, null).id).toBe(`ctn_20260614093000_${digest}`);
  });

  test("the dry-run builder agrees with the append path", () => {
    // `buildContinuityRecord` exists so a caller can predict the write.
    // A field threaded into one path and not the other would break that.
    expect({ ...buildContinuityRecord(INPUT, null) }).toEqual({ ...GOLDEN_RECORD });
  });

  test("the read-model surfaces the envelope with no extra declaration on it", () => {
    appendContinuityRecord(vault, INPUT);
    const [normalized] = loadNormalizedContinuityRecords(vault);
    expect(normalized).toBeDefined();
    expect(normalized!.id).toBe(GOLDEN_RECORD.id);
    expect("scope" in normalized!).toBe(false);
  });
});

describe("the session_entity_mention kind (recall-quality, B1)", () => {
  /**
   * The mined-mention record the session import loop appends. Its shape
   * lives entirely in the payload; the envelope around it is the one
   * every other writer uses.
   */
  const MENTION_INPUT: AppendContinuityRecordInput = Object.freeze({
    kind: "session_entity_mention",
    createdAt: "2026-06-14T09:30:00Z",
    sourceRefs: Object.freeze([Object.freeze({ id: "s1.jsonl:u-0:symbol:SessionStore" })]),
    payload: Object.freeze({
      family: "symbol",
      key: "SessionStore",
      session_ref: "s1.jsonl",
      turn_id: "u-0",
    }),
  });

  test("the new kind rides the same nine-field envelope, on disk byte for byte", () => {
    const record = appendContinuityRecord(vault, MENTION_INPUT);

    expect(Object.keys(record)).toEqual([...GOLDEN_KEYS]);
    const lines = shardLines();
    expect(lines.length).toBe(1);
    const onDisk = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(Object.keys(onDisk)).toEqual([...GOLDEN_KEYS]);
    expect(onDisk["kind"]).toBe("session_entity_mention");
    expect(lines[0]).toContain('"kind":"session_entity_mention"');
  });

  test("an additive record kind does not bump the continuity schema version", () => {
    const record = appendContinuityRecord(vault, MENTION_INPUT);
    expect(record.schema).toBe(CONTINUITY_SCHEMA_VERSION);
    expect(CONTINUITY_SCHEMA_VERSION).toBe("o2b.continuity.v1");
  });

  test("the kind round-trips through the typed filter", () => {
    appendContinuityRecord(vault, MENTION_INPUT);
    const filtered = listContinuityRecords(vault, { kind: "session_entity_mention" });
    expect(filtered.length).toBe(1);
    expect(filtered[0]!.payload["key"]).toBe("SessionStore");
  });
});
