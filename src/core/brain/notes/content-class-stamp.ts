/**
 * The content-class vocabulary and the stamp a note creation writes.
 * Pure; no I/O. The read side and the in-process stamps stay in
 * `provenance/content-class.ts`.
 */

import type { FrontmatterMap } from "../../types.ts";
import {
  CONTENT_CLASS_FIELD,
  ORIGIN_CHANNEL,
  type OriginChannelStamp,
} from "../../origin-channel.ts";

/**
 * The closed vocabulary. `prompt-derived` names material an agent
 * produced from a prompt: session imports, MCP note writes, and the
 * in-process generation pipelines. The value is an on-disk spelling and
 * is load-bearing; it deliberately shares no substring with the origin
 * channel's field or values, so the two axes cannot be folded by a grep.
 */
export const CONTENT_CLASS = Object.freeze({
  promptDerived: "prompt-derived",
} as const);

export type ContentClass = (typeof CONTENT_CLASS)[keyof typeof CONTENT_CLASS];

/**
 * The membership list, exported so a refusal can NAME the vocabulary
 * instead of restating it - the same rule `ORIGIN_CHANNELS` follows.
 */
export const CONTENT_CLASSES: ReadonlyArray<ContentClass> = Object.freeze(
  Object.values(CONTENT_CLASS),
);

/** Takes `unknown`: a value can arrive from frontmatter or a caller. */
export function isContentClass(value: unknown): value is ContentClass {
  return typeof value === "string" && (CONTENT_CLASSES as ReadonlyArray<string>).includes(value);
}

/**
 * The creation stamp for a write whose server-derived channel is known:
 * `prompt-derived` for material that arrived over the MCP transport,
 * `null` - stay unmarked, write no key - for everything else.
 *
 * The channel is the ONLY input. A CLI write and an unclaimed process
 * are the same answer, because the question is about the material, and
 * the channel is the one fact the process cannot be lied to about.
 */
export function contentClassCreationStamp(channel: OriginChannelStamp): ContentClass | null {
  return channel === ORIGIN_CHANNEL.mcpTool ? CONTENT_CLASS.promptDerived : null;
}

/**
 * Drop a caller-named class from frontmatter about to be written. Used
 * at the creation merge so a caller cannot forge the key on the way in;
 * the stamp (when there is one) is merged after it and wins regardless,
 * and on an unmarked write the key is simply absent - the honest byte.
 */
export function withoutCallerContentClass(frontmatter: FrontmatterMap): FrontmatterMap {
  if (frontmatter[CONTENT_CLASS_FIELD] === undefined) return frontmatter;
  const rest = { ...frontmatter };
  delete rest[CONTENT_CLASS_FIELD];
  return rest;
}
