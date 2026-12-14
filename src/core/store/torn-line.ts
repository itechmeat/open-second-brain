/**
 * Recognise a line torn by a crash (FORMAT.md, "Reading"; `appender.ts`
 * step 4). The rule lives in the store engine (`src/core/store-engine/`);
 * this file keeps the old import path as a named re-export.
 */

export { isTornObjectPrefix } from "../store-engine/index.ts";
