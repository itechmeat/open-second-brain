/**
 * The view writer fold (design D7, spec `human-view` "One view writer"):
 * which one device renders the human view. The fold and its types live
 * below the view in `core/topics/writer-state.ts`; this path keeps its
 * exports by name, and gives the pulse board the device its records name.
 */

import type { StoreRecord } from "../store-engine/index.ts";
import { foldViewWriter } from "../topics/writer-state.ts";

export { foldViewWriter, pendingTarget, VIEW_WRITER_KINDS } from "../topics/writer-state.ts";
export type { ViewWriterState, ViewWriterVia } from "../topics/writer-state.ts";

/** The device `records` of the settings stream make the view writer, `null` for none. */
export const viewWriterOf = (records: Iterable<StoreRecord>): string | null =>
  foldViewWriter(records).writer;
