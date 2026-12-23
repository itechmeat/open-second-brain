/**
 * An edited board family file is restored and kept recoverable (task-board
 * WP15, tasks 15.5a and 15.5b; design D19, L5; spec board-vault-view "An
 * edited board file is restored and kept recoverable", "Replaced bytes
 * keep their privacy and the user's files stay").
 *
 * Nothing of an edit is read as a board action: no `board` record, no
 * `view-correction`, no `view-addition`; the file is written again from
 * the board's state and the edited bytes are listed by `o2b view recover`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BOARD_RECORD_KINDS } from "../../../src/core/board/constants.ts";
import { allRecords, catchUp } from "../../../src/core/view/catch-up.ts";
import { listReplacedVersions } from "../../../src/core/view/recover.ts";
import { heldEditsDir } from "./fixtures/held-edits.ts";
import { sha256Hex } from "../../../src/core/integrity/index.ts";
import { blobPath } from "../../../src/core/store/store-paths.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { DAY_MS, isFamilyFile, makeBoardBed, type BoardBed } from "./fixtures/board-family.ts";

let bed: BoardBed | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
});

/** A bed with the family on, two shared pledges, a project milestone, rendered once. */
function rendered(prefix: string, options: { sharedOnly?: boolean } = {}): BoardBed {
  const b = (bed = makeBoardBed(prefix, ["dev-a"], options));
  b.setting("board.vault_board", "on");
  b.pledge("send-draft", { title: "Send the draft", due: "2026-06-25" });
  b.pledge("old-call", { title: "Old call", due: "2026-06-10", fulfilled: "2026-06-18" });
  const app = b.topic("App work", "project:app");
  b.milestone(app, "m1", "App step");
  b.pass();
  return b;
}

/** The kinds of every record of the board, the corrections and the additions. */
function derived(b: BoardBed): string[] {
  return allRecords(catchUp(b.a, b.now))
    .filter(
      (r) =>
        (BOARD_RECORD_KINDS as ReadonlyArray<string>).includes(r.kind) ||
        r.kind === "view-correction" ||
        r.kind === "view-addition",
    )
    .map((r) => r.kind);
}

const pageOf = (b: BoardBed) => join(b.view(), "board.md");

/** The page saved in the Kanban plugin's shape: keys reordered, settings appended, three blank lines after each lane. */
function pluginSave(text: string): string {
  const [, front, body] = text.split(/^---$/mu);
  const keys = front!.trim().split("\n").toReversed().join("\n");
  const lanes = body!.replace(/\n(## )/gu, "\n\n\n$1");
  const settings = ["%% kanban:settings", "```", '{"kanban-plugin":"board"}', "```", "%%"].join(
    "\n",
  );
  return `---\n${keys}\n---${lanes}\n\n${settings}\n`;
}

const EDITS: ReadonlyArray<readonly [string, (text: string) => string | null]> = [
  [
    "a card moved to another lane",
    (t) =>
      t
        .replace(/\n(- \[ \] Send the draft[^\n]*)/u, "")
        .replace("## Doing\n", "## Doing\n\n- [ ] Send the draft\n"),
  ],
  ["a box ticked", (t) => t.replace("- [ ] Send the draft", "- [x] Send the draft")],
  ["a line retitled", (t) => t.replace("Send the draft", "Send the final draft")],
  ["a line deleted", (t) => t.replace(/\n- \[ \] Send the draft[^\n]*/u, "")],
  ["a typed line", (t) => t.replace("## Doing\n", "## Doing\n\n- [ ] call the bank\n")],
  ["the Kanban plugin's save", pluginSave],
  ["the file deleted", () => null],
];

describe("15.5a plain edits and conflict copies", () => {
  for (const [name, edit] of EDITS) {
    test(`${name}: no record derived, the page written again, the bytes recoverable`, () => {
      const b = rendered("o2b-board-restore-edit-");
      const original = b.read("board.md");
      const edited = edit(original);
      if (edited === null) unlinkSync(pageOf(b));
      else writeFileSync(pageOf(b), edited);
      b.pass();
      expect(derived(b)).toEqual([]);
      expect(b.read("board.md")).toBe(original);
      if (edited !== null) {
        expect(listReplacedVersions(b.a, "board.md", b.now).map((v) => v.text)).toContain(edited);
      }
    });
  }

  test("a conflict copy of board.md is kept and taken out; one of board.base is left in place, unread", () => {
    const b = rendered("o2b-board-restore-copy-");
    const copy = join(b.view(), "board.sync-conflict-20260619-120000-ABCDEFG.md");
    const baseCopy = join(b.view(), "board.sync-conflict-20260619-120000-ABCDEFG.base");
    writeFileSync(copy, "an old copy\n");
    writeFileSync(baseCopy, "views: []\n");
    b.pass();
    expect(existsSync(copy)).toBe(false);
    expect(listReplacedVersions(b.a, "board.md", b.now).map((v) => v.text)).toContain(
      "an old copy\n",
    );
    expect(readFileSync(baseCopy, "utf8")).toBe("views: []\n");
    const pages = allRecords(catchUp(b.a, b.now)).map((r) => String(r.body["page"] ?? ""));
    expect(pages.some((page) => page.includes("sync-conflict"))).toBe(false);
    expect(derived(b)).toEqual([]);
  });

  test("the same edited bytes seen in two passes are stored once", () => {
    const b = rendered("o2b-board-restore-once-");
    const edited = `${b.read("board.md")}\n- [ ] typed\n`;
    writeFileSync(pageOf(b), edited);
    b.pass();
    writeFileSync(pageOf(b), edited);
    b.pass();
    expect(
      listReplacedVersions(b.a, "board.md", b.now).filter((v) => v.text === edited).length,
    ).toBe(1);
  });

  test("the same text typed again later is kept again, and recover lists it", () => {
    const b = rendered("o2b-board-restore-later-");
    const edited = `${b.read("board.md")}\n- [ ] typed\n`;
    const listed = (text: string) =>
      listReplacedVersions(b.a, "board.md", b.now).filter((v) => v.text === text).length;
    const typeInto = (text: string): void => {
      writeFileSync(pageOf(b), text);
      b.pass();
    };
    typeInto(edited);
    // Past the days recover lists.
    b.tick(40 * DAY_MS);
    b.pass();
    expect(listed(edited)).toBe(0);
    typeInto(edited);
    expect(listed(edited)).toBe(1);
    // After another edit, on the same day.
    typeInto("another text\n");
    typeInto(edited);
    expect(listed(edited)).toBe(2);
    expect(listReplacedVersions(b.a, "board.md", b.now)[0]!.text).toBe(edited);
  });

  test("a text kept from a conflict copy is kept again when typed after recover dropped it", () => {
    const b = rendered("o2b-board-restore-copied-");
    const edited = `${b.read("board.md")}\n- [ ] typed\n`;
    const copy = join(b.view(), "board.sync-conflict-20260619-120000-ABCDEFG.md");
    const listed = () =>
      listReplacedVersions(b.a, "board.md", b.now).filter((v) => v.text === edited).length;
    // The copy goes and the board is rendered no more: no render after it.
    writeFileSync(copy, edited);
    b.pass();
    expect(listed()).toBe(1);
    b.tick(40 * DAY_MS);
    expect(listed()).toBe(0);
    writeFileSync(pageOf(b), edited);
    b.pass();
    expect(listed()).toBe(1);
  });

  test("an old copy of an edit already kept is no new edit", () => {
    const b = rendered("o2b-board-restore-old-copy-");
    const old = `${b.read("board.md")}\n- [ ] typed\n`;
    for (const text of [old, "another text\n"]) {
      writeFileSync(pageOf(b), text);
      b.pass();
    }
    const copy = join(b.view(), "board.sync-conflict-20260619-120000-ABCDEFG.md");
    writeFileSync(copy, old);
    b.pass();
    expect(existsSync(copy)).toBe(false);
    const texts = listReplacedVersions(b.a, "board.md", b.now).map((v) => v.text);
    expect(texts).toEqual(["another text\n", old]);

    // The version came from another machine and its text has not arrived: the copy brings it.
    const kept = allRecords(catchUp(b.a, b.now)).find((r) => r.body["sum"] === sha256Hex(old))!;
    unlinkSync(blobPath(partitionDir(b.a.root, "shared"), kept.body["blob"] as string));
    writeFileSync(copy, old);
    b.pass();
    expect(existsSync(copy)).toBe(false);
    expect(listReplacedVersions(b.a, "board.md", b.now).map((v) => v.text)).toEqual(texts);
  });

  test("an edited project page is written again, nothing derived from it", () => {
    const b = rendered("o2b-board-restore-agent-");
    const page = b.files().find((rel) => rel.startsWith("board-projects/"))!;
    const original = b.read(page);
    writeFileSync(join(b.view(), page), "---\nlabels: [x]\n---\n- [ ] written by an agent\n");
    b.pass();
    expect(b.read(page)).toBe(original);
    expect(derived(b)).toEqual([]);
  });
});

/** `text` with a line holding a private region added under Doing. */
const privateEdit = (text: string) =>
  text.replace("## Doing\n", `## Doing\n\n- [ ] ${"<"}private>my own words${"<"}/private>\n`);

describe("15.5b privacy, the refused writer and the unknown file", () => {
  test("without the private partition a private edit is left in place, unread, and refused; the other files still render", () => {
    const b = rendered("o2b-board-restore-refused-", { sharedOnly: true });
    expect(b.a.partitions.has("private")).toBe(false);
    const edited = privateEdit(b.read("board.md"));
    writeFileSync(pageOf(b), edited);
    const app = b.topic("Web work", "project:web");
    b.milestone(app, "m1", "Web step");
    const report = b.pass();
    expect(b.read("board.md")).toBe(edited);
    const line =
      report.status === "rendered" ? report.pages.find((p) => p.page === "board.md") : undefined;
    expect(line?.status).toBe("refused");
    expect(line?.detail).toContain("private partition");
    expect(b.files().some((rel) => rel.startsWith("board-projects/web-"))).toBe(true);
    expect(listReplacedVersions(b.a, "board.md", b.now)).toEqual([]);
  });

  test("without the private partition a private edit saved while the page is replaced is put back", () => {
    const b = rendered("o2b-board-restore-raced-", { sharedOnly: true });
    const edited = privateEdit(b.read("board.md"));
    b.pledge("call", { title: "Call the bank", due: "2026-06-26" });
    const report = b.pass({
      hooks: {
        beforeCapture: (page) => {
          if (page === pageOf(b)) writeFileSync(page, edited);
        },
      },
    });
    expect(b.read("board.md")).toBe(edited);
    const line =
      report.status === "rendered" ? report.pages.find((p) => p.page === "board.md") : undefined;
    expect(line?.status).toBe("refused");
    expect(b.files().filter((rel) => rel.includes("-old") || rel.includes("conflict"))).toEqual([]);
  });

  test("without the private partition a private edit a newer save replaced is kept on this device alone", () => {
    const b = rendered("o2b-board-restore-aside-", { sharedOnly: true });
    const edited = privateEdit(b.read("board.md"));
    const newer = b.read("board.md").replace("Send the draft", "Send it");
    b.pledge("call", { title: "Call the bank", due: "2026-06-26" });
    let saves = 0;
    const report = b.pass({
      hooks: {
        beforeCapture: (page) => {
          if (page !== pageOf(b)) return;
          saves += 1;
          writeFileSync(page, saves === 1 ? edited : newer);
        },
      },
    });
    const [held] = readdirSync(heldEditsDir(b.a));
    const file = join(heldEditsDir(b.a), held!);
    expect(readFileSync(file, "utf8")).toBe(edited);
    expect(report.status === "rendered" && report.notice).toContain(file);
    expect(b.read("board.md")).toBe(newer);
    expect(b.files().filter((rel) => rel.includes("-old") || rel.includes("conflict"))).toEqual([]);

    const later = b.pass();
    expect(later).not.toHaveProperty("notice");
    expect(
      later.status === "rendered" && later.pages.filter((p) => p.status === "refused"),
    ).toEqual([]);
    expect(b.read("board.md")).toContain("Call the bank");
  });

  test("with the private partition held the private edit goes to private, and the shared partition holds none of it", () => {
    const b = rendered("o2b-board-restore-private-");
    const edited = privateEdit(b.read("board.md"));
    writeFileSync(pageOf(b), edited);
    b.pass();
    const versions = listReplacedVersions(b.a, "board.md", b.now);
    expect(versions.map((v) => [v.partition, v.text])).toEqual([["private", edited]]);
    const shared = catchUp(b.a, b.now).records.get("shared") ?? [];
    expect(JSON.stringify(shared)).not.toContain("my own words");
  });

  test("a plain-text edit is kept in the shared partition, as the view keeps every edited page", () => {
    const b = rendered("o2b-board-restore-plain-");
    const edited = b.read("board.md").replace("Send the draft", "Send it");
    writeFileSync(pageOf(b), edited);
    b.pass();
    expect(listReplacedVersions(b.a, "board.md", b.now).map((v) => v.partition)).toEqual([
      "shared",
    ]);
  });

  test("a whitespace-only board.base this store never rendered is never overwritten", () => {
    const b = (bed = makeBoardBed("o2b-board-restore-blank-"));
    b.setting("board.vault_board", "on");
    b.setting("board.vault_notes", "off");
    b.pledge("send", { title: "Send the draft", due: "2026-06-25" });
    b.pass();
    const base = join(b.view(), "board.base");
    writeFileSync(base, "  \n\n");
    b.setting("board.vault_notes", "on");
    const report = b.pass();
    expect(readFileSync(base, "utf8")).toBe("  \n\n");
    const line =
      report.status === "rendered" ? report.pages.find((p) => p.page === "board.base") : undefined;
    expect(line?.status).toBe("refused");
    expect(b.read("board.md")).toContain("[note]");
  });

  test("a file in board-projects/ the writer never rendered is left in place", () => {
    const b = rendered("o2b-board-restore-unknown-");
    const path = join(b.view(), "board-projects", "mine-abcdef.md");
    writeFileSync(path, "mine\n");
    b.pass();
    expect(readFileSync(path, "utf8")).toBe("mine\n");
    expect(b.files().filter(isFamilyFile)).toContain("board-projects/mine-abcdef.md");
  });
});
