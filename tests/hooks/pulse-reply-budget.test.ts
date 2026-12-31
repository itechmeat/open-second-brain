/**
 * The output budget of hooks/pulse-reply.ts (design D10; spec
 * `pulse-session` "The prompt hook injects the item line and writes
 * nothing"; scenario A9): the context the hook emits for a spelling that
 * names many items stays whole under the host's ceiling, so its closing
 * instruction is never cut. With several reply lines the budget is
 * divided among them: every line keeps its own closing instruction, none
 * is dropped, no line names a language (change pulse-writing-language),
 * even on a store an earlier release gave a language other than English
 * (`fr`), and the
 * notice of a cut is English. The lines
 * come from the public renderer over the files the refresh writes, and
 * the budget from the helper the hook applies.
 */
import { describe, expect, test } from "bun:test";

import { fenceUntrustedContent, neutralizeUntrustedText } from "../../src/core/text/index.ts";
import * as text from "../../src/core/text/index.ts";
import { PULSE_STRINGS } from "../../src/core/pulse/i18n.ts";
import {
  renderReplyContext,
  renderReplyLines,
  type ReplyLine,
} from "../../src/core/pulse/reply.ts";
import { PULSE_BLOCK_ORIGIN } from "../../src/core/pulse/session-block.ts";
import {
  HOST_CONTEXT_CEILING_CHARS,
  fitHostContext,
  utf16Length,
  utf8Bytes,
} from "../../hooks/lib/host-context-ceiling.ts";
import { boardOfRecords, type BoardFiles } from "../core/pulse/fixtures/board-store.ts";
import {
  at,
  itemRec,
  numberRec,
  projectRec,
  raiseRec,
  ref,
  slotRec,
} from "../core/pulse/fixtures/records.ts";
import { renderReplyBusy, replyLines } from "../../src/core/pulse/reply.ts";
import { ideographs } from "../helpers/unicode-samples.ts";

/** An ideograph: one UTF-16 unit, three UTF-8 bytes. */
const IDEOGRAPH = ideographs(1)[0]!;

/** A 400-code-point summary of ideographs, its first characters naming `slot` and `i`. */
const summary = (slot: number, i: number): string =>
  `${slot}${String(i).padStart(2, "0")}${IDEOGRAPH.repeat(397)}`;

/** `slots` numbers, each naming 21 items with such summaries, in `project` of each slot. */
function crowded(
  slots: number,
  options: { readonly project?: (slot: number) => string; readonly language?: string } = {},
): BoardFiles {
  return boardOfRecords(
    Array.from({ length: slots }, (_, s) => s + 1).flatMap((slot) => {
      const claim = ref(at(0));
      const items = Array.from({ length: 21 }, (_, i) => ref(at(i + 1)));
      return [
        slotRec({ ref: claim, slot, at: at(0) }),
        ...items.map((item, i) =>
          itemRec({
            ref: item,
            claim,
            n: 1,
            at: at(i + 1),
            summary: summary(slot, i),
            ...(options.project !== undefined ? { project: options.project(slot) } : {}),
          }),
        ),
        // Each item after the first numbered again within the seven days of
        // its mark, so the number they lost names all 21 (design D2, D5).
        ...items.slice(1).map((item, i) => numberRec({ item, claim, n: 101 + i, at: at(30 + i) })),
      ];
    }),
    at(60),
    options.language,
  );
}

/** A 64-code-point project key of one ideograph, one per slot. */
const longProject = (slot: number): string => String.fromCodePoint(0x4e00 + slot).repeat(64);

const SPELLINGS = ["1", "2.1", "3.1", "4.1", "5.1"];

/** Reply lines with words naming `spellings`, the form whose closing instruction is longest. */
const replies = (spellings: ReadonlyArray<string>): ReplyLine[] =>
  spellings.map((spelling) => ({ spelling, form: "reply" }));

/** How many candidates a reply line lists: one raise time each. */
const listed = (line: string): number => line.split("raised ").length - 1;

const context = (board: BoardFiles, spellings: ReadonlyArray<string>): string =>
  fenceUntrustedContent(
    renderReplyLines(board.snapshot, board.index, "alpha", replies(spellings)).join("\n"),
    PULSE_BLOCK_ORIGIN,
  );

test("the fence the board takes from the text kernel is the one policy forwards", () => {
  expect(text.fenceUntrustedContent).toBe(fenceUntrustedContent);
  expect(text.neutralizeUntrustedText).toBe(neutralizeUntrustedText);
});

describe("the pulse reply hook's output budget", () => {
  for (const [name, measure] of [
    ["UTF-16 units", utf16Length],
    ["UTF-8 bytes", utf8Bytes],
  ] as const) {
    test(`a spelling naming 21 items with 400-code-point summaries stays whole, measured in ${name}`, () => {
      const board = crowded(1);
      expect(board.index.spellings["1"]).toHaveLength(21);
      const text = context(board, ["1"]);
      expect(measure(text)).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
      expect(fitHostContext(text, "", HOST_CONTEXT_CEILING_CHARS, measure)).toBe(text);
      expect(text).toContain(
        "and 16 more: read them with the tool. Ask the owner which one is meant.",
      );
      expect(text.endsWith("</untrusted_source>")).toBe(true);
    });
  }

  test("five reply lines, each naming 21 such items, stay whole in both measures", () => {
    const board = crowded(5);
    // Each of the five numbers names its 21 items; its displaced form, the 20 that lost it.
    for (const spelling of ["1", "2.1", "3.1", "4.1", "5.1"]) {
      expect(board.index.spellings[spelling]).toHaveLength(21);
      expect(board.index.spellings[`${spelling}@dev-a`]).toHaveLength(20);
    }
    // Slots 2 to 5 number their items `s.1`; slot 1's are plain `1`.
    const text = context(board, ["1", "2.1", "3.1", "4.1", "5.1"]);
    expect(text.split("Ask the owner which one is meant.")).toHaveLength(6);
    for (const measure of [utf16Length, utf8Bytes]) {
      expect(measure(text)).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
      expect(fitHostContext(text, "", HOST_CONTEXT_CEILING_CHARS, measure)).toBe(text);
    }
  });
});

describe("several reply lines share the budget", () => {
  const CLOSE = "Ask the owner which one is meant.";

  for (const [name, measure] of [
    ["UTF-8 bytes", utf8Bytes],
    ["UTF-16 units", utf16Length],
  ] as const) {
    test(`five lines of 21 items, 64-code-point ideograph projects, on a board stored in French: every line keeps its instruction (${name})`, () => {
      const board = crowded(5, { project: longProject, language: "fr" });
      const text = renderReplyContext(board.snapshot, board.index, "alpha", replies(SPELLINGS), {
        measure,
        ceiling: HOST_CONTEXT_CEILING_CHARS,
      });
      expect(measure(text)).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
      // The last guard leaves it as it is: nothing is cut, no English notice is added.
      expect(fitHostContext(text, "", HOST_CONTEXT_CEILING_CHARS, measure)).toBe(text);
      expect(text).not.toContain("Injection truncated");
      const lines = text.split("\n").slice(1, -1);
      expect(lines).toHaveLength(5);
      for (const [i, line] of lines.entries()) {
        expect(line).toStartWith(`Pulse =${SPELLINGS[i]} names more than one item: `);
        expect(line).toEndWith(CLOSE);
        // Fewer candidates listed than five where the share is short, the rest counted.
        expect(line).toMatch(/and \d+ more: read them with the tool/u);
      }
    });
  }

  test("the reviewer's input in UTF-8 bytes lists fewer candidates per line than one line alone does", () => {
    const board = crowded(5, { project: longProject, language: "fr" });
    const budget = { measure: utf8Bytes, ceiling: HOST_CONTEXT_CEILING_CHARS };
    const alone = renderReplyContext(board.snapshot, board.index, "alpha", replies(["1"]), budget);
    const shared = renderReplyContext(
      board.snapshot,
      board.index,
      "alpha",
      replies(SPELLINGS),
      budget,
    );
    expect(listed(alone.split("\n")[1]!)).toBe(5);
    expect(listed(shared.split("\n")[1]!)).toBeLessThan(5);
    expect(listed(shared.split("\n")[1]!)).toBeGreaterThan(0);
  });

  test("own items with long summaries are cut, each line keeping its instruction", () => {
    const claim = ref(at(0));
    // Five items of project alpha, each summary 400 four-byte code points.
    const board = boardOfRecords(
      [
        slotRec({ ref: claim, at: at(0) }),
        ...[1, 2, 3, 4, 5].map((n) =>
          itemRec({ ref: ref(at(n)), claim, n, at: at(n), summary: "\u{1F600}".repeat(400) }),
        ),
      ],
      at(60),
      "fr",
    );
    const text = renderReplyContext(
      board.snapshot,
      board.index,
      "alpha",
      replies(["1", "2", "3", "4", "5"]),
      {
        measure: utf8Bytes,
        ceiling: 3000,
      },
    );
    expect(utf8Bytes(text)).toBeLessThanOrEqual(3000);
    const lines = text.split("\n").slice(1, -1);
    expect(lines).toHaveLength(5);
    for (const line of lines) {
      expect(line).toEndWith("record the answer on it with brain_pulse and close it.");
      expect(line).toContain("…");
    }
  });

  test("a cut the last guard must still make ends with the English notice on a board stored in French", () => {
    const board = crowded(5, { project: longProject, language: "fr" });
    const text = renderReplyContext(board.snapshot, board.index, "alpha", replies(SPELLINGS), {
      measure: utf8Bytes,
      ceiling: HOST_CONTEXT_CEILING_CHARS,
    });
    const cut = fitHostContext(text, "", 1500, utf8Bytes, (kept, total) =>
      PULSE_STRINGS.contextCut(kept, total),
    );
    expect(utf8Bytes(cut)).toBeLessThanOrEqual(1500);
    expect(cut).toMatch(/_Injection truncated to budget: kept \d+ of \d+ characters/u);
  });
});

/** Item o2b4 of project o2b with a 400-code-point summary of four-byte characters, and items q1 to q4. */
function insistBoard(): { readonly files: BoardFiles; readonly item: string } {
  const o2b = ref(at(0));
  const item = ref(at(1));
  const files = boardOfRecords(
    [
      projectRec({ key: "o2b", id: o2b, letters: "o2b", at: at(0) }),
      raiseRec({ item, project_id: o2b, n: 4, at: at(1), summary: "\u{1F600}".repeat(400) }),
      ...[1, 2, 3, 4].map((n) =>
        raiseRec({
          item: ref(at(1 + n)),
          project_id: "outside",
          n,
          at: at(1 + n),
          summary: "\u{1F600}".repeat(400),
        }),
      ),
    ],
    at(60),
  );
  return { files, item };
}

describe("a cut keeps the owner's insistence and its item's id (review of step S5)", () => {
  test("every line stays within its share, so the host's last guard cuts nothing, and spellings that name no item go first", () => {
    const { files, item } = insistBoard();
    const prompt = "=zz1 ok\n=q1 ?\n=q2 ?\n=zz2 ok\n=o2b4 ! go\n=q3 ?\n=q4 ?";
    for (const measure of [utf8Bytes, utf16Length]) {
      const text = renderReplyContext(files.snapshot, files.index, "gf", replyLines(prompt), {
        measure,
        ceiling: 2000,
      });
      expect(measure(text)).toBeLessThanOrEqual(2000);
      expect(fitHostContext(text, "", 2000, measure)).toBe(text);
      // The insistence with its item's id, its summary shortened; no line naming no item.
      expect(text).toContain(`an answer change with item ${item}, a change_text`);
      expect(text).toContain("…");
      expect(text).not.toContain("=zz");
      expect(text).toMatch(
        /Pulse: \d+ reply lines of the owner were not read\. Tell the owner to send them again\.\n<\/untrusted_source>$/u,
      );
    }
  });

  test("with room for one line only, the insistence is the line kept, whole with its id", () => {
    const { files, item } = insistBoard();
    const prompt = "=q1 ?\n=zz1 ok\n=o2b4 ! go";
    const text = renderReplyContext(files.snapshot, files.index, "gf", replyLines(prompt), {
      measure: utf8Bytes,
      ceiling: 600,
    });
    expect(utf8Bytes(text)).toBeLessThanOrEqual(600);
    const lines = text.split("\n").slice(1, -1);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(`item ${item}`);
    expect(lines[0]).toEndWith("the work and the close stay with project o2b.");
    expect(lines[1]).toBe(
      "Pulse: 2 reply lines of the owner were not read. Tell the owner to send them again.",
    );
  });
});

test("a declared child is told to report the lines about several items, unread lines and a busy board", () => {
  const board = crowded(5);
  const child = (ceiling: number) =>
    renderReplyContext(
      board.snapshot,
      board.index,
      "alpha",
      replies(SPELLINGS),
      { measure: utf16Length, ceiling },
      null,
      true,
    )
      .split("\n")
      .slice(1, -1);
  const lines = child(HOST_CONTEXT_CEILING_CHARS);
  expect(lines).toHaveLength(5);
  for (const line of lines) {
    expect(line).toEndWith("Put the question which one is meant into your report.");
  }
  expect(child(500).at(-1)).toMatch(/^Pulse: \d+ reply lines? .* Say so in your report\.$/);
  expect(renderReplyBusy(true)).toContain("into your report, and that its item was not read.");
});
