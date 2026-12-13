/**
 * The vault Open Second Brain 2.2.0 wrote opens and reads with the current
 * code, and opening it changes no byte that release wrote
 * (`tests/contract/released-stores.ts`).
 */

import { releasedVaultCases } from "./released-stores.ts";

releasedVaultCases("2.2.0");
