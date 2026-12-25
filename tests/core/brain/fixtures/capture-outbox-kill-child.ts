/**
 * Child process for the kill test of the capture outbox: a worker, or the
 * hook that writes one entry, under `kill-step-preload.ts`.
 *
 * argv: drain <outbox> <store>  |  write <outbox> <entry as JSON>
 */
import { writeCaptureEntry } from "../../../../src/core/delivery/anticipatory-queue.ts";
import type { CaptureEntry } from "../../../../src/core/delivery/capture-entry.ts";
import { workOutbox } from "./capture-outbox-worker.ts";

const [task, outbox, given] = process.argv.slice(2) as [string, string, string];
if (task === "write") {
  const write = writeCaptureEntry(outbox, JSON.parse(given) as CaptureEntry);
  if (!write.written) throw new Error(`the entry was not written: ${write.reason}`);
} else {
  const { faults } = await workOutbox(outbox, given);
  if (faults.length > 0) throw new AggregateError(faults, "the outbox had faults");
}
