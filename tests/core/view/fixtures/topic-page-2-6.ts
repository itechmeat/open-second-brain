/**
 * Test data: a topic page an earlier release (2.6.x) rendered in a
 * language other than English through `view.language`. The keys are the
 * page's own; each line is this release's English render with its fixed
 * words put back in the words a 2.6.x table held (French here), so the
 * fixture has the shape of what a user who updated from 2.6.x has on disk
 * and in the saved base of the page.
 *
 * Those words are sample data of an earlier release's page, never product
 * text: the product reads such a page from where the record's own fields
 * stand in it (`src/core/view/topic-edits.ts`).
 */

import type { PageLine } from "../../../../src/core/view/pages.ts";

/** Fixed words of a language other than English for this release's English fixed words, longest first. */
const WORDS_2_6: ReadonlyArray<readonly [string, string]> = [
  ["(looks done, confirm)", "(semble terminé, à confirmer)"],
  ["Goal proposed by planner: ", "Objectif proposé par planner: "],
  [", rejected approach: ", ", approche rejetée: "],
  ["## Open questions", "## Questions ouvertes"],
  ["## Milestones", "## Jalons"],
  ["## Decisions", "## Décisions"],
  ["## Related", "## Voir aussi"],
  ["Status: Active", "Statut: Actif"],
  [", because ", ", parce que "],
  [", blocker: ", ", blocage: "],
  ["(serves: ", "(sert: "],
  ["- Project: ", "- Projet: "],
  [" (done ", " (terminé le "],
  ["## Goal", "## Objectif"],
  ["## Log", "## Journal"],
];

/** A line of this release's render as 2.6.x wrote it in a language other than English. */
export function as26(text: string): string {
  let out = text;
  for (const [en, other] of WORDS_2_6) out = out.replaceAll(en, other);
  return out;
}

/** The page lines as 2.6.x wrote them in a language other than English, keys unchanged. */
export function page26(lines: ReadonlyArray<PageLine>): PageLine[] {
  return lines.map((line) => ({ key: line.key, text: as26(line.text) }));
}
