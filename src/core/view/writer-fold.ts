/**
 * The view writer fold (design D7, spec `human-view` "One view writer"):
 * which one device renders the human view. The fold and its types live
 * below the view in `core/topics/writer-state.ts`; this path keeps its
 * exports by name.
 */

export { foldViewWriter, pendingTarget, VIEW_WRITER_KINDS } from "../topics/writer-state.ts";
export type { ViewWriterState, ViewWriterVia } from "../topics/writer-state.ts";
