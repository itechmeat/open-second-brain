import { doctorRulePolicy } from "../../../helpers/doctor-policy.ts";
import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { testPlace } from "../../../helpers/dream-place.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * The replay across an owner transfer (dream replay task 7.1; spec
 * "Coverage belongs to the brain", the `dream-ownership` delta). Two
 * devices share one store directory; a device's shards held aside stand
 * for records that have not synced yet.
 */
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { dream } from "../../../helpers/dream.ts";
import { maintainDreamOwner, assertDreamOwner } from "../../../../src/core/dream/owner/gate.ts";
import {
  claimDreamOwner,
  releaseDreamOwner,
  takeDreamOwner,
} from "../../../../src/core/dream/owner/owner.ts";
import { foldReplayLedgers } from "../../../../src/core/dream/replay/ledgers.ts";
import { replayStatus } from "../../../../src/core/dream/replay/status-view.ts";
import { setBrainSetting } from "../../../../src/core/brain/policy/settings-write.ts";
import { writePreference } from "../../../../src/core/rules/preference.ts";
import { readStreamRecords } from "../../../../src/core/store/read/stream-read.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import {
  makeDreamReplayFixture,
  type DreamReplayFixture,
} from "../../../helpers/dream-replay-fixtures.ts";
import { keptBrain } from "../../../helpers/kept-brain.ts";
import { at, dateOf } from "../../../helpers/dream-replay-scenarios.ts";
import { partitionDir } from "../../../../src/core/store-engine/index.ts";
import type { DoctorFindings } from "../../../../src/core/brain/doctor/check.ts";
import { dreamReplayCheck } from "../../../../src/core/brain/doctor/dream-replay-check.ts";
import { switchDevice } from "../store-only/fixtures.ts";

let fx: DreamReplayFixture | null = null;
const saved = new Map<string, string | undefined>();
afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  saved.clear();
  fx?.cleanup();
  fx = null;
});

const human = { writer: "o2b", authority: "human" as const };
const ALPHA = "Always pin exact dependency versions in every manifest file.";

function end(day: number): Date {
  return new Date(`${dateOf(day)}T23:59:59.999Z`);
}

/** Act as `device`, with that machine's own device-local state. */
function asDevice<T>(f: DreamReplayFixture, device: string, fn: () => T): T {
  const keys = ["O2B_DEVICE_ID", "XDG_STATE_HOME", "LOCALAPPDATA"] as const;
  const before = keys.map((key) => process.env[key]);
  process.env["O2B_DEVICE_ID"] = device;
  if (device !== "dev-a") {
    process.env["XDG_STATE_HOME"] = join(f.parent, `state-${device}`);
    process.env["LOCALAPPDATA"] = join(f.parent, `state-${device}`);
  }
  try {
    return fn();
  } finally {
    keys.forEach((key, index) => {
      const value = before[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
}

/** Every `dream-replay` shard folder of `device`, moved between the store and `aside`. */
function moveReplayShards(from: string, to: string): void {
  const folder = join(from, "shared", "dream-replay", "dev-a");
  if (!existsSync(folder)) return;
  const target = join(to, relative(from, folder));
  mkdirSync(dirname(target), { recursive: true });
  renameSync(folder, target);
}

/** dev-a owns the brain, covered days 1 to 5 with a cross-topic promotion; dev-b is switched too. */
const owned = keptBrain(() => {
  const f = makeDreamReplayFixture();
  setBrainSetting(
    {
      configPath: defaultConfigPath(),
      forgetDreamOwnerCheck: () => {},
      vault: f.vault,
      authority: "human",
      agent: "t",
    },
    "cross_topic.enabled",
    true,
  );
  for (const [slug, topic] of [
    ["alpha-one", "deps"],
    ["alpha-two", "packaging"],
  ] as const) {
    writePreference(
      f.vault,
      {
        slug,
        topic,
        principle: ALPHA,
        created_at: at(0, 0),
        unconfirmed_until: at(14, 0),
        status: "confirmed",
        confirmed_at: at(0, 0),
        evidenced_by: [],
        scope: "coding",
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
  }
  f.cover(dateOf(0));
  claimDreamOwner(openStore({ root: f.storeRoot, device: "dev-a" }), "claude", human);
  // The claim settles at the look after the one that first saw it.
  try {
    assertDreamOwner(f.vault, { place: testPlace(), live: true });
  } catch {
    // first look: unsettled
  }
  dream(f.vault, {
    platformDirsEnv: processDirsEnv(),
    now: end(5),
    configPath: defaultConfigPath(),
  });
  asDevice(f, "dev-b", () => switchDevice(f.storeRoot, "dev-b"));
  return f;
});
afterAll(() => owned.discard());

function ownedBrain(): DreamReplayFixture {
  const f = owned.next();
  fx = f;
  for (const key of ["O2B_DEVICE_ID", "XDG_STATE_HOME", "LOCALAPPDATA"]) {
    saved.set(key, process.env[key]);
  }
  return f;
}

function releases(f: DreamReplayFixture): Array<Record<string, unknown>> {
  return readStreamRecords(f.storeRoot, "shared", { stream: "settings" })
    .records.filter((r) => r.kind === "dream-owner-released")
    .map((r) => r.body as Record<string, unknown>);
}

function windowsBy(f: DreamReplayFixture, device: string): string[] {
  return f
    .replayRecords()
    .filter((r) => r.kind === "dream-admission" && r.device === device)
    .map((r) => String(r.body["day"]));
}

/** dev-b asks for the role and dev-a's next look releases it. */
function transfer(f: DreamReplayFixture): void {
  asDevice(f, "dev-b", () =>
    takeDreamOwner(openStore({ root: f.storeRoot, device: "dev-b" }), "codex", {
      ...human,
      force: false,
    }),
  );
  expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBe("dev-b");
}

describe("dream replay: an owner transfer", () => {
  test("a release names the last covered window", () => {
    const f = ownedBrain();
    transfer(f);
    const [release] = releases(f);
    expect((release!["covered"] as Record<string, unknown>)["day"]).toBe(dateOf(5));
  });

  test("a new owner that holds the release and not the coverage waits for sync", () => {
    const f = ownedBrain();
    transfer(f);
    const aside = join(f.parent, "unsynced");
    moveReplayShards(f.storeRoot, aside);
    const summary = asDevice(f, "dev-b", () =>
      dream(f.vault, {
        platformDirsEnv: processDirsEnv(),
        now: end(7),
        configPath: defaultConfigPath(),
      }),
    );
    expect(summary.windows?.outcome).toBe("waiting-for-sync");
    expect(summary.warnings.map((w) => w.code)).toContain("dream-replay-waiting-sync");
    expect(windowsBy(f, "dev-b")).toEqual([]);
    const status = asDevice(f, "dev-b", () =>
      replayStatus(f.vault, { place: testPlace(), now: end(7) }),
    );
    expect(status.available && status.waitingForSync).toBeTruthy();
    moveReplayShards(aside, f.storeRoot);
    // Synced: it starts at the next window and spends no allowance twice.
    asDevice(f, "dev-b", () =>
      dream(f.vault, {
        platformDirsEnv: processDirsEnv(),
        now: end(7),
        configPath: defaultConfigPath(),
      }),
    );
    expect(windowsBy(f, "dev-b")).toEqual([dateOf(6), dateOf(7)]);
    const ledgers = foldReplayLedgers(f.replayRecords());
    const spent = f.replayRecords().filter((r) => r.kind === "dream-cross-topic-spent");
    expect(spent).toHaveLength(ledgers.effects.size);
    expect([...ledgers.crossTopic.get("")!]).toEqual([dateOf(1)]);
  });

  test("a forced takeover continues from what it holds and says what may be missing", () => {
    const f = ownedBrain();
    asDevice(f, "dev-b", () =>
      takeDreamOwner(openStore({ root: f.storeRoot, device: "dev-b" }), "codex", {
        ...human,
        force: true,
      }),
    );
    const status = asDevice(f, "dev-b", () =>
      replayStatus(f.vault, { place: testPlace(), now: end(7) }),
    );
    expect(status.available && status.forced).toBe(true);
    asDevice(f, "dev-b", () => {
      try {
        assertDreamOwner(f.vault, { place: testPlace(), live: true });
      } catch {
        // first look: unsettled
      }
      dream(f.vault, {
        platformDirsEnv: processDirsEnv(),
        now: end(7),
        configPath: defaultConfigPath(),
      });
    });
    expect(windowsBy(f, "dev-b")).toEqual([dateOf(6), dateOf(7)]);
  });

  test("settings that cannot be read make the status and doctor say unknown, not that nothing waits", () => {
    const f = ownedBrain();
    transfer(f);
    const settings = join(partitionDir(f.storeRoot, "shared"), "settings", "dev-a");
    appendFileSync(join(settings, readdirSync(settings)[0]!), "no record\nnor this\n");
    expect(
      readStreamRecords(f.storeRoot, "shared", { stream: "settings" }).unreadable,
    ).not.toHaveLength(0);
    asDevice(f, "dev-b", () => {
      const status = replayStatus(f.vault, { place: testPlace(), now: end(7) });
      expect(status.available ? "" : status.message).toContain(
        "the settings stream is incomplete here (shared/settings/dev-a/",
      );
      const out: DoctorFindings = { issues: [], uncertain: [] };
      dreamReplayCheck.run(
        { policy: doctorRulePolicy, host: diagnosticHost, vault: f.vault, now: end(7) } as never,
        out,
      );
      expect(out.issues.map((i) => i.message).join("\n")).toContain("waits for sync is unknown");
    });
  });

  test("coverage from the old owner that arrives later folds to the highest day, one effect each", () => {
    const f = ownedBrain();
    const aside = join(f.parent, "unsynced");
    moveReplayShards(f.storeRoot, aside);
    asDevice(f, "dev-b", () => {
      takeDreamOwner(openStore({ root: f.storeRoot, device: "dev-b" }), "codex", {
        ...human,
        force: true,
      });
      try {
        assertDreamOwner(f.vault, { place: testPlace(), live: true });
      } catch {
        // first look: unsettled
      }
      dream(f.vault, {
        platformDirsEnv: processDirsEnv(),
        now: end(3),
        configPath: defaultConfigPath(),
      });
    });
    moveReplayShards(aside, f.storeRoot);
    expect(f.replayState().lastCovered).toBe(dateOf(5));
    // The allowance both devices spent on day 1 counts once.
    const rules = new Set(
      f
        .replayRecords()
        .filter((r) => r.kind === "dream-cross-topic-spent")
        .map((r) => r.body["day"]),
    );
    expect([...rules]).toEqual([dateOf(1)]);
  });
});

describe("dream replay: the role after a release", () => {
  const storeOf = (f: DreamReplayFixture, device: string) =>
    openStore({ root: f.storeRoot, device });

  /** dev-b takes the role on what has synced: the release, and not dev-a's coverage. */
  function takeUnsynced(f: DreamReplayFixture, how: "nobody" | "dev-b"): string {
    if (how === "dev-b") transfer(f);
    else releaseDreamOwner(storeOf(f, "dev-a"), human);
    const aside = join(f.parent, "unsynced");
    moveReplayShards(f.storeRoot, aside);
    if (how === "nobody") take(f, false);
    return aside;
  }
  const take = (f: DreamReplayFixture, force: boolean) =>
    asDevice(f, "dev-b", () => takeDreamOwner(storeOf(f, "dev-b"), "codex", { ...human, force }));
  /** One live pass on dev-b, after the look a fresh claim waits. */
  const pass = (f: DreamReplayFixture) =>
    asDevice(f, "dev-b", () => {
      try {
        assertDreamOwner(f.vault, { place: testPlace(), live: true });
      } catch {
        // first look: unsettled
      }
      return dream(f.vault, {
        platformDirsEnv: processDirsEnv(),
        now: end(7),
        configPath: defaultConfigPath(),
      });
    });
  const waiting = (f: DreamReplayFixture) =>
    asDevice(f, "dev-b", () => {
      const status = replayStatus(f.vault, { place: testPlace(), now: end(7) });
      return status.available ? status.waitingForSync : null;
    });

  test("a device that takes a role released to nobody waits for the window it names", () => {
    const f = ownedBrain();
    const aside = takeUnsynced(f, "nobody");
    expect(pass(f).windows?.outcome).toBe("waiting-for-sync");
    expect(windowsBy(f, "dev-b")).toEqual([]);
    expect(waiting(f)).toContain(dateOf(5));
    moveReplayShards(aside, f.storeRoot);
    pass(f);
    expect(windowsBy(f, "dev-b")).toEqual([dateOf(6), dateOf(7)]);
  });

  for (const how of ["nobody", "dev-b"] as const) {
    test(`released to ${how} by a device that is gone for good, --here --force goes on`, () => {
      const f = ownedBrain();
      takeUnsynced(f, how);
      expect(waiting(f)).toContain("o2b dream owner --here --force");
      expect(take(f, true).status).toBe("forced");
      expect(waiting(f)).toBeNull();
      expect(pass(f).windows?.outcome).toBeUndefined();
      expect(windowsBy(f, "dev-b")).not.toEqual([]);
      const status = asDevice(f, "dev-b", () =>
        replayStatus(f.vault, { place: testPlace(), now: end(7) }),
      );
      expect(status.available && status.forced).toBe(true);
      // Nothing is left to force.
      expect(take(f, false).status).toBe("already-owner");
    });
  }

  test("--here --force on a role released to nobody goes on at once", () => {
    const f = ownedBrain();
    releaseDreamOwner(storeOf(f, "dev-a"), human);
    moveReplayShards(f.storeRoot, join(f.parent, "unsynced"));
    const taken = take(f, true);
    expect(taken.status).toBe("forced");
    expect(taken.status === "forced" && taken.warning).toContain("may be evaluated again");
    expect(waiting(f)).toBeNull();
    expect(pass(f).windows?.outcome).toBeUndefined();
  });

  test("force on a brain that never had an owner is a plain claim, which waits one catch-up", () => {
    const f = makeDreamReplayFixture();
    fx = f;
    const taken = takeDreamOwner(storeOf(f, "dev-a"), "claude", { ...human, force: true });
    expect(taken).toMatchObject({
      status: "taken",
      warning: expect.stringContaining("no release to force past"),
    });
  });

  test("a device that already covered a later window does not start to wait", () => {
    const f = ownedBrain();
    takeUnsynced(f, "nobody");
    appendRecord(storeOf(f, "dev-b"), {
      partition: "shared",
      stream: "dream-replay",
      kind: "dream-coverage",
      agent: "o2b",
      body: { day: dateOf(6), window: dateOf(6), admission: "" },
    });
    expect(waiting(f)).toBeNull();
  });

  test("a private part that waits after a release to nobody names the way out, not before one", () => {
    const f = ownedBrain();
    f.append("dream-admission", {
      day: dateOf(6),
      window: dateOf(6),
      positions: [],
      gaps: [],
      late: [],
      clamped: [],
      private_part: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    });
    // Another device holds the role: a move by force is not for this one.
    expect(waiting(f)).toContain("dream waits for sync");
    expect(waiting(f)).not.toContain("--force");
    releaseDreamOwner(storeOf(f, "dev-a"), human);
    expect(waiting(f)).toContain("o2b dream owner --here --force");
    take(f, true);
    expect(waiting(f)).toBeNull();
  });

  test("a private part the old owner never sent stops only a role taken without force", () => {
    const f = ownedBrain();
    f.append("dream-admission", {
      day: dateOf(6),
      window: dateOf(6),
      positions: [],
      gaps: [],
      late: [],
      clamped: [],
      private_part: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    });
    transfer(f);
    expect(waiting(f)).toContain("the private part");
    expect(waiting(f)).toContain("--here --force");
    take(f, true);
    expect(waiting(f)).toBeNull();
  });

  test("a missing private part of the owner's own admission is to be restored, not forced", () => {
    const f = ownedBrain();
    transfer(f);
    appendRecord(storeOf(f, "dev-b"), {
      partition: "shared",
      stream: "dream-replay",
      kind: "dream-admission",
      agent: "o2b",
      body: {
        day: dateOf(6),
        window: dateOf(6),
        positions: [],
        gaps: [],
        late: [],
        clamped: [],
        private_part: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      },
    });
    const restore = () => {
      expect(waiting(f)).toContain("restored");
      expect(waiting(f)).not.toContain("--force");
    };
    restore();
    // On a device that is not the owner it only has not synced yet.
    const status = replayStatus(f.vault, { place: testPlace(), now: end(7) });
    const elsewhere = status.available ? status.waitingForSync : null;
    expect(elsewhere).toContain("dream waits for sync");
    expect(elsewhere).not.toContain("--force");
    take(f, true);
    restore();
  });
});
