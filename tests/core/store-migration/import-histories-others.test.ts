/**
 * The histories of a page on a machine that leaves its files or writes beside
 * them, of a rule and of the pinned context, imported by hand
 * (`fixtures/import-histories.ts`).
 */
import { afterEach, setDefaultTimeout, test } from "bun:test";

import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import {
  BESIDE,
  byName,
  endHistory,
  importsByHand,
  NEXT_MACHINE,
  pinned,
  PINNED_ROWS,
  ROLLED_BACK,
  rule,
  RULES,
} from "./fixtures/import-histories.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
afterEach(endHistory);

test.each(byName(NEXT_MACHINE))("a page %s", importsByHand);
test.each(byName(ROLLED_BACK))("a page %s", importsByHand);
test.each(byName(BESIDE))("a page %s", importsByHand);
test.each(byName(RULES, rule))("a rule %s", importsByHand);
test.each(byName(PINNED_ROWS, pinned))("the pinned context %s", importsByHand);
