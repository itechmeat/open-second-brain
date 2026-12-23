/**
 * The label rule of the record builder is the reader's: every label
 * (`agent`, `scope`) that `isRecordLabel` accepts is built by the shared
 * builder, appended through the door and through the legacy appender,
 * and read back; every label it refuses is refused by both builders with
 * the legacy writer's messages. Labels with surrounding whitespace, a tab
 * or another control character other than CR and LF are accepted, as
 * they were before the builder moved into the engine.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { appendRecord as legacyAppendRecord } from "../../../src/core/store/appender.ts";
import { buildRecord as legacyBuildRecord } from "../../../src/core/store/envelope.ts";
import { isRecordLabel as legacyIsRecordLabel } from "../../../src/core/store-engine/index.ts";
import { readShard as legacyReadShard } from "../../../src/core/store/reader.ts";
import {
  appendRecord,
  buildRecord,
  createStoreResources,
  EnvelopeError,
  openStore,
  readShard,
  verifyEnvelope,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { initDoor, place, recordId, STORE_A, writeContext } from "./fixtures.ts";

const mkTemp = tempDirs();
const JAN = Date.UTC(2026, 0, 15, 12, 0, 0);
const REL = "events/dev-a/2026-01.jsonl";
const HLC = { physical: JAN, counter: 0 };

/** Labels around every edge of the rule, accepted and refused. */
const LABELS: ReadonlyArray<string> = [
  "tester",
  "@operator",
  "tester ",
  " tester",
  "  padded  ",
  "a\tb",
  "\ttab first",
  "x\u0001y",
  "x\u007fy",
  "x\u001by",
  "\u00a0nbsp\u00a0",
  "Élodie arrive à Paris ce soir",
  "a".repeat(200),
  " ".repeat(199) + "a",
  "a".repeat(201),
  "",
  " ",
  "\t",
  "a\nb",
  "a\rb",
  "trailing\n",
  "\r\n",
];

/** A valid record whose labels each case replaces. */
const BASE_RECORD = buildRecord(
  { hlc: HLC, device: "dev-a", agent: "tester", kind: "note-set", scope: null, body: { n: 1 } },
  recordId(9),
);

/** Whether the engine's reader accepts `label` as a line's agent and as its scope. */
function isRecordLabel(label: string): boolean {
  const asAgent = verifyEnvelope({ ...BASE_RECORD, agent: label }).ok;
  const asScope = verifyEnvelope({ ...BASE_RECORD, scope: label }).ok;
  expect({ label, asScope }).toEqual({ label, asScope: asAgent });
  return asAgent;
}

/** The legacy writer's message for a refused label, as it gave it before the move. */
function legacyMessage(name: string, value: string): string {
  if (value.trim() === "" || value.length > 200) {
    return `record ${name} must be a non-empty string of at most 200 characters`;
  }
  return `record ${name} must be one line`;
}

function builderError(build: () => unknown): unknown {
  try {
    build();
  } catch (err) {
    return err;
  }
  return undefined;
}

describe("the record builder keeps the reader's label rule", () => {
  test("the engine reader and the legacy predicate judge every label alike", () => {
    for (const label of LABELS) {
      expect({ label, accepted: legacyIsRecordLabel(label) }).toEqual({
        label,
        accepted: isRecordLabel(label),
      });
    }
    expect(LABELS.filter((l) => isRecordLabel(l)).length).toBeGreaterThan(8);
    expect(LABELS.filter((l) => !isRecordLabel(l)).length).toBeGreaterThan(6);
  });

  test("every accepted label is built as agent and scope by both builders", () => {
    for (const label of LABELS.filter((l) => isRecordLabel(l))) {
      const input = { hlc: HLC, device: "dev-a", agent: label, kind: "note-set", scope: label };
      const built = buildRecord({ ...input, body: { n: 1 } }, recordId(1));
      expect({ agent: built.agent, scope: built.scope }).toEqual({ agent: label, scope: label });
      expect(verifyEnvelope(built).ok).toBe(true);
      const legacy = legacyBuildRecord({ ...input, body: { n: 1 }, id: recordId(2) });
      expect({ agent: legacy.agent, scope: legacy.scope }).toEqual({ agent: label, scope: label });
    }
  });

  test("every refused label is refused by both builders with the legacy message", () => {
    for (const label of LABELS.filter((l) => !isRecordLabel(l))) {
      for (const name of ["agent", "scope"] as const) {
        const input = {
          hlc: HLC,
          device: "dev-a",
          kind: "note-set",
          agent: name === "agent" ? label : "tester",
          scope: name === "scope" ? label : null,
          body: { n: 1 },
        };
        const engineErr = builderError(() => buildRecord(input, recordId(1)));
        const legacyErr = builderError(() => legacyBuildRecord({ ...input, id: recordId(2) }));
        expect(engineErr).toBeInstanceOf(EnvelopeError);
        expect(legacyErr).toBeInstanceOf(EnvelopeError);
        const expected = legacyMessage(name, label);
        expect({ label, message: (engineErr as Error).message }).toEqual({
          label,
          message: expected,
        });
        expect({ label, message: (legacyErr as Error).message }).toEqual({
          label,
          message: expected,
        });
      }
    }
  });

  test("every accepted label is written through the door and the legacy appender and read back", () => {
    const where = place(mkTemp, "o2b-door-labels-");
    initDoor(where, { storeId: STORE_A });
    const resources = createStoreResources();
    const handle = openStore(writeContext(where, { resources, now: () => JAN }));
    const legacyStore = {
      root: where.root,
      storeId: STORE_A,
      device: "dev-a",
      deviceStateDir: join(where.storesStateDir, STORE_A),
      partitions: new Set<"shared" | "private">(["shared", "private"]),
    };
    const accepted = LABELS.filter((l) => isRecordLabel(l));
    const written: string[] = [];
    try {
      for (const label of accepted) {
        const input = {
          partition: "shared" as const,
          stream: "events" as const,
          kind: "note-set",
          agent: label,
          scope: label,
          body: { text: "label" },
        };
        written.push(appendRecord(handle, input).record.id);
        written.push(legacyAppendRecord(legacyStore, input, { now: () => JAN }).record.id);
      }
      const read = readShard(handle, "shared", REL).records.map((r) => r.record);
      expect(read.map((r) => r.id).toSorted()).toEqual(written.toSorted());
      const labels = read.map((r) => r.agent);
      for (const label of accepted) {
        expect(labels.filter((l) => l === label).length).toBe(2);
      }
      const legacyRead = legacyReadShard(join(where.root, "shared", REL));
      expect(legacyRead.records.length).toBe(written.length);
    } finally {
      handle.close();
      resources.close();
    }
  });
});
