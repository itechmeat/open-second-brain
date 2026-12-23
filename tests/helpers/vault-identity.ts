/**
 * A vault whose identity marker is replaced after this process read it: the
 * one state the write guard of a vault refuses.
 */
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import {
  assertVaultIdentityForWrite,
  vaultIdentityPath,
  writeVaultIdentity,
} from "../../src/core/brain/vault-identity.ts";

export function replaceVaultIdentity(vault: string): void {
  writeVaultIdentity(vault);
  assertVaultIdentityForWrite(vault);
  atomicWriteFileSync(
    vaultIdentityPath(vault),
    `${JSON.stringify({
      schema_version: 1,
      vault_id: "f".repeat(32),
      created_at: "2026-01-01T00:00:00.000Z",
    })}\n`,
  );
}
