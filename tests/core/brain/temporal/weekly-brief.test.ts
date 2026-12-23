/**
 * Task 7: `buildWeeklySynthesis(index, vault, weekEnd, cfg)`.
 *
 * Computes a 7-day window ending at the ISO date supplied, counts
 * events by kind, derives status transitions, retired-in-window list,
 * contradictions (`signal-suppressed` + `apply-evidence` where
 * `result === "violated"`), and the vault delta.
 */

import { afterEach, describe, expect, setSystemTime, test, beforeEach } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../../helpers/own-store.ts";
import { openInstall } from "../../../../src/core/install/index.ts";
import { buildTimelineIndex } from "../../../../src/core/brain/temporal/build-index.ts";
import { buildWeeklySynthesis } from "../../../../src/core/brain/temporal/weekly-brief.ts";
import { BRAIN_TEMPORAL_DEFAULTS } from "../../../../src/core/brain/policy/config-exports.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";
import { cmdBrainWeekly } from "../../../../src/cli/brain/verbs/temporal-weekly.ts";
import { completeItem } from "../../../../src/core/board/route-completion.ts";
import { TRANSPORT_REACH } from "../../../../src/core/graph/transport-reach.ts";
import { readLaneText } from "../../../../src/core/store/lane-pages.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { ok } from "../../board/fixtures/actions.ts";
import { card, pledge, treeState, writeSource } from "../../board/fixtures/projection.ts";
import { BOARD_MARKER, briefThrough, verbOutput } from "../fixtures/board-briefs.ts";
import { BOARD_TOPICS } from "../../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const mkTemp = tempDirs();

function makeVault(): string {
  const dir = mkTemp("o2b-temporal-weekly-");
  mkdirSync(join(dir, "Brain", "log"), { recursive: true });
  return dir;
}

interface FixtureEvent {
  readonly timestamp: string;
  readonly kind: string;
  readonly body: Record<string, string | ReadonlyArray<string>>;
}

function writeJsonl(vault: string, date: string, events: ReadonlyArray<FixtureEvent>): void {
  const lines = events
    .map((e) => JSON.stringify({ ts: e.timestamp, kind: e.kind, payload: e.body }))
    .join("\n");
  writeFileSync(join(vault, "Brain", "log", `${date}.jsonl`), lines + "\n");
}

let VAULT: string;
beforeEach(() => {
  VAULT = makeVault();
});

describe("buildWeeklySynthesis", () => {
  test("empty window - frozen empty-counts envelope", () => {
    const idx = buildTimelineIndex(VAULT, {});
    const brief = buildWeeklySynthesis(idx, VAULT, "2026-05-25", BRAIN_TEMPORAL_DEFAULTS);
    expect(brief.windowEnd).toBe("2026-05-25T00:00:00Z");
    expect(brief.retired.length).toBe(0);
    expect(brief.contradictions.length).toBe(0);
    expect(Object.isFrozen(brief)).toBe(true);
  });

  test("window covers exactly 7 days back from weekEnd", () => {
    const idx = buildTimelineIndex(VAULT, {});
    const brief = buildWeeklySynthesis(idx, VAULT, "2026-05-25", BRAIN_TEMPORAL_DEFAULTS);
    expect(brief.windowEnd).toBe("2026-05-25T00:00:00Z");
    expect(brief.windowStart).toBe("2026-05-18T00:00:00Z");
  });

  test("contradictions list combines signal-suppressed + apply-evidence violated", () => {
    writeJsonl(VAULT, "2026-05-20", [
      {
        timestamp: "2026-05-20T08:00:00Z",
        kind: "signal-suppressed",
        body: {
          signal: "[[sig-2026-05-20-foo]]",
          retired: "[[ret-foo]]",
          topic: "foo",
          reason: "rejected",
        },
      },
      {
        timestamp: "2026-05-20T10:00:00Z",
        kind: "apply-evidence",
        body: {
          preference: "[[pref-foo|First]]",
          artifact: "[[src/cli/main.ts]]",
          agent: "claude",
          result: "violated",
        },
      },
      {
        timestamp: "2026-05-20T12:00:00Z",
        kind: "apply-evidence",
        body: {
          preference: "[[pref-foo|First]]",
          artifact: "[[src/cli/other.ts]]",
          agent: "claude",
          result: "applied",
        },
      },
    ]);
    const idx = buildTimelineIndex(VAULT, {});
    const brief = buildWeeklySynthesis(idx, VAULT, "2026-05-25", BRAIN_TEMPORAL_DEFAULTS);
    expect(brief.contradictions.length).toBe(2);
    // signal-suppressed contributes one; apply-evidence violated one.
    const kinds = brief.contradictions.map((c) => c.kind).toSorted();
    expect(kinds).toEqual(["evidence-violated", "signal-suppressed"]);
  });

  test("retired list collects retire transitions in window", () => {
    writeJsonl(VAULT, "2026-05-22", [
      {
        timestamp: "2026-05-22T08:00:00Z",
        kind: "dream",
        body: {
          run_id: "r1",
          retired: ["[[ret-foo|First]] (stale)"],
        },
      },
    ]);
    const idx = buildTimelineIndex(VAULT, {});
    const brief = buildWeeklySynthesis(idx, VAULT, "2026-05-25", BRAIN_TEMPORAL_DEFAULTS);
    expect(brief.retired.length).toBe(1);
    expect(brief.retired[0]!.prefId).toBe("ret-foo");
  });

  test("vaultDelta counters reflect 7-day window", () => {
    writeJsonl(VAULT, "2026-05-19", [
      {
        timestamp: "2026-05-19T08:00:00Z",
        kind: "feedback",
        body: {
          signal: "[[sig-2026-05-19-foo]]",
          topic: "foo",
          sign: "positive",
          agent: "claude",
        },
      },
    ]);
    writeJsonl(VAULT, "2026-05-22", [
      {
        timestamp: "2026-05-22T08:00:00Z",
        kind: "apply-evidence",
        body: {
          preference: "[[pref-foo|F]]",
          artifact: "[[a.ts]]",
          agent: "claude",
          result: "applied",
        },
      },
    ]);
    const idx = buildTimelineIndex(VAULT, {});
    const brief = buildWeeklySynthesis(idx, VAULT, "2026-05-25", BRAIN_TEMPORAL_DEFAULTS);
    expect(brief.vaultDelta.newFeedback).toBe(1);
    expect(brief.vaultDelta.evidenceApplied).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// The weekly `board` field (task-board WP11 11.2; design D10.2, L4.1)
// ---------------------------------------------------------------------------

describe("the weekly board field (task-board 11.2)", () => {
  const WEEK_END = "2026-11-20";
  const BEFORE = new Date("2026-11-10T12:00:00Z");
  const INSIDE = new Date("2026-11-16T12:00:00Z");
  const AFTER = new Date("2026-11-20T12:00:00Z");
  const SNAPSHOTS = "OPEN_SECOND_BRAIN_REPORT_SNAPSHOTS";
  const savedSnapshots = process.env[SNAPSHOTS];
  let env: StoreEnv | undefined;
  afterEach(() => {
    setSystemTime();
    if (savedSnapshots === undefined) delete process.env[SNAPSHOTS];
    else process.env[SNAPSHOTS] = savedSnapshots;
    env?.cleanup();
    env = undefined;
  });
  const setup = (prefix: string): StoreEnv => {
    setSystemTime(BEFORE);
    const e = (env = makeStoreEnv(prefix));
    writeSource(e.vault);
    return e;
  };
  const weeklyCli = async (e: StoreEnv, weekEnd = WEEK_END) =>
    JSON.parse(
      (await verbOutput(cmdBrainWeekly, ["--vault", e.vault, "--week-end", weekEnd, "--json"])).out,
    ) as Record<string, unknown>;
  /** Cards and a pledge moved before, inside and after the week ending `WEEK_END`. */
  function movedWeek(e: StoreEnv): void {
    const old = card(e.vault, `Old card ${BOARD_MARKER}`);
    setSystemTime(INSIDE);
    const opened = card(e.vault, `Opened card ${BOARD_MARKER}`);
    card(e.vault, `Candidate ${BOARD_MARKER}`, { column: "inbox", origin: "candidate" });
    ok(e.vault, { action: "move", id: opened, column: "doing" });
    ok(e.vault, { action: "close", id: old, reason: "done" });
    const slug = pledge(e.vault, "Send the signed form", "2026-11-18");
    expect(
      completeItem(e.vault, `pledge:${slug}`, {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
      }),
    ).toBe("done");
    setSystemTime(AFTER);
    card(e.vault, `Late card ${BOARD_MARKER}`);
  }
  const MOVED = {
    opened: { todo: 1, inbox: 1 },
    moved: { doing: 1 },
    closed: { card: 1, pledge: 1 },
    partial: null,
  };

  test("opened, moved and closed by column, a pledge completed through the board counted, nothing outside the window; local CLI and tool alike", async () => {
    const e = setup("o2b-weekly-board-");
    movedWeek(e);
    expect((await weeklyCli(e))["board"]).toEqual(MOVED);
    const tool = await briefThrough(e, TRANSPORT_REACH.local, {
      view: "weekly",
      week_end: WEEK_END,
    });
    expect(tool["board"]).toEqual(MOVED);
  });

  test("the snapshot holds no board field and its bytes are the same with and without cards; the delta compares none; buildWeeklySynthesis answers none", async () => {
    const e = setup("o2b-weekly-board-snapshot-");
    process.env[SNAPSHOTS] = "true";
    // Taken first, at the earliest time: this device's clock never goes back.
    const snapshotPath = join(e.vault, "Brain", "reports", "weekly", `${WEEK_END}.json`);
    // The CLI and the tool write their own shapes under one date: each is compared with its own.
    const callers = [
      () => weeklyCli(e),
      () => briefThrough(e, TRANSPORT_REACH.local, { view: "weekly", week_end: WEEK_END }),
    ];
    const without: string[] = [];
    for (const call of callers) {
      // oxlint-disable-next-line no-await-in-loop -- each call overwrites the one snapshot of the date
      await call();
      without.push(readLaneText(e.vault, snapshotPath) ?? "");
    }
    movedWeek(e);
    for (const [i, call] of callers.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- each call overwrites the one snapshot of the date
      const answer = await call();
      expect(answer["board"]).toEqual(MOVED);
      expect(readLaneText(e.vault, snapshotPath)).toBe(without[i]!);
    }
    for (const marker of ['"board"', BOARD_MARKER, "Opened card"]) {
      expect(without.some((text) => text === "" || text.includes(marker))).toBe(false);
    }
    // The shared partition holds the snapshot's record and nothing of the board.
    const sharedFiles = treeState(join(e.storeRoot, "shared")).map((f) => f.split(":")[0]!);
    for (const rel of sharedFiles) {
      expect(readFileSync(join(e.storeRoot, "shared", rel), "utf8")).not.toContain(BOARD_MARKER);
    }
    const later = await weeklyCli(e, "2026-11-27");
    expect(JSON.stringify(later["delta"])).not.toContain("board");
    const synth = buildWeeklySynthesis(
      buildTimelineIndex(e.vault, {}),
      e.vault,
      WEEK_END,
      BRAIN_TEMPORAL_DEFAULTS,
    );
    expect(Object.keys(synth)).not.toContain("board");
  });
});
