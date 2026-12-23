/**
 * The orphan-session check and `o2b brain orphan-repair` on a switched
 * vault with no `Brain/` tree. The session universe was already read from
 * the store; the signal half walked the legacy inbox folders, so on such a
 * vault it found no observation and the check and the repair answered
 * "nothing orphaned". The signals are store records there: the scan reads
 * them from the signal fold and the repair detaches the reference with a
 * `signal-state` field change, never a file under `Brain/`.
 */
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  ORPHAN_SESSION_REF_CODE,
  orphanSessionCheck,
} from "../../../../src/core/brain/doctor/orphan-session-check.ts";
import type { UncertainEntry } from "../../../../src/core/integrity/index.ts";
import { appendLogEvent } from "../../../../src/core/brain/log.ts";
import {
  detachStoreSessionRef,
  ORPHAN_REPAIR_CONFIRM_PHRASE,
  OrphanRepairStoreUnreadableError,
  runOrphanRepair,
} from "../../../../src/core/brain/link-graph/orphan-repair.ts";
import { openLinkGraph } from "../../../../src/core/brain/link-graph/index.ts";
import { writeSignal } from "../../../../src/core/rules/signal.ts";
import { storeSignal } from "../../../../src/core/rules/signal-state.ts";
import type { DoctorIssue } from "../../../../src/core/brain/types.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { SIGNAL_STATE_KIND } from "../../../../src/core/store/fold-signals.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";

const { collectKnownSessionIds } = await openLinkGraph().sessionRefs();

let env: StoreEnv | undefined;
const NOW_MS = Date.parse("2026-06-02T00:00:00Z");
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function observe(vault: string, slug: string, sessionRef: string): string {
  return writeSignal(
    vault,
    {
      topic: slug,
      signal: "positive",
      agent: "tester",
      principle: `observation ${slug} keeps its provenance`,
      created_at: "2026-06-01T00:00:00Z",
      date: "2026-06-01",
      slug,
      source_type: "session",
      session_ref: sessionRef,
      raw: "the observation body survives any repair",
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv() },
  ).id;
}

function orphanIssues(vault: string): DoctorIssue[] {
  const issues: DoctorIssue[] = [];
  const uncertain: UncertainEntry[] = [];
  orphanSessionCheck.run(
    {
      vault,
      now: new Date("2026-06-02T00:00:00Z"),
      logs: [],
      policy: testRulePolicy,
    } as unknown as Parameters<typeof orphanSessionCheck.run>[0],
    { issues, uncertain },
  );
  expect(uncertain).toEqual([]);
  return issues.filter((issue) => issue.code === ORPHAN_SESSION_REF_CODE);
}

test("the check names and the repair detaches an orphaned store signal on a vault with no Brain/", () => {
  env = makeStoreEnv("o2b-orphan-store-", { legacyTree: false });
  appendLogEvent(env.vault, {
    timestamp: "2026-06-01T10:00:00Z",
    eventType: "session-lifecycle",
    body: { agent: "@tester", event: "SessionStart", session_id: "sess-live" },
  });
  const orphan = observe(env.vault, "orphan-lane", "session:sess-gone#turn-1");
  observe(env.vault, "live-lane", "session:sess-live#turn-1");
  expect(existsSync(join(env.vault, "Brain"))).toBe(false);

  const issues = orphanIssues(env.vault);
  expect(issues.map((issue) => issue.message)).toEqual([
    expect.stringContaining("session:sess-gone#turn-1"),
  ]);

  const plan = runOrphanRepair(env.vault, { policy: testRulePolicy, nowMs: NOW_MS });
  expect(plan.decisions.map((d) => [d.session_ref, d.action])).toEqual([
    ["session:sess-gone#turn-1", "detach"],
  ]);
  const applied = runOrphanRepair(env.vault, {
    policy: testRulePolicy,
    nowMs: NOW_MS,
    apply: true,
    confirm: ORPHAN_REPAIR_CONFIRM_PHRASE,
  });
  expect(applied.detached).toBe(1);
  const kept = storeSignal(orphan);
  expect(kept?.frontmatter["session_ref"]).toBeUndefined();
  expect(kept?.frontmatter["topic"]).toBe("orphan-lane");
  expect(orphanIssues(env.vault)).toEqual([]);
  expect(runOrphanRepair(env.vault, { policy: testRulePolicy, nowMs: NOW_MS }).decisions).toEqual(
    [],
  );
  expect(existsSync(join(env.vault, "Brain"))).toBe(false);
});

test("the store lifecycle read ends on the UTC day of the supplied instant, inclusive", () => {
  env = makeStoreEnv("o2b-orphan-store-day-", { legacyTree: false });
  appendLogEvent(env.vault, {
    timestamp: "2026-06-02T23:59:59Z",
    eventType: "session-lifecycle",
    body: { agent: "@tester", event: "SessionStart", session_id: "sess-same-day" },
  });
  appendLogEvent(env.vault, {
    timestamp: "2026-06-03T00:00:01Z",
    eventType: "session-lifecycle",
    body: { agent: "@tester", event: "SessionStart", session_id: "sess-next-day" },
  });
  // No log snapshot entries: only the store lifecycle read supplies ids.
  const noLog = { entries: [], unreadableDays: [] };
  const onTheDay = collectKnownSessionIds(env.vault, noLog, Date.parse("2026-06-02T00:00:00Z"));
  expect(onTheDay.complete).toBe(true);
  expect(onTheDay.ids.has("sess-same-day")).toBe(true);
  expect(onTheDay.ids.has("sess-next-day")).toBe(false);
  const nextDay = collectKnownSessionIds(env.vault, noLog, Date.parse("2026-06-03T00:00:00Z"));
  expect(nextDay.ids.has("sess-next-day")).toBe(true);
});

test("the repair detaches nothing while a signal lifecycle shard cannot be read", () => {
  env = makeStoreEnv("o2b-orphan-store-unseen-", { legacyTree: false });
  appendLogEvent(env.vault, {
    timestamp: "2026-06-01T10:00:00Z",
    eventType: "session-lifecycle",
    body: { agent: "@tester", event: "SessionStart", session_id: "sess-live" },
  });
  const id = observe(env.vault, "relinked-lane", "session:sess-gone#turn-1");
  // A peer relinked the observation to a session that exists.
  const shard = appendRecord(openStore({ root: env.storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "events",
    kind: SIGNAL_STATE_KIND,
    agent: "u",
    body: { authority: "human", signal: id, fields: { session_ref: "session:sess-live#turn-2" } },
  }).path;
  expect(storeSignal(id)?.frontmatter["session_ref"]).toBe("session:sess-live#turn-2");
  expect(orphanIssues(env.vault)).toEqual([]);

  // The peer's shard goes missing: the fold shows the older, orphaned
  // reference, so the scan is no proof the reference dangles.
  rmSync(shard);
  const issues: DoctorIssue[] = [];
  const uncertain: UncertainEntry[] = [];
  orphanSessionCheck.run(
    {
      vault: env.vault,
      now: new Date("2026-06-02T00:00:00Z"),
      logs: [],
      policy: testRulePolicy,
    } as unknown as Parameters<typeof orphanSessionCheck.run>[0],
    { issues, uncertain },
  );
  expect(issues.filter((issue) => issue.code === ORPHAN_SESSION_REF_CODE)).toEqual([]);
  expect(uncertain.length).toBeGreaterThan(0);
  expect(() =>
    runOrphanRepair(env!.vault, {
      policy: testRulePolicy,
      nowMs: NOW_MS,
      apply: true,
      confirm: ORPHAN_REPAIR_CONFIRM_PHRASE,
    }),
  ).toThrow(OrphanRepairStoreUnreadableError);
  expect(storeSignal(id)?.frontmatter["session_ref"]).toBe("session:sess-gone#turn-1");
});

test("the detach writes nothing while the signal fold is incomplete at write time", () => {
  env = makeStoreEnv("o2b-orphan-store-detach-", { legacyTree: false });
  const id = observe(env.vault, "gone-lane", "session:sess-gone#turn-1");
  const other = observe(env.vault, "other-lane", "session:sess-gone#turn-2");
  // A peer's lifecycle shard, read once, then gone: whatever it held about
  // this signal is unknown at the moment of the write.
  const shard = appendRecord(openStore({ root: env.storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "events",
    kind: SIGNAL_STATE_KIND,
    agent: "u",
    body: { authority: "human", signal: other, fields: { topic: "other-lane" } },
  }).path;
  expect(storeSignal(other)?.frontmatter["topic"]).toBe("other-lane");
  rmSync(shard);

  expect(detachStoreSessionRef(env.vault, id, "session:sess-gone#turn-1", testRulePolicy)).toBe(
    "skip-incomplete",
  );
  expect(storeSignal(id)?.frontmatter["session_ref"]).toBe("session:sess-gone#turn-1");
});

test("below local reach a private gap judges no reference and is not told, a shared one names no private shard", () => {
  env = makeStoreEnv("o2b-orphan-store-reach-", { legacyTree: false });
  observe(env.vault, "orphan-lane", "session:sess-gone#turn-1");
  const { storeRoot, vault } = env;
  const run = (withholdsPrivate: boolean) => {
    const issues: DoctorIssue[] = [];
    const uncertain: UncertainEntry[] = [];
    orphanSessionCheck.run(
      {
        vault,
        now: new Date(NOW_MS),
        logs: [],
        policy: testRulePolicy,
        withholdsPrivate,
      } as unknown as Parameters<typeof orphanSessionCheck.run>[0],
      { issues, uncertain },
    );
    return { issues, told: JSON.stringify(uncertain) };
  };
  // A shard another device wrote, read once and then gone.
  const damage = (partition: "private" | "shared", stream: "events" | "log"): void => {
    const shard = appendRecord(openStore({ root: storeRoot, device: "dev-z" }), {
      partition,
      stream,
      kind: "probe",
      agent: "u",
      body: {},
    }).path;
    run(false);
    rmSync(shard);
  };
  expect(run(true).issues).toHaveLength(1);
  // The signal fold first, then the lifecycle read that precedes it.
  for (const stream of ["events", "log"] as const) {
    damage("private", stream);
    expect(run(true)).toEqual({ issues: [], told: "[]" });
    expect(run(false).told).not.toBe("[]");
  }
  damage("shared", "log");
  expect(run(true).told).toContain("shared/log/dev-z/");
  expect(run(true).told).not.toContain("private");
  expect(run(false).told).toContain("private/log/dev-z/");
});

test("a detach without the state route is refused by name", () => {
  for (const policy of [undefined, {}]) {
    expect(() => detachStoreSessionRef("unused", "sig-a", "session:gone", policy as never)).toThrow(
      TypeError,
    );
  }
  expect(() => detachStoreSessionRef("unused", "sig-a", "session:gone", {} as never)).toThrow(
    "routeSignalState",
  );
});
