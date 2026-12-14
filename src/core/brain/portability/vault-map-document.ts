/**
 * The vault-map document: the bridge file `o2b vault-map` writes. The
 * bodies are facts of the policy module
 * (`brain/policy/vault-map-document.ts`), re-exported here by name so
 * every importer keeps its path. The docblocks live with the bodies
 * there.
 */

export {
  invalidVaultMapValue,
  parseVaultMapText,
  VAULT_MAP_REL,
  VAULT_MAP_SETTING,
} from "../policy/vault-map-document.ts";
