/**
 * The board's destination refusal lives in the kernel paths module
 * (`core/paths/destination-refusal.ts`); this file keeps its exports by
 * name for the board's readers.
 */

export { destinationRefusal, destinationRefused } from "../paths/index.ts";
export type { DestinationRefusalOptions } from "../paths/index.ts";
