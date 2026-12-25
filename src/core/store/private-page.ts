/**
 * The one rule that decides whether a page (or a record carrying a page's
 * frontmatter) is private: the reserved `visibility` token, or an informal
 * marker such as `access: private`, as search and remote reads judge it
 * (`paths/privacy-markers.ts`). A leaf, so the dual-write builders, the
 * reference judge and the store-backed read facades share it without
 * importing each other.
 */

import { readFileSync } from "node:fs";

import { remoteDenyVisibilityTokens } from "../paths/index.ts";
import { REMOTE_DENY_VISIBILITY_TOKEN } from "../paths/index.ts";
import type { FrontmatterMap } from "../text/index.ts";
import { insideWithheldSkill, parseFrontmatterText, rewritesWithheldSkill } from "../vault.ts";

/**
 * Whether a page's frontmatter reserves it as private, by the same rule
 * search and remote reads use: the reserved `visibility` token, or an
 * informal marker such as `access: private` (`paths/privacy-markers.ts`).
 * Such a page's records go to the `private` partition.
 */
export function isPrivateFrontmatter(frontmatter: Readonly<Record<string, unknown>>): boolean {
  return remoteDenyVisibilityTokens(frontmatter as FrontmatterMap).includes(
    REMOTE_DENY_VISIBILITY_TOKEN,
  );
}

/**
 * Whether a page with these fields is private wherever it lies: they reserve
 * it, or it is a staged rewrite of a private skill (`rewritesWithheldSkill`).
 * With no `vault` there is no such skill.
 */
export function fieldsReserve(
  vault: string | null,
  fields: Readonly<Record<string, unknown>>,
): boolean {
  return (
    isPrivateFrontmatter(fields) ||
    (vault !== null && rewritesWithheldSkill(vault, fields as FrontmatterMap))
  );
}

/**
 * {@link fieldsReserve} for a page on disk. Every brain writer that
 * decides a record's partition from a file goes through here, so one rule
 * decides privacy everywhere. A file that exists but cannot be read counts as
 * private, the partition that leaks nothing. So does a file of a private skill
 * of the vault, which carries no mark of its own (`insideWithheldSkill`); with
 * no `vault` there is no such file. `ofSkill` answers for the folder rule where
 * many files are asked.
 */
export function isPrivatePageFile(
  path: string,
  vault: string | null,
  ofSkill: (path: string) => boolean = (file) => isInPrivateSkill(file, vault),
): boolean {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return true;
  }
  const [meta] = parseFrontmatterText(text);
  return fieldsReserve(vault, meta) || ofSkill(path);
}

/** Whether the file at `path` is one of a private skill of `vault`. */
export function isInPrivateSkill(path: string, vault: string | null): boolean {
  return vault !== null && insideWithheldSkill(vault)(path);
}

/**
 * The visibility that what is written from the page at `path` inherits: `own`,
 * the page's tokens, and `private` for a file of a private skill.
 */
export function inheritedVisibility(
  path: string,
  vault: string,
  own: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (own.includes(REMOTE_DENY_VISIBILITY_TOKEN) || !isInPrivateSkill(path, vault)) return own;
  return [...own, REMOTE_DENY_VISIBILITY_TOKEN];
}
