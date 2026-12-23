/**
 * What `open` reads in the vault (review of WP18, finding 3; lead ruling
 * 3): a request for the text surface inspects nothing in the vault, and
 * every file the other surfaces read there, or in Obsidian's
 * configuration, is a regular file read with a size bound and no link
 * followed; a FIFO or a link at the page's name means "not present".
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { join } from "node:path";

import { VIEW_BOARD } from "../../helpers/pulse-operations.ts";
import { card, writeSource } from "./fixtures/projection.ts";
import {
  obsidianHere,
  open,
  restoreShowEnv,
  said,
  showMachine,
  vaultBoard,
  writeVaultPage,
  type ShowMachine,
} from "./fixtures/show.ts";

const { boardFamilyNames } = VIEW_BOARD;

let machine: ShowMachine | undefined;
afterEach(() => {
  restoreShowEnv();
  machine?.e.cleanup();
  machine = undefined;
});

const noFifo = process.platform === "win32" || Bun.which("mkfifo") === null;

function vaultOn(prefix: string): ShowMachine {
  const m = (machine = showMachine(prefix));
  writeSource(m.e.vault);
  obsidianHere(m);
  vaultBoard(m, "on");
  return m;
}

describe("open's reads in the vault", () => {
  test.skipIf(noFifo)(
    "a FIFO at the page's name: the text surface answers at once, and the vault surface takes the page as not rendered",
    () => {
      const m = vaultOn("o2b-show-fifo-");
      card(m.e.vault, "Pay the bill");
      const page = join(m.view, boardFamilyNames(false).page);
      fs.mkdirSync(m.view, { recursive: true });
      expect(spawnSync("mkfifo", [page]).status).toBe(0);
      expect(said(open(m, { board: "common", surface: "text" }))).toMatchObject({
        actionTaken: "text-only",
      });
      expect(said(open(m, { board: "common", surface: "vault" }))).toMatchObject({
        actionTaken: "vault-unavailable",
        reason: "not-rendered",
      });
      expect(m.opener.runs()).toEqual([]);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a link at the page's name to a page of this store is not followed: not rendered",
    () => {
      const m = vaultOn("o2b-show-link-");
      const real = writeVaultPage(m);
      const elsewhere = join(m.e.parent, "elsewhere.md");
      fs.renameSync(real, elsewhere);
      fs.symlinkSync(elsewhere, real);
      expect(said(open(m, { board: "common", surface: "vault" }))).toMatchObject({
        actionTaken: "vault-unavailable",
        reason: "not-rendered",
      });
      expect(m.opener.runs()).toEqual([]);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a link at the projects folder to a folder outside the vault is not followed: the project's page is not rendered, nothing is read through it or opened (closure review of WP18, finding 7)",
    () => {
      const m = vaultOn("o2b-show-projects-link-");
      const real = writeVaultPage(m, { project: "app" });
      const projects = join(m.view, boardFamilyNames(false).projectsDir);
      const outside = join(m.e.parent, "outside-projects");
      fs.renameSync(projects, outside);
      fs.symlinkSync(outside, projects);
      expect(fs.existsSync(real)).toBe(true);
      const reads = spyOn(fs, "openSync");
      try {
        expect(said(open(m, { board: "project:app", surface: "vault" }))).toMatchObject({
          actionTaken: "vault-unavailable",
          reason: "not-rendered",
        });
        const through = reads.mock.calls
          .map((call) => String(call[0]))
          .filter((path) => path.startsWith(projects) || path.startsWith(outside));
        expect(through).toEqual([]);
      } finally {
        reads.mockRestore();
      }
      expect(m.opener.runs()).toEqual([]);
    },
  );

  test("the text surface reads nothing in the vault", () => {
    const m = vaultOn("o2b-show-text-reads-");
    writeVaultPage(m);
    const spies = (
      ["lstatSync", "statSync", "existsSync", "openSync", "readFileSync"] as const
    ).map((name) => spyOn(fs, name));
    try {
      expect(said(open(m, { board: "common", surface: "text" }))).toMatchObject({
        actionTaken: "text-only",
      });
      const inVault = spies
        .flatMap((spy) => spy.mock.calls.map((call) => String(call[0])))
        .filter((path) => path.startsWith(m.view) || path.startsWith(join(m.e.vault, ".obsidian")));
      expect(inVault).toEqual([]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
