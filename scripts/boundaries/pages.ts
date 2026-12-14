/**
 * The contract page of a declared module, `docs/modules/<name>.md`, as
 * the level of rule G2 reads it: whether it exists, and the exceptions to
 * Review rules listed under its `## Exceptions` heading.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isMissingDirectoryError } from "./types.ts";

/** The directory of the contract pages, relative to the repository root. */
export const MODULE_PAGES_DIR = "docs/modules";
/** The heading of the section that records exceptions to Review rules. */
export const EXCEPTIONS_HEADING = "## Exceptions";

const PAGE_SUFFIX = ".md";
const HEADING_PREFIX = "#";
const ITEM_PREFIX = "- ";

/** The path of the contract page of a module, relative to the repository root. */
export function contractPagePath(name: string): string {
  return `${MODULE_PAGES_DIR}/${name}${PAGE_SUFFIX}`;
}

/**
 * The list items under `## Exceptions` of the contract page of `name`
 * in the tree at `root`: empty when the section is absent or empty,
 * `null` when the page does not exist.
 */
export function pageExceptions(root: string, name: string): string[] | null {
  let text: string;
  try {
    text = readFileSync(join(root, ...contractPagePath(name).split("/")), "utf8");
  } catch (error) {
    if (isMissingDirectoryError(error)) return null;
    throw error;
  }
  const items: string[] = [];
  let within = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith(HEADING_PREFIX)) within = line.trim() === EXCEPTIONS_HEADING;
    else if (within && line.startsWith(ITEM_PREFIX)) items.push(line);
  }
  return items;
}
