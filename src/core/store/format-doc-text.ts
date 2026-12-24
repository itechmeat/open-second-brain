/**
 * The text of the store's public format document (`FORMAT.md`), shipped
 * beside this file, and the version its first line declares
 * (`<!-- open-second-brain-store-format: N -->`).
 *
 * A leaf: it imports nothing but Node built-ins, so the store engine may read the shipped text without reaching the file
 * writers `format-doc.ts` uses. `format-doc.ts` re-exports both functions
 * beside its own writer.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const VERSION_MARKER_RE = /^<!-- open-second-brain-store-format: (\d+) -->/;

let shipped: string | undefined;

/** The format document this release ships. */
export function shippedFormatDoc(): string {
  shipped ??= readFileSync(fileURLToPath(new URL("FORMAT.md", import.meta.url)), "utf8");
  return shipped;
}

/** The format version a document declares on its first line, or `null` when it declares none. */
export function formatDocVersion(text: string): number | null {
  const match = VERSION_MARKER_RE.exec(text);
  return match === null ? null : Number(match[1]);
}
