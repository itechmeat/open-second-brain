/**
 * The one truncation note of the session start digest, and the
 * notice-free budgeter behind it: each lane fits its budget with no byte
 * spent on a note, reports what it cut, and the reports fold into one
 * note that counts characters, rule lines, sections, pinned characters
 * and lessons, and names the call that returns the session's own rules and
 * the command that prints every rule.
 */
import { describe, expect, test } from "bun:test";

import {
  DIGEST_CUT_NOTE_OPEN,
  DIGEST_CUT_NOTE_RESERVE,
  parseDigestCuts,
  parseMemorySnapshot,
  renderDigestCutNote,
  serializeMemorySnapshot,
  type DigestCut,
} from "../../../src/core/delivery/agent-context/digest-cut-note.ts";
import { budgetActiveBodyContent } from "../../../src/core/rules/active-budget.ts";

function body(confirmed: number, quarantined: number): string {
  const line = (p: string, i: number): string =>
    `- \`pref-${p}-${i}\` (confidence: high (0.9)) — Rule ${p} ${i} keeps the claims sourced`;
  return [
    "# Active Brain Preferences",
    "",
    `## Confirmed (${confirmed})`,
    "",
    ...Array.from({ length: confirmed }, (_, i) => line("c", i)),
    "",
    `## Quarantine (${quarantined})`,
    "",
    ...Array.from({ length: quarantined }, (_, i) => line("q", i)),
  ].join("\n");
}

describe("budgetActiveBodyContent", () => {
  test("within budget the body passes through and nothing is reported", () => {
    const text = body(3, 2);
    expect(budgetActiveBodyContent(text, text.length)).toEqual({ content: text, cut: null });
  });

  test("over budget the content alone fits, with no notice, and the cut is counted", () => {
    const text = body(200, 40);
    const budgeted = budgetActiveBodyContent(text, 3000);
    expect(budgeted.content.length).toBeLessThanOrEqual(3000);
    expect(budgeted.content).not.toContain(DIGEST_CUT_NOTE_OPEN);
    const kept = budgeted.content.split("\n").filter((l) => l.startsWith("- ")).length;
    expect(budgeted.cut).toEqual({
      keptChars: budgeted.content.length,
      totalChars: text.length,
      itemsKept: kept,
      itemsTotal: 240,
      sectionsDropped: 1,
      sectionsTotal: 2,
    });
    expect(text.startsWith(budgeted.content)).toBe(true);
  });
});

describe("renderDigestCutNote", () => {
  const active: DigestCut = {
    source: "active-body",
    keptChars: 6458,
    totalChars: 82963,
    itemsKept: 29,
    itemsTotal: 310,
    sectionsDropped: 2,
    sectionsTotal: 3,
  };
  const pinned: DigestCut = {
    source: "pinned-context",
    keptChars: 1013,
    totalChars: 19687,
    itemsKept: 0,
    itemsTotal: 0,
    sectionsDropped: 0,
    sectionsTotal: 0,
  };

  test("nothing cut, no note", () => {
    expect(renderDigestCutNote([])).toBe("");
  });

  test("one note sums every lane and names the call for the session's rules and the command for every rule", () => {
    expect(renderDigestCutNote([pinned, active])).toBe(
      "_Injection truncated to budget: kept 7471 of 102650 characters. " +
        "Not shown: 281 of 310 rule lines, 2 of 3 sections, 18674 of 19687 characters of pinned context. " +
        "Call `brain_context` for this session's rules and pinned note (every rule: `o2b brain export --format llms-txt`)._",
    );
  });

  test("rules left out on purpose are counted by their reason, with a cut or without one", () => {
    const both = { otherProject: 1, role: 3 };
    const reasons =
      "Left out on purpose: 1 rule about another project, 3 rules only the owner's own session needs. " +
      "Before you work in the folder of another project, read its rules.";
    expect(renderDigestCutNote([active], both)).toContain(` 2 of 3 sections. ${reasons} Call `);
    expect(renderDigestCutNote([], both)).toBe(
      `_${reasons} \`brain_context\` says how to read them, \`o2b brain export --format llms-txt\` prints them._`,
    );
    expect(renderDigestCutNote([], { otherProject: 0, role: 0 })).toBe("");
    expect(renderDigestCutNote([], { otherProject: 0, role: 1 })).not.toContain("project");
  });

  test("lessons not shown are counted, and their full set is named", () => {
    const lessons: DigestCut = { ...active, source: "lessons-body", itemsKept: 0, itemsTotal: 1 };
    const note = renderDigestCutNote([lessons]);
    expect(note).toContain("Not shown: 1 of 1 lesson.");
    expect(note).toContain("`o2b://lessons`");
  });

  test("without room for the whole note the short one keeps the counts, their reasons and the way to read", () => {
    const lessons: DigestCut = { ...active, source: "lessons-body", itemsKept: 0, itemsTotal: 1 };
    const cuts = [pinned, active, lessons];
    const leftOut = { otherProject: 1, role: 3 };
    const whole = renderDigestCutNote(cuts, leftOut);
    expect(renderDigestCutNote(cuts, leftOut, whole.length)).toBe(whole);
    expect(renderDigestCutNote(cuts, leftOut, whole.length - 1)).toBe(
      "_Injection truncated to budget: not shown 281 rule lines, 1 lesson (`o2b://lessons`), 18674 pinned characters. " +
        "Left out: 1 rule about another project, 3 for the owner's own session. " +
        "Before you work in the folder of another project, read its rules. " +
        "See `brain_context`; every rule: `o2b brain export --format llms-txt`._",
    );
    // Lessons that lost only a part of their text are named too.
    const trimmed = { ...lessons, itemsKept: 1 };
    expect(renderDigestCutNote([trimmed], leftOut, 0)).toContain("some lessons (`o2b://lessons`)");
    // No lesson was cut, so no way to the lessons is named.
    expect(renderDigestCutNote([pinned, active], leftOut, 0)).not.toContain("o2b://lessons");
  });

  test("a delegated session is told only of what it can fetch: no pinned note, and a subagent no resource", () => {
    const lessons: DigestCut = { ...active, source: "lessons-body", itemsKept: 0, itemsTotal: 1 };
    const whole = (receiver: "main" | "subagent" | "child") =>
      renderDigestCutNote([active, lessons], undefined, undefined, receiver);
    const counts =
      "_Injection truncated to budget: kept 12916 of 165926 characters. " +
      "Not shown: 281 of 310 rule lines, 2 of 3 sections, 1 of 1 lesson. " +
      "Call `brain_context` for this session's rules";
    const everyRule = " (every rule: `o2b brain export --format llms-txt`)";
    const everyLesson = ", and read the `o2b://lessons` resource for every lesson";
    expect(whole("main")).toBe(`${counts} and pinned note${everyRule}${everyLesson}._`);
    expect(whole("child")).toBe(`${counts}${everyRule}${everyLesson}._`);
    expect(whole("subagent")).toBe(`${counts}${everyRule}._`);

    const short = (receiver: "main" | "subagent") =>
      renderDigestCutNote([active, lessons], undefined, 0, receiver);
    expect(short("main")).toContain("281 rule lines, 1 lesson (`o2b://lessons`).");
    expect(short("subagent")).toContain("281 rule lines, 1 lesson.");
  });

  test("the reserve holds the widest note a digest can carry", () => {
    const wide = 9_999_999;
    const cut = (source: DigestCut["source"]): DigestCut => ({
      source,
      keptChars: 0,
      totalChars: wide,
      itemsKept: 0,
      itemsTotal: wide,
      sectionsDropped: wide,
      sectionsTotal: wide,
    });
    const note = renderDigestCutNote(
      [cut("active-body"), cut("pinned-context"), cut("lessons-body")],
      { otherProject: wide, role: wide },
    );
    expect(note.length).toBeLessThanOrEqual(DIGEST_CUT_NOTE_RESERVE);
  });

  test("the reserve allows a nonzero pinned omission with mixed retained counts", () => {
    const wide = 9_999_999;
    const note = renderDigestCutNote([
      {
        ...active,
        keptChars: 1_000,
        totalChars: wide,
        itemsKept: 1_000,
        itemsTotal: wide,
        sectionsDropped: wide,
        sectionsTotal: wide,
      },
      { ...pinned, keptChars: 0, totalChars: wide },
      {
        ...active,
        source: "lessons-body",
        keptChars: 1_000,
        totalChars: wide,
        itemsKept: 1_000,
        itemsTotal: wide,
      },
    ]);
    expect(note.length).toBeLessThanOrEqual(DIGEST_CUT_NOTE_RESERVE);
  });
});

describe("parseDigestCuts", () => {
  test("a serialized list round-trips; anything else reads as no cuts", () => {
    const cut: DigestCut = {
      source: "active-body",
      keptChars: 1,
      totalChars: 2,
      itemsKept: 1,
      itemsTotal: 2,
      sectionsDropped: 0,
      sectionsTotal: 1,
    };
    expect(parseDigestCuts(JSON.stringify([cut]))).toEqual([cut]);
    expect(parseDigestCuts(null)).toEqual([]);
    expect(parseDigestCuts("not json")).toEqual([]);
    expect(
      parseDigestCuts(JSON.stringify([{ ...cut, source: "other" }, { source: "pinned-context" }])),
    ).toEqual([]);
  });
});

describe("the snapshot of a memory context", () => {
  const cut: DigestCut = {
    source: "active-body",
    keptChars: 1,
    totalChars: 2,
    itemsKept: 1,
    itemsTotal: 2,
    sectionsDropped: 0,
    sectionsTotal: 1,
  };
  const snapshot = { context: "text", cuts: [cut], leftOut: { otherProject: 2, role: 1 } };

  test("keeps the text and everything its line says", () => {
    expect(parseMemorySnapshot(serializeMemorySnapshot(snapshot))).toEqual(snapshot);
    const onlyLeftOut = { context: "", cuts: [], leftOut: { otherProject: 1, role: 0 } };
    expect(parseMemorySnapshot(serializeMemorySnapshot(onlyLeftOut))).toEqual(onlyLeftOut);
    expect(
      serializeMemorySnapshot({ context: "", cuts: [], leftOut: { otherProject: 0, role: 0 } }),
    ).toBe("");
  });

  test.each([
    ["another version", { ...snapshot, version: 1 }],
    ["no counts", { version: 2, context: "text", cuts: [] }],
    ["a cut that does not read", { ...snapshot, version: 2, cuts: [{ source: "other" }] }],
    ["no object", null],
  ])("is not read with %s", (_what, value) => {
    expect(parseMemorySnapshot(JSON.stringify(value))).toBeNull();
    expect(parseMemorySnapshot("not json")).toBeNull();
  });
});
