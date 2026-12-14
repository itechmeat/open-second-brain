/**
 * Content visibility scoping. The bodies are facts of the kernel paths
 * module (`core/paths/visibility.ts`), re-exported here by name so every
 * importer keeps its path. The docblocks live with the bodies there.
 */

export {
  isRemotelyReadable,
  isVisible,
  normToken,
  normalizeVisibilityScope,
  pageVisibility,
  REMOTE_DENY_VISIBILITY_TOKEN,
  strictestVisibility,
  strictestVisibilityOf,
} from "../paths/index.ts";
