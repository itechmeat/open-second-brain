/**
 * The acceptance checks of the topics work (advice section 8), on an
 * invented store shaped like a month of real work: two features of one
 * project kept for weeks, a feature of a second project, one-off fixes,
 * a decision, and an old batch of topics an earlier release made.
 *
 *  1. One-click trace: the newest history week reaches a feature topic in
 *     one click and its project's hub in one more; a decision reaches its
 *     topic in one click; a topic reaches its hub, its hub its topics.
 *  2. Graph legibility: no page is named `topic` or `archive`; every
 *     living topic has at least two edges (its hub and a week); the old
 *     topics cluster under their project's hub; About me links no topic.
 *  3. Accumulation: a feature stays one topic that gains records on later
 *     days; one-off fixes open no topic and join none; a dormant topic
 *     wakes when a note joins it.
 *
 * The working agent's path is the core of `brain_note` with `topic`
 * (`planNoteTopic`, the note, `attachNoteToTopic`); the nightly side is the
 * planner with the default bar and the content repair `topics-by-project`.
 */
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import { appendBrainNote } from "../../../src/core/brain/notes/note.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { topicsByProjectRule } from "../../../src/core/repairs/rules/topics-by-project.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { topicCandidates } from "../../../src/core/topics/candidates.ts";
import { heldRecordIds } from "../../../src/core/topics/held-records.ts";
import { attachNoteToTopic, planNoteTopic } from "../../../src/core/topics/note-topic.ts";
import { planTopics } from "../../../src/core/topics/plan.ts";
import type { PlanSettings } from "../../../src/core/dream/index.ts";
import { readTopics } from "../../../src/core/topics/read.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { repairsOn } from "../repairs/helpers.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const DAY = 86_400_000;
const NOW = Date.now();
const D = (daysAgo: number): number => NOW - daysAgo * DAY;
const SETTINGS: PlanSettings = {
  minRecords: 5,
  minSessions: 2,
  quietDays: 30,
  minNotes: 3,
  minNoteSessions: 3,
  minNoteDays: 3,
};

let env: StoreEnv;
let store: StoreHandle;
let view: string;
let restoreRepairs: () => void;

beforeEach(() => {
  // The suite switches the content repairs off; this file runs one on purpose.
  restoreRepairs = repairsOn();
  env = makeStoreEnv("o2b-topics-month-", { legacyTree: false });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  view = join(env.parent, "view");
  mkdirSync(view, { recursive: true });
});
afterEach(() => {
  env.cleanup();
  restoreRepairs();
});

let sessions = 0;
/** A note the working agent writes `daysAgo` in project `project`, naming `topic` or none. */
function note(daysAgo: number, project: string, text: string, topic?: string): string {
  sessions += 1;
  const origin = { project, session: `session-${sessions}` };
  const plan = topic === undefined ? null : planNoteTopic(topic, project, env.configPath);
  const res = appendBrainNote({
    platformDirsEnv: processDirsEnv(),
    vault: null,
    text,
    agent: "agent-a",
    now: new Date(D(daysAgo)),
    configPath: env.configPath,
    origin,
  });
  if (plan !== null) {
    const outcome = attachNoteToTopic(plan, res.record_id, {
      configPath: env.configPath,
      agent: "agent-a",
    });
    expect(outcome.attached).toBe(true);
  }
  return res.record_id!;
}

/** A topic the working agent opens for multi-day work, `daysAgo`. */
function open(daysAgo: number, title: string, project: string): string {
  return runTopicAction(
    { action: "create", title, scope: `project:${project}`, private: false },
    { configPath: env.configPath, agent: "agent-a", now: () => D(daysAgo) },
  )["topic"] as string;
}

/** A topic of the old batch: made by the dream long ago, personal, holding notes stamped `project`. */
function oldTopic(daysAgo: number, title: string, project: string | null, notes: number): string {
  const at = D(daysAgo);
  const topic = newUlid(at);
  const write = (input: Parameters<typeof appendRecords>[1][number]): string =>
    appendRecords(store, [input], { now: () => at })[0]!.record.id;
  write({
    partition: "shared",
    stream: "topics",
    kind: "topic-create",
    agent: "dream",
    topic,
    body: { authority: "model", title, scope: "personal" },
  });
  for (let i = 0; i < notes; i++) {
    const id = write({
      partition: "shared",
      stream: "log",
      kind: "log-event",
      agent: "agent-a",
      body: {
        timestamp: new Date(at).toISOString(),
        event_type: "note",
        body: { text: `${title} detail ${i + 1}`, ...(project !== null ? { project } : {}) },
      },
    });
    write({
      partition: "shared",
      stream: "topics",
      kind: "assign",
      agent: "dream",
      topic,
      body: { authority: "model", record: id },
    });
  }
  return topic;
}

function render(): void {
  claimViewWriter(store, { agent: "t", now: () => NOW });
  for (let i = 0; i < 2; i++) {
    runViewPass(store, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: view,
      vault: null,
      agent: "t",
      now: () => NOW + i,
    });
  }
}

function pages(): string[] {
  return readdirSync(view, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) =>
      posix.join(
        ...join(e.parentPath, e.name)
          .slice(view.length + 1)
          .split(/[\\/]/u),
      ),
    )
    .toSorted();
}
const text = (page: string): string => readFileSync(join(view, page), "utf8");
function outgoing(page: string): string[] {
  const out = new Set<string>();
  for (const match of text(page).matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/gu)) {
    out.add(posix.normalize(posix.join(posix.dirname(page), decodeURI(match[1]!))));
  }
  return [...out];
}

interface Month {
  readonly sync: string;
  readonly offline: string;
  readonly billing: string;
  readonly fixes: ReadonlyArray<string>;
  readonly legacy: { readonly atlas: string[]; readonly beta: string; readonly none: string };
}

/** The month of work. */
function seedMonth(): Month {
  const legacy = {
    atlas: [
      oldTopic(45, "Store layout notes", "atlas", 3),
      oldTopic(44, "Store layout questions", "atlas", 2),
    ],
    beta: oldTopic(43, "Invoice numbering", "beta", 2),
    none: oldTopic(42, "Reading list", null, 2),
  };
  const sync = open(26, "Sync engine rewrite", "atlas");
  // The newest record of the month is the feature's, whatever the weekday.
  for (const daysAgo of [26, 24, 20, 17, 13, 9, 5, 2, 0.2]) {
    note(
      daysAgo,
      "atlas",
      `Sync engine: conflict merge step on day ${daysAgo}`,
      "Sync engine rewrite",
    );
  }
  const offline = open(12, "Offline mode", "atlas");
  for (const daysAgo of [12, 8, 3])
    note(daysAgo, "atlas", `Offline cache step ${daysAgo}`, "offline-mode");
  const billing = open(15, "Billing export", "beta");
  for (const daysAgo of [15, 6])
    note(daysAgo, "beta", `Billing export batch ${daysAgo}`, "Billing export");
  // A decision of the sync engine, four days ago, recorded and joined to its topic.
  const decision = appendRecords(
    store,
    [
      {
        partition: "shared",
        stream: "log",
        kind: "log-event",
        agent: "agent-a",
        body: {
          timestamp: new Date(D(4)).toISOString(),
          event_type: "decision-record",
          body: {
            decision: "[[decision-merge-strategy]]",
            title: "Merge strategy",
            chosen: "last writer wins per field",
            project: "atlas",
          },
        },
      },
    ],
    { now: () => D(4) },
  )[0]!.record.id;
  runTopicAction(
    { action: "assign", topic: sync, record: decision },
    { configPath: env.configPath, agent: "agent-a" },
  );
  // One-off fixes: one day each, one session each, no topic named.
  const fixes = [
    note(25, "atlas", "Fixed a typo in the install guide"),
    note(21, "atlas", "Pinned the flaky clock test to a fixed date"),
    note(16, "atlas", "Bumped the yaml dependency for a security fix"),
    note(11, "atlas", "Lint rule for unused imports turned on"),
    note(7, "atlas", "CI cache key now includes the lockfile"),
    note(1, "atlas", "Readme badge points at the new workflow"),
  ];
  return { sync, offline, billing, fixes, legacy };
}

test("a feature stays one topic that gains records for weeks; one-off fixes open nothing", () => {
  const month = seedMonth();
  const read = readTopics(env.configPath);
  // Three features opened by the agent, four old topics: nothing more.
  expect(read.fold.topics.size).toBe(7);
  const held = heldRecordIds(read.fold, month.sync);
  expect(held.length).toBe(10);
  const records = (["shared"] as const).flatMap((p) => [
    ...readStreamRecords(env.storeRoot, p, { stream: "log" }).records,
  ]);
  const days = new Set(
    records.filter((r) => held.includes(r.id)).map((r) => String(r.body["timestamp"]).slice(0, 10)),
  );
  expect(days.size).toBeGreaterThanOrEqual(8);
  // The nightly planner, at the default bar: no group of fixes (one day,
  // one session each), and the feature's records are held, never asked about.
  const candidates = topicCandidates(records, new Set());
  const plan = planTopics(read.fold, candidates, SETTINGS, NOW);
  expect(plan.asks.groups).toEqual([]);
  for (const fix of month.fixes) expect(read.fold.assignments.get(fix) ?? null).toBeNull();
  const asked = new Set(plan.asks.routes.map((r) => r.record));
  for (const id of held) expect(asked.has(id)).toBe(false);
});

test("the old batch joins its project and goes dormant; a note wakes a dormant topic", () => {
  const month = seedMonth();
  const report = runRepairs({
    store,
    rules: [topicsByProjectRule],
    now: () => NOW,
    budgetMs: 60_000,
  });
  expect(report.results[0]!.error).toBeUndefined();
  const fold = readTopics(env.configPath).fold;
  for (const id of month.legacy.atlas) {
    expect([fold.topics.get(id)!.scope, fold.topics.get(id)!.status]).toEqual([
      "project:atlas",
      "dormant",
    ]);
  }
  expect(fold.topics.get(month.legacy.beta)!.scope).toBe("project:beta");
  expect(fold.topics.get(month.legacy.none)!.scope).toBe("personal");
  // The features are alive: neither moved nor dormant.
  expect(fold.topics.get(month.sync)!.status).toBe("active");
  // The agent names a dormant topic of its project: it wakes.
  note(0, "atlas", "Store layout: back to the shard index", "Store layout notes");
  expect(readTopics(env.configPath).fold.topics.get(month.legacy.atlas[0]!)!.status).toBe("active");
});

test("one click from the newest week to a feature and its hub, from a decision to its topic, and the graph is legible", () => {
  const month = seedMonth();
  runRepairs({ store, rules: [topicsByProjectRule], now: () => NOW, budgetMs: 60_000 });
  render();
  const all = pages();
  const names = all.map((p) => p.split("/").at(-1)!);
  expect(names).not.toContain("topic.md");
  expect(names).not.toContain("archive.md");
  const syncPage = "topics/sync-engine-rewrite/sync-engine-rewrite.md";
  const hub = "hubs/atlas.md";
  // 1. The newest week links the feature and the project's hub; the feature links its hub.
  const newest = all.findLast((p) => p.startsWith("history/"))!;
  expect(outgoing(newest)).toContain(syncPage);
  expect(outgoing(newest)).toContain(hub);
  expect(outgoing(syncPage)).toContain(hub);
  expect(text(syncPage)).toContain("## Weeks\n");
  expect(outgoing(syncPage).filter((p) => p.startsWith("history/")).length).toBeGreaterThanOrEqual(
    3,
  );
  // A decision reaches its topic in one click, from the decisions page and from the hub.
  expect(outgoing("decisions.md")).toContain(syncPage);
  expect(text(hub)).toContain("Merge strategy: last writer wins per field");
  // The hub: living features first, the old batch under dormant, no other project's topic.
  const hubText = text(hub);
  expect(hubText.indexOf("## Living topics")).toBeLessThan(hubText.indexOf("## Dormant topics"));
  expect(outgoing(hub)).toContain(syncPage);
  expect(outgoing(hub)).toContain("topics/offline-mode/offline-mode.md");
  expect(outgoing(hub)).toContain("topics/store-layout-notes/store-layout-notes.md");
  expect(hubText).not.toContain("Billing");
  expect(all).toContain("hubs/beta.md");
  // 2. Every living topic has its hub and at least one week; the old ones cluster under their hub.
  const edges = new Map<string, Set<string>>();
  for (const page of all) {
    for (const target of outgoing(page)) {
      expect({ page, target, exists: existsSync(join(view, target)) }).toEqual({
        page,
        target,
        exists: true,
      });
      edges.set(page, (edges.get(page) ?? new Set()).add(target));
      edges.set(target, (edges.get(target) ?? new Set()).add(page));
    }
  }
  for (const page of [
    syncPage,
    "topics/offline-mode/offline-mode.md",
    "topics/billing-export/billing-export.md",
  ]) {
    const neighbours = [...(edges.get(page) ?? [])];
    expect({ page, hub: neighbours.some((p) => p.startsWith("hubs/")) }).toEqual({
      page,
      hub: true,
    });
    expect({ page, week: neighbours.some((p) => p.startsWith("history/")) }).toEqual({
      page,
      week: true,
    });
  }
  for (const id of month.legacy.atlas) {
    const page = all.find((p) => p.startsWith("topics/") && text(p).includes(`topic=${id}`))!;
    expect(outgoing(page)).toContain(hub);
  }
  if (all.includes("about-me.md")) {
    expect(
      outgoing("about-me.md").some((t) => t.startsWith("topics/") || t.startsWith("hubs/")),
    ).toBe(false);
  }
  // An idle render changes no byte.
  const bytes = all.map(text);
  runViewPass(store, {
    pulse: VIEW_PULSE,
    board: VIEW_BOARD,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
    target: view,
    vault: null,
    agent: "t",
    now: () => NOW + 1,
  });
  expect(pages().map(text)).toEqual(bytes);
});
