/**
 * Every fixed word of the pulse board is English, whatever the board
 * language; the board language is the owner's language, which agents are
 * told to write their texts in, in English words. Texts written by agents
 * and the owner pass through untouched in any script, and every counter
 * and validator counts them by code points.
 */
import { describe, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { utf16Length } from "../../../hooks/lib/host-context-ceiling.ts";
import { PULSE_ASK_RULE } from "../../../src/core/pulse/ask-rule.ts";
import { PULSE_CHANGE_TEXT_MAX, PULSE_SUMMARY_MAX } from "../../../src/core/pulse/constants.ts";
import {
  PULSE_STRINGS,
  pulseLanguageNote,
  pulseLatinScript,
  pulseOwnerLanguageLine,
} from "../../../src/core/pulse/i18n.ts";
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

/** Sample texts an owner or an agent writes, in three scripts. */
const RU_SUMMARY = "Какую базу выбрать?";
const CJK = "数据库";
const ARABIC = "قاعدة";

const CYRILLIC = /\p{Script=Cyrillic}/u;
const OWNER_LINE = "Board language: ru. Write every text the owner reads in ru.";

/** A `ru` board holding one open question of project alpha whose summary is in Cyrillic. */
function ruBoard() {
  const board = boardStore("o2b-pulse-english-");
  board.setting("pulse.language", "ru");
  board.put(claimAndItem({ at: at(0), summary: RU_SUMMARY }).records);
  return board;
}

describe("a board whose language is ru", () => {
  test("the Markdown page has English fixed words and the agent's summary untouched", () => {
    const board = ruBoard();
    try {
      const { snapshot } = board.refresh(at(10));
      const page = renderPulsePage(snapshot);
      expect(page).toContain("# Pulse board");
      expect(page).toContain("Language: ru. Last change:");
      expect(page).toContain("1 waiting for the owner");
      expect(page).toContain(RU_SUMMARY);
      // The summary is the only text in Cyrillic.
      expect(CYRILLIC.test(page.replaceAll(RU_SUMMARY, ""))).toBe(false);
    } finally {
      board.cleanup();
    }
  });

  test("the session block is English and names the owner's language for the agent's texts", () => {
    const board = ruBoard();
    setSystemTime(new Date(at(10)));
    try {
      const workspaceDir = join(dirname(board.root), "alpha");
      mkdirSync(join(workspaceDir, ".git"), { recursive: true });
      const fenced = pulseSessionBlock({ vault: null, workspaceDir });
      const block = fenced.split("\n").slice(1, -1);
      expect(block).toEqual([
        "Pulse board (ru), project alpha: 1 open, 0 answered, 0 notices, 0 stale.",
        OWNER_LINE,
        `=1 question blocked: ${RU_SUMMARY}`,
        `${PULSE_STRINGS.blockFooter} ${PULSE_ASK_RULE.footer}`,
      ]);
    } finally {
      setSystemTime();
      board.cleanup();
    }
  });

  test("the reply hook's context is English and ends with the owner's language", () => {
    const board = ruBoard();
    try {
      const { snapshot } = board.refresh(at(10));
      const index = pulseReplyIndex(board.handle, snapshot);
      const text = renderReplyContext(snapshot, index, "alpha", replyLines("=1 yes\n"), {
        measure: utf16Length,
        ceiling: 10_000,
      });
      const lines = text.split("\n").slice(1, -1);
      expect(lines[0]).toStartWith("Pulse =1 (question, open, project alpha), summary ");
      expect(lines[0]).toContain(RU_SUMMARY);
      expect(lines.at(-1)).toBe(OWNER_LINE);
      expect(CYRILLIC.test(text.replaceAll(RU_SUMMARY, ""))).toBe(false);
      expect(renderReplyBusy("ru")).toContain(`${PULSE_STRINGS.replyBoardBusy}\n${OWNER_LINE}`);
    } finally {
      board.cleanup();
    }
  });

  test("an English board gets no language line", () => {
    expect(pulseOwnerLanguageLine("en")).toBeNull();
    expect(pulseOwnerLanguageLine("en-GB")).toBeNull();
    expect(pulseOwnerLanguageLine("ru")).toBe(OWNER_LINE);
    expect(pulseLanguageNote("ru")).toStartWith("Board language: ru. Write every text");
  });

  test("a snapshot an earlier release wrote, with no fixed_words stamp, is rebuilt once and replays nothing", () => {
    const board = ruBoard();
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
        raiseRec({ item: closed, project_id: project, n: 1, at: at(1), text: RU_SUMMARY }),
        raiseRec({ item: seen, project_id: project, n: 2, at: at(2), kind: "notice" }),
        transitionRec({
          item: closed,
          op: "closed",
          at: at(3),
          authority: "human",
          fixed: true,
          text: "\u0417\u0430\u043a\u0440\u044b\u0442\u043e.",
        }),
        transitionRec({
          item: seen,
          op: "closed",
          at: at(4),
          authority: "human",
          fixed: true,
          via: "seen",
          text: "\u041f\u0440\u043e\u0441\u043c\u043e\u0442\u0440\u0435\u043d\u043e.",
        }),
      ]);
      const { snapshot } = board.refresh(at(10));
      expect(snapshot.fixed_words).toBe("en");
      const diff = (id: string) =>
        snapshot.groups.flatMap((g) => g.items).find((i) => i.id === id)!.diff;
      expect(diff(closed).map((e) => [e.op, e.text, e.fixed])).toEqual([
        ["raised", RU_SUMMARY, false],
        ["closed", "Closed by the owner from a terminal.", true],
      ]);
      expect(diff(seen).at(-1)!.text).toBe("Marked as seen by the owner on the page.");
    } finally {
      board.cleanup();
    }
  });
});

describe("the script of the board language comes from the platform's data, not a list", () => {
  test("a non-Latin script refuses Latin letters in a spoken text, a Latin or unknown one allows them", () => {
    for (const tag of ["ru", "uk", "sr", "ja", "zh-Hant", "ko", "ar", "he", "hi", "ka", "am", "tt"])
      expect(pulseLatinScript(tag), tag).toBe(false);
    for (const tag of ["en", "en-GB", "de", "pt-BR", "sr-Latn", "be-Latn", "uz", "xx", "x"])
      expect(pulseLatinScript(tag), tag).toBe(true);
    // A tag the platform refuses whole keeps the script subtag it names.
    for (const tag of ["ru-Cyrl-RU-RU", "en-Cyrl-US-US", "yue-Hant-HK-HK"])
      expect(pulseLatinScript(tag), tag).toBe(false);
    for (const tag of ["sr-Latn-RS-RS", "xx-YY-ZZ"]) expect(pulseLatinScript(tag), tag).toBe(true);
  });

  test("a spoken text in the board's own script passes, a Latin word in it is refused", () => {
    expect(spokenTextProblem(RU_SUMMARY, "ru", NO_TOKENS, "spoken_text")).toBeNull();
    expect(spokenTextProblem(`${ARABIC}.`, "ar", NO_TOKENS, "spoken_text")).toBeNull();
    expect(spokenTextProblem(`${CJK}。`, "zh", NO_TOKENS, "spoken_text")).toBeNull();
    expect(
      spokenTextProblem(`${ARABIC} merge.`, "ar", NO_TOKENS, "spoken_text")?.message,
    ).toContain("holds a Latin letter (m)");
  });
});

describe("texts in any script are counted by code points", () => {
  const scripts = [
    ["Cyrillic", "ж"],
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
