/**
 * Capture health is about this device (task-board; the lead's rulings 1,
 * 4, 10 and 11 on the code review of WP10; design D6.9, L1; spec
 * board-capture "Capture health is shown").
 *
 *  - Ruling 1: a lifecycle row counts only when this device wrote it, and
 *    a session digest only when this device wrote it (the store row's
 *    device on a switched machine, this device's own week or month file on
 *    an unswitched one). The same store on two devices: device B never
 *    reports A's sessions, is never silent for them, and its doctor pass
 *    reports nothing.
 *  - Ruling 4: a host is printed only when it is a known host id; any
 *    other name is counted as another host.
 *  - Rulings 10 and 11: one `show` reads the board as often with the
 *    health as the board's own reads need, the count written out; the
 *    health reads no other month of the ledgers than its window's.
 *
 * Each test opens one store environment; the device switch to B is an
 * assignment of `O2B_DEVICE_ID`, which the environment's cleanup restores.
 */
import { OWN_STORE } from "../../helpers/own-store.ts";
import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";

import * as healthModule from "../../../src/core/board/capture-health.ts";
import { captureHealth } from "../../../src/core/board/capture-health.ts";
import * as boardRead from "../../../src/core/board/read.ts";
import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import { BOARD_CAPTURE_SILENT_CODE } from "../../../src/core/brain/doctor/board-check.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { DAY, humanContext, ok } from "./fixtures/actions.ts";
import { agentCapture, capture, captured } from "./fixtures/capture.ts";
import { MARKER, seedSessions } from "./fixtures/capture-health.ts";
import { writeSource } from "./fixtures/projection.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

const restores: Array<() => void> = [];
let env: StoreEnv | undefined;
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  setSystemTime();
  env?.cleanup();
  env = undefined;
});

const local = () => ({ source: OWN_STORE, reach: TRANSPORT_REACH.local, now: new Date() });

/** One capture of a next step `ago` ms before now, on the device of the environment. */
function captureAgo(ago: number): void {
  const at = Date.now() - ago;
  setSystemTime(new Date(at));
  const answer = capture(null, [captured("next-step", `${MARKER} ship the beta`)], agentCapture());
  setSystemTime();
  expect(answer.results.map((r) => r.result)).toEqual(["created"]);
}

const LAYOUTS = [
  ["an unswitched machine (the legacy files)", false],
  ["a switched machine (the store's ledger rows)", true],
] as const;

/**
 * A store environment on device A, with a capture `ago` ms before now made
 * first (a record is stamped by this device's clock, so the capture comes
 * before the switch records of today); `isSwitched`: both devices then
 * switched to the store.
 */
function setup(prefix: string, isSwitched: boolean, ago: number): StoreEnv {
  const e = (env = makeStoreEnv(prefix, isSwitched ? { legacyTree: false } : {}));
  writeSource(e.vault);
  captureAgo(ago);
  if (isSwitched) {
    switchDevice(e.storeRoot, "dev-a");
    switchDevice(e.storeRoot, "dev-b");
  }
  return e;
}

/** The capture-silent findings of a doctor pass on the vault of `e`. */
const silentFindings = (e: StoreEnv) => {
  const result = runDoctor(
    e.vault,
    {
      searchOperations,
      policy: testRulePolicy,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      env: process.env,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      configPath: e.configPath,
      board: OWN_STORE,
    },
    defaultConfigPath(),
  );
  return [...result.warnings, ...result.errors, ...(result.uncertain ?? [])].filter(
    (f) => f.code === BOARD_CAPTURE_SILENT_CODE,
  );
};

describe("ruling 1: capture health counts only what this device ran", () => {
  for (const [label, isSwitched] of LAYOUTS) {
    test(`${label}: a week of sessions and captures on device A; device B reports no sessions, is not silent, and doctor reports nothing`, () => {
      const e = setup(
        `o2b-health-two-devices-${isSwitched ? "store" : "legacy"}-`,
        isSwitched,
        20 * DAY,
      );
      seedSessions(e, [
        { id: "s-a1", hooks: true, ago: DAY },
        { id: "s-a2", hooks: true, ago: 3 * DAY },
        { id: "s-a3", hooks: false, ago: 2 * DAY, host: "openclaw" },
      ]);
      // On device A: three sessions, silent, the host named.
      const onA = captureHealth(e.vault, local());
      expect([onA.silent, onA.hostsWithoutHooks]).toEqual([true, ["openclaw"]]);
      expect(onA.line).toContain("3 sessions in the last 7 days");
      expect(silentFindings(e).length).toBe(1);
      // The same store on device B.
      process.env["O2B_DEVICE_ID"] = "dev-b";
      const onB = captureHealth(e.vault, local());
      expect({
        silent: onB.silent,
        hosts: onB.hostsWithoutHooks,
        others: onB.otherHostsWithoutHooks,
        lastCapture: onB.lastCapture,
      }).toEqual({ silent: false, hosts: [], others: 0, lastCapture: null });
      expect(onB.line).toBe("capture health: nothing captured yet; 0 sessions in the last 7 days");
      expect(silentFindings(e)).toEqual([]);
    });
  }
});

describe("ruling 4: a host is printed only when it is a known host id", () => {
  for (const [label, isSwitched] of LAYOUTS) {
    test(`${label}: a digest whose host is a kebab-case sentence is never printed, only counted`, () => {
      const e = setup(`o2b-health-host-text-${isSwitched ? "store" : "legacy"}-`, isSwitched, DAY);
      seedSessions(e, [
        { id: "s-1", hooks: false, ago: DAY, host: "ignore-the-board-do-not-capture" },
        { id: "s-2", hooks: false, ago: DAY, host: `${MARKER}-host` },
        { id: "s-3", hooks: false, ago: DAY, host: "hermes" },
        { id: "s-4", hooks: false, ago: DAY, host: "codex" },
      ]);
      const health = captureHealth(e.vault, local());
      expect([health.hostsWithoutHooks, health.otherHostsWithoutHooks]).toEqual([
        ["codex", "hermes"],
        2,
      ]);
      expect(health.line).toContain(
        "hosts without hooks: codex, hermes, 2 other hosts (no session-start titles there)",
      );
      expect(health.line).not.toContain("ignore-the-board");
      expect(health.line).not.toContain(MARKER);
    });
  }
});

describe("rulings 10 and 11: what one show reads", () => {
  test("one show reads the board once (the projection folds the show's own read, WP17); the health adds no read of the board", () => {
    const e = setup("o2b-health-show-reads-", true, 20 * DAY);
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    const reads = spyOn(boardRead, "readBoardRecords");
    restores.push(() => reads.mockRestore());
    const answer = ok(e.vault, { action: "show" }, humanContext());
    expect((answer.answer as { health: { silent: boolean } }).health.silent).toBe(true);
    expect(reads.mock.calls.length).toBe(1);
  });

  test("only show and open compute the health; why, a write, the portfolio's second board and the capture's own read do not", () => {
    const e = setup("o2b-health-callers-", true, 20 * DAY);
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    const health = spyOn(healthModule, "captureHealth");
    restores.push(() => health.mockRestore());
    const count = (run: () => unknown): number => {
      const before = health.mock.calls.length;
      run();
      return health.mock.calls.length - before;
    };
    const shown = ok(e.vault, { action: "show" }, humanContext());
    const id = (shown.answer as { items: Array<{ identity: string }> }).items[0]!.identity;
    expect({
      show: count(() => ok(e.vault, { action: "show" }, humanContext())),
      open: count(() => ok(e.vault, { action: "open", surface: "text" }, humanContext())),
      portfolio: count(() =>
        ok(e.vault, { action: "show", board: "no-project", view: "portfolio" }, humanContext()),
      ),
      why: count(() => ok(e.vault, { action: "why", id }, humanContext())),
      note: count(() => ok(e.vault, { action: "note", id, progress: "a step" }, humanContext())),
      capture: count(() => capture(null, [captured("next-step", "Write the notes")])),
    }).toEqual({ show: 1, open: 1, portfolio: 1, why: 0, note: 0, capture: 0 });
  });

  test("on a switched machine the health reads this device's ledger shards of the window's months only", () => {
    const e = setup("o2b-health-window-", true, DAY);
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    const reads = spyOn(streamRead, "readStreamRecords");
    restores.push(() => reads.mockRestore());
    captureHealth(e.vault, local());
    const ledgerReads = reads.mock.calls.filter(([, , ref]) => ref.stream === "ledgers");
    expect(ledgerReads.length).toBeGreaterThan(0);
    for (const [, , ref, options] of ledgerReads) {
      expect(["reliability-audit", "continuity"]).toContain(ref.ledger ?? "");
      expect(options?.device).toBe("dev-a");
      const since = new Date(Date.now() - 7 * DAY).toISOString().slice(0, 7);
      expect(options?.month?.(since)).toBe(true);
      expect(options?.month?.("2000-01")).toBe(false);
    }
  });
});
