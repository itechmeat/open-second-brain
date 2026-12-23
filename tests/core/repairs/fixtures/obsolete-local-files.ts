/**
 * Golden fixture of `obsolete-local-files`: the asked set an earlier
 * version kept in the store's device-local directory.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import type { RepairFixture } from "./types.ts";

export const fixture: RepairFixture = {
  rule: "obsolete-local-files",
  seed(store: StoreHandle): string[] {
    mkdirSync(store.deviceStateDir, { recursive: true });
    writeFileSync(join(store.deviceStateDir, "decide-asked.json"), '{"asked":["q1"]}\n');
    return ["local:decide-asked.json"];
  },
};
