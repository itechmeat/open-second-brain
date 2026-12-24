import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { OWN_STORE } from "../../../helpers/own-store.ts";
import { testPlace } from "../../../helpers/dream-place.ts";
import { defaultConfigPath, readDeviceId } from "../../../../src/core/config.ts";
/**
 * What the replay shows (dream replay task 8.1; spec "The status tells
 * three things apart"): the status section, the doctor codes, the
 * archivable count against the next window, the digest's interval.
 */
import { doctorRulePolicy } from "../../../helpers/doctor-policy.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import { renderDigest } from "../../../helpers/topic-review.ts";
import { dream } from "../../../helpers/dream.ts";
import { dreamReplayCheck } from "../../../../src/core/brain/doctor/dream-replay-check.ts";
import { inboxArchivableCheck } from "../../../../src/core/brain/doctor/inbox-archive-check.ts";
import type { DoctorFindings } from "../../../../src/core/brain/doctor/check.ts";
import type { DreamQueueStatus } from "../../../../src/core/dream/queue/queue.ts";
import {
  describeReplayStatus,
  replayStatus,
} from "../../../../src/core/dream/replay/status-view.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { loadBrainConfig } from "../../../../src/core/brain/policy/config-exports.ts";
import { writeSignal } from "../../../../src/core/rules/signal.ts";
import {
  makeDreamReplayFixture,
  type DreamReplayFixture,
} from "../../../helpers/dream-replay-fixtures.ts";
import { at, dateOf } from "../../../helpers/dream-replay-scenarios.ts";
import { storePagesIn } from "../../../../src/core/rules/memory-pages.ts";

let fx: DreamReplayFixture | null = null;
afterEach(() => {
  fx?.cleanup();
  fx = null;
});

function end(day: number): Date {
  return new Date(`${dateOf(day)}T23:59:59.999Z`);
}

function capture(vault: string, slug: string, day: number): void {
  writeSignal(
    vault,
    {
      topic: "tabs",
      signal: "positive",
      agent: "claude",
      principle: "Follow the rule of tabs.",
      created_at: at(day, 9),
      date: dateOf(day),
      slug,
      scope: "coding",
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  );
}

function doctor(f: DreamReplayFixture, now: Date): DoctorFindings {
  const out: DoctorFindings = { issues: [], uncertain: [] };
  dreamReplayCheck.run(
    {
      policy: doctorRulePolicy,
      host: diagnosticHost,
      vault: f.vault,
      now,
      configPath: f.configPath,
    } as never,
    out,
  );
  return out;
}

function codes(findings: DoctorFindings): string[] {
  return [...findings.issues, ...findings.uncertain].map((f) => f.code);
}

describe("dream replay: the status", () => {
  test("it tells admitted, covered and unfinished model work apart", () => {
    fx = makeDreamReplayFixture();
    fx.cover(dateOf(0));
    capture(fx.vault, "s1", 1);
    dream(fx.vault, {
      platformDirsEnv: processDirsEnv(),
      now: end(2),
      configPath: defaultConfigPath(),
    });
    const queue = {
      available: true,
      items: [
        { occurrence: `${dateOf(1)}:0`, state: "waiting" },
        { occurrence: `${dateOf(2)}:0`, state: "finished" },
      ],
    } as unknown as DreamQueueStatus;
    const status = replayStatus(fx.vault, { place: testPlace(), now: end(10), queue });
    expect(status.available).toBe(true);
    if (!status.available) return;
    expect(status.sources).toBeGreaterThan(0);
    expect(status.lastCovered).toBe(dateOf(2));
    // Days 3 to 9 are behind; day 10 is today's window.
    expect(status.behind).toBe(7);
    expect(status.unfinishedModelWork).toEqual([dateOf(1)]);
    const lines = describeReplayStatus(status).join("\n");
    expect(lines).toContain(`Last covered window: ${dateOf(2)}; 7 window(s) behind.`);
    expect(lines).toContain(`Model work unfinished for: ${dateOf(1)}`);
  });

  test("a brain not on the store is never reported as covered", () => {
    expect(replayStatus(null, { place: testPlace() }).available).toBe(false);
  });
});

describe("dream replay: doctor", () => {
  test("windows behind, a gap by name, and the unrecoverable count", () => {
    fx = makeDreamReplayFixture();
    fx.cover(dateOf(0));
    expect(codes(doctor(fx, end(5)))).toContain("dream-replay-behind");
    // A gap: a body stored as a blob whose blob is missing.
    fx.append(
      "signal",
      {
        id: "sig-big",
        path: "Brain/inbox/sig-big.md",
        frontmatter: { kind: "brain-signal", id: "sig-big", created_at: at(1, 9), topic: "t" },
        raw: "z".repeat(20_000),
        staged: false,
      },
      "events",
    );
    renameSync(join(fx.storeRoot, "shared", "blobs"), join(fx.parent, "blobs-aside"));
    dream(fx.vault, {
      platformDirsEnv: processDirsEnv(),
      now: end(2),
      configPath: defaultConfigPath(),
    });
    const found = doctor(fx, end(2));
    const gap = found.issues.find((i) => i.code === "dream-replay-gap");
    expect(gap?.message).toContain("shared/events/");
  });

  test("the inventory's unrecoverable count", () => {
    fx = makeDreamReplayFixture();
    for (const stem of ["u1", "u2", "u3"]) {
      const id = `sig-${dateOf(1)}-${stem}-0c0c0c`;
      fx.append(
        "signal",
        {
          id,
          path: `Brain/inbox/${id}.md`,
          frontmatter: { kind: "brain-signal", id, created_at: at(1, 9), topic: "lost" },
          raw: null,
          staged: false,
        },
        "events",
      );
      fx.append("signal-state", { authority: "agent", signal: id, state: "archived" }, "events");
    }
    dream(fx.vault, {
      platformDirsEnv: processDirsEnv(),
      now: end(3),
      configPath: defaultConfigPath(),
    });
    expect(codes(doctor(fx, end(3)))).toContain("dream-replay-unrecoverable");
  });

  test("inbox-archivable counts against the next window, not the present", () => {
    fx = makeDreamReplayFixture();
    fx.cover(dateOf(0));
    capture(fx.vault, "old", 0);
    const out: DoctorFindings = { issues: [], uncertain: [] };
    const config = loadBrainConfig(fx.vault, defaultConfigPath());
    const ctx = {
      vault: fx.vault,
      now: end(30),
      config,
      policy: { ...testRulePolicy, ...doctorRulePolicy },
    };
    inboxArchivableCheck.run(ctx as never, out);
    // Judged today it is archivable; the next pass judges day 1 first.
    expect(out.issues.map((i) => i.code)).not.toContain("inbox-archivable");
  });
});

describe("dream replay: the digest", () => {
  test("it names the interval the passes covered", () => {
    fx = makeDreamReplayFixture();
    fx.cover(dateOf(0));
    for (const [slug, day] of [
      ["d1", 1],
      ["d2", 1],
      ["d3", 2],
    ] as const) {
      capture(fx.vault, slug, day);
    }
    dream(fx.vault, {
      platformDirsEnv: processDirsEnv(),
      now: end(3),
      configPath: defaultConfigPath(),
    });
    const digest = renderDigest(
      fx.vault,
      {
        boardStore: OWN_STORE,
        policy: testRulePolicy,
        storePagesIn,
        now: end(3),
        since: new Date(`${dateOf(0)}T00:00:00Z`),
        until: end(4),
      },
      defaultConfigPath(),
    );
    expect(digest.content).toContain("## Dream windows");
    expect(digest.content).toContain(dateOf(2));
  });
});

// Below local reach the doctor section and the status answer from the
// `shared` partition alone, so a gap, a left out or a rebased shard of the
// `private` one is not named and not counted.

const NOW = new Date(`${dateOf(2)}T12:00:00.000Z`);
const SINCE = "2026-04-01T00:00:00.000Z";
const PART = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

const damageAt = (partition: string, stream: string) => ({
  partition,
  stream,
  shard: `${stream}/dev-z/2026-04.jsonl`,
  offset: 10,
  since: SINCE,
  reason: "a body has not arrived",
});

/** A brain whose newest admission names damage in `partitions`. */
function admitted(partitions: ReadonlyArray<string>, extra: object = {}): DreamReplayFixture {
  const f = makeDreamReplayFixture();
  f.cover(dateOf(0));
  const day = dateOf(1);
  f.append("dream-admission", {
    day,
    window: day,
    positions: partitions.map((p) => damageAt(p, "events")),
    gaps: partitions.map((p) => damageAt(p, "events")),
    left_out: partitions.map((p) => damageAt(p, "log")),
    rebased: { shards: partitions.map((p) => `${p}/topics/dev-z/2026-04.jsonl`), seen: 7 },
    late: [],
    clamped: [],
    ...extra,
  });
  return f;
}

function doctorAtReach(f: DreamReplayFixture, withholdsPrivate: boolean): string {
  const out: DoctorFindings = { issues: [], uncertain: [] };
  dreamReplayCheck.run(
    {
      vault: f.vault,
      now: NOW,
      configPath: f.configPath,
      policy: doctorRulePolicy,
      host: diagnosticHost,
      withholdsPrivate,
    } as never,
    out,
  );
  return JSON.stringify(out);
}

const status = (f: DreamReplayFixture, withholdPrivate: boolean): string =>
  JSON.stringify(
    replayStatus(f.vault, { place: testPlace(f.configPath), now: NOW, withholdPrivate }),
  );

/** What `ask` answers over a brain of its own. */
function over(
  ask: (f: DreamReplayFixture) => string,
  ...brain: Parameters<typeof admitted>
): string {
  const f = admitted(...brain);
  try {
    return ask(f);
  } finally {
    f.cleanup();
  }
}

describe("dream replay below local reach", () => {
  for (const [name, ask] of [
    ["the doctor section", doctorAtReach],
    ["the status", status],
  ] as const) {
    test(`${name} answers as on a brain whose private partition holds nothing`, () => {
      const remote = (f: DreamReplayFixture) => ask(f, true);
      const told = over(remote, ["shared", "private"]);
      expect(told).toBe(over(remote, ["shared"]));
      expect(told).toContain("shared/events/");
      expect(over(remote, ["private"])).not.toMatch(/private|dev-z|T00:00:00/);
      const local = over((f) => ask(f, false), ["shared", "private"]);
      expect(local).toContain("private/events/");
      expect(local).toContain("private/log/");
    });

    test(`${name} does not say that a private part is missing`, () => {
      fx = admitted([], { rebased: null, private_part: PART });
      expect(ask(fx, false)).toContain("the private part of the admission");
      expect(ask(fx, true)).not.toContain("private");
    });
  }

  test("a rebased shard is named at local reach with its count, a private one only there", () => {
    // Only an admission without a gap is one a window was evaluated from.
    fx = admitted(["shared", "private"], { gaps: [] });
    expect(doctorAtReach(fx, false)).toContain(
      "shared/topics/dev-z/2026-04.jsonl, private/topics/dev-z/2026-04.jsonl); 7 record(s)",
    );
    expect(doctorAtReach(fx, true)).toContain("(shared/topics/dev-z/2026-04.jsonl); records");
    fx.cleanup();
    fx = admitted(["private"], { gaps: [] });
    expect(doctorAtReach(fx, false)).toContain("dream-replay-rebased");
    expect(doctorAtReach(fx, true)).not.toContain("dream-replay-rebased");
  });

  test("an inventory that took a private signal in gives no count below local reach", () => {
    fx = makeDreamReplayFixture();
    for (const [n, partition] of (["shared", "shared", "shared", "private"] as const).entries()) {
      const id = `sig-${dateOf(1)}-u${n}-0c0c0c`;
      const page = { kind: "brain-signal", id, created_at: at(1, 9), topic: "lost" };
      const signal = { id, path: `Brain/inbox/${id}.md`, frontmatter: page, raw: null };
      fx.append("signal", { ...signal, staged: false }, "events", partition);
      const state = { authority: "agent", signal: id, state: "archived" };
      fx.append("signal-state", state, "events", partition);
    }
    dream(fx.vault, {
      platformDirsEnv: processDirsEnv(),
      now: end(3),
      configPath: defaultConfigPath(),
    });
    expect(doctorAtReach(fx, false)).toContain("4 signal(s) were archived");
    expect(doctorAtReach(fx, true)).not.toContain("signal(s) were archived");
  });

  test("the next window of the inbox count does not move with a private shard", () => {
    fx = makeDreamReplayFixture();
    fx.cover(dateOf(0));
    const { configPath, vault } = fx;
    capture(vault, "old", 0);
    const damaged = appendRecord(openStore({ root: fx.storeRoot, device: "dev-a" }), {
      partition: "private",
      stream: "dream-replay",
      kind: "probe",
      agent: "o2b",
      body: {},
    }).path;
    const config = loadBrainConfig(vault, configPath);
    const now = new Date(`${dateOf(30)}T12:00:00.000Z`);
    const archivable = (withholdsPrivate: boolean): number => {
      const out: DoctorFindings = { issues: [], uncertain: [] };
      inboxArchivableCheck.run(
        { policy: doctorRulePolicy, vault, configPath, now, config, withholdsPrivate } as never,
        out,
      );
      return out.issues.length;
    };
    // The next window is day 1, on which the signal is fresh.
    expect([archivable(false), archivable(true)]).toEqual([0, 0]);
    rmSync(damaged);
    // Without the replay the count falls back to the present.
    expect([archivable(false), archivable(true)]).toEqual([1, 0]);
  });

  test("a new owner's wait for a private shard is told at local reach alone", () => {
    fx = admitted([], { positions: [damageAt("private", "events")] });
    const store = openStore({ root: fx.storeRoot, device: "dev-a" });
    const window = dateOf(1);
    fx.cover(window);
    const admission = [...fx.replayState().admissions.values()].at(-1)!.id;
    const settle = (kind: string, body: Record<string, unknown>) =>
      appendRecord(store, { partition: "shared", stream: "settings", kind, agent: "o2b", body });
    const claim = () =>
      settle("dream-owner-claim", {
        authority: "human",
        device: "dev-a",
        agent: "claude",
        force: false,
      });
    claim();
    settle("dream-owner-released", {
      request: null,
      device: "dev-a",
      to: null,
      covered: { day: window, window, admission },
    });
    claim();
    const { configPath, vault } = fx;
    const state = fx.replayState();
    const waits = (withholdPrivate: boolean): string | null =>
      doctorRulePolicy.replayWaitsForSync(
        vault,
        state,
        testPlace(configPath, { readDeviceId: () => "dev-a" }),
        { withholdPrivate },
      );
    expect(waits(false)).toContain("private/events/dev-z/2026-04.jsonl");
    expect(waits(true)).toBeNull();
  });
});
