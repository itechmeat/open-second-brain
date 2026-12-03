/**
 * The fixed words of the pulse board (design D9; spec `pulse-board`
 * "Every fixed word follows the board language"): the tables `en` and
 * `ru` cover every fixed word of the page, the session block and the
 * reply messages; a language with no table falls back to `en`.
 */
import { describe, expect, test } from "bun:test";

import {
  PULSE_ITEM_KINDS,
  PULSE_STATES,
  PULSE_WAITING,
} from "../../../src/core/pulse/constants.ts";
import {
  PULSE_LANGUAGES,
  pulseLanguage,
  pulseLanguageNote,
  pulseLanguages,
} from "../../../src/core/pulse/i18n.ts";

const ENGLISH_FIXED_WORDS = [
  "now",
  "recent",
  "next",
  "open",
  "done",
  "withdrawn",
  "answered",
  "question",
  "approval",
  "action",
  "notice",
  "blocked",
  "continuing",
  "stale",
  "deadline",
  "Pulse board",
  "Language",
  "Last change",
  "Meanwhile",
  "Replies waiting",
  "more",
];

/** Every fixed word a table holds, whatever its shape. */
function wordsOf(table: unknown, out: string[] = []): string[] {
  if (typeof table === "string") out.push(table);
  else if (typeof table === "function") {
    // Called with the shapes the page and the block use.
    for (const args of [
      [0],
      [1],
      [5],
      ["x"],
      ["k", "x"],
      ["w", "x"],
      [{ owner: 1, blocked: 2, closed: 3, open: 4, answered: 5, stale: 6 }],
    ] as const) {
      let text: unknown;
      try {
        text = (table as (...a: unknown[]) => unknown)(...args);
      } catch {
        // A shape this word does not take.
      }
      if (typeof text === "string" && !/undefined|\[object/u.test(text)) out.push(text);
    }
  } else if (table !== null && typeof table === "object") {
    for (const value of Object.values(table)) wordsOf(value, out);
  }
  return out;
}

describe("the language tables", () => {
  test("en and ru exist, and every table names the same keys", () => {
    expect(PULSE_LANGUAGES.map((l) => l.tag)).toEqual(["en", "ru"]);
    expect(Object.keys(pulseLanguage("ru").strings)).toEqual(
      Object.keys(pulseLanguage("en").strings),
    );
  });

  test("the ru table holds no English fixed word and no Latin letters outside the tool's and the product's names", () => {
    // The product's name stays as it is written in every language (the line of
    // the outdated servers, change stale-session-after-update, D7.5).
    const ruWords = wordsOf(pulseLanguage("ru").strings).map((w) =>
      w.replaceAll("Open Second Brain", ""),
    );
    const ru = ruWords.join("\n");
    for (const word of ENGLISH_FIXED_WORDS) {
      const hit = ruWords.find((w) => new RegExp(`\\b${word}\\b`, "iu").test(w));
      expect(hit, `${word}: ${hit ?? ""}`).toBeUndefined();
    }
    // The tool's name and the tag stay as they are; every other word is Cyrillic.
    const stripped = ru.replaceAll("brain_pulse", "").replaceAll(/\b[a-z]{2,3}\b/giu, "");
    expect(stripped).toMatch(/[А-Яа-я]/u);
    for (const w of ru.split("\n")) {
      const t = w
        .replaceAll("brain_pulse", "")
        .replace(/OPEN_SECOND_BRAIN_SESSION_ROLE=\w+/u, "")
        // The owner's command a refusal names is a command, not a word (change pulse-project-names, D9).
        .replaceAll("o2b brain pulse adopt", "")
        .replaceAll(/\badopt\b/gu, "")
        .replaceAll(/\b[a-z]{2,3}\b/giu, "");
      expect(t, w).not.toMatch(/[A-Za-z]{2,}/u);
    }
  });

  test("the sentence of the owner's mark stands in both tables (change pulse-notices, D5)", () => {
    expect(pulseLanguage("en").strings.seenSentence).toBe(
      "Marked as seen by the owner on the page.",
    );
    const ru = pulseLanguage("ru").strings.seenSentence;
    expect(ru).toBe("Отмечено владельцем как просмотренное на странице.");
    expect(ru).not.toMatch(/[A-Za-z]/u);
    // A language with no table of its own takes the English one.
    expect(pulseLanguage("pt-BR").strings.seenSentence).toBe(
      "Marked as seen by the owner on the page.",
    );
  });

  test("the en table names every kind, state, waiting and work line", () => {
    const en = pulseLanguage("en").strings;
    for (const kind of PULSE_ITEM_KINDS) expect(en.kind[kind]).toBeTypeOf("string");
    for (const state of PULSE_STATES) expect(en.state[state]).toBeTypeOf("string");
    for (const waiting of PULSE_WAITING) expect(en.waiting[waiting]).toBeTypeOf("string");
    expect(Object.keys(en.line)).toEqual(["now", "recent", "next"]);
    expect(pulseLanguages()).toEqual(["en", "ru"]);
  });
});

describe("counts agree with their number", () => {
  test("the sessions beyond the blocks shown, in en", () => {
    const en = pulseLanguage("en").strings;
    expect([1, 2, 5].map(en.moreSessions)).toEqual([
      "1 more session",
      "2 more sessions",
      "5 more sessions",
    ]);
  });

  test("the sessions beyond the blocks shown, in ru, by the number's form", () => {
    const ru = pulseLanguage("ru").strings;
    expect([1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111].map(ru.moreSessions)).toEqual([
      "ещё 1 сеанс",
      "ещё 2 сеанса",
      "ещё 4 сеанса",
      "ещё 5 сеансов",
      "ещё 11 сеансов",
      "ещё 12 сеансов",
      "ещё 14 сеансов",
      "ещё 21 сеанс",
      "ещё 22 сеанса",
      "ещё 25 сеансов",
      "ещё 101 сеанс",
      "ещё 111 сеансов",
    ]);
  });
});

describe("the resolved language", () => {
  test("a language with no table falls back to en and names that", () => {
    const de = pulseLanguage("de");
    expect(de.tag).toBe("de");
    expect(de.fallback).toBe(true);
    expect(de.strings).toBe(pulseLanguage("en").strings);
    expect(de.noTable).toContain("de");
  });

  test("the instruction of every answer names the language, and a fallback says so", () => {
    expect(pulseLanguageNote("ru")).toStartWith("Язык доски: ru.");
    expect(pulseLanguageNote("ru")).not.toContain("table");
    const de = pulseLanguageNote("de");
    expect(de).toStartWith("Board language: de.");
    expect(de).toEndWith("The board language de has no table, so the fixed words are English.");
  });

  test("a regional tag uses its primary subtag", () => {
    expect(pulseLanguage("pt-BR").fallback).toBe(true);
    expect(pulseLanguage("ru-RU").strings).toBe(pulseLanguage("ru").strings);
    expect(pulseLanguage("ru-RU").fallback).toBe(false);
  });
});

describe("the refusal of a silent move into Outside projects (change pulse-project-names, D9)", () => {
  test("en names the key, the counts, the move for good, that nothing was written, and both commands", () => {
    expect(pulseLanguage("en").strings.adoptionRefused("zz", 2, 1)).toBe(
      "The first write from this folder would move the 2.2.0 items of zz (2 open, 1 answered) " +
        "into Outside projects for good. Nothing was written. Ask the owner to run o2b brain " +
        "pulse adopt zz <project> to place them, or adopt zz q to allow the move; then write again.",
    );
  });

  test("ru holds the same facts and no English fixed word", () => {
    const ru = pulseLanguage("ru").strings.adoptionRefused("zz", 2, 1);
    for (const fact of [
      "zz",
      "открыто: 2",
      "отвечено: 1",
      "навсегда",
      "«Вне проектов»",
      "Ничего не записано",
      "o2b brain pulse adopt zz <проект>",
      "adopt zz q",
    ])
      expect(ru, fact).toContain(fact);
    for (const word of ENGLISH_FIXED_WORDS) {
      expect(new RegExp(`\\b${word}\\b`, "iu").test(ru), word).toBe(false);
    }
  });
});
