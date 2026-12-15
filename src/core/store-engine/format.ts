/**
 * Refreshing the store's format document (FORMAT.md): a copy on disk is
 * replaced only by a document of a strictly newer format version (or one
 * that declares none), so an older release never downgrades the copy that
 * travels with the data. The shipped text is read through the leaf
 * `src/core/store/format-doc-text.ts`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { STORE_FORMAT_FILE } from "../store/constants.ts";
import { formatDocVersion, shippedFormatDoc } from "../store/format-doc-text.ts";
import { publishTextMode } from "./atomic.ts";

/** File mode of the format document: readable by every tool that opens the store. */
const FORMAT_DOC_MODE = 0o644;

/** Write the shipped format document into `dir` unless a same-or-newer copy is there. */
export function refreshFormatDoc(dir: string): void {
  const text = shippedFormatDoc();
  const target = join(dir, STORE_FORMAT_FILE);
  let existing: string | null = null;
  try {
    existing = readFileSync(target, "utf8");
  } catch {
    existing = null;
  }
  if (existing === text) return;
  if (existing !== null) {
    const onDisk = formatDocVersion(existing);
    const ours = formatDocVersion(text);
    if (onDisk !== null && ours !== null && onDisk >= ours) return;
  }
  publishTextMode(target, text, FORMAT_DOC_MODE);
}
