/**
 * The latest human retirement of each device (FORMAT.md, "Order and
 * folds"): a pure leaf over records already read, shared through the door
 * so seen-shard exemptions and the device roster agree.
 */

import { AUTHORITY_FIELD, DEVICE_RETIRE_KIND } from "../store/constants.ts";
import { compareRecords, type StoreRecord } from "./envelope.ts";
import { isValidDeviceId } from "./ids.ts";

function isRetire(record: StoreRecord): boolean {
  const device = record.body["device"];
  return (
    record.kind === DEVICE_RETIRE_KIND &&
    record.body[AUTHORITY_FIELD] === "human" &&
    typeof device === "string" &&
    isValidDeviceId(device)
  );
}

/** The latest human retirement of each device, in fold order. */
export function latestRetirements(records: ReadonlyArray<StoreRecord>): Map<string, StoreRecord> {
  const out = new Map<string, StoreRecord>();
  for (const record of records.filter(isRetire).toSorted(compareRecords)) {
    out.set(record.body["device"] as string, record);
  }
  return out;
}
