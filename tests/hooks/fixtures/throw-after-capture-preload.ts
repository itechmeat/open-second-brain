/**
 * Preload for a hook run in a child process: the hook's call to
 * `captureSessionLifecycleEvent` runs for real and then throws, as a
 * capture that fails on a line after it handed its refresh request to
 * the queue. With the record-spawns preload beside it, a test sees
 * whether the hook still started the refresh worker.
 */
import { spyOn } from "bun:test";

import * as lifecycle from "../../../src/core/brain/session-lifecycle.ts";

const capture = lifecycle.captureSessionLifecycleEvent;
spyOn(lifecycle, "captureSessionLifecycleEvent").mockImplementation(
  async (...args: Parameters<typeof capture>) => {
    await capture(...args);
    throw new Error("the capture failed after the enqueue");
  },
);
