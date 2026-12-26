export {
  ensureFolderForOwner,
  fdIdentity,
  giveMovedFile,
  giveNewFile,
  identityOfStats,
  makeFolderForOwner,
  makeFoldersForOwner,
  openForOwner,
  placeOfOpen,
  pathIdentity,
  sameDevIno,
  sameIdentity,
} from "./fs-identity.ts";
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
export {
  VaultUnexaminableError,
  isUnexaminableLook,
  lookAtDirectory,
  pathPresent,
  unexaminablePath,
} from "./unexaminable.ts";
export type { DirectoryLook } from "./unexaminable.ts";
export { BRAIN_ROOT_REL, CORE_FOLDERS, KEY_FOLDERS, STORE_VAULT_DIR } from "./vault-layout.ts";
export {
  foldSegment,
  inCoreFolder,
  inVault,
  isPathInside,
  isPathInsideResolved,
  landingPath,
  realPathKeyLookup,
  realPathOf,
  linkTargetOf,
  realPathResolver,
  relativeInside,
  resolveLinks,
} from "./path-inside.ts";
export {
  READ_NO_FOLLOW_FLAGS,
  compareFiles,
  derivedDirIsSymlinked,
  hashRegularFile,
  hashRegularPrefix,
  isOwnDirectory,
  isOwnRegularFile,
  isRegularFile,
  readOwnRegularBytes,
  readOwnRegularFile,
  readRegularFileNoFollow,
  readRegularHead,
  readRegularHeadBytes,
  readRegularText,
} from "./regular-file.ts";
export type { BoundedHash, NoFollowReadResult, RegularHeadRead } from "./regular-file.ts";
export {
  bareRepositoryRoot,
  isNoProjectFolder,
  realOrResolved,
  repositoryRoot,
  repositoryRootName,
  repositoryRootNameBefore,
  systemTempRoots,
} from "./repository-root.ts";
export type { NoProjectPlaces, RepositoryRoot } from "./repository-root.ts";
