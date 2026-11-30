/**
 * The owner's reply lines (design D10; spec `pulse-session` "A reply
 * line has an exact grammar", "Fenced code blocks hold no reply", "The
 * prompt hook injects the item line and writes nothing", "A reply to
 * another group's item is reported and left untouched", "The hooks run on
 * Windows"): which prompt lines name an item, and the line the prompt
 * hook injects for each.
 */
import { describe, expect, test } from "bun:test";

import {
  PULSE_REPLY_LINES_MAX,
  renderReplyLines,
  replyNumbers,
} from "../../../src/core/pulse/reply.ts";
import type { PulseSnapshot } from "../../../src/core/pulse/types.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { snapshotOfRecords } from "./fixtures/board-store.ts";
import { at, closeRec, itemRec, numberRec, ref, slotRec } from "./fixtures/records.ts";

/** The board's snapshot of `records` at `now`, through `refreshPulse` on a test store. */
const snapshotOf = (records: StoreRecord[], now: number = at(60)): PulseSnapshot =>
  snapshotOfRecords(records, now);

/** The one line the prompt hook injects for `number` (the public `renderReplyLines`). */
const renderReplyLine = (snapshot: PulseSnapshot, group: string | null, number: string): string => {
  const lines = renderReplyLines(snapshot, group, [number]);
  expect(lines).toHaveLength(1);
  return lines[0]!;
};

const OWN_TAIL =
  "The owner's line is a reply to this item: act on it, record the answer on it with " +
  "brain_pulse and close it.";

describe("replyNumbers: the grammar", () => {
  test.each([
    ["=12 yes", "12"],
    ["=12 yes, go ahead", "12"],
    ["=2.1 use it", "2.1"],
    ["=2.1 use the old schema", "2.1"],
    ["=7", "7"],
    ["=12\tok", "12"],
    ["=123456789 ok", "123456789"],
  ])("%j is a reply to %s", (line, number) => {
    expect(replyNumbers(line)).toEqual([number]);
  });

  test.each([
    "x=12",
    "= 12",
    " =12",
    "> =12",
    "=012",
    "=12abc",
    "=1.0",
    "=1.2.3",
    "=1,000",
    "=12.",
    "=12,",
    "=12)",
    "=1@dev-b",
    "=0",
    "=1234567890",
    "=",
    "",
  ])("%j is no reply", (line) => {
    expect(replyNumbers(line)).toEqual([]);
  });

  test("the three lines of the spec scenario are recognised in order", () => {
    const prompt = "Thanks.\n=12 yes, go ahead\n=2.1 use the old schema\n=7\n";
    expect(replyNumbers(prompt)).toEqual(["12", "2.1", "7"]);
  });

  test("a CRLF prompt splits into lines", () => {
    expect(replyNumbers("ok\r\n=12 yes\r\n")).toEqual(["12"]);
    expect(replyNumbers("ok\r\n=7\r\n=8\r\n")).toEqual(["7", "8"]);
  });

  test("at most five reply lines are handled; a sixth is ignored", () => {
    const prompt = ["=1 a", "=2 b", "=3 c", "=4 d", "=5 e", "=6 f"].join("\n");
    expect(PULSE_REPLY_LINES_MAX).toBe(5);
    expect(replyNumbers(prompt)).toEqual(["1", "2", "3", "4", "5"]);
  });
});

describe("replyNumbers: fenced code blocks", () => {
  test("a reply inside a backtick fence is ignored", () => {
    expect(replyNumbers("```\n=12 yes\n```\n=13 no")).toEqual(["13"]);
  });

  test("a reply inside a tilde fence is ignored", () => {
    expect(replyNumbers("~~~\n=12 yes\n~~~\n=13 no")).toEqual(["13"]);
  });

  test("a fence with an info string opens a block", () => {
    expect(replyNumbers("```text\n=12 yes\n```")).toEqual([]);
  });

  test("a fence indented by up to three spaces opens a block, four do not", () => {
    expect(replyNumbers("   ```\n=12 yes\n   ```")).toEqual([]);
    expect(replyNumbers("    ```\n=12 yes")).toEqual(["12"]);
  });

  test("a line ```inline``` opens no fence, so the next reply line counts", () => {
    expect(replyNumbers("```inline```\n=12 yes")).toEqual(["12"]);
  });

  test("the spec scenario: the inline line opens nothing, a tilde line inside a backtick fence closes nothing", () => {
    const prompt = ["```inline```", "=12 yes", "```", "~~~", "=13 no", "```"].join("\n");
    expect(replyNumbers(prompt)).toEqual(["12"]);
  });

  test("a closing run shorter than the opening one does not close the fence", () => {
    expect(replyNumbers("````\n```\n=12 yes\n````\n=13 no")).toEqual(["13"]);
  });

  test("a closing run longer than the opening one closes it", () => {
    expect(replyNumbers("```\n=12 yes\n`````\n=13 no")).toEqual(["13"]);
  });

  test("a closing line with text after the run does not close the fence", () => {
    expect(replyNumbers("```\n``` more\n=12 yes\n```\n=13 no")).toEqual(["13"]);
  });

  test("an unclosed fence runs to the end of the prompt", () => {
    expect(replyNumbers("=11 first\n```\n=12 yes\n=13 no")).toEqual(["11"]);
  });

  test("a CRLF fence is a fence", () => {
    expect(replyNumbers("```\r\n=12 yes\r\n```\r\n=13 no\r\n")).toEqual(["13"]);
  });
});

/** Item 1 (alpha) under device A's winning claim; items of B under its lost claim. */
function collision(): { records: StoreRecord[]; a1: string; b1: string; claimB: string } {
  const claimA = ref(at(0));
  const claimB = ref(at(1));
  const a1 = ref(at(2));
  const b1 = ref(at(3));
  return {
    a1,
    b1,
    claimB,
    records: [
      slotRec({ ref: claimA, at: at(0), device: "dev-a" }),
      itemRec({ ref: a1, claim: claimA, n: 1, at: at(2), device: "dev-a", summary: "Pick A" }),
      slotRec({ ref: claimB, at: at(1), device: "dev-b" }),
      itemRec({
        ref: b1,
        claim: claimB,
        n: 1,
        at: at(3),
        device: "dev-b",
        project: "beta",
        summary: "Pick B",
      }),
    ],
  };
}

describe("the line of one number (renderReplyLines)", () => {
  test("an open item of the session's own group", () => {
    const claim = ref(at(0));
    const item = ref(at(1));
    const snapshot = snapshotOf([
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: item, claim, n: 12, at: at(1), summary: "Use the second option" }),
    ]);
    expect(renderReplyLine(snapshot, "alpha", "12")).toBe(
      `Pulse =12 (question, open, project alpha): Use the second option. ${OWN_TAIL}`,
    );
  });

  test("the summary is cut to 300 code points", () => {
    const claim = ref(at(0));
    const item = ref(at(1));
    const summary = "\u{1F600}".repeat(400);
    const snapshot = snapshotOf([
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: item, claim, n: 3, at: at(1), summary }),
    ]);
    const line = renderReplyLine(snapshot, "alpha", "3");
    const cut = line.slice(line.indexOf(": ") + 2, line.indexOf(`. ${OWN_TAIL}`));
    expect([...cut].length).toBe(300);
    expect(cut.endsWith("…")).toBe(true);
  });

  test.each(["done", "withdrawn"] as const)(
    "a %s item says so and that a reply that needs it reopens it with a reason",
    (state) => {
      const claim = ref(at(0));
      const item = ref(at(1));
      const snapshot = snapshotOf([
        slotRec({ ref: claim, at: at(0) }),
        itemRec({ ref: item, claim, n: 5, at: at(1), summary: "Ship it" }),
        closeRec({ item, ref: ref(at(2)), at: at(2), state }),
      ]);
      expect(renderReplyLine(snapshot, "alpha", "5")).toBe(
        `Pulse =5 (question, ${state}, project alpha): Ship it. ${OWN_TAIL} ` +
          `It is ${state}; reopen it with a reason if the reply needs it.`,
      );
    },
  );

  test("an item of another project is named and nothing is done with it", () => {
    const claim = ref(at(0));
    const item = ref(at(1));
    const snapshot = snapshotOf([
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: item, claim, n: 12, at: at(1) }),
    ]);
    expect(renderReplyLine(snapshot, "beta", "12")).toBe(
      "Pulse =12 belongs to project alpha; nothing was done with it. Tell the owner.",
    );
    expect(renderReplyLine(snapshot, null, "12")).toBe(
      "Pulse =12 belongs to project alpha; nothing was done with it. Tell the owner.",
    );
  });

  test("an unknown number", () => {
    const snapshot = snapshotOf([]);
    expect(renderReplyLine(snapshot, "alpha", "404")).toBe("Pulse =404: no item has this number.");
  });

  test("a number one item holds and another lost names both, each with its current number and project", () => {
    const c = collision();
    const snapshot = snapshotOf(c.records);
    expect(renderReplyLine(snapshot, "alpha", "1")).toBe(
      "Pulse =1 names more than one item: 1 (project alpha), 1@dev-b (project beta). " +
        "Ask the owner which one is meant.",
    );
  });

  test("after the displaced item's renumbering it is named with its new number", () => {
    const c = collision();
    const claim2 = ref(at(10));
    const snapshot = snapshotOf([
      ...c.records,
      slotRec({ ref: claim2, at: at(10), slot: 2, replaces: c.claimB, device: "dev-b" }),
      numberRec({ item: c.b1, claim: claim2, n: 1, at: at(11), device: "dev-b" }),
    ]);
    expect(renderReplyLine(snapshot, "beta", "1")).toBe(
      "Pulse =1 names more than one item: 1 (project alpha), 2.1 (project beta). " +
        "Ask the owner which one is meant.",
    );
  });

  test("a number only a renumbered item held names that item by its current number", () => {
    const claim = ref(at(0));
    const item = ref(at(1));
    const snapshot = snapshotOf([
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: item, claim, n: 1, at: at(1), summary: "Moved" }),
      numberRec({ item, claim, n: 7, at: at(2) }),
    ]);
    expect(renderReplyLine(snapshot, "alpha", "1")).toBe(
      `Pulse =7 (question, open, project alpha): Moved. ${OWN_TAIL}`,
    );
  });
});

describe("renderReplyLines", () => {
  test("one line per distinct number, in prompt order", () => {
    const claim = ref(at(0));
    const item = ref(at(1));
    const snapshot = snapshotOf([
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: item, claim, n: 2, at: at(1), summary: "Go" }),
    ]);
    expect(renderReplyLines(snapshot, "alpha", ["404", "2", "404"])).toEqual([
      "Pulse =404: no item has this number.",
      `Pulse =2 (question, open, project alpha): Go. ${OWN_TAIL}`,
    ]);
  });
});
