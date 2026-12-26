/**
 * A page beside a private `SKILL.md` below `Brain/` is private in the store
 * like the skill, whichever writer puts it there: the mark of the skill holds
 * for its folder and the folders below, also over a page that was there first
 * and over one that leaves the folder.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import {
  laneEntryInPrivate,
  laneTextLandsPrivate,
} from "../../../src/core/store/lane-entry-store.ts";
import { foldLaneEntries } from "../../../src/core/store/lane-records.ts";
import {
  moveLanePage,
  moveLaneTree,
  readLaneText,
  removeLanePage,
  writeLanePage,
  writeLaneText,
} from "../../../src/core/store/lane-pages.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { makeLaneEnv, type LaneEnv } from "../lanes/fixtures/lane-env.ts";
import { endFleet, file, migrate, onFiles } from "../store-migration/fixtures/left-files.ts";

const WORDS = "the hidden harbour";
const PAGE = `---\ntitle: Steps\n---\n\n${WORDS}\n`;

let lane: LaneEnv | undefined;
afterEach(() => {
  lane?.cleanup();
  lane = undefined;
  endFleet();
});

const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const skill = (mark: string): string =>
  `---\nname: kit\n${mark === "private" ? "visibility: private\n" : ""}---\n\nBody.\n`;
/** What a machine that holds only the shared part reads at `entry` of the notes. */
const inShared = (at: LaneEnv, entry: string): string | undefined =>
  foldLaneEntries(at.laneRecords("shared")).entries.get(`notes/${entry}`)?.value?.text;

const WRITERS = {
  "a page": (at: string, path: string) =>
    void writeLanePage(at, path, { title: "Steps" }, WORDS, {
      overwrite: true,
      vaultForRelativePath: at,
    }),
  "a text": (at: string, path: string) => writeLaneText(at, path, PAGE),
  "a move": (at: string, path: string) => {
    const from = join(at, "Brain", "notes", "steps.md");
    writeLaneText(at, from, "---\ntitle: Steps\n---\n\nplain\n");
    moveLanePage(at, from, path, SNAPSHOT_GATE);
  },
} as const;

describe.each(["legacy", "store"] as const)("a machine in %s mode", (mode) => {
  for (const [name, write] of Object.entries(WRITERS)) {
    test.each([
      ["private", "kit/inside.md"],
      ["private", "kit/deep/er/inside.md"],
      ["open", "kit/inside.md"],
      ["private", "kit-two/inside.md"],
    ])(`${name} beside a skill that is %s, at %s`, (mark, rel) => {
      lane = makeLaneEnv(mode, "o2b-lane-skill-");
      const { vault } = lane;
      const notes = join(vault, "Brain", "notes");
      const meta = { name: "kit", ...(mark === "private" ? { visibility: "private" } : {}) };
      writeLanePage(vault, join(notes, "kit", "SKILL.md"), meta, "Body.", {
        overwrite: true,
        vaultForRelativePath: vault,
      });
      const path = join(notes, rel);
      const hidden = mark === "private" && rel.startsWith("kit/");
      const entry = rel.slice(0, -".md".length);
      const held = (partition: "shared" | "private"): boolean =>
        lane!
          .laneRecords(partition)
          .some((r) => r.body["lane"] === "notes" && r.body["entry"] === entry);

      expect(laneTextLandsPrivate(vault, path, PAGE)).toBe(hidden);
      write(vault, path);
      expect([held("shared"), held("private")]).toEqual([!hidden, hidden]);
    });
  }

  const LEAVE = {
    "a move": (at: string, from: string, to: string) => moveLanePage(at, from, to, SNAPSHOT_GATE),
    "a move with new words": (at: string, from: string, to: string) =>
      moveLanePage(at, from, to, SNAPSHOT_GATE, { frontmatter: { title: "Steps" }, body: WORDS }),
    "a move of its folder": (at: string, from: string, to: string) =>
      moveLaneTree(at, dirname(from), dirname(to), SNAPSHOT_GATE),
  } as const;
  for (const [name, leave] of Object.entries(LEAVE)) {
    test.each([
      ["private", "stored"],
      ["private", "a file the store never saw"],
      ["open", "stored"],
    ])(`${name} out of the folder of a skill that is %s, %s`, (mark, kept) => {
      lane = makeLaneEnv(mode, "o2b-lane-skill-");
      const { vault } = lane;
      const notes = join(vault, "Brain", "notes");
      const [from, to] = [join(notes, "kit", "docs", "page.md"), join(notes, "away", "page.md")];
      // Stored before its skill was marked, so its own record is an open one.
      writeLaneText(vault, from, PAGE);
      const mine = join(notes, "kit", "SKILL.md");
      if (kept === "stored") writeLaneText(vault, mine, skill(mark));
      else put(mine, skill(mark));
      leave(vault, from, to);
      expect(inShared(lane, "away/page")?.trim()).toBe(mark === "open" ? WORDS : undefined);
      expect(inShared(lane, "kit/docs/page")).toBeUndefined();
      expect(readLaneText(vault, to)).toContain(WORDS);
    });
  }
});

test("a legacy page the store never held leaves a private skill for a page it holds", () => {
  lane = makeLaneEnv("legacy", "o2b-lane-skill-");
  const { vault } = lane;
  const notes = join(vault, "Brain", "notes");
  put(join(notes, "kit", "SKILL.md"), skill("private"));
  put(join(notes, "kit", "page.md"), PAGE);
  writeLaneText(vault, join(notes, "page.md"), "---\ntitle: Old\n---\n\nold\n");
  moveLanePage(vault, join(notes, "kit", "page.md"), join(notes, "page.md"), SNAPSHOT_GATE);
  expect(inShared(lane, "page")).toBeUndefined();
});

describe("a skill that is marked after the pages beside it were stored", () => {
  const stored = (): readonly [string, string, string] => {
    lane = makeLaneEnv("store", "o2b-lane-skill-");
    const { vault } = lane;
    const notes = join(vault, "Brain", "notes");
    const [page, apart] = [join(notes, "kit", "in", "page.md"), join(notes, "kit-two.md")];
    for (const path of [page, apart]) writeLaneText(vault, path, PAGE);
    writeLaneText(vault, join(notes, "kit", "SKILL.md"), skill("private"));
    return [vault, page, apart];
  };

  test("a reader on another machine gets them no more, and nothing is written for it", () => {
    const [vault, page, apart] = stored();
    const elsewhere = (path: string) => withPrivateWithheld(true, () => readLaneText(vault, path));
    expect([elsewhere(page), elsewhere(apart)]).toEqual([null, PAGE]);
    expect([page, apart].map((path) => laneEntryInPrivate(vault, path))).toEqual([true, false]);
    expect(readLaneText(vault, page)).toBe(PAGE);
    // A machine without the private part keeps the page it has.
    expect(inShared(lane!, "kit/in/page")).toContain(WORDS);
    expect(() => withPrivateWithheld(true, () => writeLaneText(vault, page, PAGE))).toThrow(
      "cannot be written",
    );
  });

  test.each(["written anew", "removed"])("one that is %s leaves the shared part", (how) => {
    const [vault, page] = stored();
    if (how === "written anew") writeLaneText(vault, page, `${PAGE}more\n`);
    else removeLanePage(vault, page, SNAPSHOT_GATE);
    expect(inShared(lane!, "kit/in/page")).toBeUndefined();
    expect(readLaneText(vault, page) === null).toBe(how === "removed");
  });
});

test.each([
  ["knows nothing of it", [], "private"],
  ["holds it as an open page", ["open"], "shared"],
  ["holds its removal", ["open", "removed"], "shared"],
  ["held it as private until it was written anew", ["private", "removed", "open"], "shared"],
] as const)("a private file left of a SKILL.md, of which the store %s", (_, steps, place) => {
  lane = makeLaneEnv("store", "o2b-lane-skill-");
  const { vault } = lane;
  const page = join(vault, "Brain", "notes", "kit", "page.md");
  const file = join(dirname(page), "SKILL.md");
  for (const step of steps) {
    if (step === "removed") removeLanePage(vault, file, SNAPSHOT_GATE);
    else writeLaneText(vault, file, skill(step));
  }
  put(file, skill("private"));
  writeLaneText(vault, page, PAGE);
  expect(laneEntryInPrivate(vault, page)).toBe(place === "private");
});

test("without the private part a removal of a SKILL.md does not open its private file", () => {
  lane = makeLaneEnv("store", "o2b-lane-skill-", { partitions: ["shared"] });
  const { vault } = lane;
  const page = join(vault, "Brain", "notes", "kit", "page.md");
  const file = join(dirname(page), "SKILL.md");
  writeLaneText(vault, file, skill("open"));
  removeLanePage(vault, file, SNAPSHOT_GATE);
  put(file, skill("private"));
  // It may have moved to the part this machine does not hold.
  expect(() => writeLaneText(vault, page, PAGE)).toThrow();
  expect(inShared(lane, "kit/page")).toBeUndefined();
});

test.each([
  ["private", true],
  ["open", false],
])("a rewrite is stored as private as the skill it rewrites, which is %s", (mark, hidden) => {
  lane = makeLaneEnv("store", "o2b-lane-skill-");
  const { vault } = lane;
  put(join(vault, "skills", "kit", "SKILL.md"), skill(mark));
  const rewrite = "---\nkind: brain-skill-proposal\nrewrites_skill: kit\n---\n\nNew.\n";
  const page = join(vault, "Brain", "skill-proposals", "archive", "better.md");
  writeLaneText(vault, page, rewrite);
  expect(laneEntryInPrivate(vault, page)).toBe(hidden);
});

test.each([
  ["private", "visibility: private\n", true],
  ["open", "", false],
])("a migration takes the files beside a skill that is %s", (_, mark, hidden) => {
  const machine = onFiles().machine("dev-a");
  file(machine, "Brain/notes/kit/SKILL.md", `---\nname: kit\n${mark}---\nBody.\n`, 0);
  const beside = ["Brain/notes/kit/steps.md", "Brain/notes/kit/data.json"];
  file(machine, beside[0]!, PAGE, 0);
  file(machine, beside[1]!, '{"title":"Steps"}\n', 0);
  migrate(machine);
  const inPrivate = beside.map((rel) =>
    laneEntryInPrivate(machine.vault, join(machine.vault, rel)),
  );
  expect(inPrivate).toEqual([hidden, hidden]);
});
