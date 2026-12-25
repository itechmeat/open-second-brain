/** The histories of a page, imported by hand (`fixtures/import-histories.ts`), and the table itself. */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import {
  BESIDE,
  byName,
  endHistory,
  importsByHand,
  NEXT_MACHINE,
  PAGES,
  PINNED_ROWS,
  ROLLED_BACK,
  RULES,
} from "./fixtures/import-histories.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
afterEach(endHistory);

test.each(byName(PAGES))("a page %s", importsByHand);

describe("the table", () => {
  const ALL = [PAGES, NEXT_MACHINE, ROLLED_BACK, BESIDE, RULES, PINNED_ROWS];

  test("a file that stood in the release before and does not now is named, or the row says why not", () => {
    const silent = ALL.flat().filter(
      ({ before, says }) => before !== undefined && !says && before.why === undefined,
    );
    expect(silent.map(({ name }) => name)).toEqual([]);
  });

  test("a row states another outcome of the release before only where it is one", () => {
    const same = ALL.flat().filter(
      ({ before, stands }) => before !== undefined && Bun.deepEquals(before.stands, stands),
    );
    expect(same.map(({ name }) => name)).toEqual([]);
  });

  test.each(ALL.map((rows, i) => [i, rows] as const))(
    "names each history of part %d once",
    (_, rows) => {
      const names = rows.map(({ name }) => name);
      expect(names).toEqual([...new Set(names)]);
    },
  );
});
