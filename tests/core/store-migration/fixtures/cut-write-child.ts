/**
 * Child process for the cut-write tests: runs one copy step of the
 * migration under the file-size limit its parent shell set, so the kernel
 * refuses the write part way, as a full disk does.
 *
 * argv: skills <vault> | tokens <vault> <config> <migration dir> | state <destination> | restore <vault>
 */
import * as custody from "../../../../src/core/brain/secrets/index.ts";
import { placeDeviceTokens } from "../../../../src/core/runtime/device-config.ts";
import { machineStateRoot } from "../../../../src/core/state/machine-state.ts";
import { migrationCatalogue } from "../../../../src/core/store-migration/catalogue.ts";
import { placeVaultFiles } from "../../../../src/core/store-migration/local-state.ts";
import {
  applyStateRollback,
  planStateRollback,
} from "../../../../src/core/store-migration/state-migrate.ts";
import { OWNER_COPIES } from "../../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../../helpers/store-migration-site.ts";

const [step, first, second, third] = process.argv.slice(2) as [string, string, string, string];
try {
  if (step === "skills") placeVaultFiles(first, migrationCatalogue(first));
  else if (step === "tokens") placeDeviceTokens(first, second, third, custody);
  else if (step === "state") {
    applyStateRollback(planStateRollback({ destination: first }), OWNER_COPIES, migrationSite());
  } else if (step === "restore") machineStateRoot(first);
  else throw new Error(`unknown step ${step}`);
} catch (error) {
  process.stdout.write(`stopped: ${(error as Error).message}`);
  process.exit(4);
}
process.exit(0);
