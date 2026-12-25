/**
 * A page beside a private `SKILL.md` below `Brain/` is private in the store
 * like the skill, whichever writer puts it there: the mark of the skill holds
 * for its folder and the folders below.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { moveLanePage, writeLanePage, writeLaneText } from "../../../src/core/store/lane-pages.ts";
import { laneTextLandsPrivate } from "../../../src/core/store/lane-entry-store.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { makeLaneEnv, type LaneEnv } from "../lanes/fixtures/lane-env.ts";

const WORDS = "the hidden harbour";
const PAGE = `---\ntitle: Steps\n---\n\n${WORDS}\n`;

let lane: LaneEnv | undefined;
afterEach(() => {
  lane?.cleanup();
  lane = undefined;
});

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
      const entry = `notes/${rel.slice(0, -".md".length)}`;
      const held = (partition: "shared" | "private"): boolean =>
        lane!
          .laneRecords(partition)
          .some((r) => String(r.body["entry"]).startsWith(entry.slice("notes/".length)));

      expect(laneTextLandsPrivate(vault, path, PAGE)).toBe(hidden);
      write(vault, path);
      expect([held("shared"), held("private")]).toEqual([!hidden, hidden]);
    });
  }
});
