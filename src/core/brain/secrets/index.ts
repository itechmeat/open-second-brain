export {
  SECRET_STORE_PASSPHRASE_ENV,
  SecretStoreKeyfileMissingError,
  SecretStoreLockedError,
  isEnvelopeBytes,
  wrapKeyfile,
  unlockKeyfile,
  heldKeyOrRefusal,
} from "./envelope.ts";
export {
  keyPath,
  tokenStorePath,
  listSecrets,
  listSecretsHere,
  setSecret,
  confirmSecret,
  confirmationBlocked,
  confirmCall,
  SecretRefusedError,
  removeSecret,
  lockSecretKeyfile,
  unlockSecretKeyfile,
  unwrapSecretKeyfile,
  storeLockedForThisProcess,
} from "./store.ts";
export { requireStartableSecret, runWithSecret, SecretExecDeniedError } from "./exec.ts";
export {
  exportSecretBundle,
  importSecretBundle,
  bundleEgressScanTree,
  bundleFromEgressScan,
  resealBundleMetadata,
} from "./bundle.ts";
export {
  secretsSyncExposure,
  attestationKeysSyncExposure,
  formatSecretsSyncExposure,
  formatWrappedKeyfileExposure,
  formatAttestationKeysSyncExposure,
  formatAttestationWrappedKeysSyncExposure,
} from "./sync-exposure.ts";
export { copyOwnerOnly, ensureOwnerOnlyRoot } from "./owner-copy.ts";
export { DEVICE_TOKEN_FILE, deviceTokenStorePath } from "./device-token-path.ts";
export { resolveMergedValue, resolveNamedSecret } from "./secret-resolver.ts";
export {
  mintAgentToken,
  rotateAgentToken,
  limitAgentToken,
  revokeAgentToken,
  listAgentTokens,
  listAgentTokensAt,
  hasAnyAgentTokenAt,
  hasLimitedAgentTokenAt,
  resolveAgentForTokenAt,
  tokenMapReadPath,
  narrowerTokenLimits,
  tokenMapVersion,
  isPlaceholderAgentName,
  isValidMcpTokenName,
  McpTokenPlaceholderAgentError,
  McpTokenStoreError,
  ROTATION_GRACE_MS,
} from "./token-store.ts";
export type { OwnerProtection, SecretContext, SecretInvocation } from "./context.ts";
