/**
 * Vault-map role-token resolution (Vault portability suite, Feature 3).
 *
 * The implementation lives in the rules module
 * (`brain/gates/role-tokens.ts`), an earlier module the notes walker and
 * this module both may import. This file re-exports it by name so existing
 * callers and tests keep their path.
 */

export {
  DEFAULT_ROLE_TOKENS,
  loadVaultMap,
  resolveRoleToken,
  resolveTokens,
} from "../../rules/gates/role-tokens.ts";
