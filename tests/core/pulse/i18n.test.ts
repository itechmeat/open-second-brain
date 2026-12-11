/**
 * The fixed words of the pulse board (design D9; spec `pulse-board`): one
 * English table covers every fixed word of the page, the session block
 * and the reply messages, whatever the board language; the board language
 * is named to agents as the language of their texts.
 */
import { describe, expect, test } from "bun:test";

import {
  PULSE_ITEM_KINDS,
  PULSE_STATES,
  PULSE_WAITING,
} from "../../../src/core/pulse/constants.ts";
import { PULSE_STRINGS, pulseLanguageNote } from "../../../src/core/pulse/i18n.ts";

describe("the table", () => {
  test("names every kind, state, waiting and work line", () => {
    const en = PULSE_STRINGS;
    for (const kind of PULSE_ITEM_KINDS) expect(en.kind[kind]).toBeTypeOf("string");
    for (const state of PULSE_STATES) expect(en.state[state]).toBeTypeOf("string");
    for (const waiting of PULSE_WAITING) expect(en.waiting[waiting]).toBeTypeOf("string");
    expect(Object.keys(en.line)).toEqual(["now", "recent", "next"]);
  });

  test("the sentence of the owner's mark (change pulse-notices, D5)", () => {
    expect(PULSE_STRINGS.seenSentence).toBe("Marked as seen by the owner on the page.");
  });
});

describe("counts agree with their number", () => {
  test("the sessions beyond the blocks shown", () => {
    expect([1, 2, 5].map(PULSE_STRINGS.moreSessions)).toEqual([
      "1 more session",
      "2 more sessions",
      "5 more sessions",
    ]);
  });
});

describe("the board language, named to agents", () => {
  test("the instruction of every answer names the language, in English words", () => {
    expect(pulseLanguageNote("ru")).toBe(
      "Board language: ru. Write every text the owner reads (summaries, details, work lines, " +
        "answers, change texts) in ru.",
    );
    expect(pulseLanguageNote("de")).toStartWith("Board language: de.");
    expect(pulseLanguageNote("de")).not.toContain("table");
  });
});

describe("the refusal of a silent move into Outside projects (change pulse-project-names, D9)", () => {
  test("names the key, the counts, the move for good, that nothing was written, and both commands", () => {
    expect(PULSE_STRINGS.adoptionRefused("zz", 2, 1)).toBe(
      "The first write from this folder would move the 2.2.0 items of zz (2 open, 1 answered) " +
        "into Outside projects for good. Nothing was written. Ask the owner to run o2b brain " +
        "pulse adopt zz <project> to place them, or adopt zz q to allow the move; then write again.",
    );
  });
});
