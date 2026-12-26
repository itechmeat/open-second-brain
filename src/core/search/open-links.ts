/**
 * The links and aliases a page shows a reader who may not see its private
 * regions. The index holds the ones of the whole page, so what it names is
 * told to such a reader only when the page still shows it.
 */

import { extractFrontmatterRelations } from "../graph/frontmatter-relations.ts";
import { stripPrivateRegions } from "../redactor.ts";
import { parseFrontmatterText } from "../vault.ts";
import { extractLinks } from "./links.ts";
import { aliasesFromFrontmatter, normalizeAlias } from "./store/aliases.ts";

/** What a page names outside its private regions. */
export interface OpenNames {
  /** The targets of its links in double brackets and of its relations, as written. */
  readonly wikilinks: ReadonlySet<string>;
  /** The targets of its Markdown links, as written. */
  readonly markdownLinks: ReadonlySet<string>;
  /** Its aliases in the form the index compares them in. */
  readonly aliases: ReadonlySet<string>;
}

/** The names the page `text` shows outside its private regions, read as the indexer reads them. */
export function openNamesOf(text: string): OpenNames {
  const open = stripPrivateRegions(text);
  const [frontmatter] = parseFrontmatterText(open);
  const wikilinks = new Set(extractFrontmatterRelations(frontmatter).map(({ target }) => target));
  const markdownLinks = new Set<string>();
  for (const { linkType, targetPath } of extractLinks(open, true)) {
    if (targetPath === null) continue;
    (linkType === "wikilink" ? wikilinks : markdownLinks).add(targetPath);
  }
  const aliases = new Set(aliasesFromFrontmatter(frontmatter).map(normalizeAlias));
  return { wikilinks, markdownLinks, aliases };
}
