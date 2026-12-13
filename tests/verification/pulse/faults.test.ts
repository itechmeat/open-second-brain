/**
 * The seeded faults of the pulse rows (task 4.2): a clean staged copy of
 * `fold.ts` loads as a distinct module and agrees with the checkout on
 * every property and replay, and each row's patch makes that row's own
 * property fail with its named wrong result, reproducibly, and a kept
 * trace of the row fail. The checkout's files stay as they were.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { sha256Hex } from "../../../src/core/integrity/index.ts";
import { PULSE_ROWS, WRONG_RESULTS } from "./matrix.ts";
import {
  CHECKOUT_FOLD,
  FAULTS_DIR_NAME,
  PROTOCOL_DIR,
  proveAllFaults,
  proveFault,
  runCopy,
} from "./faults.ts";

/** A digest of the checkout's fold and of every patch, to show none of them changes. */
const originals = (): string =>
  sha256Hex(
    [
      CHECKOUT_FOLD,
      ...readdirSync(join(PROTOCOL_DIR, FAULTS_DIR_NAME)).map((f) =>
        join(PROTOCOL_DIR, FAULTS_DIR_NAME, f),
      ),
    ]
      .map((path) => readFileSync(path, "utf8"))
      .join("\0"),
  );

/** The time a test that starts children may take, as task 4.3 runs this folder. */
const CHILDREN_TIMEOUT_MS = 60_000;

describe("the seeded faults of the pulse rows", () => {
  test(
    "a clean staged copy loads as another module and agrees on every row's property and traces",
    async () => {
      const before = originals();
      for (const row of PULSE_ROWS) {
        // oxlint-disable-next-line no-await-in-loop -- one child at a time keeps the load light.
        const report = await runCopy(row, null);
        expect([row, report.distinct, report.property.failed]).toEqual([row, true, false]);
        expect(report.replay.length).toBeGreaterThanOrEqual(3);
        expect(report.replay.flatMap((r) => r.problems)).toEqual([]);
      }
      expect(originals()).toBe(before);
    },
    CHILDREN_TIMEOUT_MS,
  );

  test(
    "each row's patch fails its own property with its named wrong result, and a kept trace of the row",
    async () => {
      const before = originals();
      const proofs = await proveAllFaults();
      expect(proofs.map((p) => p.row)).toEqual([...PULSE_ROWS]);
      for (const proof of proofs) {
        expect(proof.message).toStartWith(WRONG_RESULTS[proof.row]);
        expect(proof.trace).toStartWith(`${proof.row}-`);
        expect(proof.difference).toContain(`trace ${proof.trace}, state `);
        expect(proof.path.length).toBeGreaterThan(0);
      }
      expect(originals()).toBe(before);
    },
    CHILDREN_TIMEOUT_MS,
  );

  test(
    "a clean copy is refused as a surviving fault",
    async () => {
      await expect(proveFault("closeRank", null)).rejects.toThrow(
        "the fault of closeRank survives the property of closeRank",
      );
    },
    CHILDREN_TIMEOUT_MS,
  );

  test(
    "a fault checked by another row's property is refused",
    async () => {
      const patch = readFileSync(join(PROTOCOL_DIR, FAULTS_DIR_NAME, "closeRank.patch"), "utf8");
      await expect(proveFault("closeRank", patch, { property: "fieldMerge" })).rejects.toThrow(
        "the fault of closeRank survives the property of fieldMerge",
      );
    },
    CHILDREN_TIMEOUT_MS,
  );
});
