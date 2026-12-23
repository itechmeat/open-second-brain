/**
 * What a refused or stopped pass leaves behind (change
 * `dream-release-coverage`): a migration that holds this machine refuses a
 * pass with no vault as well, a pass that met it only under the pass lock,
 * and every change of the work queue. A refused pass spends no claim, hands
 * no role over, starts no worker and records no failed day.
 */
import { testPlace } from "../../../helpers/dream-place.ts";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { frozenMarkerPath } from "../../../../src/core/brain/freeze-marker.ts";
import {
  assertDreamOwner,
  maintainDreamOwner,
  underDreamPassLock,
} from "../../../../src/core/dream/owner/gate.ts";
import {
  claimSeen,
  readDreamOwner,
  releaseDreamOwner,
  takeDreamOwner,
} from "../../../../src/core/dream/owner/owner.ts";
import { dreamOwnerStatus } from "../../../../src/core/dream/owner/status.ts";
import {
  approveWork,
  cancelWork,
  dreamQueueOn,
  produceWork,
  rejectWork,
  retryWork,
  takeWork,
} from "../../../../src/core/dream/queue/queue.ts";
import { writeReplayRecord } from "../../../../src/core/dream/replay/pass.ts";
import {
  assertNoMigrationInProgress,
  FORCE_RELEASE_GATE_COMMAND,
  holdMigrationGate,
  migrationGatePath,
  releaseMigrationGate,
  ROLLBACK_GATE_NEXT_COMMAND,
} from "../../../../src/core/migration-gate.ts";
import { clockFilePath } from "../../../../src/core/store/clock-store.ts";
import * as o2bCommand from "../../../../src/core/maintenance/o2b-command.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { dreamDayCheck } from "../../../helpers/dream-assembly.ts";
import { CHMOD_CANNOT_DENY } from "../../../helpers/platform.ts";
import { runCli } from "../../../helpers/run-cli.ts";
import { treeEntries } from "../../../helpers/vault-digest.ts";
import { makeTriggerFixture, type TriggerFixture } from "../dream-trigger/fixture.ts";
import { testDreamStatus } from "../../../helpers/dream-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const RUN = "rollback-20261201T120000000Z";
const HELD = "holds this machine's migration gate";
const human = { writer: "o2b", authority: "human" as const };

let f: TriggerFixture;
let vault: string;

/** `served`: the pass has a vault, or runs on the store alone. */
function brain(served: "vault" | "store"): void {
  f = makeTriggerFixture(served === "vault" ? { layout: "vault" } : {});
  vault = f.vault ?? join(f.tmp, "other-vault");
  mkdirSync(vault, { recursive: true });
}
const stop = () => holdMigrationGate(vault, RUN);
const run = (...args: string[]) =>
  runCli(["dream", ...args], { env: { OPEN_SECOND_BRAIN_CONFIG: f.configPath } });
const ownerStatus = () =>
  dreamOwnerStatus(
    f.vault,
    { look: true, settings: testDreamStatus.settings },
    testPlace(f.configPath),
  );
const digest = () => Object.fromEntries(treeEntries(f.storeRoot));

beforeEach(() => brain("vault"));
afterEach(() => {
  releaseMigrationGate(vault, RUN);
  f.cleanup();
});

test("a frozen brain hands no role over, and the status says so", () => {
  takeDreamOwner(f.store("dev-b"), "codex", { ...human, force: false });
  // A vault with no pages: its marker lives in this machine's state for it.
  const marker = frozenMarkerPath(vault);
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, JSON.stringify({ schema: 1, frozen_at: "2026-12-01T00:00:00Z" }));
  expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBeNull();
  const status = ownerStatus();
  expect(status.releasedTo).toBeNull();
  expect(status.releaseBlocked).toContain("o2b brain unfreeze");
  expect(status.releaseBlocked).not.toContain(f.tmp);
  // The explicit move is no pass: it goes through on a stopped brain.
  expect(releaseDreamOwner(f.store("dev-a"), human).status).toBe("released");
});

test("a damaged clock hands no role over, and the status names what sets it again", () => {
  takeDreamOwner(f.store("dev-b"), "codex", { ...human, force: false });
  const store = f.store("dev-a");
  writeFileSync(clockFilePath(store.deviceStateDir, store.device), "half a clo");
  const status = ownerStatus();
  expect(status.releasedTo).toBeNull();
  expect(status.releaseBlocked).toContain("o2b store clock restore");
  expect(status.releaseBlocked).not.toContain(f.tmp);
});

test.skipIf(CHMOD_CANNOT_DENY)("a freeze marker nobody can look at is not called a freeze", () => {
  takeDreamOwner(f.store("dev-b"), "codex", { ...human, force: false });
  const folder = dirname(frozenMarkerPath(vault));
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0);
  try {
    const status = ownerStatus();
    expect(status.releaseBlocked).toContain("cannot be examined");
    expect(status.releaseBlocked).toContain("o2b brain doctor");
    expect(status.releaseBlocked).not.toContain("lifts");
    expect(status.releaseBlocked).not.toContain(f.tmp);
  } finally {
    chmodSync(folder, 0o700);
  }
});

test("a migration gate that does not open by itself is reported with what opens it", () => {
  takeDreamOwner(f.store("dev-b"), "codex", { ...human, force: false });
  const path = migrationGatePath();
  const blocked = () => {
    const reason = ownerStatus().releaseBlocked;
    expect(reason).not.toContain(f.tmp);
    return reason;
  };
  stop();
  // A run whose process is gone.
  const gate = { vault, run_id: RUN, since: "2026-12-01T12:00:00Z", pid: 2 ** 31 - 2 };
  writeFileSync(path, JSON.stringify(gate));
  expect(blocked()).toContain(ROLLBACK_GATE_NEXT_COMMAND);
  writeFileSync(path, "no gate");
  expect(blocked()).toContain(FORCE_RELEASE_GATE_COMMAND);
  rmSync(path);
  mkdirSync(path);
  try {
    expect(blocked()).toContain("cannot be read");
  } finally {
    rmSync(path, { recursive: true });
  }
});

test("a migration of another vault stops neither the release nor a pass here", () => {
  takeDreamOwner(f.store("dev-b"), "codex", { ...human, force: false });
  const other = join(f.tmp, "unrelated-vault");
  mkdirSync(other);
  holdMigrationGate(other, RUN);
  try {
    expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBe("dev-b");
  } finally {
    releaseMigrationGate(other, RUN);
  }
});

describe("a migration holds this machine", () => {
  test("a pass with no vault is refused before its first write", async () => {
    f.cleanup();
    brain("store");
    stop();
    const before = digest();
    const res = await run("run", "--no-vault");
    expect(res.returncode).toBe(1);
    expect(res.stderr).toContain(HELD);
    expect(digest()).toEqual(before);
  });

  test("a refused pass hands no role over, and the first look after the stop does", async () => {
    takeDreamOwner(f.store("dev-b"), "codex", { ...human, force: false });
    stop();
    const before = digest();
    const res = await run("run");
    expect(res.stderr).toContain(HELD);
    const status = ownerStatus();
    expect(status.releasedTo).toBeNull();
    // Served at every reach, so it says why without a path of this host.
    expect(status.releaseBlocked).toContain("a store migration");
    expect(status.releaseBlocked).not.toContain(f.tmp);
    expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBeNull();
    expect(digest()).toEqual(before);
    releaseMigrationGate(vault, RUN);
    expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBe("dev-b");
  });

  test("a refused pass does not spend the one catch-up of a fresh claim", async () => {
    f.cleanup();
    f = makeTriggerFixture({ layout: "vault", owner: null });
    vault = f.vault!;
    takeDreamOwner(f.store("dev-a"), "claude", { ...human, force: false });
    const seen = () => claimSeen(f.store("dev-a"), readDreamOwner(f.store("dev-a")));
    stop();
    expect((await run("run")).stderr).toContain(HELD);
    expect(seen()).toBe(false);
    releaseMigrationGate(vault, RUN);
    expect((await run("run")).stderr).toContain("waits one catch-up");
    expect(seen()).toBe(true);
  });

  test("no worker is started, and no day is recorded as failed", async () => {
    const spawn = spyOn(o2bCommand, "spawnSelfDetached").mockImplementation((() => ({
      pid: 0,
    })) as unknown as typeof o2bCommand.spawnSelfDetached);
    try {
      stop();
      expect(dreamDayCheck(f.config())).toMatchObject({ started: false });
      await run("run");
      await runCli(["brain", "dream", "--vault", vault]);
      expect(spawn).not.toHaveBeenCalled();
      expect(f.record()?.failures ?? 0).toBe(0);
      expect(f.record()?.retry_at ?? null).toBeNull();
      expect(f.record()?.last_run ?? null).toBeNull();
      releaseMigrationGate(vault, RUN);
      expect(dreamDayCheck(f.config())).toMatchObject({ started: true });
    } finally {
      spawn.mockRestore();
    }
  });

  test("the work queue takes no change", () => {
    const queue = dreamQueueOn(f.store("dev-a"), {
      vault: f.vault,
      writer: "o2b",
      place: testPlace(f.configPath),
    });
    const item = (subject: string) =>
      produceWork(queue, {
        operation: "rollup-summary",
        subject,
        occurrence: `2026-12-01/${subject}`,
        input: subject,
        prompt_version: "1",
        schema_version: "1",
        answer_schema: { type: "text" },
        after: [],
        resources: [],
        evidence: ["ev"],
        payload: { tier: "week", produces: "month", prompt: "Summarise.", target_path: "x.md" },
        sources: ["shared"],
      });
    const { id } = item("one");
    stop();
    const before = digest();
    expect(() => item("two")).toThrow(HELD);
    expect(() => takeWork(queue, { run: "r1" })).toThrow(HELD);
    expect(() => cancelWork(queue, id, "test")).toThrow(HELD);
    expect(() => retryWork(queue, id)).toThrow(HELD);
    expect(() => approveWork(queue, id)).toThrow(HELD);
    expect(() => rejectWork(queue, id, "test")).toThrow(HELD);
    expect(digest()).toEqual(before);
  });
});

test("a migration that began while the pass lock was waited for refuses the pass", () => {
  const gate = assertDreamOwner(f.vault, { live: true, place: testPlace(f.configPath) });
  stop();
  let ran = false;
  expect(() =>
    underDreamPassLock(f.vault, gate as Exclude<typeof gate, { status: "preview" }>, () => {
      ran = true;
    }),
  ).toThrow("nothing was written by this dream operation");
  expect(ran).toBe(false);
});

test("a pass stopped after its first write does not say that nothing was written", () => {
  const gate = assertDreamOwner(f.vault, { live: true, place: testPlace(f.configPath) });
  let message = "";
  try {
    underDreamPassLock(f.vault, gate as Exclude<typeof gate, { status: "preview" }>, () => {
      stop();
      assertNoMigrationInProgress(vault);
    });
  } catch (err) {
    message = (err as Error).message;
  }
  expect(message).toContain("what dream wrote before it stays");
  expect(message).not.toContain("nothing was written");
});

test("a migration that began during a pass stops it at its next replay record", () => {
  const pass = {
    store: f.store("dev-a"),
    vault: f.vault,
    run: "run",
    writer: "o2b",
    now: new Date(),
    owner: "dev-a",
    configPath: f.configPath,
  };
  const day = "2026-12-01";
  writeReplayRecord(pass, "dream-window-plan", { day, window: day });
  stop();
  const before = digest();
  expect(() => writeReplayRecord(pass, "dream-coverage", { day, window: day })).toThrow(HELD);
  expect(digest()).toEqual(before);
});
