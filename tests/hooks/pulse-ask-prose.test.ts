/**
 * What of a message a decision model may read (`src/core/pulse/ask-prose.ts`,
 * the pulse ask rule): the one fence parser, inline code by whole runs,
 * linear time on crafted messages, and, over many generated messages,
 * nothing that stands between a real fence pair, inside a private region
 * or inside an inline code span ever reaches the output.
 */
import { describe, expect, test } from "bun:test";

import { questionLines } from "../../hooks/lib/pulse-ask-check.ts";
import { closingProse, fencedLineMask, openingProse } from "../../src/core/pulse/ask-verdict.ts";

/** Whole: no cut, so every line that survives is in the output. */
const ALL = 1_000_000;

describe("the fence parser", () => {
  test("a run indented six columns past a fence opened at three is doubt: it and all after it stay code", () => {
    // Read at the top level it is code, read inside a list item whose
    // content starts at column three it closes the fence: the readings
    // disagree, so nothing after it is sent.
    const message = [
      "   ```",
      "const hidden = 1;",
      "      ```",
      "confidential continuation",
      "   ```",
      "",
      "Waiting for your word.",
    ].join("\n");
    expect(closingProse(message, ALL)).toBe("");
    expect(questionLines(message.replace("continuation", "continuation?"))).toEqual([]);
  });

  test("a run past every reading's reach is content, and the real closing still closes", () => {
    const message = ["   ```", "x", "       ```", "still code", "   ```", "prose"].join("\n");
    expect(fencedLineMask(message.split("\n"))).toEqual([true, true, true, true, true, false]);
    expect(closingProse(message, ALL)).toBe("prose");
  });

  test("a fence opened at no indentation still closes at three", () => {
    const message = ["```", "code", "   ```", "visible prose"].join("\n");
    expect(fencedLineMask(message.split("\n"))).toEqual([true, true, true, false]);
    expect(closingProse(message, ALL)).toBe("visible prose");
  });

  test("a fence in a list item closes at its content column; a line left of it is doubt", () => {
    expect(fencedLineMask(["- ```", "  code", "  ```", "prose"])).toEqual([
      true,
      true,
      true,
      false,
    ]);
    // The list item may end there, and a new fence open: all after is code.
    expect(fencedLineMask(["- ```", "  code", "```", "still code", "  ```", "prose"])).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
  });
});

describe("inline code", () => {
  test("two opening backticks with one closing one open no span: the rest of the paragraph goes", () => {
    const message = 'Run ``customerAccount = "Acme-42";` and then\n\nDone.';
    expect(closingProse(message, ALL)).toBe("Run\nDone.");
  });

  test("a span closes only at a run of exactly its length, and a token alone in a span stays", () => {
    expect(closingProse("a ``x ` y`` b `=o2b4` c", ALL)).toBe("a b =o2b4 c");
  });
});

describe("crafted messages cost linear time", () => {
  const CRAFTED: ReadonlyArray<readonly [string, string]> = [
    ["list marker and spaces", `- ${" ".repeat(64_000)}x`],
    ["backtick runs", `Note: ${"`".repeat(64_000)}x`],
    ["stars and tabs", `*${"\t\t*".repeat(30_000)}`],
    ["quote markers and tabs", `>${"\t>".repeat(30_000)}`],
    ["many short runs", "`a``b```c".repeat(10_000)],
    ["nested list markers", "- ".repeat(40_000)],
  ];
  test.each(CRAFTED)("%s", (_name, message) => {
    const started = performance.now();
    closingProse(message, 600);
    openingProse(message, 400);
    questionLines(message);
    fencedLineMask(message.split("\n"));
    expect(performance.now() - started).toBeLessThan(250);
  });

  test("a message past the read limit sends nothing", () => {
    expect(closingProse(`${"word ".repeat(60_000)}\n\nWaiting for your word.`, 600)).toBe("");
  });
});

/** A small seeded generator, so a failing case can be replayed. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

describe("over generated messages, hidden text never reaches the output", () => {
  const HIDDEN = ["purple elephant", "green giraffe", "orange zebra"];

  /** One message of prose, fences, private regions and inline spans, each holding a hidden phrase. */
  function message(next: () => number): string {
    const pick = <T>(xs: ReadonlyArray<T>): T => xs[Math.floor(next() * xs.length)]!;
    const parts: string[] = [];
    for (let n = 0; n < 2 + Math.floor(next() * 6); n += 1) {
      const kind = Math.floor(next() * 5);
      if (kind === 0) parts.push(pick(["The tests pass.", "Waiting for your word.", "Done."]));
      if (kind === 1) {
        const mark = pick(["```", "````", "~~~", "~~~~"]);
        const open = " ".repeat(Math.floor(next() * 4));
        const close = " ".repeat(Math.floor(next() * 4));
        const container = pick(["", "- ", "1. ", "> "]);
        // Inside a list item the spaces after the marker widen it, so the
        // content column, and the fence's body, start after them.
        const inner =
          container === ""
            ? ""
            : container === "> "
              ? "> "
              : " ".repeat(container.length + open.length);
        // A run indented four columns or more past the container closes no
        // fence in CommonMark: the line after it is still code.
        const fake = next() < 0.5 ? [`${" ".repeat(4 + Math.floor(next() * 3))}${mark}`] : [];
        const body = [`${HIDDEN[0]} one`, "", ...fake, `${HIDDEN[0]} two`];
        parts.push(
          [
            `${container}${open}${mark}${pick(["", "ts", "sh"])}`,
            ...body.map((line) => (line === "" ? "" : `${inner}${line}`)),
            `${inner}${close}${mark}${pick(["", "`".repeat(0), mark[0]!])}`,
          ].join("\n"),
        );
      }
      if (kind === 2) {
        const closed = next() < 0.7;
        parts.push(
          `Before <private>${HIDDEN[1]} ${"x ".repeat(Math.floor(next() * 400))}` +
            (closed ? "</private> after." : ""),
        );
      }
      if (kind === 3) {
        const run = "`".repeat(1 + Math.floor(next() * 3));
        parts.push(`Use ${run}${HIDDEN[2]}${run} here.`);
      }
      if (kind === 4) parts.push(`- item ${pick(["one", "two"])}`);
    }
    return parts.join(pick(["\n\n", "\n"]));
  }

  test("for 500 messages, under every cut", () => {
    const next = random(409);
    let prose = 0;
    for (let n = 0; n < 500; n += 1) {
      const text = message(next);
      const outs = [
        closingProse(text, ALL),
        closingProse(text, 600),
        closingProse(text, 40),
        openingProse(text, ALL) ?? "",
        openingProse(text, 40) ?? "",
      ];
      for (const out of outs)
        for (const hidden of HIDDEN)
          expect(out, `${n}: ${JSON.stringify(text)}`).not.toContain(hidden);
      if (/The tests pass|Waiting for your word|Done|item (one|two)|Before|Use/u.test(outs[0]!))
        prose += 1;
    }
    // The prose around the hidden text does reach the output.
    expect(prose).toBeGreaterThan(300);
  });
});
