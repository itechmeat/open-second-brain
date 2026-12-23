/**
 * The view writer role as a caller of production takes it: the two writers
 * of the human view with the role operations of the topics door bound, and
 * the reads of the role from the same door.
 */
import { openTopics } from "../../src/core/topics/index.ts";
import { openView, type RequestResult } from "../../src/core/view/index.ts";

const writer = await openView().writer();

type Bound<T extends { readonly role: unknown }> = Omit<T, "role">;

/** The operations of the view writer role, from the topics door. */
export const VIEW_WRITER_ROLE = await openTopics().viewWriter();

export const {
  claimSeen,
  claimSettled,
  foldViewWriter,
  pendingTarget,
  readViewWriter,
  releaseIfRequested,
} = VIEW_WRITER_ROLE;

/** Claim the role as production does. */
export function claimViewWriter(
  store: Parameters<typeof writer.claimViewWriter>[0],
  options: Bound<Parameters<typeof writer.claimViewWriter>[1]>,
): ReturnType<typeof writer.claimViewWriter> {
  return writer.claimViewWriter(store, { ...options, role: VIEW_WRITER_ROLE });
}

/** Ask for the role as production does. */
export function requestViewWriter(
  store: Parameters<typeof writer.requestViewWriter>[0],
  options: Bound<Parameters<typeof writer.requestViewWriter>[1]>,
): RequestResult {
  return writer.requestViewWriter(store, { ...options, role: VIEW_WRITER_ROLE });
}

/** What a caller of production hands to the creation of a store for the view writer. */
export const VIEW_WRITER_ON_CREATE = {
  claimViewWriter: writer.claimViewWriter,
  viewWriterRole: VIEW_WRITER_ROLE,
} as const;
