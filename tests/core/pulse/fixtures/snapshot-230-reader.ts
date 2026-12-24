/**
 * FROZEN COPY of the 2.3.0 release (change pulse-project-names, design
 * D6 "Upgrade", D11): the checks `readPulseSnapshot` of 2.3.0 runs on the
 * snapshot on disk, kept for the test that a machine still on 2.3.0 takes
 * a snapshot a newer release wrote as its previous one
 * (`tests/core/pulse/snapshot.test.ts`). Only the import paths, the
 * export of the reader under its own name, the dropped index checks and
 * the released constants copied in below differ from the released file;
 * never change it. The constants are copies, not imports of today's: a
 * later release that changes one must not change what this reader of
 * 2.3.0 accepts (`snapshot-230-frozen.test.ts`).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { PulseSnapshot, SnapshotGroupKind } from "../../../../src/core/pulse/types.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";

// The constants of `src/core/pulse/constants.ts` as release 2.3.0 shipped them.
const PULSE_ITEM_KINDS: ReadonlyArray<string> = ["question", "approval", "action", "notice"];
const PULSE_WAITING: ReadonlyArray<string> = ["blocked", "continuing"];
const PULSE_STATES: ReadonlyArray<string> = ["open", "answered", "done", "withdrawn"];
const PULSE_AUTHORITIES: ReadonlyArray<string> = ["human", "agent"];
const PULSE_STATE_DIR = "pulse";
const PULSE_SNAPSHOT_FILE = "board.json";
const PULSE_SNAPSHOT_SCHEMA = 2;

/** `pulseSnapshotPath` of 2.3.0: the snapshot in the board's folder of the device-local state. */
const pulseSnapshotPath = (store: StoreHandle): string =>
  join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The full shape check of a snapshot on disk: every field a reader of the
// snapshot (the diff, the page, the session block, the reply line, the
// change command's payload) takes from it. A file that parses but fails it
// is no snapshot, and the next refresh writes a baseline. The index of
// spellings is checked apart: a file that is missing or fails its check
// names nothing until the next rebuild replaces it.

const isString = (value: unknown): value is string => typeof value === "string";
const isNullableString = (value: unknown): boolean => value === null || isString(value);
const isDate = (value: unknown): boolean => isString(value) && Number.isFinite(Date.parse(value));
const isNullableDate = (value: unknown): boolean => value === null || isDate(value);
const isStringList = (value: unknown): boolean => Array.isArray(value) && value.every(isString);
const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;
const isFiniteNumber = (value: unknown): boolean =>
  typeof value === "number" && Number.isFinite(value);
const isOneOf = (list: ReadonlyArray<string>, value: unknown): boolean =>
  isString(value) && list.includes(value);

const isSnapshotAnswer = (a: unknown): boolean =>
  isRecord(a) &&
  isCount(a["round"]) &&
  isString(a["text"]) &&
  isOneOf(PULSE_AUTHORITIES, a["authority"]) &&
  isDate(a["at"]);

const isSnapshotItem = (i: unknown): boolean =>
  isRecord(i) &&
  isString(i["id"]) &&
  isString(i["number"]) &&
  isStringList(i["former_numbers"]) &&
  typeof i["displaced"] === "boolean" &&
  isNullableString(i["was"]) &&
  isNullableDate(i["was_until"]) &&
  isOneOf(PULSE_ITEM_KINDS, i["kind"]) &&
  isOneOf(PULSE_STATES, i["state"]) &&
  isCount(i["round"]) &&
  (i["waiting"] === null || isOneOf(PULSE_WAITING, i["waiting"])) &&
  isNullableString(i["meanwhile"]) &&
  isNullableString(i["deadline"]) &&
  isString(i["summary"]) &&
  isNullableString(i["details"]) &&
  isString(i["agent"]) &&
  isString(i["device"]) &&
  isDate(i["raised_at"]) &&
  isDate(i["updated_at"]) &&
  isString(i["updated_device"]) &&
  typeof i["stale"] === "boolean" &&
  Array.isArray(i["answers"]) &&
  i["answers"].every(isSnapshotAnswer) &&
  isNullableDate(i["closed_at"]) &&
  isNullableString(i["keep_until"]) &&
  isNullableString(i["checkpoint"]);

const isSnapshotLines = (lines: unknown): boolean =>
  isRecord(lines) &&
  isNullableString(lines["now"]) &&
  isStringList(lines["recent"]) &&
  isStringList(lines["next"]);

const isSnapshotSession = (b: unknown): boolean =>
  isRecord(b) &&
  isNullableString(b["label"]) &&
  isNullableString(b["tag"]) &&
  isString(b["agent"]) &&
  isNullableString(b["session"]) &&
  isSnapshotLines(b["lines"]) &&
  isDate(b["at"]) &&
  isString(b["device"]);

const isSnapshotGroup = (g: unknown): boolean =>
  isRecord(g) &&
  isString(g["project"]) &&
  isNullableString(g["id"]) &&
  isOneOf(SNAPSHOT_GROUP_KINDS, g["kind"]) &&
  isNullableString(g["name"]) &&
  isNullableString(g["letters"]) &&
  Array.isArray(g["sessions"]) &&
  g["sessions"].every(isSnapshotSession) &&
  isCount(g["more_sessions"]) &&
  isRecord(g["open_by_agent"]) &&
  Object.values(g["open_by_agent"]).every(isCount) &&
  Array.isArray(g["items"]) &&
  g["items"].every(isSnapshotItem);

const isSnapshotSource = (entry: unknown): boolean =>
  isRecord(entry) &&
  isFiniteNumber(entry["size"]) &&
  isFiniteNumber(entry["mtime_ms"]) &&
  isFiniteNumber(entry["ctime_ms"]) &&
  typeof entry["settled"] === "boolean";

const isSnapshotCounts = (counts: unknown): boolean =>
  isRecord(counts) &&
  ["groups", "open", "answered", "blocked", "stale", "closed"].every((key) => isCount(counts[key]));

const SNAPSHOT_GROUP_KINDS: ReadonlyArray<SnapshotGroupKind> = ["project", "old", "outside"];

/**
 * The snapshot on disk when it can serve as the previous one: it parses,
 * its schema, store and device are this machine's, and every field has
 * its shape; `null` otherwise. A snapshot of schema 1 (2.2.0 and the
 * builds before the session blocks of design D11) is none: the next
 * rebuild is a baseline and replaces it.
 */
export function readPulseSnapshot230(store: StoreHandle): PulseSnapshot | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(pulseSnapshotPath(store), "utf8"));
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    parsed["schema"] !== PULSE_SNAPSHOT_SCHEMA ||
    parsed["store_id"] !== store.storeId ||
    parsed["device"] !== store.device ||
    !isDate(parsed["built_at"]) ||
    !isString(parsed["language"]) ||
    !isNullableDate(parsed["last_change_at"]) ||
    !isNullableDate(parsed["next_change_at"]) ||
    !isRecord(parsed["source"]) ||
    !Object.values(parsed["source"]).every(isSnapshotSource) ||
    !isSnapshotCounts(parsed["counts"]) ||
    !Array.isArray(parsed["groups"]) ||
    !parsed["groups"].every(isSnapshotGroup) ||
    typeof parsed["language_seeded"] !== "boolean" ||
    typeof parsed["notice"] !== "boolean" ||
    !isNullableString(parsed["generation"])
  ) {
    return null;
  }
  return parsed as unknown as PulseSnapshot;
}
