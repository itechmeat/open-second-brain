import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * `board.capture: off` stops the dream's own capture (change task-board,
 * lead ruling on the report of WP14's second part, part A point 5; design
 * D6.8; spec board-capture "Capture can be switched off"): with the
 * setting off the board's step produces no `board-candidates` item and the
 * summary's board line says so in fixed words, while the deterministic
 * parts (expiry, the quiet question, the relayed-quote check) still run.
 */
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readBoardFold } from "../../../src/core/board/read.ts";
import { readDreamWork } from "../../../src/core/dream/queue/queue.ts";
import { dream } from "../../helpers/dream.ts";
import { writeVaultPointer } from "../../../src/core/brain/portability/pointer.ts";
import { setBrainSetting } from "../../../src/core/brain/policy/settings-write.ts";
import {
  claudeSession,
  dreamEnv,
  liveRequest,
  onDay,
  ownDream,
  proposals,
  readsOf,
  type DreamEnv,
} from "./fixtures/dream.ts";
import { card, writeSource } from "./fixtures/projection.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

let env: DreamEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.e.cleanup();
  env = undefined;
});

/** The fixed board line of a pass while `board.capture` is off. */
const CAPTURE_OFF_LINE =
  "board: capture is off (board.capture: off), so no session log of this machine was " +
  "offered for this machine's board";

const candidates = (d: DreamEnv): number =>
  [...readDreamWork(d.store()).items.values()].filter(
    (item) => item.body.operation === "board-candidates",
  ).length;

function capture(d: DreamEnv, value: "on" | "off"): void {
  setBrainSetting(
    {
      forgetDreamOwnerCheck: () => {},
      vault: d.e.vault,
      configPath: d.e.configPath,
      authority: "human",
      agent: "cli",
    },
    "board.capture",
    value,
  );
}

const stateOf = (d: DreamEnv, identity: string): string | null => {
  const read = readBoardFold(d.e.vault, { ...BOARD_FOLD, store: d.store() });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()].find((c) => c.identity === identity)?.state ?? null;
};

const cardIdOf = (d: DreamEnv, identity: string): string => {
  const read = readBoardFold(d.e.vault, { ...BOARD_FOLD, store: d.store() });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()].find((c) => c.identity === identity)!.id;
};

describe("board.capture: off stops the dream's own capture (part A point 5)", () => {
  test("a pass with capture off produces no board-candidates item and says so in fixed words; expiry, the quiet question and the relayed-quote check still run; with capture on again the next pass offers the log", async () => {
    const d = (env = dreamEnv("o2b-dream-capture-off-", { switched: true }));
    writeSource(d.e.vault);
    ownDream(d.e);
    const linked = join(d.e.parent, "linked");
    mkdirSync(linked, { recursive: true });
    writeVaultPointer(linked, d.e.vault);
    // A live capture whose relayed quote is in no turn of its log, made while capture is on.
    const relayed = liveRequest(d.e.vault, "Rename the button", "rename the button please", "s-1");
    const path = claudeSession(d.home, "s-1", [
      { role: "user", text: "Please fix the login page and remind me to water the plants." },
    ]);
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    writeFileSync(
      path,
      lines.map((l) => JSON.stringify({ ...JSON.parse(l), cwd: linked })).join("\n") + "\n",
    );
    const quiet = card(d.e.vault, "Quiet card");
    const old = card(d.e.vault, "Old candidate", { column: "inbox", origin: "candidate" });
    capture(d, "off");

    const summary = dream(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      now: onDay(31),
      boardReads: await readsOf(d),
      configPath: defaultConfigPath(),
    });
    expect(summary.board).toEqual({
      summary: CAPTURE_OFF_LINE,
      offeredLogs: 0,
      withheldLogs: 0,
      logsRead: true,
      warnings: [],
    });
    expect(candidates(d)).toBe(0);
    expect(stateOf(d, old)).toBe("expired");
    const of = (identity: string): string[] =>
      proposals(d.e)
        .filter(([cardId]) => cardId === cardIdOf(d, identity))
        .map(([, kind]) => kind)
        .toSorted();
    // Both cards were quiet for 31 days; the relayed one's quote is in no turn of its log.
    expect(of(quiet)).toEqual(["quiet"]);
    expect(of(relayed)).toEqual(["quiet", "quote-missing"]);
    expect(stateOf(d, quiet)).toBe("todo");
    expect(stateOf(d, relayed)).toBe("todo");

    capture(d, "on");
    const next = dream(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      now: onDay(32),
      boardReads: await readsOf(d),
      configPath: defaultConfigPath(),
    });
    expect(next.board?.summary).not.toBe(CAPTURE_OFF_LINE);
    expect(next.board?.offeredLogs).toBe(1);
    expect(candidates(d)).toBe(1);
  });
});
