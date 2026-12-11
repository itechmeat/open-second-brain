/**
 * Test data: a topic page as release 2.6.x wrote it with `view.language`
 * set to `ru`. The keys are the page's own; each line is this release's
 * English render with its fixed words put back in the Russian words the
 * 2.6.x table held, so the fixture is exactly what a user who updated
 * from 2.6.x has on disk and in the saved base of the page.
 *
 * The Russian words are sample data of an earlier release's page, never
 * product text: the product reads such a page from where the record's
 * own fields stand in it (`src/core/view/topic-edits.ts`).
 */

import type { PageLine } from "../../../../src/core/view/pages.ts";

/** The 2.6.x `ru` words for this release's English fixed words, longest first. */
const RU_2_6: ReadonlyArray<readonly [string, string]> = [
  ["(looks done, confirm)", "(похоже, готово, подтвердите)"],
  ["Goal proposed by planner: ", "Цель, предложенная planner: "],
  [", rejected approach: ", ", отвергнутый подход: "],
  ["## Open questions", "## Открытые вопросы"],
  ["## Milestones", "## Вехи"],
  ["## Decisions", "## Решения"],
  ["## Related", "## Связанное"],
  ["Status: Active", "Статус: Активна"],
  [", because ", ", потому что "],
  [", blocker: ", ", блокер: "],
  ["(serves: ", "(служит: "],
  ["- Project: ", "- Проект: "],
  [" (done ", " (готово "],
  ["## Goal", "## Цель"],
  ["## Log", "## Журнал"],
];

/** A line of this release's render as 2.6.x wrote it in `ru`. */
export function as26ru(text: string): string {
  let out = text;
  for (const [en, ru] of RU_2_6) out = out.replaceAll(en, ru);
  return out;
}

/** The page lines as 2.6.x wrote them in `ru`, keys unchanged. */
export function page26ru(lines: ReadonlyArray<PageLine>): PageLine[] {
  return lines.map((line) => ({ key: line.key, text: as26ru(line.text) }));
}
