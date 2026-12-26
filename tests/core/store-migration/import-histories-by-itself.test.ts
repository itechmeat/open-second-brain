/**
 * The histories of a page met by an import that runs by itself, and by one by
 * hand after it, which names the files (`fixtures/import-histories.ts`).
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { runAutoStoreMigration } from "./fixtures/auto-worker.ts";
import { FAST } from "./fixtures/left-files.ts";
import {
  AUTO_MIGRATION_ENV,
  begin,
  BESIDE,
  byName,
  endHistory,
  expectSettled,
  importByItself,
  importLeft,
  NEXT_MACHINE,
  PAGES,
  saysOf,
} from "./fixtures/import-histories.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
afterEach(endHistory);

describe("an import that runs by itself, and one by hand after it, which names the files", () => {
  test.each(byName([...PAGES, ...BESIDE]))("a page %s", (_, row) => {
    const { see, stands, says = {} } = row;
    const { m, complete } = begin(row);
    importByItself(m);
    expect(see(m)).toEqual(stands);
    const first = importLeft(m, complete);
    expect({ ...first, stands: see(m) }).toEqual({ imported: 0, says: saysOf(says), stands });
    expectSettled(m, see, says, complete);
  });

  test.each(byName(NEXT_MACHINE))("a page %s, which migrates by itself", (_, row) => {
    const { see, stands, says = {} } = row;
    const { m } = begin(row);
    m.use();
    process.env[AUTO_MIGRATION_ENV] = "true";
    expect(runAutoStoreMigration(m.vault, FAST).outcome).toBe("applied");
    m.use();
    expect(see(m)).toEqual(stands);
    const first = importLeft(m);
    expect({ ...first, stands: see(m) }).toEqual({ imported: 0, says: saysOf(says), stands });
    expectSettled(m, see, says, true);
  });
});
