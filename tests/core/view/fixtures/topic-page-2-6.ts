/**
 * Test data: a topic page an earlier release (2.6.x) rendered in another
 * language through `view.language`. The keys are the page's own; each
 * line is this release's English render with its fixed words put back in
 * the other language's words a 2.6.x table held, so the fixture has the
 * shape of what a user who updated from 2.6.x has on disk and in the saved
 * base of the page.
 *
 * The other language's words are sample data of an earlier release's
 * page, never product text: the product reads such a page from where the
 * record's own fields stand in it (`src/core/view/topic-edits.ts`).
 */

import type { PageLine } from "../../../../src/core/view/pages.ts";

/** Fixed words of another language for this release's English fixed words, longest first. */
const WORDS_2_6: ReadonlyArray<readonly [string, string]> = [
  ["(looks done, confirm)", "(φαίνεται ολοκληρωμένο, επιβεβαιώστε)"],
  ["Goal proposed by planner: ", "Στόχος που πρότεινε ο planner: "],
  [", rejected approach: ", ", απορριφθείσα προσέγγιση: "],
  ["## Open questions", "## Ανοιχτά ερωτήματα"],
  ["## Milestones", "## Ορόσημα"],
  ["## Decisions", "## Αποφάσεις"],
  ["## Related", "## Σχετικά"],
  ["Status: Active", "Κατάσταση: Ενεργό"],
  [", because ", ", επειδή "],
  [", blocker: ", ", εμπόδιο: "],
  ["(serves: ", "(εξυπηρετεί: "],
  ["- Project: ", "- Έργο: "],
  [" (done ", " (ολοκληρώθηκε "],
  ["## Goal", "## Στόχος"],
  ["## Log", "## Ημερολόγιο"],
];

/** A line of this release's render as 2.6.x wrote it in another language. */
export function as26(text: string): string {
  let out = text;
  for (const [en, other] of WORDS_2_6) out = out.replaceAll(en, other);
  return out;
}

/** The page lines as 2.6.x wrote them in another language, keys unchanged. */
export function page26(lines: ReadonlyArray<PageLine>): PageLine[] {
  return lines.map((line) => ({ key: line.key, text: as26(line.text) }));
}
