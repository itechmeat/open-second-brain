import { describe, expect, test } from "bun:test";

import {
  BLOB_REF_KEY,
  ENVELOPE_FIELDS,
  STORE_FORMAT_VERSION,
} from "../../../src/core/store-engine/index.ts";
import {
  BODY_TOO_DEEP_REASON,
  bodyChecksum,
  bodyTooDeep,
  canonicalBodyText,
  isBlobRef,
  isRecordLabel,
  RECORD_KIND_RE,
} from "../../../src/core/store-engine/index.ts";
import { buildRecord } from "../../../src/core/store/envelope.ts";
import {
  compareRecords,
  EnvelopeError,
  verifyEnvelope,
} from "../../../src/core/store-engine/index.ts";
import {
  buildRecord as engineBuildRecord,
  isUlid,
  verifyEnvelope as engineVerifyEnvelope,
  type RecordBody,
} from "../../../src/core/store-engine/index.ts";
import { sha256Hex } from "../../../src/core/integrity/index.ts";
import { newUlid, ulidTime } from "../../../src/core/store/ulid.ts";

describe("ulid", () => {
  test("is 26 Crockford base32 characters carrying the time", () => {
    const id = newUlid(1_762_400_000_123);
    expect(isUlid(id)).toBe(true);
    expect(ulidTime(id)).toBe(1_762_400_000_123);
  });

  test("ids issued in one millisecond are unique and strictly increasing", () => {
    const ids = Array.from({ length: 500 }, () => newUlid(1_762_400_000_000));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.toSorted()).toEqual(ids);
  });

  test("rejects malformed ids", () => {
    for (const bad of [
      "",
      "01ARZ3NDEKTSV4RRFFQ69G5FA",
      "01ARZ3NDEKTSV4RRFFQ69G5FAVU",
      "01arz3ndektsv4rrffq69g5fav",
      "01ARZ3NDEKTSV4RRFFQ69G5FAI",
    ]) {
      expect(isUlid(bad)).toBe(false);
    }
  });
});

describe("body checksum", () => {
  test("ignores key order, so a re-serialised body still verifies", () => {
    expect(bodyChecksum({ a: 1, b: { c: [1, 2], d: "x" } })).toBe(
      bodyChecksum({ b: { d: "x", c: [1, 2] }, a: 1 }),
    );
  });

  test("is a lowercase sha256 hex", () => {
    expect(bodyChecksum({})).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("record envelope", () => {
  const base = {
    hlc: { physical: 1_762_400_000_000, counter: 2 },
    device: "dev-a",
    agent: "claude-devbox-agent",
    kind: "feedback",
    scope: "writing",
    topic: null,
    body: { principle: "No exclamation marks in docs", when: new Date(0) },
  };

  test("carries every envelope field in the documented order, and verifies", () => {
    const record = buildRecord(base);
    expect(Object.keys(record)).toEqual([...ENVELOPE_FIELDS]);
    expect(record.v).toBe(STORE_FORMAT_VERSION);
    expect(record.hlc).toBe("1762400000000.2");
    expect(isUlid(record.id)).toBe(true);
    const reparsed = JSON.parse(JSON.stringify(record)) as unknown;
    expect(verifyEnvelope(reparsed)).toEqual({ ok: true, record });
  });

  test("stores the JSON form of the body, so values like dates verify after a round trip", () => {
    const record = buildRecord(base);
    expect(record.body).toEqual({
      principle: "No exclamation marks in docs",
      when: "1970-01-01T00:00:00.000Z",
    });
  });

  test("a tampered body fails verification", () => {
    const record = JSON.parse(JSON.stringify(buildRecord(base))) as Record<string, unknown>;
    (record["body"] as Record<string, unknown>)["principle"] = "changed";
    expect(verifyEnvelope(record)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("checksum"),
    });
  });

  test("a missing field fails verification", () => {
    const record = JSON.parse(JSON.stringify(buildRecord(base))) as Record<string, unknown>;
    delete record["agent"];
    expect(verifyEnvelope(record)).toMatchObject({ ok: false });
  });

  // Folds and digests must agree across platforms, so a Windows reader
  // accepts what a POSIX peer named `nul` wrote (this runs in the Windows job).
  test("a record from a device named like a Windows device verifies on every platform", () => {
    const record = buildRecord({ ...base, device: "nul" });
    const reparsed = JSON.parse(JSON.stringify(record)) as unknown;
    expect(verifyEnvelope(reparsed)).toEqual({ ok: true, record });
  });

  test("an unknown version is reported apart from corruption", () => {
    const record = JSON.parse(JSON.stringify(buildRecord(base))) as Record<string, unknown>;
    record["v"] = STORE_FORMAT_VERSION + 1;
    expect(verifyEnvelope(record)).toMatchObject({
      ok: false,
      unknownVersion: STORE_FORMAT_VERSION + 1,
    });
  });

  test("verification refuses labels and blob references that building would never write", () => {
    const line = (over: Record<string, unknown>): Record<string, unknown> => ({
      ...(JSON.parse(JSON.stringify(buildRecord(base))) as Record<string, unknown>),
      ...over,
    });
    expect(verifyEnvelope(line({ agent: "a".repeat(201) }))).toMatchObject({ ok: false });
    expect(verifyEnvelope(line({ agent: "two\nlines" }))).toMatchObject({ ok: false });
    expect(verifyEnvelope(line({ scope: "" }))).toMatchObject({ ok: false });
    expect(verifyEnvelope(line({ scope: "s".repeat(201) }))).toMatchObject({ ok: false });
    expect(verifyEnvelope(line({ scope: null }))).toMatchObject({ ok: true });
    const record = buildRecord(base);
    for (const bytes of [-1, 1.5]) {
      const spilled = { ...record, body: { [BLOB_REF_KEY]: record.sum, bytes } };
      expect(verifyEnvelope(JSON.parse(JSON.stringify(spilled)))).toMatchObject({ ok: false });
    }
    const valid = { ...record, body: { [BLOB_REF_KEY]: record.sum, bytes: 10 } };
    expect(verifyEnvelope(JSON.parse(JSON.stringify(valid)))).toMatchObject({ ok: true });
  });

  test("refuses invalid input when building", () => {
    expect(() => buildRecord({ ...base, device: "" })).toThrow(EnvelopeError);
    expect(() => buildRecord({ ...base, device: "sync-conflict-x" })).toThrow(EnvelopeError);
    expect(() => buildRecord({ ...base, kind: "Not A Kind" })).toThrow(EnvelopeError);
    expect(() => buildRecord({ ...base, agent: " " })).toThrow(EnvelopeError);
    expect(() => buildRecord({ ...base, topic: "not-a-ulid" })).toThrow(EnvelopeError);
    expect(() => buildRecord({ ...base, body: { [BLOB_REF_KEY]: "x" } })).toThrow(EnvelopeError);
  });

  test("fold order is hlc, then device, then id", () => {
    const a = buildRecord({ ...base, hlc: { physical: 10, counter: 0 }, device: "dev-b" });
    const b = buildRecord({ ...base, hlc: { physical: 10, counter: 0 }, device: "dev-a" });
    const c = buildRecord({ ...base, hlc: { physical: 9, counter: 5 }, device: "dev-z" });
    expect([a, b, c].toSorted(compareRecords).map((r) => r.device)).toEqual([
      "dev-z",
      "dev-a",
      "dev-b",
    ]);
  });
});

// Recorded vectors of the checks of a record. They were recorded while the
// older record file and the store engine each held a copy of these checks;
// the engine holds the only one now and the older file hands it on. Each
// vector asks the check by its name and shows what the engine builds or
// refuses with it.

const ID = "01HZZZZZZZZZZZZZZZZZZZZZZZ";
const DEVICE = "dev-0123456789abcdef";
const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);
const TOO_DEEP = "body nests deeper than 64 levels";

/** What a writer hands to the engine, with one field changed by a vector. */
function engineRecord(change: Record<string, unknown> = {}) {
  const input = {
    hlc: { physical: 1_700_000_000_000, counter: 0 },
    device: DEVICE,
    agent: "agent",
    kind: "note",
    scope: null,
    topic: null,
    body: {},
    ...change,
  };
  return engineBuildRecord(input as Parameters<typeof engineBuildRecord>[0], ID);
}

/** The engine's reason against a stored line with `change`, or `null` when the line is valid. */
function engineReason(change: Record<string, unknown>): string | null {
  const check = engineVerifyEnvelope({ ...engineRecord(), ...change });
  return check.ok ? null : check.reason;
}

/** An object that nests `depth` levels, itself the first. */
function nested(depth: number, list = false): RecordBody {
  let value: unknown = {};
  for (let level = 2; level < depth; level += 1) value = list ? [value] : { a: value };
  return { a: value };
}

describe("the id of a record", () => {
  const input = {
    hlc: { physical: 1_700_000_000_000, counter: 0 },
    device: DEVICE,
    agent: "agent",
    kind: "note",
    body: {},
  };

  test.each([
    ["device", { device: "" }],
    ["agent", { agent: " " }],
    ["kind", { kind: "Not A Kind" }],
    ["scope", { scope: "two\nlines" }],
    ["topic", { topic: "not-a-ulid" }],
    ["body", { body: nested(65) }],
  ])("is not minted when the %s is refused", (_name, change) => {
    let minted = 0;
    const mint = (): string => {
      minted += 1;
      return ID;
    };
    expect(() => engineBuildRecord({ ...input, ...change }, mint)).toThrow(EnvelopeError);
    expect(minted).toBe(0);
    expect(engineBuildRecord(input, mint).id).toBe(ID);
    expect(minted).toBe(1);
  });

  test("is the one the caller gives", () => {
    expect(buildRecord({ ...input, id: ID }).id).toBe(ID);
  });
});

describe("the text and the checksum of a body", () => {
  test.each([
    ["no keys", {}, "{}", "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"],
    [
      "keys out of order at two levels",
      { b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } },
      `{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}`,
      "76aa76d553c645f69dc7fdd1677b11e51e7ea839d2d9a7e021b41af7d7cf5a06",
    ],
    [
      "text beyond ASCII and escapes",
      { text: 'D\u00e9j\u00e0 vu\n"\\', n: -0.5, t: true },
      `{"n":-0.5,"t":true,"text":"D\u00e9j\u00e0 vu\\n\\"\\\\"}`,
      "77349b737ca56f5c18698ae8fde1b1010161531ad8731ecf883c27612f01087c",
    ],
  ])("%s", (_name, body, text, sum) => {
    expect(canonicalBodyText(body)).toBe(text);
    expect(bodyChecksum(body)).toBe(sum);
    // The engine hashes its own text of the body, so an equal sum is an equal text.
    expect(engineRecord({ body }).sum).toBe(sum);
    expect(sha256Hex(text)).toBe(sum);
    expect(engineReason({ body, sum })).toBeNull();
    expect(engineReason({ body, sum: HASH })).toBe("checksum mismatch");
  });
});

describe("the depth of a body", () => {
  test.each([
    ["64 objects", nested(64), false],
    ["65 objects", nested(65), true],
    ["64 levels of lists in an object", nested(64, true), false],
    ["65 levels of lists in an object", nested(65, true), true],
  ])("%s", (_name, body, deep) => {
    expect(bodyTooDeep(body)).toBe(deep);
    expect(BODY_TOO_DEEP_REASON).toBe(TOO_DEEP);
    expect(engineReason({ body, sum: bodyChecksum(body) })).toBe(deep ? TOO_DEEP : null);
    if (deep) expect(() => engineRecord({ body })).toThrow(`record ${TOO_DEEP}`);
    else expect(engineRecord({ body }).body).toEqual(body);
  });
});

describe("a reference to a blob", () => {
  test.each([
    ["a hash and a size", { $blob: HASH, bytes: 12 }, true],
    ["a size of zero", { $blob: HASH, bytes: 0 }, true],
    ["a negative size", { $blob: HASH, bytes: -1 }, false],
    ["a fraction", { $blob: HASH, bytes: 1.5 }, false],
    ["a size past the safe integers", { $blob: HASH, bytes: 2 ** 53 }, false],
    ["a size as text", { $blob: HASH, bytes: "12" }, false],
    ["no size", { $blob: HASH }, false],
    ["a third key", { $blob: HASH, bytes: 12, more: 1 }, false],
    ["a hash that is no text", { $blob: 1, bytes: 12 }, false],
  ])("%s", (_name, body: RecordBody, reference) => {
    expect(isBlobRef(body)).toBe(reference);
    // A reference is judged by its hash, any other body by its own checksum.
    expect(engineReason({ body, sum: OTHER_HASH })).toBe(
      reference ? "checksum mismatch: blob reference does not match sum" : "checksum mismatch",
    );
    expect(engineReason({ body, sum: HASH })).toBe(reference ? null : "checksum mismatch");
  });
});

describe("a label", () => {
  test.each([
    ["one character", "a", true],
    ["200 characters", "a".repeat(200), true],
    ["201 characters", "a".repeat(201), false],
    ["a line feed", "a\nb", false],
    ["a carriage return", "a\rb", false],
    ["a tab", "a\tb", true],
    ["blanks at the ends", " a ", true],
    ["no character", "", false],
    ["blanks alone", " \t ", false],
    ["a number", 7, false],
  ])("%s", (_name, label: unknown, valid) => {
    expect(isRecordLabel(label)).toBe(valid);
    expect(engineReason({ agent: label })).toBe(valid ? null : "invalid agent");
    expect(engineReason({ scope: label })).toBe(valid ? null : "invalid scope");
    if (valid) expect(engineRecord({ agent: label, scope: label }).agent).toBe(label as string);
    else expect(() => engineRecord({ agent: label })).toThrow("agent");
  });
});

describe("a kind", () => {
  test.each([
    ["64 characters", `a${"b".repeat(63)}`, true],
    ["65 characters", `a${"b".repeat(64)}`, false],
    ["words and digits", "note-2-more", true],
    ["a digit first", "2note", false],
    ["a capital", "Note", false],
    ["no character", "", false],
  ])("%s", (_name, kind, valid) => {
    expect(RECORD_KIND_RE.test(kind)).toBe(valid);
    expect(engineReason({ kind })).toBe(valid ? null : "invalid kind");
  });
});
