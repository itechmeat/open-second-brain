/**
 * Capture refuses before it reads (task-board WP9; design L2, L3, D6.8;
 * lead brief of WP9, points 1, 2 and 7; spec board-views "A machine
 * without the private partition has no board", board-capture "Capture can
 * be switched off").
 *
 * `captureItems` and the `capture` action answer `local-only` below local
 * reach and `needs-private` on a machine without the private partition
 * before anything is read: the git reader, the resolver, the board fold
 * reader, the session reader and the writer are spied on and never
 * called, and the store's tree is unchanged. A store that cannot be
 * inspected throws its own error. `board.capture: off` refuses every
 * capture with `capture-off`, writes nothing, and leaves every other
 * action working.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { runBoardAction } from "../../../src/core/board/actions.ts";
import { BOARD_NEEDS_PRIVATE } from "../../../src/core/board/constants.ts";
import * as resolver from "../../../src/core/board/project-resolver.ts";
import * as provenance from "../../../src/core/board/provenance.ts";
import * as boardRead from "../../../src/core/board/read.ts";
import * as boardWrite from "../../../src/core/board/write.ts";
import * as gitReader from "../../../src/core/project-history/git/reader.ts";
import { setBrainSetting } from "../../../src/core/brain/policy/settings-write.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { STORE_IDENTITY_FILE } from "../../../src/core/store-engine/index.ts";
import { StoreIdentityError } from "../../../src/core/store-engine/index.ts";
import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { agentContext, ok } from "./fixtures/actions.ts";
import { agentCapture, capture, captured, cardOf, cards, one } from "./fixtures/capture.ts";
import { treeState } from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** The readers and the writer a capture goes through, spied on; their call counts and a restore. */
function spyReaders() {
  const spies = [
    spyOn(gitReader, "readGitRepositoryLayout"),
    spyOn(resolver, "resolveBoardProject"),
    spyOn(boardRead, "readBoardRecords"),
    spyOn(provenance, "readSessionTurns"),
    spyOn(boardWrite, "writeBoardRecords"),
    spyOn(streamRead, "readStreamRecords"),
  ];
  return {
    counts: () => spies.map((spy) => spy.mock.calls.length),
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

const FS_READERS = ["readFileSync", "readdirSync", "statSync", "existsSync", "openSync"] as const;

/** A capture through `captureItems` and through the action, from a directory. */
function bothCaptures(e: StoreEnv) {
  const item = captured("next-step", "Write the release notes");
  return [
    capture(e.vault, [item], agentCapture({ directory: e.parent })).refused,
    runBoardAction(
      e.vault,
      { action: "capture", items: [item], session: "s-1" },
      agentContext("agent-a", { directory: e.parent }),
    ).refusal,
  ];
}

describe("the refusals of the whole call come before any read", () => {
  test("below local reach: local-only, and no file, store, git, session or board read", () => {
    env = makeStoreEnv("o2b-capture-order-local-");
    const e = env;
    const before = treeState(e.storeRoot);
    const readers = spyReaders();
    const files = FS_READERS.map((name) => spyOn(fs, name));
    try {
      const refusals = withPrivateWithheld(true, () => bothCaptures(e));
      expect(refusals.map((r) => r?.code)).toEqual(["local-only", "local-only"]);
      expect(files.flatMap((spy) => spy.mock.calls)).toEqual([]);
      expect(readers.counts()).toEqual([0, 0, 0, 0, 0, 0]);
    } finally {
      for (const spy of files) spy.mockRestore();
      readers.restore();
    }
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  for (const [name, partitions] of [
    ["a store opened with shared only", ["shared"]],
    ["no store", []],
  ] as const) {
    test(`${name}: needs-private with the fixed line, and nothing read or written`, () => {
      env = makeStoreEnv("o2b-capture-order-held-", { partitions });
      const e = env;
      const before = treeState(e.storeRoot);
      const readers = spyReaders();
      try {
        const refusals = bothCaptures(e);
        expect(refusals.map((r) => [r?.code, r?.message])).toEqual([
          ["needs-private", BOARD_NEEDS_PRIVATE],
          ["needs-private", BOARD_NEEDS_PRIVATE],
        ]);
        expect(readers.counts()).toEqual([0, 0, 0, 0, 0, 0]);
      } finally {
        readers.restore();
      }
      expect(treeState(e.storeRoot)).toEqual(before);
    });
  }

  test("a store that cannot be inspected throws its own error, never needs-private", () => {
    env = makeStoreEnv("o2b-capture-order-broken-", { legacyTree: false });
    const e = env;
    writeFileSync(join(e.storeRoot, "private", STORE_IDENTITY_FILE), "{ not json");
    const before = treeState(e.storeRoot);
    expect(() => capture(e.vault, [captured("next-step", "Write the release notes")])).toThrow(
      StoreIdentityError,
    );
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("an item the request cannot carry refuses the whole call: nothing written, the writer never called", () => {
    env = makeStoreEnv("o2b-capture-order-whole-");
    const e = env;
    const before = treeState(e.storeRoot);
    const write = spyOn(boardWrite, "writeBoardRecords");
    try {
      const answers = [
        capture(e.vault, [
          captured("next-step", "One"),
          { kind: "next-step", title: "Two", quote: "two words", privacy: "x" },
        ]),
        capture(
          e.vault,
          [captured("next-step", "Write the notes")],
          agentCapture({ project: "!!!" }),
        ),
        capture(e.vault, []),
      ];
      expect(answers.map((a) => a.refused?.code)).toEqual([
        "unknown-field",
        "invalid-project",
        "malformed",
      ]);
      expect(write).toHaveBeenCalledTimes(0);
    } finally {
      write.mockRestore();
    }
    expect(treeState(e.storeRoot)).toEqual(before);
  });
});

describe("board.capture: off (design D6.8; the case step 9.0 left for 9.1)", () => {
  test("set by name: capture through the function and the action answer capture-off; move still works; on again, capture works", () => {
    env = makeStoreEnv("o2b-capture-off-");
    const e = env;
    const existing = one(capture(e.vault, [captured("next-step", "Pay the invoice")]));
    const set = (value: string) =>
      setBrainSetting(
        {
          forgetDreamOwnerCheck: () => {},
          vault: e.vault,
          configPath: e.configPath,
          authority: "human",
          agent: "cli",
        },
        "board.capture",
        value,
      );
    set("off");
    const before = treeState(join(e.storeRoot, "private"));
    const write = spyOn(boardWrite, "writeBoardRecords");
    try {
      const refusals = bothCaptures(e);
      expect(refusals.map((r) => r?.code)).toEqual(["capture-off", "capture-off"]);
      expect(write).toHaveBeenCalledTimes(0);
    } finally {
      write.mockRestore();
    }
    expect(treeState(join(e.storeRoot, "private"))).toEqual(before);
    ok(e.vault, { action: "move", id: existing.identity!, column: "doing" }, agentContext());
    expect(cardOf(existing.identity).column).toBe("doing");
    set("on");
    expect(one(capture(e.vault, [captured("next-step", "Write the release notes")])).result).toBe(
      "created",
    );
    expect(cards().length).toBe(2);
  });
});
