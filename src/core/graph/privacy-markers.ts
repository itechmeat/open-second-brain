/**
 * Informal privacy markers. The bodies are facts of the kernel paths
 * module (`core/paths/privacy-markers.ts`), re-exported here by name so
 * every importer keeps its path. The docblocks live with the bodies
 * there.
 */

export {
  hasPrivacyDenyMarker,
  hasPrivacyMarkerKey,
  markerDenyTokens,
  PRIVACY_DENY_MARKER_VALUES,
  PRIVACY_MARKER_KEYS,
  remoteDenyVisibilityTokens,
} from "../paths/index.ts";
