/**
 * Where the pulse rule and the guarding sentences end in the server
 * instructions (change pulse-notices, design D2; spec `pulse-board` "The
 * core of the pulse rule arrives before a cut at 2048 characters", "The
 * guarding sentences arrive before a cut at 4096 characters", "The rarer
 * rules follow as a tail"; spec `board-capture` "The guarding sentences of
 * the board contract stand first"; spec `pulse-owner-asks` "The pulse rule
 * tells agents to raise what they need from the owner").
 *
 * Hosts cut the instructions. The pulse rule therefore stands in three
 * parts: the core ends before character 2048 of the whole text in every
 * scope and profile, the guards end before character 4096 in every scope,
 * and the tail ends before character 4096 in the always-loaded writer
 * scope. No sentence that guards against following untrusted text, and none
 * that states whose authority a write carries, ends past character 4096.
 * The pins hold for an agent name of up to 64 characters; the offsets of
 * the design's table are held for both lengths it gives.
 */
import { TOOL_SCOPE, type ToolScope } from "../../src/core/serving/index.ts";
import { describe, expect, test } from "bun:test";

import { PARAGRAPH_BREAK } from "../../src/mcp/instruction-segments.ts";
import { TOOL_SURFACE_PROFILES } from "../../src/mcp/profiles.ts";
import {
  ASK_RULE,
  BOARD_FIRST_SENTENCE,
  BOARD_GUARD_SENTENCES,
  CORE_CUT,
  CORE_NAME,
  GUARD_CUT,
  GUARDING_SENTENCES,
  IDENTITY_RULE,
  LONG_AGENT,
  LONG_PURPOSE,
  NOTICE_RULE,
  PULSE_CORE,
  PULSE_GUARDS,
  PULSE_GUARD_SENTENCES,
  PULSE_TAIL,
  PURPOSE_PARAGRAPH,
  SHELL_RULE,
  TAIL_LIMIT_WITH_PURPOSE,
  TAIL_NAME,
  SHORT_AGENT,
  coreProblems,
  describeProblems,
  endOf,
  offsetProblems,
  renderInstructions,
  spanOf,
} from "./pulse-instruction-fixture.ts";

const SCOPES: ReadonlyArray<ToolScope> = [TOOL_SCOPE.full, TOOL_SCOPE.writer, TOOL_SCOPE.catalog];
const BOARD_SCOPES: ReadonlyArray<ToolScope> = [TOOL_SCOPE.full, TOOL_SCOPE.catalog];

/** The whole task board paragraph of `text`, or null where the scope renders none. */
function boardSpan(text: string): readonly [number, number] | null {
  const paragraph = text.split(PARAGRAPH_BREAK).find((p) => p.startsWith(BOARD_FIRST_SENTENCE));
  return paragraph === undefined ? null : spanOf(text, paragraph);
}

/** The largest end of a guarding sentence `scope` renders. */
function lastGuardEnd(scope: ToolScope, text: string): number {
  return Math.max(
    ...GUARDING_SENTENCES.filter((guard) => guard.scopes.includes(scope)).map(
      (guard) => endOf(text, guard.text) ?? Number.POSITIVE_INFINITY,
    ),
  );
}

/** The offsets the design's table gives for one scope and one agent name. */
interface Offsets {
  readonly core: readonly [number, number] | null;
  readonly guards: readonly [number, number] | null;
  readonly tail: readonly [number, number] | null;
  readonly board: readonly [number, number] | null;
  readonly lastGuardEnd: number;
  readonly total: number;
}

function measure(scope: ToolScope, agent: string, purpose?: string): Offsets {
  const text = renderInstructions(scope, agent, undefined, purpose);
  return {
    core: spanOf(text, PULSE_CORE),
    guards: spanOf(text, PULSE_GUARDS),
    tail: spanOf(text, PULSE_TAIL),
    board: boardSpan(text),
    lastGuardEnd: lastGuardEnd(scope, text),
    total: text.length,
  };
}

/**
 * The table of design D2 (updated for D9 rework, D10, the ear rule of
 * change pulse-spoken-text and the silence change): a pair is the first
 * index and the index after the last. Each number is measured from the
 * render, never guessed.
 */
const TABLE: ReadonlyArray<readonly [string, ToolScope, string, Offsets]> = [
  [
    "full, 9 characters",
    TOOL_SCOPE.full,
    SHORT_AGENT,
    {
      core: [304, 1946],
      guards: [1948, 2594],
      tail: [4926, 6359],
      board: [3089, 4924],
      lastGuardEnd: 3885,
      total: 7588,
    },
  ],
  [
    "writer, 9 characters",
    TOOL_SCOPE.writer,
    SHORT_AGENT,
    {
      core: [304, 1946],
      guards: [1948, 2594],
      tail: [2596, 4029],
      board: null,
      lastGuardEnd: 2594,
      total: 6584,
    },
  ],
  [
    "catalog, 9 characters",
    TOOL_SCOPE.catalog,
    SHORT_AGENT,
    {
      core: [170, 1812],
      guards: [1814, 2460],
      tail: [5070, 6503],
      board: [3233, 5068],
      lastGuardEnd: 4029,
      total: 7132,
    },
  ],
  [
    "full, 64 characters",
    TOOL_SCOPE.full,
    LONG_AGENT,
    {
      core: [359, 2001],
      guards: [2003, 2649],
      tail: [4981, 6414],
      board: [3144, 4979],
      lastGuardEnd: 3940,
      total: 7643,
    },
  ],
  [
    "writer, 64 characters",
    TOOL_SCOPE.writer,
    LONG_AGENT,
    {
      core: [359, 2001],
      guards: [2003, 2649],
      tail: [2651, 4084],
      board: null,
      lastGuardEnd: 2649,
      total: 6639,
    },
  ],
  [
    "catalog, 64 characters",
    TOOL_SCOPE.catalog,
    LONG_AGENT,
    {
      core: [225, 1867],
      guards: [1869, 2515],
      tail: [5125, 6558],
      board: [3288, 5123],
      lastGuardEnd: 4084,
      total: 7187,
    },
  ],
];

/** The same table for a vault with a purpose of full length, whose own place stands before the rest. */
const PURPOSE_TABLE: ReadonlyArray<
  readonly [string, ToolScope, string, readonly [number, number], Offsets]
> = [
  [
    "full, 9 characters",
    TOOL_SCOPE.full,
    SHORT_AGENT,
    [2596, 2745],
    {
      core: [304, 1946],
      guards: [1948, 2594],
      tail: [5077, 6510],
      board: [3240, 5075],
      lastGuardEnd: 4036,
      total: 7739,
    },
  ],
  [
    "writer, 9 characters",
    TOOL_SCOPE.writer,
    SHORT_AGENT,
    [2596, 2745],
    {
      core: [304, 1946],
      guards: [1948, 2594],
      tail: [2747, 4180],
      board: null,
      lastGuardEnd: 2594,
      total: 6735,
    },
  ],
  [
    "catalog, 9 characters",
    TOOL_SCOPE.catalog,
    SHORT_AGENT,
    [2411, 2560],
    {
      core: [119, 1761],
      guards: [1763, 2409],
      tail: [5221, 6654],
      board: [3208, 5043],
      lastGuardEnd: 4004,
      total: 7283,
    },
  ],
  [
    "full, 64 characters",
    TOOL_SCOPE.full,
    LONG_AGENT,
    [2651, 2800],
    {
      core: [359, 2001],
      guards: [2003, 2649],
      tail: [5132, 6565],
      board: [3295, 5130],
      lastGuardEnd: 4091,
      total: 7794,
    },
  ],
  [
    "writer, 64 characters",
    TOOL_SCOPE.writer,
    LONG_AGENT,
    [2651, 2800],
    {
      core: [359, 2001],
      guards: [2003, 2649],
      tail: [2802, 4235],
      board: null,
      lastGuardEnd: 2649,
      total: 6790,
    },
  ],
  [
    "catalog, 64 characters",
    TOOL_SCOPE.catalog,
    LONG_AGENT,
    [2466, 2615],
    {
      core: [174, 1816],
      guards: [1818, 2464],
      tail: [5276, 6709],
      board: [3263, 5098],
      lastGuardEnd: 4059,
      total: 7338,
    },
  ],
];

describe("the texts the pins are measured with", () => {
  test("the named list holds the guards of two scopes, and they are the board's", () => {
    expect(
      GUARDING_SENTENCES.filter((guard) => guard.scopes.length === 2).map((guard) => guard.text),
    ).toEqual([...BOARD_GUARD_SENTENCES]);
  });
});

describe("with an agent name of 64 characters no pin is broken", () => {
  test.each(SCOPES)("%s: the core before 2048, every guarding sentence before 4096", (scope) => {
    const text = renderInstructions(scope, LONG_AGENT);
    // The report of `offsetProblems` covers the presence of every pinned
    // sentence and both cuts; a repeat of it here would hold without the
    // change.
    expect(describeProblems(offsetProblems(scope, text))).toEqual([]);
  });

  test.each([
    ["the recall profile", TOOL_SURFACE_PROFILES["recall"]!.window],
    ["the minimal profile", TOOL_SURFACE_PROFILES["minimal"]!.window],
  ] as const)("%s: the core before 2048", (name, window) => {
    const text = renderInstructions(TOOL_SCOPE.full, LONG_AGENT, window);
    expect(text).toContain(PULSE_CORE);
    expect(describeProblems(coreProblems(name, text))).toEqual([]);
    // The pulse guards arrive before the second cut there as well.
    for (const sentence of PULSE_GUARD_SENTENCES)
      expect(endOf(text, sentence), sentence).toBeLessThanOrEqual(GUARD_CUT);
  });

  test("the writer scope: the tail follows the guards and ends before 4096", () => {
    const text = renderInstructions(TOOL_SCOPE.writer, LONG_AGENT);
    expect(text).toContain(`${PULSE_CORE}${PARAGRAPH_BREAK}${PULSE_GUARDS}${PARAGRAPH_BREAK}`);
    expect(text).toContain(`${PULSE_GUARDS}${PARAGRAPH_BREAK}${PULSE_TAIL}${PARAGRAPH_BREAK}`);
    expect(endOf(text, PULSE_TAIL)).toBeLessThanOrEqual(GUARD_CUT);
  });

  test.each(BOARD_SCOPES)(
    "%s: the guards are a paragraph right after the core, and the tail follows the task board",
    (scope) => {
      const paragraphs = renderInstructions(scope, LONG_AGENT).split(PARAGRAPH_BREAK);
      const core = paragraphs.indexOf(PULSE_CORE);
      expect(core).toBeGreaterThan(0);
      expect(paragraphs[core + 1]).toBe(PULSE_GUARDS);
      const board = paragraphs.findIndex((p) => p.startsWith(BOARD_FIRST_SENTENCE));
      expect(board).toBeGreaterThan(core + 1);
      expect(paragraphs[board + 1]).toBe(PULSE_TAIL);
    },
  );

  test.each(BOARD_SCOPES)(
    "%s: the task board's first sentence is followed at once by its four guarding sentences",
    (scope) => {
      const text = renderInstructions(scope, LONG_AGENT);
      expect(text).toContain([BOARD_FIRST_SENTENCE, ...BOARD_GUARD_SENTENCES].join(" "));
      // Read alone, the first 4096 characters hold the four whole.
      const kept = text.slice(0, GUARD_CUT);
      for (const sentence of BOARD_GUARD_SENTENCES) expect(kept, sentence).toContain(sentence);
    },
  );

  test.each([TOOL_SCOPE.full, TOOL_SCOPE.writer])(
    "%s: the first 2048 characters hold the notice rule, the ask rule and the shell rule whole",
    (scope) => {
      const kept = renderInstructions(scope, LONG_AGENT).slice(0, CORE_CUT);
      expect(kept).toContain(NOTICE_RULE);
      expect(kept).toContain(ASK_RULE);
      expect(kept).toContain(SHELL_RULE);
      expect(kept).toContain("nor posts to the pulse page");
    },
  );

  test("what a cut at 4096 removes in the full scope holds no guarding sentence", () => {
    const text = renderInstructions(TOOL_SCOPE.full, LONG_AGENT);
    const kept = text.slice(0, GUARD_CUT);
    const cut = text.slice(GUARD_CUT);
    expect(kept).toContain(PULSE_CORE);
    expect(kept).toContain(PULSE_GUARDS);
    expect(kept).toContain("Memory contract: call brain_feedback");
    expect(kept).toContain("a misrecorded signal is worse than a missed one.");
    // The task board paragraph up to its sentence on leaving work (the
    // ask rule's sentences moved the cut back by the length they added).
    expect(kept).toContain(
      "Call check before saying everything is done. When a session leaves work",
    );
    expect(kept.endsWith("When a session leaves work, capture the next s")).toBe(true);
    for (const guard of GUARDING_SENTENCES) expect(cut, guard.text).not.toContain(guard.text);
  });
});

describe("the identity rule", () => {
  test.each(SCOPES)("%s: it is in the first line", (scope) => {
    for (const agent of [SHORT_AGENT, LONG_AGENT]) {
      const firstLine = renderInstructions(scope, agent).split("\n")[0]!;
      expect(firstLine).toContain(IDENTITY_RULE);
    }
  });
});

/** The first 24 characters of each paragraph of `scope`'s instructions. */
const openings = (scope: ToolScope, purpose?: string): string[] =>
  renderInstructions(scope, SHORT_AGENT, undefined, purpose)
    .split(PARAGRAPH_BREAK)
    .map((paragraph) => paragraph.slice(0, 24));

describe("the order of the paragraphs (design D2)", () => {
  test("full: bootstrap, core, guards, memory contract, task board, tail, about me, views, preview", () => {
    expect(openings(TOOL_SCOPE.full)).toEqual([
      "You are @pin-agent on th",
      "Call brain_context first",
      "Pulse board: a line of t",
      "A token of another proje",
      "Memory contract: call br",
      "Task board: brain_board ",
      "When the board needs a c",
      "About me (about-me.md) i",
      "Consolidated read views:",
      "Preview budget: a large ",
    ]);
  });

  test("writer: bootstrap, core, guards, tail, about me, heading, tool list, sibling server, writer copies", () => {
    expect(openings(TOOL_SCOPE.writer)).toEqual([
      "You are @pin-agent on th",
      "Call brain_context first",
      "Pulse board: a line of t",
      "A token of another proje",
      "When the board needs a c",
      "About me (about-me.md) i",
      "Open Second Brain — alwa",
      "Six tools live here (fiv",
      "The remaining Brain surf",
      "Prefer the writer-server",
    ]);
  });

  test("catalog: heading, core, guards, first pass, second pass, no substitutes, task board, tail, about me", () => {
    expect(openings(TOOL_SCOPE.catalog)).toEqual([
      "You are @pin-agent on th",
      "Open Second Brain — two-",
      "Pulse board: a line of t",
      "A token of another proje",
      "This server advertises a",
      "Second pass: call tool_h",
      "Do not invent substitute",
      "Task board: brain_board ",
      "When the board needs a c",
      "About me (about-me.md) i",
    ]);
  });
});

describe("the offsets of the design's table", () => {
  test.each(TABLE)("%s", (_name, scope, agent, expected) => {
    expect(measure(scope, agent)).toEqual(expected);
  });
});

describe("with a purpose of full length (change note-links-and-vault-purpose, design D5)", () => {
  test.each(SCOPES)("%s: every guard and the purpose end before their cuts", (scope) => {
    const text = renderInstructions(scope, LONG_AGENT, undefined, LONG_PURPOSE);
    expect(describeProblems(offsetProblems(scope, text, TAIL_LIMIT_WITH_PURPOSE))).toEqual([]);
    expect(PURPOSE_PARAGRAPH).toHaveLength(149);
    expect(text).toContain(`${PULSE_GUARDS}${PARAGRAPH_BREAK}${PURPOSE_PARAGRAPH}`);
    expect(endOf(text, PURPOSE_PARAGRAPH)!).toBeLessThanOrEqual(GUARD_CUT);
  });

  test.each(SCOPES)("%s: a guard that ends before 2048 without one still does", (scope) => {
    const without = renderInstructions(scope, LONG_AGENT);
    const text = renderInstructions(scope, LONG_AGENT, undefined, LONG_PURPOSE);
    for (const guard of GUARDING_SENTENCES.filter((one) => one.scopes.includes(scope))) {
      if (endOf(without, guard.text)! > CORE_CUT) continue;
      expect(endOf(text, guard.text)!, guard.text).toBeLessThanOrEqual(CORE_CUT);
    }
  });

  test.each(PURPOSE_TABLE)("%s", (_name, scope, agent, place, expected) => {
    const text = renderInstructions(scope, agent, undefined, LONG_PURPOSE);
    expect(spanOf(text, PURPOSE_PARAGRAPH)).toEqual(place);
    expect(measure(scope, agent, LONG_PURPOSE)).toEqual(expected);
  });

  test("the paragraph follows the guards, and in the catalog scope two stand behind the task board", () => {
    const placed = (scope: ToolScope): string[] => {
      const rest = openings(scope);
      rest.splice(rest.indexOf("A token of another proje") + 1, 0, "Vault purpose, in the ow");
      return rest;
    };
    expect(openings(TOOL_SCOPE.full, LONG_PURPOSE)).toEqual(placed(TOOL_SCOPE.full));
    expect(openings(TOOL_SCOPE.writer, LONG_PURPOSE)).toEqual(placed(TOOL_SCOPE.writer));
    expect(openings(TOOL_SCOPE.catalog, LONG_PURPOSE)).toEqual([
      "You are @pin-agent on th",
      "Pulse board: a line of t",
      "A token of another proje",
      "Vault purpose, in the ow",
      "This server advertises a",
      "Second pass: call tool_h",
      "Task board: brain_board ",
      "Open Second Brain — two-",
      "Do not invent substitute",
      "When the board needs a c",
      "About me (about-me.md) i",
    ]);
  });
});

describe("the check names what moved", () => {
  test("a sentence added before the core is reported with the scope, the core and its offset", () => {
    const text = renderInstructions(TOOL_SCOPE.writer, LONG_AGENT);
    const [start, end] = spanOf(text, PULSE_CORE)!;
    const added = "A sentence that was added before the core of the pulse rule. ".repeat(5);
    const moved = text.slice(0, start) + added + text.slice(start);
    expect(end + added.length).toBeGreaterThan(CORE_CUT);
    const problems = offsetProblems(TOOL_SCOPE.writer, moved);
    // The writer scope's tail ends a few characters before its own cut,
    // so the same addition reports that part too.
    expect(problems[0]).toEqual({
      scope: "writer",
      sentence: CORE_NAME,
      offset: end + added.length,
      limit: CORE_CUT,
    });
    expect(problems.slice(1).map((p) => p.sentence)).toEqual([TAIL_NAME]);
    expect(describeProblems(problems)[0]).toBe(
      `writer: "${CORE_NAME}" ends at ${end + added.length}, past ${CORE_CUT}`,
    );
  });

  test("a paragraph added before the task board is reported with the scope, the guarding sentence and its offset", () => {
    const text = renderInstructions(TOOL_SCOPE.full, LONG_AGENT);
    const [boardStart] = boardSpan(text)!;
    const views = BOARD_GUARD_SENTENCES[3]!;
    const quote = BOARD_GUARD_SENTENCES[2]!;
    // Sized so that only the last of the four passes the cut.
    const added = `${"A paragraph that was added before the task board. ".repeat(4)}${PARAGRAPH_BREAK}`;
    const moved = text.slice(0, boardStart) + added + text.slice(boardStart);
    const viewsEnd = endOf(text, views)! + added.length;
    expect(viewsEnd).toBeGreaterThan(GUARD_CUT);
    // Only the last of the four passes the cut: the one before it still arrives.
    expect(endOf(moved, quote)).toBeLessThanOrEqual(GUARD_CUT);
    const problems = offsetProblems(TOOL_SCOPE.full, moved);
    expect(problems).toEqual([
      { scope: "full", sentence: views, offset: viewsEnd, limit: GUARD_CUT },
    ]);
    expect(describeProblems(problems)).toEqual([
      `full: "${views}" ends at ${viewsEnd}, past ${GUARD_CUT}`,
    ]);
  });

  test("a guarding sentence that left the text is reported as absent", () => {
    const text = renderInstructions(TOOL_SCOPE.catalog, LONG_AGENT);
    const gone = PULSE_GUARD_SENTENCES[5]!;
    const problems = offsetProblems(TOOL_SCOPE.catalog, text.replace(` ${gone}`, ""));
    expect(problems).toEqual([
      { scope: "catalog", sentence: gone, offset: null, limit: GUARD_CUT },
    ]);
    expect(describeProblems(problems)).toEqual([`catalog: "${gone}" is not in the text`]);
  });

  test("the task board's guarding sentences moved from its head are reported", () => {
    const text = renderInstructions(TOOL_SCOPE.full, LONG_AGENT);
    const first = BOARD_GUARD_SENTENCES[0]!;
    const next = BOARD_GUARD_SENTENCES[1]!;
    const swapped = text.replace(`${first} ${next}`, `${next} ${first}`);
    expect(swapped).not.toBe(text);
    expect(offsetProblems(TOOL_SCOPE.full, swapped).map((p) => p.offset)).toEqual([null]);
  });
});
