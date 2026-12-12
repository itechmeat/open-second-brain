/**
 * Every fixed word of the pulse board is English. The board has no
 * language of its own (change pulse-writing-language): a `pulse.language`
 * an earlier release stored is ignored, and agents write their texts in
 * the language they speak with the user. Texts written by agents and the
 * owner pass through untouched in any script, and every counter and
 * validator counts them by code points.
 */
import { describe, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { utf16Length } from "../../../hooks/lib/host-context-ceiling.ts";
import { PULSE_ASK_RULE } from "../../../src/core/pulse/ask-rule.ts";
import { PULSE_CHANGE_TEXT_MAX, PULSE_SUMMARY_MAX } from "../../../src/core/pulse/constants.ts";
import { PULSE_STRINGS } from "../../../src/core/pulse/i18n.ts";
import { PULSE_LANGUAGE_RULE } from "../../../src/core/pulse/language-rule.ts";
import { renderReplyBusy, renderReplyContext, replyLines } from "../../../src/core/pulse/reply.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import {
  pulseReplyIndex,
  pulseSnapshotPath,
  readPulseSnapshot,
} from "../../../src/core/pulse/snapshot.ts";
import {
  changeTextProblem,
  NO_TOKENS,
  spokenTextProblem,
  textProblem,
} from "../../../src/core/pulse/text-shape.ts";
import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import { boardStore } from "./fixtures/board-store.ts";
import { at, claimAndItem, projectRec, raiseRec, ref, transitionRec } from "./fixtures/records.ts";

/** Sample texts an owner or an agent writes, in three scripts; the first in the board's script. */
const BOARD_SUMMARY = "Ποια βάση να διαλέξω;";
const CJK = "数据库";
const ARABIC = "قاعدة";

/** A letter of any script but Latin: no fixed word may hold one, whatever the board's script. */
const NON_LATIN_LETTER = /(?!\p{Script=Latin})\p{L}/u;

/** A board an earlier release gave the language `el`, holding one open question of project alpha whose summary is in the board's script. */
function nonLatinBoard() {
  const board = boardStore("o2b-pulse-english-");
  board.setting("pulse.language", "el");
  board.put(claimAndItem({ at: at(0), summary: BOARD_SUMMARY }).records);
  return board;
}

describe("a board an earlier release gave the language el", () => {
  test("the Markdown page has English fixed words and the agent's summary untouched", () => {
    const board = nonLatinBoard();
    try {
      const { snapshot } = board.refresh(at(10));
      const page = renderPulsePage(snapshot);
      expect(page).toContain("# Pulse board");
      expect(page).toContain("Last change:");
      expect(page).not.toContain("Language");
      expect(page).toContain("1 waiting for the owner");
      expect(page).toContain(BOARD_SUMMARY);
      // The summary is the only text beyond the Latin script.
      expect(NON_LATIN_LETTER.test(page.replaceAll(BOARD_SUMMARY, ""))).toBe(false);
    } finally {
      board.cleanup();
    }
  });

  test("the session block is English and carries the one instruction, naming no language", () => {
    const board = nonLatinBoard();
    setSystemTime(new Date(at(10)));
    try {
      const workspaceDir = join(dirname(board.root), "alpha");
      mkdirSync(join(workspaceDir, ".git"), { recursive: true });
      const fenced = pulseSessionBlock({ vault: null, workspaceDir });
      const block = fenced.split("\n").slice(1, -1);
      expect(block).toEqual([
        "Pulse board, project alpha: 1 open, 0 answered, 0 notices, 0 stale.",
        PULSE_LANGUAGE_RULE,
        `=1 question blocked: ${BOARD_SUMMARY}`,
        `${PULSE_STRINGS.blockFooter} ${PULSE_ASK_RULE.footer}`,
      ]);
    } finally {
      setSystemTime();
      board.cleanup();
    }
  });

  test("the reply hook's context is English and names no language", () => {
    const board = nonLatinBoard();
    try {
      const { snapshot } = board.refresh(at(10));
      const index = pulseReplyIndex(board.handle, snapshot);
      const text = renderReplyContext(snapshot, index, "alpha", replyLines("=1 yes\n"), {
        measure: utf16Length,
        ceiling: 10_000,
      });
      const lines = text.split("\n").slice(1, -1);
      expect(lines[0]).toStartWith("Pulse =1 (question, open, project alpha), summary ");
      expect(lines[0]).toContain(BOARD_SUMMARY);
      expect(lines).toHaveLength(1);
      expect(text).not.toMatch(/language/i);
      expect(NON_LATIN_LETTER.test(text.replaceAll(BOARD_SUMMARY, ""))).toBe(false);
      expect(renderReplyBusy().split("\n").slice(1, -1)).toEqual([PULSE_STRINGS.replyBoardBusy]);
    } finally {
      board.cleanup();
    }
  });

  test("a snapshot an earlier release wrote, with no fixed_words stamp, is rebuilt once and replays nothing", () => {
    const board = nonLatinBoard();
    try {
      board.refresh(at(10));
      const path = pulseSnapshotPath(board.handle);
      const old = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      expect(old["fixed_words"]).toBe("en");
      delete old["fixed_words"];
      writeFileSync(path, JSON.stringify(old));
      const first = board.refresh(at(11));
      expect(first.rebuilt).toBe(true);
      expect(first.changes.changes).toEqual([]);
      expect(readPulseSnapshot(board.handle)?.fixed_words).toBe("en");
      expect(board.refresh(at(12)).rebuilt).toBe(false);
    } finally {
      board.cleanup();
    }
  });
});

describe("the fixed sentences a snapshot holds", () => {
  test("a template an earlier release stored in another language is shown in English; a writer's own sentence as written", () => {
    const board = boardStore("o2b-pulse-english-fixed-");
    try {
      const project = ref(at(0));
      const closed = ref(at(1));
      const seen = ref(at(2));
      board.put([
        projectRec({ key: "alpha", id: project, letters: "al", at: at(0) }),
        raiseRec({ item: closed, project_id: project, n: 1, at: at(1), text: BOARD_SUMMARY }),
        raiseRec({ item: seen, project_id: project, n: 2, at: at(2), kind: "notice" }),
        transitionRec({
          item: closed,
          op: "closed",
          at: at(3),
          authority: "human",
          fixed: true,
          text: "\u0388\u03ba\u03bb\u03b5\u03b9\u03c3\u03b5.",
        }),
        transitionRec({
          item: seen,
          op: "closed",
          at: at(4),
          authority: "human",
          fixed: true,
          via: "seen",
          text: "\u03a0\u03c1\u03bf\u03b2\u03bb\u03ae\u03b8\u03b7\u03ba\u03b5.",
        }),
      ]);
      const { snapshot } = board.refresh(at(10));
      expect(snapshot.fixed_words).toBe("en");
      const diff = (id: string) =>
        snapshot.groups.flatMap((g) => g.items).find((i) => i.id === id)!.diff;
      expect(diff(closed).map((e) => [e.op, e.text, e.fixed])).toEqual([
        ["raised", BOARD_SUMMARY, false],
        ["closed", "Closed by the owner from a terminal.", true],
      ]);
      expect(diff(seen).at(-1)!.text).toBe("Marked as seen by the owner on the page.");
    } finally {
      board.cleanup();
    }
  });
});

describe("no spoken text is refused for its script", () => {
  test("a spoken text in any script passes, and so does a Latin word inside another script", () => {
    expect(spokenTextProblem(BOARD_SUMMARY, NO_TOKENS, "spoken_text")).toBeNull();
    expect(spokenTextProblem(`${ARABIC}.`, NO_TOKENS, "spoken_text")).toBeNull();
    expect(spokenTextProblem(`${CJK}。`, NO_TOKENS, "spoken_text")).toBeNull();
    expect(spokenTextProblem(`${ARABIC} merge.`, NO_TOKENS, "spoken_text")).toBeNull();
  });
});

describe("texts in any script are counted by code points", () => {
  const scripts = [
    ["Armenian", "ժ"],
    ["CJK", "字"],
    ["Arabic", "ع"],
    // A letter beyond the Basic Multilingual Plane is two UTF-16 units and one code point.
    ["CJK extension B", "\u{20000}"],
  ] as const;

  for (const [name, letter] of scripts) {
    test(`${name}: a summary of the most code points passes, one more is refused`, () => {
      expect(textProblem("summary", letter.repeat(PULSE_SUMMARY_MAX))).toBeNull();
      expect(textProblem("summary", letter.repeat(PULSE_SUMMARY_MAX + 1))?.message).toContain(
        `(it holds ${PULSE_SUMMARY_MAX + 1})`,
      );
    });

    test(`${name}: a change text of the most code points passes, one more is refused`, () => {
      const words = (n: number): string =>
        Array.from({ length: n }, (_, i) => (i % 5 === 4 ? " " : letter)).join("");
      expect(changeTextProblem(words(PULSE_CHANGE_TEXT_MAX), NO_TOKENS)).toBeNull();
      expect(
        changeTextProblem(`${words(PULSE_CHANGE_TEXT_MAX)}${letter}`, NO_TOKENS)?.message,
      ).toContain(
        `at most ${PULSE_CHANGE_TEXT_MAX} characters (it holds ${PULSE_CHANGE_TEXT_MAX + 1})`,
      );
    });
  }

  test("an English phrase that refers to an earlier reading is refused on every board", () => {
    expect(
      changeTextProblem("Same as before, the database is chosen.", NO_TOKENS)?.message,
    ).toContain("refers to an earlier reading");
  });
});
