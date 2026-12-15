/**
 * The one reader that gives a session log's detection head. The reader
 * lives with the regular-file reads in the board module; this path keeps
 * its exports by name.
 */

export { readSessionDetectHead, tryReadSessionDetectHead } from "../../board/regular-file.ts";
