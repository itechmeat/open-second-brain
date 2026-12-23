/**
 * Deterministic hygiene finding ids: `<detector>:<sha256 prefix>` over
 * the sorted target list, so the same finding keeps the same id across
 * scans and can be selected into an apply plan by id.
 */

import { createHash } from "node:crypto";

import type { HygieneDetectorId } from "../../../paths/index.ts";
import type { HygieneDetectorContext } from "../types.ts";

export function hygieneFindingId(
  detector: HygieneDetectorId,
  targets: ReadonlyArray<string>,
): string {
  const digest = createHash("sha256").update(targets.toSorted().join("\0")).digest("hex");
  return `${detector}:${digest.slice(0, 12)}`;
}

/**
 * Whether the reader may see the walked page at `rel`. Below local reach
 * the path itself is judged: read as a reference, a name that holds `#` or
 * `|` would be cut there and name another page. At local reach a fault is
 * looked for in the whole brain.
 */
export function walkedPageShown(
  ctx: Pick<HygieneDetectorContext, "readable" | "visible">,
  rel: string,
): boolean {
  return ctx.visible === undefined || (ctx.readable?.(rel) ?? ctx.visible(rel));
}
