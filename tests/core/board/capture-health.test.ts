/**
 * Capture health (task-board WP10 10.4; design D6.9, L1 to L5; spec
 * board-capture "Capture health is shown").
 *
 * Computed on read from this device's board (`readBoardFold`, this
 * device's shards only), the session lifecycle audit rows and the session
 * summary digests: sessions seen in the last seven days and no capture in
 * fourteen, with capture on, is silence; the hosts seen whose sessions no
 * hook recorded are named. A read that is not whole names no date and
 * reports no silence. Below local reach and without the private partition
 * it answers nothing and reads nothing. The line holds dates, counts and
 * host names only. The doctor side is `tests/core/brain/doctor/board-check.test.ts`.
 */
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { chmodSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { captureHealth } from "../../../src/core/board/capture-health.ts";
import { BOARD_STREAM } from "../../../src/core/board/constants.ts";
import * as boardRead from "../../../src/core/board/read.ts";
import { setBrainSetting } from "../../../src/core/brain/policy/settings-write.ts";
import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { newCardId } from "../../../src/core/board/records.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { BOARD_CONTRACT_SEGMENT } from "../../../src/mcp/instruction-segments.ts";
import { buildReminder, KNOWN_RUNTIME_TARGETS } from "../../../src/openclaw/identity-reminder.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { DAY, humanContext, ok } from "./fixtures/actions.ts";
import { agentCapture, capture, captured } from "./fixtures/capture.ts";
import { seedSessions, MARKER } from "./fixtures/capture-health.ts";
import { treeState, writeSource } from "./fixtures/projection.ts";

const REPO = join(import.meta.dir, "..", "..", "..");

let env: StoreEnv | undefined;
let locked: string[] = [];
afterEach(() => {
  setSystemTime();
  for (const path of locked) chmodSync(path, 0o644);
  locked = [];
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}): StoreEnv {
  env = makeStoreEnv(prefix, options);
  writeSource(env.vault);
  return env;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const local = (now = new Date()) => ({ source: OWN_STORE, reach: TRANSPORT_REACH.local, now });

/** One capture of a next step titled with the marker, `ago` ms before now. */
function captureAgo(ago: number, title = `${MARKER} ship the beta`): number {
  const at = Date.now() - ago;
  setSystemTime(new Date(at));
  const answer = capture(null, [captured("next-step", title)], agentCapture({ now: new Date(at) }));
  setSystemTime();
  expect(answer.results.map((r) => r.result)).toEqual(["created"]);
  return at;
}

describe("capture health (WP10 10.4)", () => {
  test("sessions in the last seven days and no capture for fourteen days: silent, and the line names the last capture date", () => {
    const e = setup("o2b-health-silent-");
    const last = captureAgo(20 * DAY);
    seedSessions(e, [
      { id: "s-1", hooks: true, ago: 2 * DAY },
      { id: "s-2", hooks: true, ago: 1 * DAY, host: "claude" },
    ]);
    const health = captureHealth(e.vault, local());
    expect(health.lastCapture).toBe(day(last));
    expect(health.silent).toBe(true);
    expect(health.line).toContain(`nothing captured since ${day(last)}`);
    expect(health.line).toContain("2 sessions in the last 7 days");
    expect(health.line).not.toContain(MARKER);
  });

  test("a capture within fourteen days: not silent, and the line names it", () => {
    const e = setup("o2b-health-fresh-");
    const last = captureAgo(3 * DAY);
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    const health = captureHealth(e.vault, local());
    expect([health.lastCapture, health.silent]).toEqual([day(last), false]);
    expect(health.line).toContain(`last capture ${day(last)}`);
  });

  test("an empty board with nothing ever captured says nothing has been captured yet, never that nothing is to do", () => {
    const e = setup("o2b-health-empty-");
    const quiet = captureHealth(e.vault, local());
    expect(quiet.lastCapture).toBeNull();
    expect(quiet.line).toContain("nothing captured yet");
    expect(quiet.line).not.toContain("nothing to do");
    expect(quiet.silent).toBe(false);
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    const seen = captureHealth(e.vault, local());
    expect([seen.silent, seen.line?.includes("nothing captured yet")]).toEqual([true, true]);
  });

  test("hosts seen that load no hooks are named (OpenClaw and Hermes among them); a host a hook recorded is not", () => {
    const e = setup("o2b-health-hosts-");
    captureAgo(DAY);
    seedSessions(e, [
      { id: "s-claw", hooks: false, ago: DAY, host: "openclaw" },
      { id: "s-hermes", hooks: false, ago: 2 * DAY, host: "hermes" },
      { id: "s-claude", hooks: true, ago: DAY, host: "claude" },
      // Older than seven days: not seen lately.
      { id: "s-old", hooks: false, ago: 9 * DAY, host: "aider" },
      // A host name that is no plain name is never printed.
      { id: "s-odd", hooks: false, ago: DAY, host: `${MARKER} host` },
    ]);
    const health = captureHealth(e.vault, local());
    expect(health.hostsWithoutHooks).toEqual(["hermes", "openclaw"]);
    expect(health.line).toContain("hosts without hooks: hermes, openclaw");
    expect(health.line).not.toContain(MARKER);
  });

  test("the hosts whose sessions make no cards from observed work are named: all but Claude Code with its hooks", () => {
    const e = setup("o2b-health-observed-hosts-");
    captureAgo(DAY);
    seedSessions(e, [
      { id: "s-claude", hooks: true, ago: DAY, host: "claude" },
      { id: "s-code", hooks: true, ago: DAY, host: "claude-code" },
      { id: "s-codex", hooks: true, ago: DAY, host: "codex" },
      { id: "s-hermes", hooks: false, ago: DAY, host: "hermes" },
      { id: "s-odd", hooks: true, ago: DAY, host: `${MARKER} host` },
    ]);
    const health = captureHealth(e.vault, local());
    expect(health.hostsWithoutObserved).toEqual(["codex", "hermes"]);
    expect(health.line).toContain("no cards from observed work on codex, hermes");
    expect(health.line).not.toContain(MARKER);
    seedSessions(e, [{ id: "s-bare", hooks: false, ago: DAY, host: "claude" }]);
    expect(captureHealth(e.vault, local()).hostsWithoutObserved).toEqual([
      "claude",
      "codex",
      "hermes",
    ]);
  });

  test("captureHealth called alone reads the board once, through readBoardFold with this device's shards only: another device's capture does not count (the reads of one show: capture-health-device.test.ts)", () => {
    const e = setup("o2b-health-device-");
    const last = captureAgo(20 * DAY);
    // A newer capture in another device's board shard of the same store.
    const other = openStore({ root: e.storeRoot, device: "dev-b" });
    const shards = join(e.storeRoot, "private", BOARD_STREAM, "dev-a");
    const shard = readdirSync(shards).find((name) => name.endsWith(".jsonl"))!;
    const mine = readFileSync(join(shards, shard), "utf8");
    const create = JSON.parse(mine.trim().split("\n")[0]!) as { body: Record<string, unknown> };
    appendRecord(other, {
      partition: "private",
      stream: BOARD_STREAM,
      kind: "card-create",
      agent: "agent-b",
      body: { ...create.body, card: newCardId(Date.now()) },
    });
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    const fold = spyOn(boardRead, "readBoardFold");
    let health: ReturnType<typeof captureHealth>;
    try {
      health = captureHealth(e.vault, local());
      expect(fold).toHaveBeenCalledTimes(1);
    } finally {
      fold.mockRestore();
    }
    expect([health.lastCapture, health.silent]).toEqual([day(last), true]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a board shard made unreadable: the line says the read is partial and names no date; not silent (POSIX only)",
    () => {
      const e = setup("o2b-health-partial-");
      const last = captureAgo(20 * DAY);
      seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
      const dir = join(e.storeRoot, "private", BOARD_STREAM, "dev-a");
      for (const name of readdirSync(dir)) {
        chmodSync(join(dir, name), 0o000);
        locked.push(join(dir, name));
      }
      const health = captureHealth(e.vault, local());
      expect([health.lastCapture, health.silent]).toEqual([null, false]);
      expect(health.line).toContain("not read whole");
      expect(health.line).not.toContain(day(last));
    },
  );

  test("capture off: the line says so, and it is never silent", () => {
    const e = setup("o2b-health-off-");
    captureAgo(20 * DAY);
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    setBrainSetting(
      {
        forgetDreamOwnerCheck: () => {},
        vault: e.vault,
        configPath: e.configPath,
        authority: "human",
        agent: "cli",
      },
      "board.capture",
      "off",
    );
    const health = captureHealth(e.vault, local());
    expect(health.silent).toBe(false);
    expect(health.line).toContain("capture is off");
  });

  test("the line is the second line of the text render, after the capture defaults line, and a field of the JSON answer", () => {
    const e = setup("o2b-health-render-");
    const last = captureAgo(20 * DAY);
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    // One show reads the board once (the projection folds the show's own read, WP17); the health adds none.
    const reads = spyOn(boardRead, "readBoardRecords");
    let answer: ReturnType<typeof ok>;
    try {
      answer = ok(e.vault, { action: "show" }, humanContext());
      expect(reads.mock.calls.length).toBe(1);
    } finally {
      reads.mockRestore();
    }
    const lines = answer.text.split("\n");
    expect(lines[0]).toContain("kept private on this machine");
    expect(lines[1]).toStartWith("capture health: ");
    expect(lines[1]).toContain(`nothing captured since ${day(last)}`);
    const health = (answer.answer as { health: { line: string; lastCapture: string } }).health;
    expect([health.line, health.lastCapture]).toEqual([lines[1]!, day(last)]);
  });

  test("below local reach and inside a remote caller's scope: nothing answered and nothing read", () => {
    const e = setup("o2b-health-reach-");
    captureAgo(20 * DAY);
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    const before = treeState(e.storeRoot);
    const watched = [
      spyOn(boardRead, "readBoardFold"),
      spyOn(boardRead, "lookAtConfiguredBoardStore"),
      // The ledgers' reader: the lifecycle rows and the digests of this device.
      spyOn(streamRead, "readStreamRecords"),
    ];
    const files = (["readFileSync", "readdirSync", "openSync"] as const).map((name) =>
      spyOn(fs, name),
    );
    let answers: ReadonlyArray<ReturnType<typeof captureHealth>>;
    let calls: number[];
    try {
      answers = [
        captureHealth(e.vault, {
          source: OWN_STORE,
          reach: TRANSPORT_REACH.remote,
          now: new Date(),
        }),
        withPrivateWithheld(true, () => captureHealth(e.vault, local())),
      ];
      calls = [...watched, ...files].map((spy) => spy.mock.calls.length);
    } finally {
      for (const spy of [...watched, ...files]) spy.mockRestore();
    }
    expect(calls).toEqual([0, 0, 0, 0, 0, 0]);
    for (const answer of answers) {
      expect(answer).toEqual({
        lastCapture: null,
        silent: false,
        hostsWithoutHooks: [],
        otherHostsWithoutHooks: 0,
        hostsWithoutObserved: [],
        line: null,
      });
    }
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("without the private partition: the held check alone, nothing else read, nothing answered", () => {
    const e = setup("o2b-health-shared-", { partitions: ["shared"] });
    const fold = spyOn(boardRead, "readBoardFold");
    const summaries = spyOn(streamRead, "readStreamRecords");
    let calls: number[];
    let line: string | null;
    try {
      line = captureHealth(e.vault, local()).line;
      calls = [fold.mock.calls.length, summaries.mock.calls.length];
    } finally {
      fold.mockRestore();
      summaries.mockRestore();
    }
    expect([line, calls]).toEqual([null, [0, 0]]);
  });
});

describe("no board content in the contract or the health (lead's brief of WP10, point 2)", () => {
  test("a board whose cards carry a marker: the health line, the segment, the Hermes block, the reminder lines and the skill section hold none of it", () => {
    const e = setup("o2b-health-no-content-");
    captureAgo(20 * DAY);
    captureAgo(19 * DAY, `${MARKER} second card`);
    seedSessions(e, [{ id: `${MARKER}-session`, hooks: false, ago: DAY, host: "hermes" }]);
    const texts = [
      captureHealth(e.vault, local()).line ?? "",
      BOARD_CONTRACT_SEGMENT,
      readFileSync(join(REPO, "plugins", "hermes", "_board_contract.py"), "utf8"),
      ...[undefined, ...KNOWN_RUNTIME_TARGETS].map((t) => buildReminder("test-agent", t)),
      readFileSync(join(REPO, "skills", "brain-memory", "SKILL.md"), "utf8"),
    ];
    expect(texts.filter((text) => text.includes(MARKER))).toEqual([]);
    // The line holds dates, counts and host names only.
    expect(texts[0]).toMatch(/^capture health: [a-z0-9 ,;:()-]+$/);
  });
});
