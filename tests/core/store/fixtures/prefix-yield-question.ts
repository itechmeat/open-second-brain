/**
 * The question the tests of `prefix-yield.ts` ask of the `events` stream:
 * the number `n` of every note, in the order the shards hold them.
 */
import type { StreamRef } from "../../../../src/core/store-engine/index.ts";
import {
  readPrefixYields,
  type PrefixYields,
  type YieldQuestion,
} from "../../../../src/core/store/prefix-yield.ts";
import { readStreamRecords } from "../../../../src/core/store/read/stream-read.ts";
import { inspectStore } from "../../../../src/core/store/store-open.ts";

export const EVENTS: StreamRef = { stream: "events" };

export const NUMBERS: YieldQuestion<number[]> = {
  name: "numbers",
  version: 1,
  collect: (kept) => {
    const found = [...(kept ?? [])];
    return {
      add: ({ record, bodyState }) => {
        if (bodyState !== "pending" && typeof record.body["n"] === "number") {
          found.push(record.body["n"]);
        }
      },
      done: () => found,
    };
  },
  parse: (raw) =>
    Array.isArray(raw) && raw.every((n) => typeof n === "number") ? (raw as number[]) : null,
};

/** Ask {@link NUMBERS} of the store at `root` through the memory. */
export function askNumbers(root: string): PrefixYields<number[]> {
  return readPrefixYields(inspectStore(root)!, EVENTS, NUMBERS);
}

/** The same numbers from a full reading of both partitions. */
export function numbersInFull(root: string): number[] {
  return (["shared", "private"] as const).flatMap((partition) =>
    readStreamRecords(root, partition, EVENTS).records.flatMap((record) =>
      typeof record.body["n"] === "number" ? [record.body["n"]] : [],
    ),
  );
}
