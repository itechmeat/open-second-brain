/** The worker of the outbox's kill test, the same for the child that is killed and the run after it. */
import {
  type CaptureDrainResult,
  captureClaimedEntry,
  type CaptureSteps,
} from "../../../../src/core/delivery/anticipatory-queue.ts";
import { standInSteps } from "../../delivery/fixtures/capture-stand-in.ts";
import { drainWith } from "../../delivery/fixtures/outbox.ts";

/** An event with this prompt fails on every attempt. */
export const POISON = "poison";

export function workOutbox(outbox: string, store: string): Promise<CaptureDrainResult> {
  const { capture, endParts } = standInSteps(store);
  const steps: CaptureSteps = {
    async capture(entry, context) {
      if (entry.payload["prompt"] === POISON) throw new TypeError("not to be captured");
      return capture(entry, context);
    },
    endParts,
  };
  return drainWith(outbox, steps, {
    captureApart: (_entry, { name }) => captureClaimedEntry(outbox, name, steps),
  });
}
