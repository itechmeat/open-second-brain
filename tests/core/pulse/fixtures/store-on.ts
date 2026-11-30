/**
 * Test helper shared by the tests that run two stores side by side, one
 * device each, as two synced machines: run code against one store, and
 * the folder of the board's stream that sync copies between them.
 */
import { join } from "node:path";

import { PULSE_STREAM } from "../../../../src/core/pulse/constants.ts";
import { STORE_ROOT_ENV } from "../../../../src/core/store/constants.ts";
import { partitionDir } from "../../../../src/core/store/store-paths.ts";
import { withDeviceId } from "../../../helpers/device-id.ts";

/** Run `fn` with `root` as the machine's store and `device` as its device. */
export function on<T>(root: string, device: string, fn: () => T): T {
  const saved = process.env[STORE_ROOT_ENV];
  process.env[STORE_ROOT_ENV] = root;
  try {
    return withDeviceId(device, fn);
  } finally {
    if (saved === undefined) delete process.env[STORE_ROOT_ENV];
    else process.env[STORE_ROOT_ENV] = saved;
  }
}

/** The board's stream folder of the `shared` partition of the store at `root`. */
export const streamDir = (root: string): string => join(partitionDir(root, "shared"), PULSE_STREAM);
