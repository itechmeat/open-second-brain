/**
 * The store's public format document (`FORMAT.md`, task 1.1), shipped
 * beside this module and written into the store root and every partition.
 *
 * The document's first line carries its format version as an HTML
 * comment (`<!-- open-second-brain-store-format: N -->`). A copy on disk
 * is replaced only by a document of a strictly newer version (or when it
 * declares none), so an older release running on one machine never
 * downgrades the description that travels with the data, and two releases
 * that ship the same version with different prose never rewrite each
 * other's copy on every open (sync churn, conflict copies). The shipped
 * text and the version marker are read by `format-doc-text.ts`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteText } from "../fs-atomic.ts";
import { DEVICE_RETIRE_KIND, STORE_FORMAT_FILE } from "../store-engine/index.ts";
import {
  PINNED_CLEAR_KIND,
  PINNED_PROJECT_CLEAR_KIND,
  PINNED_PROJECT_SET_KIND,
  PINNED_SET_KIND,
  PREFERENCE_EVIDENCE_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
  SETTING_ENTRY_KIND,
  SETTING_SET_KIND,
  SETTING_UNSET_KIND,
  STATE_DIGEST_KIND,
} from "./constants.ts";
import { formatDocVersion, shippedFormatDoc } from "./format-doc-text.ts";

/** File mode of the format document: readable by every tool that opens the store. */
const FORMAT_DOC_MODE = 0o644;

/** Every record kind the folds and digests define; FORMAT.md documents each. */
export const FOLD_RECORD_KINDS = Object.freeze([
  PREFERENCE_SET_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_EVIDENCE_KIND,
  PINNED_SET_KIND,
  PINNED_CLEAR_KIND,
  PINNED_PROJECT_SET_KIND,
  PINNED_PROJECT_CLEAR_KIND,
  SETTING_SET_KIND,
  SETTING_UNSET_KIND,
  SETTING_ENTRY_KIND,
  DEVICE_RETIRE_KIND,
  STATE_DIGEST_KIND,
] as const);

export { formatDocVersion, shippedFormatDoc };

/**
 * Write the shipped format document into `dir` unless a copy of the same
 * or a newer format version is already there. Returns whether it wrote.
 */
export function writeFormatDoc(dir: string): boolean {
  const text = shippedFormatDoc();
  const target = join(dir, STORE_FORMAT_FILE);
  let existing: string | null = null;
  try {
    existing = readFileSync(target, "utf8");
  } catch {
    existing = null;
  }
  if (existing === text) return false;
  if (existing !== null) {
    const onDisk = formatDocVersion(existing);
    const ours = formatDocVersion(text);
    if (onDisk !== null && ours !== null && onDisk >= ours) return false;
  }
  return atomicWriteText(target, text, { mode: FORMAT_DOC_MODE });
}
