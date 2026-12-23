/**
 * The read of the `install:` settings a hand-built install environment
 * carries, taken from the policy door as every entry of the product does.
 */

import { openInstallBlockReader } from "../../src/core/install/env.ts";

export const loadInstallBlockSafe = await openInstallBlockReader();
