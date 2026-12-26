/**
 * An edit saved at the moment its page is replaced, on a machine whose
 * saved store clock is damaged by then. The edit can be stored under no
 * stamp, so it goes back to its page; when a newer save already stands
 * there, it lies beside the page as a conflict copy the pass names. It is
 * never left in a hidden file alone, and the first pass after the clock
 * reads again keeps it. And the same moment in a pass whose time ends with
 * it: the edit is stored, the pass ends there, and no file of it is left
 * behind. One table for the pages and for the board's files.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { sha256Hex } from "../../../src/core/integrity/index.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { makeBoardBed, type BoardBed } from "./fixtures/board-family.ts";
import { seedPreference } from "./fixtures/seed.ts";

let bed: BoardBed | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
});

interface Place {
  readonly page: string;
  /** Text of the first render an edit rewords. */
  readonly line: string;
  readonly seed: (b: BoardBed) => void;
  /** Something new to render, so the page is replaced. */
  readonly change: (b: BoardBed) => void;
}

const PLACES: ReadonlyArray<readonly [string, Place]> = [
  [
    "a page",
    {
      page: "about-me.md",
      line: "First rule here",
      seed: (b) =>
        seedPreference(b.a, b.tick(), "pref-r0", {
          principle: "First rule here.",
          status: "confirmed",
        }),
      change: (b) =>
        seedPreference(b.a, b.tick(), "pref-r1", {
          principle: "Second rule here.",
          status: "confirmed",
        }),
    },
  ],
  [
    "a board file",
    {
      page: "board.md",
      line: "Send the draft",
      seed: (b) => {
        b.setting("board.vault_board", "on");
        b.pledge("send-draft", { title: "Send the draft", due: "2026-06-25" });
      },
      change: (b) => {
        b.pledge("call", { title: "Call the bank", due: "2026-06-26" });
      },
    },
  ],
];

/** The files a replaced page is captured under, which no pass reads. */
const hidden = (b: BoardBed) => b.files().filter((rel) => rel.includes(".o2b-view-"));

/** What the pass tells: its error, or its notice and the lines of its report. */
function told(run: () => ReturnType<BoardBed["pass"]>): string {
  try {
    return JSON.stringify(run());
  } catch (err) {
    return (err as Error).message;
  }
}

describe.each(PLACES)(
  "%s replaced while it is saved, the clock damaged by then",
  (_name, place) => {
    /** A pass that replaces the page while `saves` land on it, one at each capture; what it told. */
    function raced(prefix: string, saves: (text: string) => ReadonlyArray<string>) {
      const b = (bed = makeBoardBed(prefix));
      place.seed(b);
      b.pass();
      const path = join(b.view(), place.page);
      const texts = saves(b.read(place.page));
      expect(texts[0]).not.toBe(b.read(place.page));
      place.change(b);
      const clockPath = clockFilePath(b.a.deviceStateDir, b.a.device);
      let saved = "";
      let at = 0;
      const text = told(() =>
        b.pass({
          hooks: {
            beforeCapture: (target) => {
              if (target !== path) return;
              if (at === 0) {
                saved = readFileSync(clockPath, "utf8");
                writeFileSync(clockPath, "half a clo");
              }
              if (at < texts.length) writeFileSync(path, texts[at]!);
              at += 1;
            },
          },
        }),
      );
      expect(at).toBeGreaterThan(0);
      return { b, texts, told: text, repair: () => writeFileSync(clockPath, saved) };
    }

    /** The checksums of the edits of the page the store keeps for recovery. */
    const kept = (b: BoardBed) =>
      b
        .records("view-replaced")
        .filter((r) => r.body["page"] === place.page)
        .map((r) => r.body["sum"]);

    test("the edit is back on its page and is kept once the clock reads again", () => {
      const r = raced("o2b-raced-clock-", (text) => [text.replace(place.line, "Reworded here")]);
      expect(r.b.read(place.page)).toBe(r.texts[0]!);
      expect(hidden(r.b)).toEqual([]);
      expect(r.told).toContain("clock");
      r.repair();
      r.b.pass();
      expect(kept(r.b)).toContain(sha256Hex(r.texts[0]!));
    });

    test("a newer save keeps the page, and the edit lies beside it in a copy the pass names", () => {
      const r = raced("o2b-raced-clock-newer-", (text) => [
        text.replace(place.line, "Reworded here"),
        text.replace(place.line, "Reworded again"),
      ]);
      expect(r.b.read(place.page)).toBe(r.texts[1]!);
      expect(hidden(r.b)).toEqual([]);
      const copies = r.b.files().filter((rel) => rel.includes(".sync-conflict-"));
      expect(copies.map((rel) => r.b.read(rel))).toEqual([r.texts[0]!]);
      expect(r.told).toContain(copies[0]!);
      expect(r.told).not.toContain("private");
      r.repair();
      r.b.pass();
      expect(kept(r.b)).toEqual(expect.arrayContaining(r.texts.map((t) => sha256Hex(t))));
      expect(r.b.files().filter((rel) => rel.includes(".sync-conflict-"))).toEqual([]);
    });
  },
);

describe.each(PLACES)(
  "%s replaced while it is saved, the pass out of time by then",
  (_n, place) => {
    test("the pass ends in its error, the edit is kept and no hidden file of it is left", () => {
      const b = (bed = makeBoardBed("o2b-raced-late-"));
      place.seed(b);
      b.pass();
      const path = join(b.view(), place.page);
      const edited = b.read(place.page).replace(place.line, "Reworded here");
      expect(edited).not.toBe(b.read(place.page));
      place.change(b);
      let late = 0;
      const until = b.now() + 60_000;
      const run = () =>
        b.pass({
          now: () => b.now() + late,
          readUntilMs: until,
          hooks: {
            beforeCapture: (target) => {
              if (target !== path || late > 0) return;
              writeFileSync(path, edited);
              late = 120_000;
            },
          },
        });
      expect(run).toThrow("the pass ran out of its time while it read the store");
      expect(hidden(b)).toEqual([]);
      const kept = b.records("view-replaced").filter((r) => r.body["page"] === place.page);
      expect(kept.map((r) => r.body["sum"])).toEqual([sha256Hex(edited)]);
    });
  },
);
