/**
 * The Inbox intake after the review of WP8: what a quote and a source must
 * be (task-board WP8; design D7.1, D7.2; spec board-inbox "Every candidate
 * carries a verified source", "A repeat in an independent session
 * corroborates", "Generated text is never a source").
 *
 *  - A sub-agent's transcript is not the user's (lead ruling A.3, review
 *    finding 1): a turn the adapter marks `sidechain` or with an `agentId`
 *    is not the user's own turn whatever its role, so a quote claimed for
 *    it as `user` is refused `generated-source` and never counts.
 *  - A quote has a least size (finding 2): two word segments of the
 *    normalised quote, by `Intl.Segmenter`; below it `quote-missing`.
 *  - A quote is one contiguous span of the normalised turn (finding 3): no
 *    ellipsis fragments; a turn that holds the ellipsis is matched as
 *    written, and the recorded span is the quote.
 *  - A note is judged by its real path as well as by its name, and the
 *    family-name test reads the Windows spellings of a name (finding 7).
 *
 * "Nothing written" is the writer's call count and the store's file tree.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { boardStoreWith } from "../../../src/core/maintenance/board-store.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { CARD_MOVE_KIND } from "../../../src/core/board/constants.ts";
import {
  INTAKE_GENERATED_SOURCE,
  INTAKE_QUOTE_MISSING,
  intakeCandidates,
  type IntakeAnswer,
  type IntakeContext,
  type IntakeItem,
  type IntakeSource,
} from "../../../src/core/board/intake.ts";
import { isDelegatedTurn } from "../../../src/core/board/provenance.ts";
import { configuredBoardStore, readBoardFold } from "../../../src/core/board/read.ts";
import * as boardWrite from "../../../src/core/board/write.ts";
import { VIEW_BOARD_PAGE, VIEW_DEFAULT_DIR } from "../../../src/core/view/constants.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import {
  capitalised,
  ideographs,
  sentenceTerminalsBeyondAscii,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  item,
  quote,
  sessionSource,
  transcriptPath,
  writeClaudeTranscript,
  type FixtureTurn,
} from "./fixtures/intake.ts";
import { boardRecords, treeState } from "./fixtures/projection.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  return env;
}

const queue = (over: Partial<IntakeContext> = {}) =>
  ({
    source: OWN_STORE,
    channel: "queue",
    agent: "dream-agent",
    readable: () => true,
    boardHost: BOARD_HOST,
    ...over,
  }) as IntakeContext;

/** A Claude transcript of `turns` for `session` under lineage root `root`. */
async function source(
  e: StoreEnv,
  session: string,
  turns: ReadonlyArray<FixtureTurn>,
  root: string | null = "root-1",
): Promise<IntakeSource> {
  const path = writeClaudeTranscript(transcriptPath(e.parent, session), session, turns);
  return sessionSource(path, session, root);
}

/** The intake with a spy on the board writer: the answer and the writer's call count. */
function intakeWithSpy(
  e: StoreEnv,
  src: IntakeSource,
  items: ReadonlyArray<IntakeItem>,
  context: IntakeContext = queue(),
): { answer: IntakeAnswer; writes: number } {
  const spy = spyOn(boardWrite, "writeBoardRecords");
  try {
    return {
      answer: intakeCandidates(e.vault, src, items, context),
      writes: spy.mock.calls.length,
    };
  } finally {
    spy.mockRestore();
  }
}

/** Refused with `reason`, naming the quote when one is given, no writer call, the store unchanged. */
function expectRefused(
  e: StoreEnv,
  src: IntakeSource,
  items: ReadonlyArray<IntakeItem>,
  reason: string,
  named: string | null = null,
): IntakeAnswer {
  const before = treeState(e.storeRoot);
  const { answer, writes } = intakeWithSpy(e, src, items);
  expect({ reason: answer.refused?.reason, written: answer.written, writes }).toEqual({
    reason,
    written: [],
    writes: 0,
  });
  if (named !== null) expect(answer.refused?.quote).toBe(named);
  expect(treeState(e.storeRoot)).toEqual(before);
  return answer;
}

function cardsOf(e: StoreEnv) {
  const read = readBoardFold(e.vault, { source: OWN_STORE });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()];
}

describe("an empty agentId and a false sidechain mark nothing (review of the WP8 fixes, point 1; lead ruling 13)", () => {
  test('a Claude user line with agentId "" and isSidechain false is the user\'s own turn: its quote is checked', async () => {
    const e = setup("o2b-intake-empty-agent-");
    const src = await source(e, "s-own", [
      {
        role: "user",
        text: "Please renew the house policy.",
        delegated: { sidechain: false, agentId: "" },
      },
      { role: "user", text: "Please renew the car policy.", delegated: { agentId: "   " } },
    ]);
    const turns = src.kind === "session" ? (src.turns ?? []) : [];
    expect(turns.map((t) => [t.sidechain ?? null, t.agentId ?? null])).toEqual([
      [null, null],
      [null, null],
    ]);
    const { answer } = intakeWithSpy(e, src, [
      item("Renew the house policy", [quote("renew the house policy", 0, "user")]),
      item("Renew the car policy", [quote("renew the car policy", 1, "user")]),
    ]);
    expect(answer.refused).toBeNull();
    expect(cardsOf(e).flatMap((c) => c.evidence.map((ev) => ev.entry.checked))).toEqual([
      true,
      true,
    ]);
  });

  test("isDelegatedTurn: an empty or blank id and a false sidechain mark nothing; an id or a true sidechain mark a sub-agent's turn", () => {
    const turn = { index: 0, role: "user" as const, text: "x" };
    expect(
      [
        { ...turn, agentId: "" },
        { ...turn, agentId: "  " },
        { ...turn, sidechain: false as unknown as true },
        { ...turn, agentId: "a1" },
        { ...turn, sidechain: true as const },
      ].map((t) => isDelegatedTurn(t)),
    ).toEqual([false, false, false, true, true]);
  });
});

describe("a sub-agent's transcript is not the user's (lead ruling A.3, review finding 1)", () => {
  const PROMPT = "Rewrite the parser in the next session.";

  test("a user line marked sidechain or with an agentId is refused generated-source; its assistant line keeps its role", async () => {
    const e = setup("o2b-intake-sidechain-");
    const src = await source(e, "s-sub", [
      { role: "user", text: PROMPT, delegated: { sidechain: true, agentId: "a1" } },
      { role: "user", text: PROMPT, delegated: { agentId: "a2" } },
      { role: "user", text: PROMPT, delegated: { sidechain: true } },
      {
        role: "assistant",
        text: "I will draft the migration notes now.",
        delegated: { sidechain: true, agentId: "a1" },
      },
    ]);
    // The adapter's marks reach the intake's turns.
    const turns = src.kind === "session" ? (src.turns ?? []) : [];
    expect(turns.map((t) => [t.sidechain ?? null, t.agentId ?? null])).toEqual([
      [true, "a1"],
      [null, "a2"],
      [true, null],
      [true, "a1"],
    ]);
    for (const turn of [0, 1, 2]) {
      const answer = expectRefused(
        e,
        src,
        [item("Rewrite the parser", [quote("Rewrite the parser", turn, "user", "request")])],
        INTAKE_GENERATED_SOURCE,
        "Rewrite the parser",
      );
      expect(answer.refused?.message).toContain("sub-agent");
    }
    // The sub-agent's own words keep their role: an assistant quote, which never counts.
    const { answer } = intakeWithSpy(e, src, [
      item("Draft the migration notes", [quote("draft the migration notes", 3, "assistant")], {
        debtor: "agent:a1",
      }),
    ]);
    expect(answer.refused).toBeNull();
    expect(cardsOf(e).map((c) => c.evidence.map((ev) => ev.entry.role))).toEqual([["assistant"]]);
  });

  test("two sessions whose only requests are sidechain user lines promote nothing", async () => {
    const e = setup("o2b-intake-sidechain-two-");
    const sources = await Promise.all(
      [
        ["s-sub-a", "root-a"],
        ["s-sub-b", "root-b"],
      ].map(([session, root]) =>
        source(
          e,
          session!,
          [{ role: "user", text: PROMPT, delegated: { sidechain: true, agentId: "a1" } }],
          root!,
        ),
      ),
    );
    for (const src of sources) {
      expectRefused(
        e,
        src,
        [item("Rewrite the parser", [quote("Rewrite the parser", 0, "user", "request")])],
        INTAKE_GENERATED_SOURCE,
      );
    }
    expect(cardsOf(e)).toEqual([]);
  });

  test("the review's sequence: the user's session, then a sidechain file of another root repeating the request: no promotion", async () => {
    const e = setup("o2b-intake-sidechain-review-");
    const own = await source(
      e,
      "s-a",
      [{ role: "user", text: "please rewrite the parser" }],
      "root-a",
    );
    const first = intakeCandidates(
      e.vault,
      own,
      [item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")])],
      queue(),
    );
    expect(first.refused).toBeNull();
    // A sub-agent's file carries its parent's session id (`<session>/subagents/agent-<id>.jsonl`).
    const subPath = writeClaudeTranscript(
      join(e.parent, "transcripts", "s-a", "subagents", "agent-a1.jsonl"),
      "s-a",
      [{ role: "user", text: "rewrite the parser", delegated: { sidechain: true, agentId: "a1" } }],
    );
    const sub = await sessionSource(subPath, "s-a", "root-b");
    expectRefused(
      e,
      sub,
      [item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")])],
      INTAKE_GENERATED_SOURCE,
      "rewrite the parser",
    );
    expect(cardsOf(e).map((c) => [c.identity, c.state, c.evidence.length])).toEqual([
      [first.written[0]!, "inbox", 1],
    ]);
    const moves = boardRecords(e.storeRoot, "private").filter(
      (r) => r.record.kind === CARD_MOVE_KIND,
    );
    expect(moves).toEqual([]);
  });
});

describe("a quote has a least size: two word segments (review finding 2)", () => {
  // Words of letters outside the Latin script, built from Unicode
  // properties: cased words and caseless words, each spaced, and
  // ideographs written without spaces, where the word segmenter makes each
  // ideograph a word of its own.
  const [c1, c2, c3, c4] = wordsOutsideLatin(4, 5, "lower").map((w, i) =>
    i === 0 ? capitalised(w) : w,
  );
  const [k1, k2, k3] = wordsOutsideLatin(3, 4, "caseless");
  const ideo = ideographs(4);
  const end = sentenceTerminalsBeyondAscii(1)[0]!;
  const CASES: ReadonlyArray<readonly [string, string, string, string]> = [
    // label, the turn, a one-word quote, a two-word quote
    ["Latin", "ok, go on", "ok", "go on"],
    ["a spaced cased script outside Latin", `${c1} ${c2} ${c3} ${c4}.`, c1!, `${c1} ${c2}`],
    ["a spaced caseless script", `${k1} ${k2} ${k3}`, k1!, `${k1} ${k2}`],
    [
      "ideographs, written without spaces",
      `${ideo.join("")}${end}`,
      ideo[0]!,
      ideo.slice(0, 2).join(""),
    ],
  ];
  for (const [label, turn, one, two] of CASES) {
    test(`${label}: "${one}" is refused quote-missing; "${two}" is accepted`, async () => {
      const e = setup("o2b-intake-least-");
      const src = await source(e, "s-least", [{ role: "user", text: turn }]);
      const answer = expectRefused(
        e,
        src,
        [item("Go on", [quote(one, 0, "user", "request")])],
        INTAKE_QUOTE_MISSING,
        one,
      );
      expect(answer.refused?.message).toContain("two words");
      const { answer: accepted } = intakeWithSpy(e, src, [
        item("Go on", [quote(two, 0, "user", "request")]),
      ]);
      expect(accepted.refused).toBeNull();
      expect(cardsOf(e).map((c) => c.evidence[0]!.entry.quote)).toEqual([two]);
    });
  }

  test("a quote of punctuation only, or a word in emphasis, is below the size", async () => {
    const e = setup("o2b-intake-least-marks-");
    const src = await source(e, "s-marks", [{ role: "user", text: "Do it *now* !!! please" }]);
    for (const one of ["!!!", "*now*"]) {
      expectRefused(
        e,
        src,
        [item("Do it", [quote(one, 0, "user", "request")])],
        INTAKE_QUOTE_MISSING,
        one,
      );
    }
  });
});

describe("a quote is one contiguous span of the turn (review finding 3)", () => {
  test('"please ... the parser" in "please stop. I hate the parser" is refused quote-missing', async () => {
    const e = setup("o2b-intake-span-gap-");
    const src = await source(e, "s-gap", [
      { role: "user", text: "please stop. I hate the parser" },
    ]);
    for (const gap of ["please ... the parser", "please … the parser", "...the parser"]) {
      expectRefused(
        e,
        src,
        [item("The parser", [quote(gap, 0, "user", "request")])],
        INTAKE_QUOTE_MISSING,
        gap,
      );
    }
  });

  test("a turn that holds the ellipsis is matched as written, and the recorded span is the quote", async () => {
    const e = setup("o2b-intake-span-literal-");
    const text = "I wrote it as: please ... the parser, word for word.";
    const src = await source(e, "s-literal", [{ role: "user", text }]);
    const words = "please ... the parser";
    const { answer } = intakeWithSpy(e, src, [
      item("The parser", [quote(words, 0, "user", "request")]),
    ]);
    expect(answer.refused).toBeNull();
    const start = text.indexOf(words);
    expect(cardsOf(e)[0]!.evidence[0]!.entry.span).toEqual({ start, end: start + words.length });
  });
});

/** Write `rel` in the vault holding the quoted words. */
function write(e: StoreEnv, rel: string): string {
  const path = join(e.vault, ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "- [ ] Renew the house policy\n", "utf8");
  return path;
}

describe("a note is judged by its real path and by the Windows spellings of its name (review finding 7)", () => {
  const renew = [item("Renew the house policy", [quote("Renew the house policy", null, "user")])];

  test("a trailing dot, a trailing space and a stream name are refused on every platform", () => {
    const e = setup("o2b-intake-spelling-");
    for (const spelled of [
      `${VIEW_BOARD_PAGE}.`,
      `${VIEW_BOARD_PAGE} `,
      `${VIEW_BOARD_PAGE}. .`,
      `${VIEW_BOARD_PAGE}::$DATA`,
      `${VIEW_BOARD_PAGE}:hidden`,
    ]) {
      const rel = `${VIEW_DEFAULT_DIR}/${spelled}`;
      write(e, rel);
      const answer = expectRefused(e, { kind: "note", note: rel }, renew, INTAKE_GENERATED_SOURCE);
      expect(answer.refused?.message).toContain("rendered board");
    }
  });

  test.skipIf(IS_WINDOWS)(
    "a symlink whose target is a page of the board family or the HTML page is refused; one to the user's note is a source (POSIX)",
    () => {
      const e = setup("o2b-intake-symlink-");
      const page = write(e, `${VIEW_DEFAULT_DIR}/${VIEW_BOARD_PAGE}`);
      mkdirSync(join(e.vault, "notes"), { recursive: true });
      symlinkSync(page, join(e.vault, "notes", "plan.md"));
      expectRefused(e, { kind: "note", note: "notes/plan.md" }, renew, INTAKE_GENERATED_SOURCE);
      const html = join(
        configuredBoardStore(boardStoreWith(e.configPath, BOARD_FOLD))!.deviceStateDir,
        "board",
        "board.html",
      );
      mkdirSync(dirname(html), { recursive: true });
      writeFileSync(html, "<li>Renew the house policy</li>\n", "utf8");
      symlinkSync(html, join(e.vault, "notes", "page.md"));
      expectRefused(e, { kind: "note", note: "notes/page.md" }, renew, INTAKE_GENERATED_SOURCE);
      const own = write(e, "notes/own.md");
      symlinkSync(own, join(e.vault, "notes", "alias.md"));
      const { answer } = intakeWithSpy(e, { kind: "note", note: "notes/alias.md" }, renew);
      expect(answer.refused).toBeNull();
    },
  );

  test.skipIf(IS_WINDOWS)(
    "a note whose real path cannot be read is refused generated-source (fail closed, POSIX)",
    () => {
      const e = setup("o2b-intake-symlink-loop-");
      mkdirSync(join(e.vault, "notes"), { recursive: true });
      symlinkSync(join(e.vault, "notes", "b.md"), join(e.vault, "notes", "a.md"));
      symlinkSync(join(e.vault, "notes", "a.md"), join(e.vault, "notes", "b.md"));
      const answer = expectRefused(
        e,
        { kind: "note", note: "notes/a.md" },
        renew,
        INTAKE_GENERATED_SOURCE,
      );
      expect(answer.refused?.message).toContain("real path");
    },
  );
});
