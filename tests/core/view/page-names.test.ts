/**
 * The guard of the note tools knows every page the view writes. The bed
 * renders a page of each kind into one folder, and each file that is there
 * after the passes is asked of the guard as if the folder were the vault
 * root. A page added to the renderer alone fails here by its name.
 */
import { afterEach, expect, test } from "bun:test";

import { openRules } from "../../../src/core/rules/index.ts";
import { BOARD_T0, DAY_MS, makeBoardBed, type BoardBed } from "./fixtures/board-family.ts";
import { seedLaneEntry, seedLogEvent, seedPreference, seedTopicRecord } from "./fixtures/seed.ts";

const { isInViewFolder } = await openRules().gates();

let bed: BoardBed | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
});

/** The kinds of page the renderer has, by the shape of their path. */
const KINDS: ReadonlyArray<RegExp> = [
  /^about-me\.md$/u,
  /^rules\.md$/u,
  /^decisions\.md$/u,
  /^decisions\/\d{4}\.md$/u,
  /^history\/\d{4}-W\d{2}\.md$/u,
  /^topics\/garden\/garden\.md$/u,
  /^topics\/garden\/garden-archive\.md$/u,
  /^hubs\/alpha\.md$/u,
  /^reports\/plan\.md$/u,
  /^sources\/paper\.md$/u,
  /^pulse\.md$/u,
  /^board\.md$/u,
  /^board\.base$/u,
  /^board-cards\/o2b-[a-z2-7]{12}\.md$/u,
  /^board-projects\/alpha-[a-z2-7]{6}\.md$/u,
];

test("every file the view writes at a vault root is the view's to the guard", () => {
  const b = (bed = makeBoardBed("o2b-view-names-"));
  const at = BOARD_T0 - DAY_MS;
  seedPreference(b.a, at, "pref-a", { principle: "Rule A.", status: "confirmed" });
  seedLogEvent(b.a, at, "note", { text: "Did a thing." });
  seedLogEvent(b.a, at - 200 * DAY_MS, "decision-record", { title: "Old one", chosen: "Yes" });
  seedLaneEntry(b.a, at, "reports", "plan", { title: "Plan" }, "Text.");
  seedLaneEntry(b.a, at, "sources", "paper", { source_path: "paper.pdf" }, "Text.");
  b.setting("board.vault_board", "on");
  b.pledge("send-draft", { title: "Send the draft", due: "2026-06-25" });
  const topic = b.topic("Garden", "project:alpha");
  b.milestone(topic, "m1", "Plant the hedge");
  // More log entries than a topic page holds, so the topic gets an archive.
  for (let i = 0; i < 40; i++) {
    const text = `Pruned row ${i}`;
    seedTopicRecord(b.a, b.tick(), "log-entry", topic, { text, class: "blocker" });
  }
  for (let i = 0; i < 2; i++) expect(b.pass().status).toBe("rendered");

  const files = b.files();
  expect(KINDS.filter((kind) => !files.some((rel) => kind.test(rel)))).toEqual([]);
  expect(files.filter((rel) => !KINDS.some((kind) => kind.test(rel)))).toEqual([]);
  expect(files.filter((rel) => !isInViewFolder("", rel))).toEqual([]);
  expect(isInViewFolder("", "garden.md")).toBe(false);
});
