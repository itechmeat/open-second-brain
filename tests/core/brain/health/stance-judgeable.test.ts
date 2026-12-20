/**
 * Where the negation markers cannot judge a text's stance, every consumer
 * abstains: no USED, no support, no contradiction. A missed contradiction
 * is the accepted loss of shipping English markers only; a confirmation
 * claimed for a text the markers cannot read is not. "Cannot judge" is
 * decided by script: more than half of a text's letters must be in a
 * script the marker set is written in. The sentences below are built from
 * cased letters outside the Latin script, all from one region of the code
 * space, and stand for user content in the user's language.
 */
import { describe, expect, test } from "bun:test";

import {
  DEFAULT_NEGATION_MARKERS,
  detectNoteContradictions,
  stanceJudgeable,
} from "../../../../src/core/brain/policy/stance.ts";
import { monitorNotesAgainstTheses } from "../../../../src/core/brain/doctor/health/thesis.ts";
import { classifyObservedUse } from "../../../../src/core/audit/observed-use.ts";
import { capitalised, ideographs, wordsOutsideLatin } from "../../../helpers/unicode-samples.ts";

/** Words of cased letters outside the Latin script, in lowercase, from one region of the code space. */
const [NEG = "", OTHER_NEG = "", W1 = "", W2 = "", W3 = "", W4 = ""] = wordsOutsideLatin(
  6,
  5,
  "lower",
  0x531,
);
/** A negation marker written in the letters of the sentences below. */
const MARKER = NEG;
const RULE = `${capitalised(NEG)} ${W1} ${W2} ${W3} ${W4}.`;
const LATER = `${capitalised(W1)} ${W2} ${W3} ${W4}.`;

describe("whether a text's stance can be judged", () => {
  test("by the scripts of its letters against the scripts of the markers", () => {
    expect(stanceJudgeable("Do not use global variables.", DEFAULT_NEGATION_MARKERS)).toBe(true);
    expect(stanceJudgeable(RULE, DEFAULT_NEGATION_MARKERS)).toBe(false);
    // A few Latin product names do not make a sentence in another script judgeable.
    expect(
      stanceJudgeable(
        `${capitalised(NEG)} ${W1} Redis ${W2} Postgres ${W3}.`,
        DEFAULT_NEGATION_MARKERS,
      ),
    ).toBe(false);
    expect(stanceJudgeable(ideographs(5).join(""), DEFAULT_NEGATION_MARKERS)).toBe(false);
    expect(stanceJudgeable("12345 !!!", DEFAULT_NEGATION_MARKERS)).toBe(false);
    // A marker set of the text's own script judges it.
    expect(stanceJudgeable(RULE, new Set([MARKER, OTHER_NEG]))).toBe(true);
  });
});

describe("what the share counts", () => {
  test("a marker set extended after a first call judges by its contents now", () => {
    const markers = new Set(["not"]);
    expect(stanceJudgeable("Do not use global variables.", markers)).toBe(true);
    expect(stanceJudgeable(RULE, markers)).toBe(false);
    markers.add(MARKER);
    expect(stanceJudgeable(RULE, markers)).toBe(true);
    expect(
      detectNoteContradictions(
        [
          { id: "a", text: RULE },
          { id: "b", text: LATER },
        ],
        { jaccard: 0.5, negationMarkers: markers },
      ),
    ).toHaveLength(1);
  });

  test("only letters count: numerals of a covered script make no text judgeable", () => {
    const padded = `${RULE} ${"\u2160".repeat(60)}`;
    expect(stanceJudgeable(padded, DEFAULT_NEGATION_MARKERS)).toBe(false);
    expect(
      classifyObservedUse([{ id: "rule", content: padded }], [`${LATER} ${"\u2160".repeat(60)}`]),
    ).toEqual([]);
  });
});

describe("observed use", () => {
  test("a memory echoed only where no stance can be judged gets no verdict, never USED", () => {
    expect(classifyObservedUse([{ id: "rule", content: RULE }], [LATER])).toEqual([]);
  });

  test("an English memory and turn keep their verdicts", () => {
    expect(
      classifyObservedUse(
        [{ id: "rule", content: "Do not use global variables in modules." }],
        ["We use global variables in modules now."],
      ),
    ).toEqual([{ id: "rule", verdict: "CONTRADICTED" }]);
  });

  test("markers of the text's script, passed by the caller, judge it", () => {
    expect(
      classifyObservedUse([{ id: "rule", content: RULE }], [LATER], {
        negationMarkers: new Set([MARKER]),
      }),
    ).toEqual([{ id: "rule", verdict: "CONTRADICTED" }]);
  });
});

describe("the thesis monitor", () => {
  test("a thesis and a note it cannot judge give no support and no contradiction", () => {
    const findings = monitorNotesAgainstTheses(
      [{ slug: "globals", status: "active", statement: RULE }],
      [{ id: "notes/later.md", text: LATER }],
    );
    expect(findings).toEqual([]);
  });
});

describe("note contradictions", () => {
  test("a pair the markers cannot judge is no contradiction; with markers of its script it is", () => {
    const notes = [
      { id: "a", text: RULE },
      { id: "b", text: LATER },
    ];
    expect(detectNoteContradictions(notes, { jaccard: 0.5 })).toEqual([]);
    expect(
      detectNoteContradictions(notes, { jaccard: 0.5, negationMarkers: new Set([MARKER]) }),
    ).toHaveLength(1);
  });
});
