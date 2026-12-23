/**
 * The one reader that gives a session log's detection head. The reader
 * lives in the kernel paths module beside the bounds it reads; this path
 * keeps its exports by name.
 */

export { readSessionDetectHead, tryReadSessionDetectHead } from "../../paths/index.ts";
