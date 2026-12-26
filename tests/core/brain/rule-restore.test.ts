/**
 * `o2b brain rules restore`: which rules the pass retired come back, what an
 * apply holds to, and what the write leaves alone. Every rule stands in a
 * brain store and is retired by the pass itself or by the retirement the pass
 * calls; a use another machine made arrives as the records it would send.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import * as fc from "fast-check";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { appendLogEvent } from "../../../src/core/brain/log.ts";
import { openDream } from "../../../src/core/dream/index.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { readStoreEntities } from "../../../src/core/store/read/store-entities.ts";
import { addQuarantine } from "../../../src/core/store/shard-quarantine-write.ts";
import { lineSha256At } from "../../../src/core/store/shard-quarantine.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { dream } from "../../helpers/dream.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { partitionRecords, switchDevice } from "./store-only/fixtures.ts";

setDefaultTimeout(60_000);

const { acceptRestore, applyRestore, loadRestoreOperations, planRestore } =
  await openDream().groups("operations", "restore");
const operations = await loadRestoreOperations();
const { moveToRetired, storePreferenceEntry, writePreference } = await openRules().groups(
  "preferences",
  "dreamPass",
);

const DAY = 24 * 3600 * 1000;
/** When the pass retired the rules, in days after the start. */
const PASS = 200;
const NOW = PASS + 10;
/** The date `n` days after the start. */
const day = (n: number): Date => new Date(Date.parse("2026-01-01T00:00:00Z") + n * DAY);
const iso = (n: number): string => day(n).toISOString();

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** A machine whose memory is in the brain store. */
function machine(options: { readonly files?: boolean } = {}): StoreEnv {
  env = makeStoreEnv("o2b-restore-", { dualWrite: false, legacyTree: options.files === true });
  if (options.files !== true) switchDevice(env.storeRoot);
  return env;
}

interface RuleInput {
  /** The day the rule was confirmed; a trial has none. */
  readonly confirmed?: number;
  /** The day the trial ends. */
  readonly until?: number;
  readonly lastUse?: number;
  readonly authority?: "human" | "agent";
  readonly pinned?: boolean;
  readonly private?: boolean;
  readonly principle?: string;
}

function rule(slug: string, input: RuleInput = {}): void {
  writePreference(
    env!.vault,
    {
      slug,
      topic: `topic ${slug}`,
      principle: input.principle ?? `Words of ${slug}`,
      created_at: iso(0),
      unconfirmed_until: iso(input.until ?? 14),
      status: input.confirmed === undefined ? "unconfirmed" : "confirmed",
      confirmed_at: input.confirmed === undefined ? null : iso(input.confirmed),
      last_evidence_at: input.lastUse === undefined ? null : iso(input.lastUse),
      evidenced_by: [],
      ...(input.pinned === true ? { pinned: true } : {}),
      ...(input.private === true ? { visibility: ["private"] } : {}),
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: env!.configPath,
      authority: input.authority ?? "agent",
    },
  );
}

type Result = "applied" | "violated" | "outdated";

/** The records of a use as they arrive from the machine that made it. */
function use(slug: string, on: number, result: Result = "applied", isPrivate = false): void {
  const artifact = "[[note]]";
  appendLogEvent(
    env!.vault,
    {
      timestamp: iso(on),
      eventType: "apply-evidence",
      body: { preference: `[[pref-${slug}]]`, artifact, agent: "claude", result },
    },
    { storePrivate: isPrivate },
  );
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition: isPrivate ? "private" : "shared",
    stream: "events",
    kind: "preference-evidence",
    agent: "claude",
    body: { preference: `pref-${slug}`, result, artifact },
  });
}

type Reason = Parameters<typeof moveToRetired>[2];

function retire(
  slug: string,
  reason: Reason = "stale-no-evidence",
  options: { readonly by?: "human" | "agent"; readonly on?: number; readonly for?: string } = {},
): void {
  moveToRetired(env!.vault, join(env!.vault, "Brain", "preferences", `pref-${slug}.md`), reason, {
    now: day(options.on ?? PASS),
    retired_by: "[[Brain/log/2026-07-20]]",
    authority: options.by ?? "agent",
    ...(options.for !== undefined ? { superseded_by: options.for } : {}),
  });
}

const pass = (on: number): ReturnType<typeof dream> =>
  dream(env!.vault, { now: day(on), configPath: env!.configPath });

const plan = (rules?: ReadonlyArray<string>, by = operations): ReturnType<typeof planRestore> =>
  planRestore(by, env!.vault, {
    configPath: env!.configPath,
    ...(rules !== undefined ? { rules } : {}),
  });

const held = (slug: string) => storePreferenceEntry(slug, env!.configPath)!;
const fields = (slug: string): Readonly<Record<string, unknown>> => held(slug).state.fields;

/** Restore what a preview lists, `on` that day. */
function restore(rules?: ReadonlyArray<string>, on = NOW): ReturnType<typeof applyRestore> {
  const answer = acceptRestore(operations, env!.vault, {
    configPath: env!.configPath,
    expectHash: plan(rules).hash!,
    ...(rules !== undefined ? { rules } : {}),
  });
  if (!answer.accepted) throw new Error(`refused: ${answer.reason}`);
  return write(answer.plan, on);
}

const write = (accepted: ReturnType<typeof plan>, on = NOW): ReturnType<typeof applyRestore> =>
  applyRestore(operations, env!.vault, accepted, {
    configPath: env!.configPath,
    platformDirsEnv: processDirsEnv(),
    now: day(on),
    agent: "owner",
  });

/** Where a plan puts a rule, and why. */
function classOf(slug: string, by = operations): string {
  const whole = plan(undefined, by);
  const id = `pref-${slug}`;
  const line = whole.restorable.find((each) => each.preference === id);
  if (line !== undefined) return `comes back ${line.status}`;
  const open = whole.undecided.find((each) => each.preference === id);
  return open === undefined ? "not listed" : `needs a decision: ${open.reason}`;
}

/** Why a rule that is named is refused. */
const refusalOf = (slug: string): string | undefined => plan([slug]).refused[0]?.reason;

test("a use the pass had not seen brings an unused rule back, and the preview names it", () => {
  machine();
  rule("late", { confirmed: 10, lastUse: 20 });
  use("late", 20);
  rule("known", { confirmed: 10, lastUse: 20 });
  use("known", 20);
  rule("after", { confirmed: 10 });
  for (const slug of ["late", "known", "after"]) retire(slug);
  use("late", PASS - 7);
  use("after", PASS + 1);
  const whole = plan();
  expect(whole.restorable).toEqual([
    {
      preference: "pref-late",
      reason: "stale-no-evidence",
      retirement: held("late").state.fieldWinners["status"]!,
      retired_at: iso(PASS),
      because: { kind: "use", at: iso(PASS - 7), result: "applied" },
      status: "confirmed",
    },
  ]);
  expect(whole.undecided).toEqual([]);
  expect(refusalOf("known")).toBe("no-later-use");
  expect(refusalOf("after")).toBe("no-later-use");
});

test("a rule the real pass retired is judged by the pass's own decision", () => {
  machine();
  rule("late", { confirmed: 10 });
  rule("known", { confirmed: 10 });
  use("known", 20);
  pass(30);
  pass(PASS);
  expect([fields("late")["status"], fields("known")["status"]]).toEqual(["retired", "retired"]);
  // The pass decides each day it missed: the window of the rule ended on day 100.
  expect(fields("late")["retired_at"]).toBe("2026-04-11T23:59:59.999Z");
  use("late", 95);
  expect([classOf("late"), classOf("known")]).toEqual(["comes back confirmed", "not listed"]);
});

test("a longer window alone brings nothing back", () => {
  machine();
  rule("old", { confirmed: 10, lastUse: 20 });
  use("old", 20);
  rule("late", { confirmed: 10, lastUse: 20 });
  use("late", 20);
  retire("old");
  retire("late");
  use("late", 60);
  const config = operations.loadBrainConfig(env!.vault, env!.configPath);
  const longer = {
    ...operations,
    loadBrainConfig: () => ({ ...config, retire: { ...config.retire, stale_evidence_days: 365 } }),
  };
  expect([classOf("old", longer), classOf("late", longer)]).toEqual([
    "not listed",
    "comes back confirmed",
  ]);
  // With the window of the pass the use from day 60 is too old as well.
  expect(classOf("late")).toBe("not listed");
  expect(refusalOf("late")).toBe("retired-again");
});

test("a late use that broke the rule leaves it retired where the pass would have retired it", () => {
  machine();
  // On trial: the use is in time, but nothing applied the rule.
  rule("trial");
  retire("trial", "expired-unconfirmed", { on: 20 });
  use("trial", 10, "violated");
  // In quarantine: one more violation ends it.
  rule("quarantine", { confirmed: 1, lastUse: 5 });
  for (const on of [2, 3, 4]) use("quarantine", on);
  for (const on of [3, 4, 5]) use("quarantine", on, "violated");
  pass(6);
  expect(fields("quarantine")["status"]).toBe("quarantine");
  retire("quarantine");
  use("quarantine", PASS - 1, "violated");
  expect([classOf("trial"), refusalOf("trial")]).toEqual(["not listed", "retired-again"]);
  expect([classOf("quarantine"), refusalOf("quarantine")]).toEqual(["not listed", "retired-again"]);
});

test("a rule in quarantine that was used comes back into quarantine", () => {
  machine();
  rule("quarantine", { confirmed: 1, lastUse: 5 });
  for (const on of [2, 3, 4]) use("quarantine", on);
  for (const on of [3, 4, 5]) use("quarantine", on, "violated");
  pass(6);
  retire("quarantine");
  use("quarantine", PASS - 1);
  expect(classOf("quarantine")).toBe("comes back quarantine");
  restore();
  expect(fields("quarantine")["status"]).toBe("quarantine");
});

test("a trial comes back for a use in time or a deadline that moved, and for nothing else", () => {
  machine();
  for (const slug of ["in-time", "too-late", "unused", "moved", "moved-short", "after"]) {
    rule(slug);
    retire(slug, "expired-unconfirmed", { on: 20 });
  }
  use("in-time", 13);
  use("too-late", 15);
  use("after", 25);
  // The owner's change of the deadline, made before the pass and read after it.
  const deadline = (slug: string, until: number): void => {
    appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "owner",
      body: {
        authority: "human",
        preference: `pref-${slug}`,
        fields: { unconfirmed_until: iso(until) },
      },
    });
  };
  deadline("moved", 40);
  deadline("moved-short", 17);
  expect(classOf("in-time")).toBe("comes back confirmed");
  expect(classOf("too-late")).toBe("needs a decision: used-after-deadline");
  expect(classOf("unused")).toBe("not listed");
  expect(classOf("moved")).toBe("comes back unconfirmed");
  expect(classOf("moved-short")).toBe("not listed");
  expect(classOf("after")).toBe("not listed");
  expect(plan(["moved"]).restorable[0]!.because).toEqual({ kind: "deadline", at: iso(40) });
});

test("what needs the owner's decision is listed and never restored", () => {
  machine();
  rule("violated", { confirmed: 10 });
  retire("violated", "quarantine-violated");
  rule("outdated", { confirmed: 10 });
  retire("outdated", "superseded-by-context");
  rule("called-outdated", { confirmed: 10 });
  retire("called-outdated");
  // A retired page of an older release, taken over with no life before it.
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "events",
    kind: "preference-set",
    agent: "claude",
    body: {
      authority: "agent",
      preference: "pref-no-life",
      fields: {
        principle: "Words",
        topic: "t",
        status: "retired",
        retired_at: iso(PASS),
        retired_reason: "stale-no-evidence",
      },
    },
  });
  for (const slug of ["violated", "outdated", "called-outdated", "no-life"]) use(slug, PASS - 7);
  use("called-outdated", PASS - 5, "outdated");
  const whole = plan();
  expect(whole.restorable).toEqual([]);
  expect(whole.undecided.map((each) => [each.preference, each.reason])).toEqual([
    ["pref-called-outdated", "called-outdated"],
    ["pref-no-life", "no-life-before"],
    ["pref-outdated", "retired-as-outdated"],
    ["pref-violated", "retired-for-violations"],
  ]);
  expect(whole.hash).toBeNull();
  expect(refusalOf("violated")).toBe("retired-for-violations");
});

test("what the owner or another rule ended is never listed, and named it is refused", () => {
  machine();
  for (const slug of ["rejected", "owner-retired", "merged", "rebutted", "replaced", "removed"]) {
    rule(slug, { confirmed: 10 });
  }
  rule("live", { confirmed: 10 });
  retire("rejected", "user-rejected", { by: "human" });
  retire("owner-retired", "stale-no-evidence", { by: "human" });
  retire("merged", "merged-into", { for: "[[pref-live]]" });
  retire("rebutted", "rebutted");
  retire("replaced", "stale-no-evidence", { for: "[[pref-live]]" });
  retire("removed");
  for (const slug of ["rejected", "owner-retired", "merged", "rebutted", "replaced", "removed"]) {
    use(slug, PASS - 7);
  }
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "events",
    kind: "preference-remove",
    agent: "claude",
    body: { authority: "agent", preference: "pref-removed" },
  });
  const whole = plan();
  expect([whole.restorable, whole.undecided]).toEqual([[], []]);
  const refused = plan(["rejected", "owner-retired", "merged", "rebutted", "replaced"]).refused;
  expect(refused.map((each) => [each.preference, each.reason])).toEqual([
    ["pref-merged", "ended-by-another-rule"],
    ["pref-owner-retired", "ended-by-the-owner"],
    ["pref-rebutted", "ended-by-another-rule"],
    ["pref-rejected", "ended-by-the-owner"],
    ["pref-replaced", "ended-by-another-rule"],
  ]);
  expect(refusalOf("removed")).toBe("unknown");
  expect(refusalOf("live")).toBe("not-retired");
});

test("an apply needs the hash of the plan as it is, and the hash leaves the time of the run out", () => {
  machine();
  rule("one", { confirmed: 10 });
  rule("two", { confirmed: 10 });
  retire("one");
  retire("two");
  use("one", PASS - 7);
  const first = plan();
  expect(plan().hash).toBe(first.hash);
  use("two", PASS - 7);
  const accept = (expectHash: string) =>
    acceptRestore(operations, env!.vault, { configPath: env!.configPath, expectHash });
  expect(accept(first.hash!)).toMatchObject({ accepted: false, reason: "other-plan" });
  expect(accept("")).toMatchObject({ accepted: false, reason: "other-plan" });
  const second = plan();
  expect(second.hash).not.toBe(first.hash);
  expect(accept(second.hash!)).toMatchObject({ accepted: true });
  // The names chosen are part of the plan.
  expect(plan(["one"]).hash).toBe(first.hash);
  // Nothing was written by a preview or a refusal.
  expect([fields("one")["status"], fields("two")["status"]]).toEqual(["retired", "retired"]);
});

test("a named rule that cannot come back refuses the whole apply", () => {
  machine();
  rule("one", { confirmed: 10 });
  rule("unused", { confirmed: 10 });
  retire("one");
  retire("unused");
  use("one", PASS - 7);
  const both = plan(["pref-one", "ret-unused"]);
  expect(both.restorable.map((each) => each.preference)).toEqual(["pref-one"]);
  expect(both.refused).toEqual([{ preference: "pref-unused", reason: "no-later-use" }]);
  expect(both.hash).toBeNull();
});

test("a rejection after the preview refuses the apply", () => {
  machine();
  rule("one", { confirmed: 10 });
  retire("one");
  use("one", PASS - 7);
  const { hash } = plan();
  rejectElsewhere("one");
  const answer = acceptRestore(operations, env!.vault, {
    configPath: env!.configPath,
    expectHash: hash!,
  });
  expect(answer).toMatchObject({ accepted: false, reason: "other-plan" });
  expect(fields("one")["status"]).toBe("retired");
});

/** The owner's rejection, as it arrives from another machine. */
function rejectElsewhere(slug: string): void {
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "events",
    kind: "preference-set",
    agent: "owner",
    body: {
      authority: "human",
      preference: `pref-${slug}`,
      fields: { status: "retired", retired_at: iso(PASS + 1), retired_reason: "user-rejected" },
    },
  });
}

test("a retirement that changed between two rules leaves that rule alone and names it", () => {
  machine();
  for (const slug of ["one", "two", "three"]) {
    rule(slug, { confirmed: 10 });
    retire(slug);
    use(slug, PASS - 7);
  }
  const accepted = plan();
  rejectElsewhere("two");
  expect(write(accepted)).toEqual({
    restored: ["pref-one", "pref-three"],
    left: [{ preference: "pref-two", reason: "changed" }],
  });
  expect(fields("two")["retired_reason"]).toBe("user-rejected");
});

test("a run that stopped is finished by a new preview", () => {
  machine();
  for (const slug of ["one", "two", "three"]) {
    rule(slug, { confirmed: 10 });
    retire(slug);
    use(slug, PASS - 7);
  }
  const accepted = plan();
  const stopping = {
    ...operations,
    restoreRule: ((...args) => {
      if (args[1].preference === "pref-three") throw new Error("the disk is gone");
      return operations.restoreRule(...args);
    }) as typeof operations.restoreRule,
  };
  expect(() =>
    applyRestore(stopping, env!.vault, accepted, {
      configPath: env!.configPath,
      platformDirsEnv: processDirsEnv(),
      now: day(NOW),
      agent: "owner",
    }),
  ).toThrow("the disk is gone");
  expect(plan().restorable.map((each) => each.preference)).toEqual(["pref-three", "pref-two"]);
});

test("a rule returns as it was, and its words stay whose they were", () => {
  machine();
  rule("agents", { confirmed: 10, lastUse: 20 });
  rule("owners", { confirmed: 10, lastUse: 20, authority: "human" });
  for (const slug of ["agents", "owners"]) {
    use(slug, 20);
    const before = fields(slug);
    retire(slug);
    use(slug, PASS - 7);
    const wordsOf = held(slug).state.fieldWinners["principle"];
    restore([slug]);
    const now = held(slug);
    expect(now.state.fields["status"]).toBe("confirmed");
    expect(now.state.fields["confirmed_at"]).toBe(iso(NOW).replace(".000Z", "Z"));
    for (const name of ["principle", "topic", "created_at", "last_evidence_at", "tags"]) {
      expect([name, now.state.fields[name]]).toEqual([name, before[name]]);
    }
    for (const name of ["retired_at", "retired_reason", "retired_by"]) {
      expect([name, now.state.fields[name]]).toEqual([name, null]);
    }
    expect(now.state.counters.applied_count).toBe(2);
    expect(now.state.fieldWinners["principle"]).toBe(wordsOf!);
  }
});

test("the owner's part of the restore speaks of the end of the retirement alone", () => {
  machine();
  rule("one", { confirmed: 10 });
  retire("one");
  use("one", PASS - 7);
  restore();
  const human = held("one").state.history.filter((r) => r.body["authority"] === "human");
  expect(human.map((r) => r.body)).toMatchObject([
    { preference: "pref-one", fields: { retired_at: null }, state_only: true },
  ]);
  // Who may remove the rule is as before: an agent, which wrote it.
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "events",
    kind: "preference-remove",
    agent: "claude",
    body: { authority: "agent", preference: "pref-one" },
  });
  expect(storePreferenceEntry("one", env!.configPath)).toBeUndefined();
});

test("the restored rule has a whole window before it, and the pass can retire it again", () => {
  machine();
  rule("one", { confirmed: 10 });
  retire("one");
  use("one", PASS - 85);
  // Used in time a long time ago.
  rule("trial");
  retire("trial", "expired-unconfirmed", { on: 20 });
  use("trial", 13);
  restore();
  expect(pass(NOW + 1).retired).toEqual([]);
  expect([fields("one")["status"], fields("trial")["status"]]).toEqual(["confirmed", "confirmed"]);
  expect(pass(NOW + 89).retired).toEqual([]);
  expect(
    pass(NOW + 92)
      .retired.map((each) => each.id)
      .toSorted(),
  ).toEqual(["ret-one", "ret-trial"]);
  // Retired once more, it is judged by its new life.
  expect(classOf("one")).toBe("not listed");
  use("one", NOW + 50);
  expect(classOf("one")).toBe("comes back confirmed");
});

test("a trial whose deadline moved begins anew and is confirmed by a use in time", () => {
  machine();
  rule("moved", { authority: "human" });
  retire("moved", "expired-unconfirmed", { on: 20 });
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "events",
    kind: "preference-set",
    agent: "owner",
    body: {
      authority: "human",
      preference: "pref-moved",
      fields: { unconfirmed_until: iso(40) },
    },
  });
  restore(undefined, 100);
  const trial = operations.loadBrainConfig(env!.vault, env!.configPath).dream
    .unconfirmed_window_days;
  expect([fields("moved")["status"], fields("moved")["unconfirmed_until"]]).toEqual([
    "unconfirmed",
    iso(100 + trial).replace(".000Z", "Z"),
  ]);
  expect(pass(101).retired).toEqual([]);
  use("moved", 102);
  pass(103);
  expect(fields("moved")["status"]).toBe("confirmed");
});

test("a private rule comes back without a word of it in the shared partition", () => {
  machine();
  rule("secret", { confirmed: 10, private: true, principle: "Lavande bleue du matin" });
  retire("secret");
  // A private use counts for a private rule only.
  use("secret", PASS - 7, "applied", true);
  rule("open", { confirmed: 10 });
  retire("open");
  use("open", PASS - 7, "applied", true);
  expect([classOf("secret"), classOf("open")]).toEqual(["comes back confirmed", "not listed"]);
  restore();
  expect(fields("secret")["status"]).toBe("confirmed");
  expect(held("secret").private).toBe(true);
  const shared = JSON.stringify(partitionRecords(env!.storeRoot, "shared"));
  expect(shared).not.toContain("Lavande");
  expect(shared).not.toContain("pref-secret");
});

test("a rule made private after the preview is restored where it lies now", () => {
  machine();
  rule("one", { confirmed: 10 });
  retire("one");
  use("one", PASS - 7);
  const accepted = plan();
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition: "private",
    stream: "events",
    kind: "preference-set",
    agent: "owner",
    body: { authority: "agent", preference: "pref-one", fields: { visibility: ["private"] } },
  });
  const before = partitionRecords(env!.storeRoot, "shared").length;
  expect(write(accepted).restored).toEqual(["pref-one"]);
  expect(fields("one")["status"]).toBe("confirmed");
  expect(partitionRecords(env!.storeRoot, "shared").length).toBe(before);
});

test("a rule with a private history leaves the pages' partition with its state restored", () => {
  machine();
  rule("one", { confirmed: 10 });
  // A private note about the rule beside its shared version.
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition: "private",
    stream: "events",
    kind: "preference-set",
    agent: "claude",
    body: { authority: "agent", preference: "pref-one", fields: { how_to_apply: "Lavande" } },
  });
  retire("one");
  use("one", PASS - 7, "applied", true);
  restore();
  const shared = partitionRecords(env!.storeRoot, "shared").filter(
    (r) => r.kind === "preference-set" && r.body["state_only"] === true,
  );
  expect(shared.slice(-2).map((r) => [r.body["authority"], r.body["fields"]])).toEqual([
    ["human", { retired_at: null }],
    ["agent", { confirmed_at: iso(NOW).replace(".000Z", "Z"), status: "confirmed" }],
  ]);
});

test("the log holds one event with the id of the rule and no word of it", () => {
  machine();
  rule("one", { confirmed: 10 });
  retire("one");
  use("one", PASS - 7);
  restore();
  const events = partitionRecords(env!.storeRoot, "shared").filter(
    (r) => r.kind === "log-event" && r.body["event_type"] === "restore",
  );
  expect(events.map((r) => r.body["body"])).toMatchObject([
    { preference: "[[pref-one]]", agent: "owner" },
  ]);
  expect(JSON.stringify(events)).not.toContain("Words of one");
});

test("a part of the store that cannot be read is named, and the apply is refused", () => {
  machine();
  rule("one", { confirmed: 10 });
  retire("one");
  use("one", PASS - 7);
  const { hash } = plan();
  // A damaged line in the middle of a file of another machine.
  const other = openStore({ root: env!.storeRoot, device: "dev-b" });
  const note = (n: number) =>
    appendRecord(
      other,
      { partition: "shared", stream: "events", kind: "note", agent: "claude", body: { n } },
      { now: () => day(PASS).getTime() },
    ).path;
  const path = [1, 2, 3].map(note)[0]!;
  writeFileSync(path, readFileSync(path, "utf8").replace('"n":2', '"n":20'));
  expect(plan().unreadable).toEqual([expect.stringContaining("events/dev-b/2026-07.jsonl")]);
  expect(
    acceptRestore(operations, env!.vault, { configPath: env!.configPath, expectHash: hash! }),
  ).toMatchObject({ accepted: false, reason: "unreadable" });
});

test("a part of the log that cannot be read is named: it may hold a use that says no", () => {
  machine();
  rule("one", { confirmed: 10 });
  retire("one");
  use("one", PASS - 7);
  const { hash } = plan();
  // The uses of another machine; the middle one calls the rule outdated, then its line is damaged.
  const other = openStore({ root: env!.storeRoot, device: "dev-b" });
  const note = (n: number) =>
    appendRecord(
      other,
      {
        partition: "shared",
        stream: "log",
        kind: "log-event",
        agent: "claude",
        body: {
          timestamp: iso(PASS - 5 + n / 100),
          event_type: "apply-evidence",
          body: {
            preference: "[[pref-one]]",
            artifact: `[[n${n}]]`,
            agent: "claude",
            result: n === 2 ? "outdated" : "applied",
          },
        },
      },
      { now: () => day(PASS).getTime() },
    ).path;
  const path = [1, 2, 3].map(note)[0]!;
  expect(classOf("one")).toBe("needs a decision: called-outdated");
  writeFileSync(path, readFileSync(path, "utf8").replace("[[n2]]", "[[n20]]"));
  expect(plan()).toMatchObject({
    unreadable: [expect.stringContaining("log/dev-b/2026-07.jsonl")],
    hash: null,
  });
  expect(
    acceptRestore(operations, env!.vault, { configPath: env!.configPath, expectHash: hash! }),
  ).toMatchObject({ accepted: false, reason: "unreadable" });
});

test("a use whose text has not arrived is named: it may say no", () => {
  machine();
  rule("one", { confirmed: 10 });
  retire("one");
  use("one", PASS - 7);
  expect(plan().hash).not.toBeNull();
  const root = partitionDir(env!.storeRoot, "shared");
  const { path } = appendRecord(
    openStore({ root: env!.storeRoot, device: "dev-b" }),
    {
      partition: "shared",
      stream: "log",
      kind: "log-event",
      agent: "claude",
      body: {
        timestamp: iso(PASS - 5),
        event_type: "apply-evidence",
        body: {
          preference: "[[pref-one]]",
          artifact: `[[${"n".repeat(20_000)}]]`,
          agent: "claude",
          result: "outdated",
        },
      },
    },
    { now: () => day(PASS).getTime() },
  );
  expect(classOf("one")).toBe("needs a decision: called-outdated");
  renameSync(join(root, "blobs"), join(env!.parent, "blobs-aside"));
  addQuarantine(env!.storeRoot, {
    partition: "shared",
    shard: relative(root, path).split("\\").join("/"),
    offset: 0,
    sha256: lineSha256At(path, 0, root)!,
    kind: "blob-pending",
    reason: "test",
  });
  expect(plan()).toMatchObject({
    unreadable: ["records whose text has not arrived"],
    hash: null,
  });
});

/** The owner moves the deadline of a trial, on another machine. */
function moveDeadline(slug: string, until: number): void {
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "events",
    kind: "preference-set",
    agent: "owner",
    body: {
      authority: "human",
      preference: `pref-${slug}`,
      fields: { unconfirmed_until: iso(until) },
    },
  });
}

for (const [when, on, arrives] of [
  ["dated after the retirement", 25, "before the restore"],
  ["dated before the retirement", 15, "after the restore"],
] as const) {
  test(`a trial brought back keeps its whole window, with a use ${when} that arrives ${arrives}`, () => {
    machine();
    rule("moved");
    retire("moved", "expired-unconfirmed", { on: 20 });
    moveDeadline("moved", 40);
    if (arrives === "before the restore") use("moved", on);
    expect(classOf("moved")).toBe("comes back unconfirmed");
    restore(undefined, 150);
    expect(fields("moved")["status"]).toBe("unconfirmed");
    if (arrives === "after the restore") use("moved", on);
    // Both uses are older than the window of a rule nobody uses.
    expect(pass(151).retired).toEqual([]);
    expect(fields("moved")).toMatchObject({
      status: "confirmed",
      confirmed_at: iso(150).replace(".000Z", "Z"),
    });
    expect(pass(200).retired).toEqual([]);
    expect(pass(260).retired).toHaveLength(1);
  });
}

test("a pinned rule comes back with a use that is older than its window", () => {
  machine();
  rule("one", { confirmed: 10, pinned: true });
  retire("one");
  use("one", 50);
  expect(classOf("one")).toBe("comes back confirmed");
});

test.each([
  ["marks nothing seen", false],
  ["leaves the marks to the next read that makes them", true],
])("the look before a plan %s", async (_title, isReadAfter) => {
  const { holdsRuleRetiredUnused } = await openRules().groups("preferencePages");
  machine();
  rule("one", { confirmed: 10 });
  readStoreEntities();
  // A file of another machine arrives, and the look is the first to read it.
  const { path } = appendRecord(openStore({ root: env!.storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "events",
    kind: "note",
    agent: "claude",
    body: { n: 1 },
  });
  expect(holdsRuleRetiredUnused(env!.vault, env!.configPath)).toBe(false);
  if (isReadAfter) readStoreEntities();
  unlinkSync(path);
  const gone = isReadAfter ? [expect.stringContaining("events/dev-b/")] : [];
  expect(readStoreEntities()!.unreadable).toEqual(gone);
});

test("the look before a plan takes the reason from the retirement that holds", async () => {
  const { holdsRuleRetiredUnused } = await openRules().groups("preferencePages");
  machine();
  rule("one", { confirmed: 10 });
  const holds = () => holdsRuleRetiredUnused(env!.vault, env!.configPath);
  expect(holds()).toBe(false);
  // A rejection of another life left its word at the owner's authority.
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "events",
    kind: "preference-set",
    agent: "owner",
    body: {
      authority: "human",
      preference: "pref-one",
      fields: { retired_reason: "user-rejected" },
    },
  });
  retire("one");
  expect(fields("one")["retired_reason"]).toBe("user-rejected");
  expect(holds()).toBe(true);
});

test("a machine without the brain store is refused by name", () => {
  machine({ files: true });
  expect(() => plan()).toThrow("is not in the brain store");
});

const T = 200;
const RULES = 90;
const LIFE = fc.record({
  trial: fc.boolean(),
  /** The day it was confirmed, or its trial ended. */
  begun: fc.integer({ min: 20, max: T - 5 }),
  known: fc.option(fc.integer({ min: 1, max: T - 1 }), { nil: null }),
  late: fc.array(
    fc.record({
      on: fc.integer({ min: 1, max: T + 30 }),
      result: fc.constantFrom<Result>("applied", "applied", "applied", "violated"),
    }),
    { maxLength: 2 },
  ),
});

/**
 * The pass retires what it retires at day {@link T}. Then the late uses
 * arrive, and a brain that held them from the start is given to the pass at
 * the same time, with the window of today.
 */
test("a restorable rule is one the pass would have kept with the uses it holds now", async () => {
  const lives = await fc.sample(LIFE, { numRuns: RULES, seed: 20261225 });
  const known = (life: (typeof lives)[number]): number | null =>
    life.known === null || (life.trial && life.known <= life.begun) ? null : life.known;
  const write = (life: (typeof lives)[number], index: number): void => {
    const before = known(life);
    rule(`r${index}`, {
      ...(life.trial ? { until: life.begun } : { confirmed: life.begun }),
      ...(before !== null ? { lastUse: before } : {}),
    });
    if (before !== null) use(`r${index}`, before);
  };
  const longer = (days: number) => {
    const config = operations.loadBrainConfig(env!.vault, env!.configPath);
    return {
      loadBrainConfig: () => ({
        ...config,
        retire: { ...config.retire, stale_evidence_days: days },
      }),
    };
  };
  const WINDOW = 120;

  machine();
  lives.forEach(write);
  const first = dream(env!.vault, { now: day(T), configPath: env!.configPath });
  const retired = new Set(first.retired.map((each) => each.id.replace(/^ret-/, "")));
  lives.forEach((life, index) => {
    for (const each of life.late) use(`r${index}`, each.on, each.result);
  });
  const listed = new Set(
    planRestore({ ...operations, ...longer(WINDOW) }, env!.vault, {
      configPath: env!.configPath,
    }).restorable.map((each) => each.preference.replace(/^pref-/, "")),
  );
  env!.cleanup();

  machine();
  lives.forEach(write);
  lives.forEach((life, index) => {
    for (const each of life.late) if (each.on <= T) use(`r${index}`, each.on, each.result);
  });
  const { testDreamOperations } = await import("../../helpers/dream-operations.ts");
  const again = dream(env!.vault, {
    now: day(T),
    configPath: env!.configPath,
    dryRun: true,
    operations: { ...testDreamOperations, ...longer(WINDOW) },
  });
  const stillRetired = new Set(again.retired.map((each) => each.id.replace(/^(ret|pref)-/, "")));

  const seen = { back: 0, "only the window": 0, "retired again": 0, "never retired": 0 };
  lives.forEach((life, index) => {
    const slug = `r${index}`;
    const inTime = life.late.some(
      (each) => each.on <= T && (life.trial ? each.on <= life.begun : each.on > (known(life) ?? 0)),
    );
    const kept = retired.has(slug) && !stillRetired.has(slug);
    expect([slug, life, listed.has(slug)]).toEqual([slug, life, kept && inTime]);
    if (!retired.has(slug)) seen["never retired"] += 1;
    else if (!kept) seen["retired again"] += 1;
    else if (!inTime) seen["only the window"] += 1;
    else seen.back += 1;
  });
  for (const [situation, times] of Object.entries(seen)) {
    expect([situation, times >= 3]).toEqual([situation, true]);
  }
});
