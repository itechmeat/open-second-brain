/**
 * Reads of a regular file and nothing else. The bodies are facts of the
 * kernel fs module (`core/fs/regular-file.ts`), re-exported here by name
 * so every importer of the board path keeps its path.
 */

export {
  hashRegularFile,
  hashRegularPrefix,
  isOwnDirectory,
  isOwnRegularFile,
  isRegularFile,
  readOwnRegularBytes,
  readOwnRegularFile,
  readRegularHead,
  readRegularHeadBytes,
  readRegularText,
} from "../fs/index.ts";
export type { BoundedHash, RegularHeadRead } from "../fs/index.ts";
