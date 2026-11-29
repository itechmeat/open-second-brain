/**
 * "Show the board": rows 1 to 10 of the decision table and what every
 * answer carries (task-board WP18, task 18.3; design D11, D11.1, D11.6,
 * L2, L3, L5; spec board-show). Rows 11 to 14 and the HTML page's reuse
 * window are `show-html.test.ts`; both share `fixtures/show.ts`. Every
 * opener here is a fake script in the temp dir (POSIX only).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BOARD_NEEDS_PRIVATE } from "../../../src/core/board/constants.ts";
import { publishBoardHtml } from "../../../src/core/board/html-state.ts";
import { obsidianLink } from "../../../src/core/board/obsidian.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { BOARD_LOCAL_REACH_ONLY } from "../../../src/mcp/brain/board-tools.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { treeState } from "./fixtures/projection.ts";
import { card, pledge, topic, writeSource } from "./fixtures/projection.ts";
import { stampAt, writeAlways } from "./fixtures/html-publish.ts";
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

let machine: ShowMachine | undefined;
afterEach(() => {
  restoreShowEnv();
  machine?.e.cleanup();
  machine = undefined;
});

function setup(prefix: string, options: Parameters<typeof showMachine>[1] = {}): ShowMachine {
  machine = showMachine(prefix, options);
  writeSource(machine.e.vault);
  return machine;
}

/** The whole device state and vault, to prove a row wrote nothing (`treeState` names paths with `/`). */
const everything = (m: ShowMachine): string[] =>
  treeState(m.e.parent).filter((line) => !line.includes("bin/fake-open.log"));

describe.skipIf(IS_WINDOWS)("row 1 and the private partition (L2, L3)", () => {
  test("below local reach, through runBoardAction: the fixed line, remote-caller, no board text, no path, nothing written or run", () => {
    const m = setup("osb-show-remote-");
    card(m.e.vault, "Pack the books");
    const before = everything(m);
    const answer = withPrivateWithheld(true, () => open(m, { surface: "html" }));
    expect(answer.refusal?.code).toBe("local-only");
    expect(answer.text).toBe(BOARD_LOCAL_REACH_ONLY);
    expect(said(answer)).toEqual({ surface: "none", actionTaken: "remote-caller" });
    expect(answer.text).not.toContain(m.paths.dir);
    expect(everything(m)).toEqual(before);
    expect(m.opener.runs()).toEqual([]);
  });

  test.each([
    ["a store without the private partition", ["shared"] as const],
    ["no store", [] as const],
  ])(
    "%s: every surface answers BOARD_NEEDS_PRIVATE with no-store, opens nothing and writes no file",
    (_name, partitions) => {
      const m = setup("osb-show-no-private-", { partitions: [...partitions] });
      const before = everything(m);
      for (const surface of [undefined, "auto", "vault", "html", "text"] as const) {
        const answer = open(m, surface === undefined ? {} : { surface });
        expect({ code: answer.refusal?.code, text: answer.text, said: said(answer) }).toEqual({
          code: "needs-private",
          text: BOARD_NEEDS_PRIVATE,
          said: { surface: "none", actionTaken: "no-store" },
        });
      }
      expect(everything(m)).toEqual(before);
      expect(m.opener.runs()).toEqual([]);
    },
  );
});

describe.skipIf(IS_WINDOWS)("rows 2 to 5: text, opening off, no desktop", () => {
  test("row 2: text by request and by board_surface: nothing opened, no HTML file", () => {
    const m = setup("osb-show-text-");
    card(m.e.vault, "Pack the books");
    const byRequest = open(m, { surface: "text" });
    process.env["OPEN_SECOND_BRAIN_BOARD_SURFACE"] = "text";
    const bySetting = open(m);
    for (const answer of [byRequest, bySetting]) {
      expect(said(answer)).toMatchObject({ surface: "text", actionTaken: "text-only" });
      expect(answer.text).toContain("Pack the books");
    }
    expect(existsSync(m.paths.page)).toBe(false);
    expect(m.opener.runs()).toEqual([]);
  });

  test("row 3: board_open_command none: opening-off with the paths of the vault page and the HTML page where they exist", () => {
    const m = setup("osb-show-none-", { command: "none" });
    card(m.e.vault, "Pack the books");
    const nothing = open(m);
    expect(said(nothing)).toMatchObject({ surface: "text", actionTaken: "opening-off", paths: {} });
    vaultBoard(m, "on");
    const page = writeVaultPage(m);
    publishBoardHtml(m.store, m.e.vault, writeAlways(stampAt("2026-06-19T10:00:00.000Z")));
    const both = open(m);
    expect(said(both)).toMatchObject({
      actionTaken: "opening-off",
      paths: { vaultPage: page, htmlPage: m.paths.page },
    });
    expect(both.text).toContain(m.paths.page);
    expect(m.opener.runs()).toEqual([]);
  });

  test.each([
    ["no display", false, "no-display"],
    ["a remote shell with a display", true, "remote-shell"],
  ] as const)(
    "row 4: %s, the command unset, auto and vault: no-desktop, why, nothing written",
    (_name, remote, reason) => {
      const m = setup("osb-show-no-desktop-", { desktop: remote, remote, command: "platform" });
      card(m.e.vault, "Pack the books");
      for (const surface of ["auto", "vault"] as const) {
        expect(said(open(m, { surface }))).toMatchObject({
          surface: "text",
          actionTaken: "no-desktop",
          reason,
        });
      }
      expect(existsSync(m.paths.page)).toBe(false);
      expect(m.opener.runs()).toEqual([]);
    },
  );

  test("row 5: no desktop and html: the file written, nothing opened, its path named", () => {
    const m = setup("osb-show-no-desktop-html-", { desktop: false, command: "platform" });
    card(m.e.vault, "Pack the books");
    const answer = open(m, { surface: "html" });
    expect(said(answer)).toMatchObject({
      surface: "html",
      actionTaken: "no-desktop",
      reason: "no-display",
      wrote: [m.paths.page],
      paths: { htmlPage: m.paths.page },
    });
    expect(existsSync(m.paths.page)).toBe(true);
    expect(m.opener.runs()).toEqual([]);
  });

  test("a configured command over a remote shell runs once: rows 4 and 5 do not apply", () => {
    const m = setup("osb-show-remote-command-", { desktop: false, remote: true });
    card(m.e.vault, "Pack the books");
    const answer = open(m, { surface: "auto" });
    expect(said(answer)).toMatchObject({ surface: "html", actionTaken: "opened-html" });
    expect(m.opener.runs()).toEqual([m.paths.page]);
  });
});

describe.skipIf(IS_WINDOWS)("rows 6 to 8: the vault surface asked for", () => {
  test("row 6: the view off, board.vault_board off, not rendered yet, another store's page, a topic's board: vault-unavailable, each reason named", () => {
    const m = setup("osb-show-vault-missing-");
    obsidianHere(m);
    card(m.e.vault, "Pack the books");
    const reasonOf = (request = {}) => {
      const answer = open(m, { surface: "vault", ...request });
      expect(said(answer)).toMatchObject({ surface: "text", actionTaken: "vault-unavailable" });
      return said(answer)["reason"];
    };
    expect(reasonOf()).toBe("vault-board-off");
    vaultBoard(m, "on");
    expect(reasonOf()).toBe("not-rendered");
    writeVaultPage(m, { store: "01HZZZZZZZZZZZZZZZZZZZZZZZ" });
    expect(reasonOf()).toBe("not-this-store");
    const id = topic("Reading list", "personal");
    const forTopic = open(m, { surface: "vault", board: `topic:${id}` });
    expect(said(forTopic)["reason"]).toBe("no-page-for-level");
    expect(forTopic.text).toContain("no page per topic");
    writeFileSync(m.e.configPath, `vault: ${m.e.vault}\nview_target: none\n`);
    expect(reasonOf()).toBe("no-view-folder");
    expect(m.opener.runs()).toEqual([]);
  });

  test("row 7: the page present, Obsidian absent and no command: vault-unavailable, the page's path, nothing opened", () => {
    const m = setup("osb-show-vault-no-obsidian-", { command: "platform" });
    vaultBoard(m, "on");
    const page = writeVaultPage(m);
    const answer = open(m, { surface: "vault" });
    expect(said(answer)).toMatchObject({
      surface: "text",
      actionTaken: "vault-unavailable",
      reason: "needs-obsidian",
      paths: { vaultPage: page },
    });
    expect(m.opener.runs()).toEqual([]);
  });

  test("row 8: the page present and Obsidian present: the link opened once, the file named, no card on the vault board", () => {
    const m = setup("osb-show-vault-open-", { command: "platform" });
    obsidianHere(m);
    vaultBoard(m, "on");
    const page = writeVaultPage(m);
    card(m.e.vault, "Pack the books");
    const answer = open(m, { surface: "vault" });
    expect(said(answer)).toMatchObject({
      surface: "vault",
      actionTaken: "opened-vault",
      opened: page,
      onlyInText: 1,
    });
    expect(m.opener.runs()).toEqual([obsidianLink(page)]);
    expect(m.opener.runs()[0]).not.toContain("paneType");
  });
});

describe.skipIf(IS_WINDOWS)("row 10 and what every answer carries", () => {
  test("row 10: a page folder in the vault refuses html and auto with html-refused, nothing written or opened", () => {
    const m = setup("osb-show-refused-");
    card(m.e.vault, "Pack the books");
    const state = join(m.e.vault, "state-here");
    process.env["XDG_STATE_HOME"] = state;
    process.env["LOCALAPPDATA"] = state;
    for (const surface of ["html", "auto"] as const) {
      const answer = open(m, { surface });
      expect(said(answer)).toMatchObject({ surface: "text", actionTaken: "html-refused" });
      expect(answer.text).toContain("Pack the books");
    }
    expect(treeState(state).filter((line) => line.includes("board.html"))).toEqual([]);
    expect(m.opener.runs()).toEqual([]);
  });

  test("every answer carries the text board, surface and actionTaken; layout table reaches the text", () => {
    const m = setup("osb-show-every-", { command: "none" });
    card(m.e.vault, "Pack the books");
    pledge(m.e.vault, "Send the draft", "2026-12-01");
    for (const surface of ["auto", "vault", "html", "text"] as const) {
      const answer = open(m, { surface });
      expect(answer.text).toContain("Pack the books");
      expect(typeof said(answer)["surface"]).toBe("string");
      expect(typeof said(answer)["actionTaken"]).toBe("string");
    }
    expect(open(m, { surface: "text", layout: "table" }).text).toContain("| To do |");
  });
});
