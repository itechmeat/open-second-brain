/**
 * A vault board file is opened, or named as the board, only when a render
 * record of this store names that file (review of WP18, finding 4; lead
 * ruling 4), for the Markdown page and for `board.base` alike: a file that
 * only says in its frontmatter that it is this store's proves nothing.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { writeSource } from "./fixtures/projection.ts";
import {
  obsidianHere,
  open,
  restoreShowEnv,
  said,
  showMachine,
  vaultBoard,
  writeBase,
  writeVaultPage,
  type ShowMachine,
} from "./fixtures/show.ts";

let machine: ShowMachine | undefined;
afterEach(() => {
  restoreShowEnv();
  machine?.e.cleanup();
  machine = undefined;
});

const windows = process.platform === "win32";

function vaultOn(prefix: string): ShowMachine {
  const m = (machine = showMachine(prefix));
  writeSource(m.e.vault);
  obsidianHere(m);
  vaultBoard(m, "on");
  return m;
}

describe("the vault board's files are this store's only by its render records", () => {
  test.skipIf(windows)(
    "a user's own board.md naming this store in its frontmatter, with no render record: not opened, the text answers",
    () => {
      const m = vaultOn("o2b-show-owner-page-");
      writeVaultPage(m, { rendered: false });
      const answer = said(open(m, { board: "common", surface: "vault" }));
      expect(answer).toMatchObject({ actionTaken: "vault-unavailable", reason: "not-rendered" });
      expect(answer["paths"]).not.toHaveProperty("vaultPage");
      expect(m.opener.runs()).toEqual([]);
    },
  );

  test.skipIf(windows)(
    "a rendered board.md and a user's own board.base with board_obsidian_page: base: board.md is opened, never the user's file",
    () => {
      const m = vaultOn("o2b-show-owner-base-");
      const page = writeVaultPage(m);
      const base = writeBase(m, { rendered: false });
      process.env["OPEN_SECOND_BRAIN_BOARD_OBSIDIAN_PAGE"] = "base";
      const answer = said(open(m, { board: "common", surface: "vault" }));
      expect(answer).toMatchObject({ actionTaken: "opened-vault", opened: page });
      expect(m.opener.runs().join("\n")).not.toContain(encodeURIComponent(base));
    },
  );

  test.skipIf(windows)(
    "a rendered board.md and a rendered board.base with board_obsidian_page: base: board.base is opened",
    () => {
      const m = vaultOn("o2b-show-owner-both-");
      writeVaultPage(m);
      const base = writeBase(m);
      process.env["OPEN_SECOND_BRAIN_BOARD_OBSIDIAN_PAGE"] = "base";
      expect(said(open(m, { board: "common", surface: "vault" }))).toMatchObject({
        actionTaken: "opened-vault",
        opened: base,
      });
    },
  );
});
