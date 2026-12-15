/**
 * Where the attestation key halves live: paths only, without reading
 * either half. The secrets subject owns the fact because the sync
 * exposure check reads it beside the custody store it guards, and the
 * attestation signing module (`core/audit`) imports it downward and
 * keeps its own exports.
 */

import { join } from "node:path";

import { DERIVED_STORE_DIR } from "../path-constants.ts";
import { machineStatePath } from "../../state/machine-state.ts";

const KEY_DIR_SEGMENTS = ["keys", "attestation"] as const;
const PRIVATE_KEY_FILE = "attestation.key";
const PUBLIC_KEY_FILE = "attestation.pub";

/** `<vault>/.open-second-brain/keys/attestation/`. */
export function attestationKeysDir(vault: string): string {
  return machineStatePath(vault, DERIVED_STORE_DIR, ...KEY_DIR_SEGMENTS);
}

/** Both halves of the operator's attestation key, without reading either. */
export function attestationKeyPaths(vault: string): {
  readonly privatePath: string;
  readonly publicPath: string;
} {
  const dir = attestationKeysDir(vault);
  return { privatePath: join(dir, PRIVATE_KEY_FILE), publicPath: join(dir, PUBLIC_KEY_FILE) };
}
