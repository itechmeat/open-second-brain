import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * A pulse snapshot file whose item carries a malformed `diff` (design D5,
 * D15): no `diff`, a `diff` that is not an array, or an array holding
 * something that is not a record. The reader takes such a file as no
 * snapshot, so the refresh writes a baseline instead of throwing on the
 * array methods the cheap check and the diff call on `item.diff`. A valid
 * snapshot still reads exactly as before.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_SNAPSHOT_FILE, PULSE_STATE_DIR } from "../../../src/core/pulse/constants.ts";
import { pulseWrite, type PulseWriteAnswer } from "../../../src/core/pulse/handler.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";
const stores: TestStore[] = [];
let store: TestStore;
let handle: StoreHandle;

beforeEach(() => {
  store = makeTestStore("o2b-pulse-snapshot-diff-");
  stores.push(store);
  handle = openStore({ root: store.root, device: DEVICE });
});
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller = {
  project: repoProject("alpha"),
  agent: "agent-1",
  session: null,
  authority: "agent",
} as const;

function raise(summary: string): string {
  const answer: PulseWriteAnswer = withDeviceId(DEVICE, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText({
        changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
      }),
    ),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

const snapshotPath = (): string =>
  join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE);

/** Apply `spoil` to the first item of the snapshot on disk and write the file back. */
function spoilItem(spoil: (item: Record<string, unknown>) => void): void {
  const doc = JSON.parse(readFileSync(snapshotPath(), "utf8")) as {
    groups: { items: Record<string, unknown>[] }[];
  };
  spoil(doc.groups[0]!.items[0]!);
  writeFileSync(snapshotPath(), `${JSON.stringify(doc)}\n`);
}

const refresh = () => refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: () => Date.now() });

/**
 * The spoiled file reads as no snapshot, the refresh recovers without
 * throwing by writing a baseline, and the rewritten snapshot reads again
 * with the item and its diff intact.
 */
function expectBaselineRecovery(): void {
  expect(readPulseSnapshot(handle)).toBeNull();
  const result = refresh();
  expect(result.rebuilt).toBe(true);
  expect(result.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
  const rewritten = readPulseSnapshot(handle);
  expect(rewritten).not.toBeNull();
  const item = rewritten!.groups[0]!.items[0]!;
  expect(item.summary).toBe("Which database?");
  expect(Array.isArray(item.diff)).toBe(true);
  expect(item.diff[0]).toMatchObject({ op: "raised" });
}

describe("a pulse snapshot item with a malformed diff", () => {
  test("a valid snapshot still reads, with its diff entries", () => {
    raise("Which database?");
    const snapshot = readPulseSnapshot(handle);
    expect(snapshot).not.toBeNull();
    const item = snapshot!.groups[0]!.items[0]!;
    expect(item.summary).toBe("Which database?");
    expect(item.diff).toHaveLength(1);
    expect(item.diff[0]).toMatchObject({ op: "raised", text: "The item changed for this test." });
    expect(refresh().rebuilt).toBe(false);
  });

  test("an item without diff is no snapshot and the refresh writes a baseline", () => {
    raise("Which database?");
    spoilItem((item) => {
      delete item["diff"];
    });
    expectBaselineRecovery();
  });

  test("a diff that is not an array is no snapshot and the refresh writes a baseline", () => {
    raise("Which database?");
    spoilItem((item) => {
      item["diff"] = "not-an-array";
    });
    expectBaselineRecovery();
  });

  test("an entry of an earlier release, without its later fields, still reads", () => {
    raise("Which database?");
    spoilItem((item) => {
      const [entry] = item["diff"] as Array<Record<string, unknown>>;
      for (const key of [
        "spoken_text",
        "language",
        "fixed",
        "via",
        "authority",
        "answer",
        "reason",
        "sentence_key",
        "sentence_values",
      ])
        delete entry![key];
    });
    const snapshot = readPulseSnapshot(handle);
    expect(snapshot).not.toBeNull();
    const entry = snapshot!.groups[0]!.items[0]!.diff[0]!;
    expect(entry).toMatchObject({ op: "raised", text: "The item changed for this test." });
    expect(entry.spoken_text).toBeNull();
    expect(entry.language).toBeNull();
    expect(entry.fixed).toBe(false);
    expect(entry.via).toBeNull();
    expect(entry.authority).toBeUndefined();
  });

  test("a diff array holding a non-record entry is no snapshot and the refresh writes a baseline", () => {
    raise("Which database?");
    spoilItem((item) => {
      item["diff"] = [null];
    });
    expectBaselineRecovery();
  });
});
