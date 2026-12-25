/**
 * Deterministic hygiene finding ids: `<detector>:<sha256 prefix>` over
 * the sorted target list, so the same finding keeps the same id across
 * scans and can be selected into an apply plan by id.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { HygieneDetectorId } from "../../../paths/index.ts";
import { privateWithheld } from "../../../store/caller-reach.ts";
import { textAtReach } from "../../../store/lane-reach-guard.ts";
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

/**
 * The text of a walked page as the caller may read it. Below local reach `null`
 * for a file that is no UTF-8 text: a private mark in it could be missed.
 */
export function walkedPageText(vault: string, rel: string): string | null {
  const bytes = readFileSync(join(vault, rel));
  if (!privateWithheld()) return bytes.toString("utf8");
  try {
    return textAtReach(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return null;
  }
}
