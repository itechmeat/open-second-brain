/**
 * The corroboration counts only a session whose format marks a sub-agent's
 * turns (task-board; lead ruling on the report of WP10, part A point 2;
 * design D7.3, Limits; spec board-inbox "A repeat in an independent session
 * corroborates", scenario "A session of a host whose format does not mark
 * sub-agent turns").
 *
 * Today the Claude adapter alone marks them. A session read by any other
 * adapter has an unknown lineage root for the corroboration, whatever root
 * the caller passes: its quotes are still checked, recorded as evidence and
 * make Inbox candidates, and a person accepts them. Two Claude sessions of
 * different known roots still promote (`intake-join.test.ts`, "user
 * requests verified in two sessions of different known roots promote").
 *
 * Each test has one store environment; transcripts are written into its
 * temp folder and read back through the session adapters.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { CARD_MOVE_KIND, LINEAGE_UNKNOWN } from "../../../src/core/board/constants.ts";
import {
  intakeCandidates,
  type IntakeContext,
  type IntakeItem,
  type IntakeSource,
} from "../../../src/core/board/intake.ts";
import {
  DELEGATION_MARKING_ADAPTERS,
  marksDelegation,
} from "../../../src/core/board/provenance.ts";
import { readBoardFold } from "../../../src/core/board/read.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  item,
  quote,
  sessionSource,
  transcriptPath,
  writeClaudeTranscript,
  writeHostTranscript,
  type UnmarkedHost,
} from "./fixtures/intake.ts";
import { boardRecords } from "./fixtures/projection.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const queue: IntakeContext = {
  source: OWN_STORE,
  channel: "queue",
  agent: "dream-agent",
  readable: () => true,
  boardHost: BOARD_HOST,
};

const REQUEST = "Please rewrite the parser.";
const requestItem = (retry: string): IntakeItem =>
  item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], { retry });

async function claude(e: StoreEnv, session: string, root: string): Promise<IntakeSource> {
  const path = writeClaudeTranscript(transcriptPath(e.parent, session), session, [
    { role: "user", text: REQUEST },
  ]);
  return sessionSource(path, session, root);
}

async function other(
  e: StoreEnv,
  host: UnmarkedHost,
  session: string,
  root: string,
): Promise<IntakeSource> {
  const path = writeHostTranscript(host, transcriptPath(e.parent, session), session, REQUEST);
  return sessionSource(path, session, root);
}

/** Every card of the board: its column, its quotes and each quote's root and check. */
function cards(e: StoreEnv) {
  const read = readBoardFold(e.vault, { source: OWN_STORE });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()].map((c) => ({
    state: c.state,
    evidence: c.evidence.map((ev) => [ev.entry.session, ev.entry.lineage_root, ev.entry.checked]),
  }));
}

const moves = (e: StoreEnv) =>
  boardRecords(e.storeRoot, "private").filter((r) => r.record.kind === CARD_MOVE_KIND);

describe("the adapters that mark delegation", () => {
  test("the Claude adapter alone", () => {
    expect([...DELEGATION_MARKING_ADAPTERS]).toEqual(["claude"]);
  });

  test("a session source's turns are read with the name of the adapter that read them", async () => {
    env = makeStoreEnv("o2b-corroborate-adapter-");
    const src = await other(env, "codex", "s-x", "root-x");
    expect(src.kind === "session" ? src.adapter : null).toBe("codex");
    const own = await claude(env, "s-y", "root-y");
    expect(own.kind === "session" ? own.adapter : null).toBe("claude");
  });
});

describe("a session of a host whose format does not mark sub-agent turns: no promotion", () => {
  const HOSTS: ReadonlyArray<UnmarkedHost> = ["codex", "opencode", "hermes", "grok"];

  for (const host of HOSTS) {
    test(`a Claude session, then a ${host} session of another known root: one Inbox card holds both quotes, no promotion`, async () => {
      const e = (env = makeStoreEnv(`o2b-corroborate-${host}-`));
      const first = intakeCandidates(
        e.vault,
        await claude(e, "s-a", "root-a"),
        [requestItem("a")],
        queue,
      );
      expect(first.refused).toBeNull();
      const second = intakeCandidates(
        e.vault,
        await other(e, host, "s-b", "root-b"),
        [requestItem("b")],
        queue,
      );
      expect(second.refused).toBeNull();
      expect(second.written).toEqual(first.written);
      expect(cards(e)).toEqual([
        {
          state: "inbox",
          evidence: [
            ["s-a", "root-a", true],
            // Checked and recorded; its root is unknown for the corroboration.
            ["s-b", LINEAGE_UNKNOWN, true],
          ],
        },
      ]);
      expect(moves(e)).toEqual([]);
    });

    test(`a ${host} session, then a Claude session of another known root: one Inbox card holds both quotes, no promotion`, async () => {
      const e = (env = makeStoreEnv(`o2b-corroborate-${host}-first-`));
      const first = intakeCandidates(
        e.vault,
        await other(e, host, "s-b", "root-b"),
        [requestItem("b")],
        queue,
      );
      expect(first.refused).toBeNull();
      const second = intakeCandidates(
        e.vault,
        await claude(e, "s-a", "root-a"),
        [requestItem("a")],
        queue,
      );
      expect(second.refused).toBeNull();
      // The exact repeat joins by session (lead ruling on the report of WP11).
      expect(second.written).toEqual(first.written);
      expect(cards(e)).toEqual([
        {
          state: "inbox",
          evidence: [
            ["s-b", LINEAGE_UNKNOWN, true],
            ["s-a", "root-a", true],
          ],
        },
      ]);
      expect(moves(e)).toEqual([]);
    });

    test(`two ${host} sessions of different known roots: one Inbox card holds both quotes, no promotion`, async () => {
      const e = (env = makeStoreEnv(`o2b-corroborate-${host}-twice-`));
      for (const [session, root] of [
        ["s-b", "root-b"],
        ["s-c", "root-c"],
      ] as const) {
        // oxlint-disable-next-line no-await-in-loop -- the second session after the first
        const src = await other(e, host, session, root);
        const answer = intakeCandidates(e.vault, src, [requestItem(session)], queue);
        expect(answer.refused).toBeNull();
      }
      expect(cards(e)).toEqual([
        {
          state: "inbox",
          evidence: [
            ["s-b", LINEAGE_UNKNOWN, true],
            ["s-c", LINEAGE_UNKNOWN, true],
          ],
        },
      ]);
      expect(moves(e)).toEqual([]);
    });
  }

  test("two Claude sessions of one known root: one Inbox card holds both quotes, no promotion", async () => {
    const e = (env = makeStoreEnv("o2b-corroborate-one-root-"));
    const first = intakeCandidates(
      e.vault,
      await claude(e, "s-a", "root-a"),
      [requestItem("a")],
      queue,
    );
    const second = intakeCandidates(
      e.vault,
      await claude(e, "s-b", "root-a"),
      [requestItem("b")],
      queue,
    );
    expect(second.written).toEqual(first.written);
    expect(cards(e)).toEqual([
      {
        state: "inbox",
        evidence: [
          ["s-a", "root-a", true],
          ["s-b", "root-a", true],
        ],
      },
    ]);
    expect(moves(e)).toEqual([]);
  });

  test("one session saying the request twice, in two turns: two candidates", async () => {
    const e = (env = makeStoreEnv("o2b-corroborate-said-twice-"));
    const path = writeClaudeTranscript(transcriptPath(e.parent, "s-a"), "s-a", [
      { role: "user", text: REQUEST },
      { role: "user", text: "Again: rewrite the parser." },
    ]);
    const src = await sessionSource(path, "s-a", "root-a");
    const first = intakeCandidates(e.vault, src, [requestItem("a")], queue);
    const second = intakeCandidates(
      e.vault,
      src,
      [
        item("Rewrite the parser", [quote("rewrite the parser", 1, "user", "request")], {
          retry: "a2",
        }),
      ],
      queue,
    );
    expect(first.refused).toBeNull();
    expect(second.refused).toBeNull();
    expect(second.written[0]).not.toBe(first.written[0]);
    expect(cards(e)).toEqual([
      { state: "inbox", evidence: [["s-a", "root-a", true]] },
      { state: "inbox", evidence: [["s-a", "root-a", true]] },
    ]);
  });

  test("a session source with no adapter name: its root is unknown, whatever root the caller passes", async () => {
    const e = (env = makeStoreEnv("o2b-corroborate-no-adapter-"));
    intakeCandidates(e.vault, await claude(e, "s-a", "root-a"), [requestItem("a")], queue);
    const read = await claude(e, "s-b", "root-b");
    if (read.kind !== "session") throw new Error("a session source");
    // The same turns, handed over without the adapter's name.
    const bare: IntakeSource = {
      kind: "session",
      session: "s-b",
      turns: read.turns,
      lineageRoot: "root-b",
    };
    expect(intakeCandidates(e.vault, bare, [requestItem("b")], queue).refused).toBeNull();
    expect(cards(e)).toEqual([
      {
        state: "inbox",
        evidence: [
          ["s-a", "root-a", true],
          ["s-b", LINEAGE_UNKNOWN, true],
        ],
      },
    ]);
    expect(moves(e)).toEqual([]);
  });

  test("a source naming claude for a Codex and for an opencode transcript, two sessions of different roots: no promotion, both entries hold the unknown root (review of WP11, ruling 3)", async () => {
    const e = (env = makeStoreEnv("o2b-corroborate-named-claude-"));
    for (const [host, session, root] of [
      ["codex", "s-b", "root-b"],
      ["opencode", "s-c", "root-c"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- the second session after the first
      const read = await other(e, host, session, root);
      if (read.kind !== "session") throw new Error("a session source");
      // The caller's word: the adapter is detected from the file, never taken from it.
      const named: IntakeSource = { ...read, adapter: "claude" };
      expect(intakeCandidates(e.vault, named, [requestItem(session)], queue).refused).toBeNull();
    }
    expect(cards(e)).toEqual([
      {
        state: "inbox",
        evidence: [
          ["s-b", LINEAGE_UNKNOWN, true],
          ["s-c", LINEAGE_UNKNOWN, true],
        ],
      },
    ]);
    expect(moves(e)).toEqual([]);
  });

  test("a source naming another adapter for a Claude transcript changes nothing: two sessions of different roots promote as they would unnamed", async () => {
    const e = (env = makeStoreEnv("o2b-corroborate-named-codex-"));
    for (const [session, root] of [
      ["s-a", "root-a"],
      ["s-b", "root-b"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- the second session after the first
      const read = await claude(e, session, root);
      if (read.kind !== "session") throw new Error("a session source");
      const named: IntakeSource = { ...read, adapter: "codex" };
      expect(intakeCandidates(e.vault, named, [requestItem(session)], queue).refused).toBeNull();
    }
    expect(cards(e)).toEqual([
      {
        state: "todo",
        evidence: [
          ["s-a", "root-a", true],
          ["s-b", "root-b", true],
        ],
      },
    ]);
    expect(moves(e).length).toBe(1);
  });

  test("a Claude session source with no path: its root is unknown, whatever adapter and root the caller passes", async () => {
    const e = (env = makeStoreEnv("o2b-corroborate-no-path-"));
    intakeCandidates(e.vault, await claude(e, "s-a", "root-a"), [requestItem("a")], queue);
    const read = await claude(e, "s-b", "root-b");
    if (read.kind !== "session") throw new Error("a session source");
    const { path: _path, ...pathless } = read;
    expect(pathless.adapter).toBe("claude");
    expect(intakeCandidates(e.vault, pathless, [requestItem("b")], queue).refused).toBeNull();
    expect(cards(e)).toEqual([
      {
        state: "inbox",
        evidence: [
          ["s-a", "root-a", true],
          ["s-b", LINEAGE_UNKNOWN, true],
        ],
      },
    ]);
    expect(moves(e)).toEqual([]);
  });

  test("an adapter name a caller makes up is no shipped adapter's and marks nothing; on a source it changes nothing, the file's adapter counts (review of WP11, ruling 3)", async () => {
    expect(marksDelegation("Claude ")).toBe(false);
    const e = (env = makeStoreEnv("o2b-corroborate-made-up-"));
    intakeCandidates(e.vault, await claude(e, "s-a", "root-a"), [requestItem("a")], queue);
    const read = await claude(e, "s-b", "root-b");
    if (read.kind !== "session") throw new Error("a session source");
    const named = { ...read, adapter: "Claude " };
    expect(intakeCandidates(e.vault, named, [requestItem("b")], queue).refused).toBeNull();
    // A Claude transcript of another known root: promoted, as without the made-up name.
    expect(moves(e).length).toBe(1);
  });
});
