/**
 * The session start block of the pulse board (design D11; spec
 * `pulse-session` "The session start context carries the group's
 * board", "The session block stays within its budget", "The block marks
 * stale items and waiting replies").
 */
import { describe, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  PULSE_SNAPSHOT_FILE,
  PULSE_STATE_DIR,
  PULSE_STREAM,
} from "../../../src/core/pulse/constants.ts";
import { pulseWrite } from "../../../src/core/pulse/handler.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore } from "../../helpers/test-store.ts";
import { utf16Length, utf8Bytes } from "../../../hooks/lib/host-context-ceiling.ts";
import { boardStore } from "./fixtures/board-store.ts";
import {
  answerRec,
  at,
  closeRec,
  DAY,
  itemRec,
  linesRec,
  ref,
  slotRec,
  type ItemSpec,
} from "./fixtures/records.ts";

/**
 * The session block of `group` for `records` at `now`, through
 * `pulseSessionBlock` on a test store whose working directory is named
 * `group`, with the untrusted fence taken off.
 */
function blockOf(
  records: StoreRecord[],
  group: string | null,
  options: { now?: number; language?: string; measure?: (text: string) => number } = {},
): string {
  const board = boardStore("osb-pulse-session-block-");
  setSystemTime(new Date(options.now ?? at(60)));
  try {
    if (options.language !== undefined) board.setting("pulse.language", options.language);
    board.put(records);
    let workspaceDir: string | null = null;
    if (group !== null) {
      workspaceDir = join(dirname(board.root), group);
      mkdirSync(workspaceDir, { recursive: true });
    }
    const fenced = pulseSessionBlock({
      vault: null,
      workspaceDir,
      ...(options.measure !== undefined ? { measure: options.measure } : {}),
    });
    return fenced === "" ? "" : fenced.split("\n").slice(1, -1).join("\n");
  } finally {
    setSystemTime();
    board.cleanup();
  }
}

/** One claim and `specs.length` items under it, the i-th raised at minute i. */
function items(specs: ReadonlyArray<Partial<ItemSpec>>): { records: StoreRecord[]; ids: string[] } {
  const claim = ref(at(-1));
  const ids = specs.map((_, i) => ref(at(i)));
  return {
    ids,
    records: [
      slotRec({ ref: claim, at: at(-1) }),
      ...specs.map((spec, i) => itemRec({ ref: ids[i]!, claim, n: i + 1, at: at(i), ...spec })),
    ],
  };
}

describe("the block of a group (pulseSessionBlock)", () => {
  test("one open item renders the header, its line and the closing line", () => {
    const { records } = items([{ summary: "Which database?" }]);
    expect(blockOf(records, "alpha")).toBe(
      "Pulse board (en), project alpha: 1 open, 0 answered, 0 stale.\n" +
        "=1 question blocked: Which database?\n" +
        "Read and write with brain_pulse.",
    );
  });

  test("a group with no open or answered item, an unknown group and no group give nothing", () => {
    const { records, ids } = items([{ summary: "closed" }]);
    const closed = [
      ...records,
      closeRec({ item: ids[0]!, ref: ref(at(5)), at: at(5) }),
      linesRec({ now: "working", at: at(6) }),
    ];
    expect(blockOf(closed, "alpha")).toBe("");
    expect(blockOf(records, "beta")).toBe("");
    expect(blockOf(records, null)).toBe("");
  });

  test("25 items of 400 characters stay within 400 in UTF-16 and in UTF-8 and count the rest", () => {
    const summary = "Résumé of the choice ".repeat(20).slice(0, 400);
    const { records } = items(Array.from({ length: 25 }, () => ({ summary })));
    for (const measure of [utf16Length, utf8Bytes]) {
      const block = blockOf(records, "alpha", { measure });
      expect(measure(block)).toBeLessThanOrEqual(400);
      const shown = block.split("\n").filter((line) => line.startsWith("=")).length;
      expect(shown).toBeGreaterThan(0);
      expect(block.endsWith(`+${25 - shown} more`)).toBe(true);
      expect(block.split("\n")[0]).toBe(
        "Pulse board (en), project alpha: 25 open, 0 answered, 0 stale.",
      );
    }
  });

  test("blocked items come first, stale items are marked, answered items are replies waiting", () => {
    const { records, ids } = items([
      { summary: "goes on meanwhile", waiting: "continuing", meanwhile: "writing tests" },
      { summary: "stops until told", waiting: "blocked" },
      { summary: "answered one", waiting: "blocked" },
    ]);
    const answered = [...records, answerRec({ item: ids[2]!, text: "yes", at: at(10) })];
    const block = blockOf(answered, "alpha", { now: at(0) + 4 * DAY });
    const lines = block.split("\n");
    expect(lines[0]).toBe("Pulse board (en), project alpha: 2 open, 1 answered, 3 stale.");
    expect(lines.slice(1, 4)).toEqual([
      "=2 question blocked stale: stops until told",
      "=3 question blocked stale: answered one",
      "=1 question continuing stale: goes on meanwhile",
    ]);
    expect(lines[4]).toBe("Replies waiting: =3. Read and write with brain_pulse.");
  });

  test("the board language is named", () => {
    const { records } = items([{ summary: "x", kind: "notice", waiting: null }]);
    expect(blockOf(records, "alpha", { language: "ru" })).toStartWith(
      "Pulse board (ru), project alpha: 1 open",
    );
    expect(blockOf(records, "alpha")).toContain("\n=1 notice: x\n");
  });
});

describe("pulseSessionBlock on a board stream that cannot be read whole", () => {
  test("the hooks answer from the snapshot on disk, brain_context from the fold made in memory", () => {
    const store = makeTestStore("osb-pulse-session-block-");
    try {
      withDeviceId("dev-a", () => {
        const caller = {
          group: "alpha",
          agent: "agent-1",
          session: null,
          authority: "agent",
        } as const;
        const answer = pulseWrite(
          { caller },
          {
            changes: [
              { action: "raise", kind: "question", summary: "Which database?", waiting: "blocked" },
            ],
          },
        );
        expect(answer.status).toBe("ok");
        const [shard] = listShards(partitionDir(store.root, "shared"), {
          stream: PULSE_STREAM,
        });
        rmSync(shard!.path);
        mkdirSync(shard!.path);
        const workspaceDir = join(dirname(store.root), "alpha");
        mkdirSync(workspaceDir);

        // A hook passes a lock budget: the snapshot on disk still shows the item.
        const hook = pulseSessionBlock({ vault: null, workspaceDir, budgetMs: 250 });
        expect(hook).toContain("=1 question blocked: Which database?");
        // brain_context waits the store lock wait: the fold of what was read holds nothing.
        expect(pulseSessionBlock({ vault: null, workspaceDir })).toBe("");

        // With no snapshot on disk a hook has nothing to answer from.
        const handle = openStore({ root: store.root, device: "dev-a" });
        rmSync(join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE));
        expect(pulseSessionBlock({ vault: null, workspaceDir, budgetMs: 250 })).toBe("");
      });
    } finally {
      store.cleanup();
    }
  });
});
