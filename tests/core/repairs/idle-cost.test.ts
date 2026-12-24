/**
 * The cost of the content repairs on a store of realistic size: ten
 * thousand records over several devices, streams and months. The start
 * check of an unchanged store (the fingerprint) must stay a few
 * milliseconds; the worker's full pass is measured too. The bounds are
 * generous so a slow runner does not fail them; the measured numbers are
 * printed.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";

import { repairsAtStart, runRepairWorker } from "../../../src/core/repairs/start.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { repairLauncher, repairsOn } from "./helpers.ts";

let ts: TestStore;
let restore: () => void;

beforeEach(() => {
  ts = makeTestStore("o2b-repair-cost-");
  restore = repairsOn();
});

afterEach(() => {
  restore();
  ts.cleanup();
});

const MONTH = 30 * 86_400_000;

function seed(device: string, count: number, from: number): void {
  const store: StoreHandle = openStore({ root: ts.root, device });
  for (let i = 0; i < count; i += 500) {
    const batch: AppendInput[] = [];
    for (let j = i; j < Math.min(count, i + 500); j++) {
      batch.push(
        j % 3 === 0
          ? {
              partition: "shared",
              stream: "log",
              kind: "log-event",
              agent: "agent",
              body: {
                timestamp: new Date(from + j * 1000).toISOString(),
                event_type: "note",
                body: { text: `note ${j}` },
              },
            }
          : {
              partition: j % 5 === 0 ? "private" : "shared",
              stream: "events",
              kind: "preference-set",
              agent: "agent",
              body: {
                authority: "agent",
                preference: `pref-rule-${device}-${j}`,
                fields: {
                  principle: `Rule number ${j} of ${device}.`,
                  status: j % 2 === 0 ? "confirmed" : "unconfirmed",
                },
              },
            },
      );
    }
    const at = from + i * 1000;
    appendRecords(store, batch, { now: () => at });
  }
}

test("the idle start check of a ten-thousand-record store costs a few milliseconds", () => {
  const base = Date.now() - 3 * MONTH;
  seed("dev-a", 4000, base);
  seed("dev-b", 3000, base + MONTH);
  seed("test-device", 3000, base + 2 * MONTH);

  const t0 = performance.now();
  const worker = runRepairWorker({ render: () => {}, budgetMs: 60_000 });
  const workerMs = performance.now() - t0;
  expect(worker.status).toBe("ran");

  const samples: number[] = [];
  for (let i = 0; i < 25; i++) {
    const s = performance.now();
    const decision = repairsAtStart({ launcher: repairLauncher() });
    samples.push(performance.now() - s);
    expect(decision).toBe("idle");
  }
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)]!;
  console.log(
    `repairs idle check, 10000 records: median ${median.toFixed(2)} ms, max ${samples.at(-1)!.toFixed(2)} ms; worker pass ${workerMs.toFixed(0)} ms`,
  );
  expect(median).toBeLessThan(100);
});
