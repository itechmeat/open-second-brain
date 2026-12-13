export { identityOfStats, pathIdentity, sameDevIno, sameIdentity } from "./fs-identity.ts";
export type { FileIdentity } from "./fs-identity.ts";
export {
  RACY_WINDOW_MS,
  stampKey,
  stampOfStats,
  stampVouches,
  statSettled,
  timesSettled,
} from "./fs-stamp.ts";
export type { FileStamp } from "./fs-stamp.ts";
export {
  IGNORE_WARNING_NO_LINE,
  buildRepositoryBaseScope,
  extendWithDirectoryIgnore,
  formatIgnoreWarning,
  isNestedRepositoryBoundary,
} from "./git-discovery.ts";
export type { DiscoveredScope } from "./git-discovery.ts";
export { IgnoreScope, parseIgnorePatterns } from "./ignore.ts";
export type { IgnoreLayer, IgnoreWarning } from "./ignore.ts";
