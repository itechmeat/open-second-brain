/**
 * The vault map as a store setting. The pure facts and parser live in the
 * paths kernel; this file keeps its historical path as a named re-export.
 */
export {
  invalidVaultMapValue,
  parseVaultMapText,
  VAULT_MAP_REL,
  VAULT_MAP_SETTING,
} from "../../paths/index.ts";
