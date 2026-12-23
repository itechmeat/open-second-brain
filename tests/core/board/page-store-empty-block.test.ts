/**
 * The vault board page's store check agrees with the parser's frontmatter
 * boundary (issue 401 review). The empty fence pair `formatFrontmatter({})`
 * writes used to be scanned past by a private lazy-fence regex, which then
 * lifted an `o2b_store:` line out of the body the shared parser reads as
 * body - claiming another store's board page as this store's.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { vaultBoardPage } from "../../../src/core/board/obsidian.ts";
import { VIEW_BOARD } from "../../helpers/pulse-operations.ts";

const { boardFamilyNames } = VIEW_BOARD;

let viewDir: string;
const STORE = "01HZZZZZZZZZZZZZZZZZZZZZZZ";
const names = boardFamilyNames(false);

afterEach(() => {
  rmSync(viewDir, { recursive: true, force: true });
});

function writePage(text: string): void {
  writeFileSync(join(viewDir, names.page), text, "utf8");
}

function readBoard(): ReturnType<typeof vaultBoardPage> {
  return vaultBoardPage({
    viewDir,
    storeId: STORE,
    level: { kind: "common" },
    vaultBoard: true,
    rendered: () => new Set([names.page]),
  });
}

describe("vaultBoardPage store check over an empty fence pair", () => {
  test("an o2b_store line in the body under an empty pair does not claim the page", () => {
    viewDir = mkdtempSync(join(tmpdir(), "o2b-board-store-"));
    // No later fence: a key line followed by one would keep its old
    // reading by the parser's ambiguity rule (see `matchFrontmatterBlock`).
    writePage(["---", "---", "", `o2b_store: ${STORE}`, "", "- [ ] item", ""].join("\n"));
    expect(readBoard()).toEqual({ present: false, reason: "not-this-store" });
  });

  test("a real frontmatter block naming the store still claims the page", () => {
    viewDir = mkdtempSync(join(tmpdir(), "o2b-board-store-"));
    writePage(["---", `o2b_store: ${STORE}`, "---", "", "- [ ] item", ""].join("\n"));
    const page = readBoard();
    expect(page.present).toBe(true);
  });
});
