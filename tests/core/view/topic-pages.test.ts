/**
 * Topic pages, reports and sources in the human view (task 3.2, spec
 * `topics`): `topics/<name>/<name>.md` rendered through the phase 2
 * render protocol in the fixed section order, the page budget with its
 * companion archive `<name>-archive.md`, a rename that keeps the page, the
 * user's edits landing as human topic records, and `reports/` and
 * `sources/` pages from their lane entries. Snapshots in English, also
 * under a `view.language` an earlier release stored.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readPartition } from "../../../src/core/store/state-digest.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { topicFolders } from "../../helpers/view-topics.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { rec as foldRecord } from "../store/fixtures/fold-records.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { seedLaneEntry, seedLaneRemove, seedSetting, seedTopicRecord } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
let clock = T0;
const now = () => clock;

let m: Machines;
let a: StoreHandle;
let topic: string;
let other: string;

beforeEach(() => {
  clock = T0;
  m = makeMachines(["dev-a", "dev-b"]);
  a = m.open("dev-a");
  topic = newUlid(T0);
  other = newUlid(T0 + 1);
});
afterEach(() => m.cleanup());

type Opts = Parameters<typeof seedTopicRecord>[5] & { topic?: string; on?: StoreHandle };
function rec(kind: string, body: Record<string, unknown>, opts: Opts = {}): string {
  clock += 60_000;
  return seedTopicRecord(opts.on ?? a, clock, kind, opts.topic ?? topic, body, opts);
}

function createTopic(extra: Record<string, unknown> = {}, opts: Opts = {}): void {
  rec(
    "topic-create",
    {
      title: "Brain store",
      scope: "project:o2b",
      goal: "Move machine data out of the vault",
      ...extra,
    },
    { authority: "human", ...opts },
  );
}

function render(passes = 2): void {
  claimViewWriter(a, { agent: "t", now });
  for (let i = 0; i < passes; i++) {
    clock += 1000;
    runViewPass(a, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: m.view("dev-a"),
      vault: null,
      agent: "t",
      now,
    });
  }
}

const view = (rel = "") => join(m.view("dev-a"), ...rel.split("/").filter(Boolean));
function page(rel: string): string {
  return readFileSync(view(rel), "utf8").replaceAll(a.storeId, "<store>").replaceAll(topic, "<id>");
}
const topicDir = "topics/brain-store";
const topicPage = `${topicDir}/brain-store.md`;
const archivePage = `${topicDir}/brain-store-archive.md`;

function seedFull(): void {
  createTopic({ description: "Store outside the vault" });
  rec("topic-create", { title: "Docs", scope: "project:o2b" }, { topic: other });
  rec("milestone", { item: "m1", text: "Store core" });
  rec("milestone", { item: "m2", text: "Migration" });
  rec("milestone", { item: "m3", text: "Topics" });
  rec("milestone-done", { milestone: "m1", evidence: "PR 289 merged" });
  rec("milestone-done", { milestone: "m2" }, { authority: "model" });
  rec("decision", { text: "Monthly shards per device", serves: ["m1"] });
  rec("open-question", { text: "Where do phones get the view?" });
  rec("log-entry", { text: "Ran the tests and they passed", class: "routine" });
  rec("log-entry", { text: "Sync conflicts on pinned.md", class: "blocker" });
  rec("log-entry", { text: "One file per writer", class: "rejected", reason: "devices churn" });
  rec("topic-goal", { goal: "Ship it all" }, { agent: "planner" });
  rec("link", { to: other });
}

describe("topic pages", () => {
  test("a new topic: title, the goal in the description's place, Status: Active, related, no empty section", () => {
    createTopic();
    render();
    expect(page(topicPage)).toBe(
      [
        `<!-- open-second-brain-view store=<store> page=${topicPage} topic=<id> -->`,
        "",
        "# Brain store",
        "",
        "Move machine data out of the vault",
        "",
        "Status: Active",
        "",
        "Opened 2026-11-02",
        "",
        "## Related",
        "",
        "- Project: [o2b](../../hubs/o2b.md)",
        "",
      ].join("\n"),
    );
  });

  test("English snapshot: fixed section order, earned log only, proposals as open questions", () => {
    seedFull();
    render();
    expect(page(topicPage)).toBe(
      [
        `<!-- open-second-brain-view store=<store> page=${topicPage} topic=<id> -->`,
        "",
        "# Brain store",
        "",
        "Store outside the vault",
        "",
        "Status: Active",
        "",
        "Opened 2026-11-02",
        "",
        "## Goal",
        "",
        "Move machine data out of the vault",
        "",
        "## Milestones",
        "",
        "- [ ] Migration (looks done, confirm)",
        "- [ ] Topics",
        "- [x] Store core (done 2026-11-02)",
        "",
        "## Decisions",
        "",
        "- Monthly shards per device (serves: Store core)",
        "",
        "## Open questions",
        "",
        "- Where do phones get the view?",
        "- Goal proposed by planner: Ship it all",
        "",
        "## Log",
        "",
        "- 2026-11-02, rejected approach: One file per writer, because devices churn",
        "- 2026-11-02, blocker: Sync conflicts on pinned.md",
        "",
        "## Related",
        "",
        "- Project: [o2b](../../hubs/o2b.md)",
        "- [Docs](../docs/docs.md)",
        "",
      ].join("\n"),
    );
  });

  test("a view.language an earlier release stored changes nothing: generated prose stays English", () => {
    seedSetting(a, T0, "view.language", "fr");
    seedFull();
    render();
    const lines = page(topicPage).split("\n");
    for (const line of [
      "Status: Active",
      "## Goal",
      "## Milestones",
      "- [x] Store core (done 2026-11-02)",
      "- 2026-11-02, rejected approach: One file per writer, because devices churn",
      "## Related",
    ])
      expect(lines).toContain(line);
  });

  test("budget overflow: the oldest done milestones and log entries move to the archive page", () => {
    createTopic();
    for (let i = 1; i <= 12; i++) {
      rec("milestone", { item: `m${i}`, text: `Milestone ${i}` });
      rec("milestone-done", { milestone: `m${i}` }, { authority: "human" });
    }
    for (let i = 1; i <= 17; i++) rec("log-entry", { text: `Blocker ${i}`, class: "blocker" });
    render();
    const main = page(topicPage);
    expect(main.match(/^- \[x\]/gm)!.length).toBe(10);
    expect(main.match(/, blocker: /g)!.length).toBe(15);
    expect(main).not.toContain("Milestone 1 ");
    expect(main).not.toContain("Blocker 2\n");
    expect(main.trimEnd().endsWith("- [Older entries](brain-store-archive.md)")).toBe(true);
    expect(page(archivePage)).toBe(
      [
        `<!-- open-second-brain-view store=<store> page=${archivePage} topic=<id> -->`,
        "",
        "# Brain store: archive",
        "",
        "Entries that moved off the topic page, newest first.",
        "",
        "[Back to the topic](brain-store.md)",
        "",
        "## Milestones",
        "",
        "- [x] Milestone 2 (done 2026-11-02)",
        "- [x] Milestone 1 (done 2026-11-02)",
        "",
        "## Log",
        "",
        "- 2026-11-02, blocker: Blocker 2",
        "- 2026-11-02, blocker: Blocker 1",
        "",
      ].join("\n"),
    );
  });

  test("a rename keeps the page where it is, its id and the user's companion files", () => {
    createTopic();
    rec("decision", { text: "Keep JSONL" });
    render();
    writeFileSync(view(`${topicDir}/notes.md`), "my notes\n");
    rec("topic-rename", { title: "Store and topics" }, { authority: "human" });
    render(1);
    // The name is the first title's: links into the page stay whole.
    expect(readdirSync(view("topics"))).toEqual(["brain-store"]);
    expect(readdirSync(view(topicDir)).toSorted()).toEqual(["brain-store.md", "notes.md"]);
    const text = page(topicPage);
    expect(text).toContain("topic=<id> -->");
    expect(text).toContain("# Store and topics");
    expect(text).toContain("- Keep JSONL");
  });

  test("the user's goal on the page wins, and a later agent goal shows as its open question", () => {
    createTopic();
    render();
    const path = view(topicPage);
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace("Move machine data out of the vault", "Ship phase 3"),
    );
    render(1);
    rec("topic-goal", { goal: "Ship everything at once" }, { agent: "planner" });
    render(1);
    const goals = readPartition(join(m.root("dev-a"), "shared"))
      .flatMap((s) => s.records)
      .filter((r) => r.kind === "topic-goal")
      .map((r) => [r.body["authority"], r.body["goal"], r.topic]);
    expect(goals).toEqual([
      ["human", "Ship phase 3", topic],
      ["agent", "Ship everything at once", topic],
    ]);
    const text = page(topicPage);
    expect(text).toContain("# Brain store\n\nShip phase 3\n");
    expect(text).toContain("- Goal proposed by planner: Ship everything at once");
  });

  test("an item the user deletes or adds on the page becomes a human topic record", () => {
    createTopic();
    rec("decision", { item: "d1", text: "Keep JSONL" });
    rec("decision", { item: "d2", text: "Use SQLite" });
    render();
    const path = view(topicPage);
    const edit = (from: string, to: string): void => {
      writeFileSync(path, readFileSync(path, "utf8").replace(from, to));
      render(1);
    };
    edit("- Keep JSONL\n", "");
    edit("- Use SQLite\n", "- Use SQLite\n- Mirror nothing to phones\n");
    const records = readPartition(join(m.root("dev-a"), "shared")).flatMap((s) => s.records);
    const fold = foldTopics(records).topics.get(topic)!;
    expect(fold.items.map((i) => [i.text, i.author.authority])).toEqual([
      ["Use SQLite", "agent"],
      ["Mirror nothing to phones", "human"],
    ]);
    expect(page(topicPage)).toContain("## Decisions\n\n- Mirror nothing to phones\n- Use SQLite\n");
  });

  test("a status the view does not name is refused in the render report, stored nowhere, and the page shows the topic's status", () => {
    createTopic();
    render();
    const path = view(topicPage);
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace("Status: Active", "Status: someday (resolved 2026-12-11)"),
    );
    clock += 1000;
    const report = runViewPass(a, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: m.view("dev-a"),
      vault: null,
      agent: "t",
      now,
    });
    expect(report.status).toBe("rendered");
    const own =
      report.status === "rendered" ? report.pages.find((p) => p.page === topicPage) : undefined;
    expect(own).toMatchObject({ status: "written", ingested: 0 });
    expect(own?.detail).toBe(
      "an edit was not applied and is kept for o2b view recover: the status line names no " +
        "status; write Status: followed by one of Active, Waiting, Blocked, On hold, Done, Closed",
    );
    const records = readPartition(join(m.root("dev-a"), "shared")).flatMap((s) => s.records);
    expect(
      records.filter((r) => r.kind === "view-correction" || r.kind === "topic-status"),
    ).toEqual([]);
    expect(foldTopics(records).topics.get(topic)!.status).toBe("active");
    render(1);
    expect(page(topicPage)).toContain("\nStatus: Active\n");
    expect(page(topicPage)).not.toContain("someday");
  });

  test("a milestone unticked on the page is open again on the next render", () => {
    createTopic();
    rec("milestone", { item: "m1", text: "Store core" });
    rec("milestone-done", { milestone: "m1" }, { authority: "human" });
    render();
    const path = view(topicPage);
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace("- [x] Store core (done 2026-11-02)", "- [ ] Store core"),
    );
    render(2);
    expect(page(topicPage)).toContain("## Milestones\n\n- [ ] Store core\n");
  });

  test("two machines' events for one topic land on one page, with no conflict copy", () => {
    createTopic();
    const b = m.open("dev-b");
    rec("log-entry", { text: "Found on A", class: "blocker" });
    rec("log-entry", { text: "Found on B", class: "reframing" }, { on: b });
    render();
    m.sync();
    render();
    expect(page(topicPage)).toContain(
      "## Log\n\n- 2026-11-02, reframing: Found on B\n- 2026-11-02, blocker: Found on A\n",
    );
    expect(readdirSync(view(topicDir))).toEqual(["brain-store.md"]);
  });

  test("a merged topic's page is removed; its items and name show on the topic it joined", () => {
    createTopic();
    rec(
      "topic-create",
      { title: "Docs", scope: "project:o2b" },
      { topic: other, authority: "human" },
    );
    rec("decision", { text: "Write the guide" }, { topic: other });
    render();
    expect(existsSync(view("topics/docs/docs.md"))).toBe(true);
    rec("merge", { into: topic }, { topic: other, authority: "human" });
    render(1);
    expect(existsSync(view("topics/docs"))).toBe(false);
    const text = page(topicPage);
    expect(text).toContain("- Write the guide");
    expect(text).toContain("- Merged from: Docs");
  });

  test("a folder taken by a title that ends in another topic's id tail is never shared", () => {
    const tail = "01KA0000000000000000ABCDEF";
    rec(
      "topic-create",
      { title: "alpha-abcdef", scope: "project:o2b" },
      { topic: newUlid(T0 + 5), authority: "human" },
    );
    rec(
      "topic-create",
      { title: "alpha", scope: "project:o2b" },
      { topic: newUlid(T0 + 6), authority: "human" },
    );
    rec(
      "topic-create",
      { title: "alpha", scope: "project:o2b" },
      { topic: tail, authority: "human" },
    );
    render();
    expect(readdirSync(view("topics"))).toHaveLength(3);
  });

  test("a name another page of the view has, or an empty one, takes the topic's id tail; no page is topic.md", () => {
    const ids = [newUlid(T0 + 5), newUlid(T0 + 6), newUlid(T0 + 7), newUlid(T0 + 8)];
    for (const [i, title] of ["Decisions", "2026 W49", "Topic", "!!!"].entries()) {
      rec("topic-create", { title, scope: "project:o2b" }, { topic: ids[i]!, authority: "human" });
    }
    render();
    const tail = (id: string): string => id.slice(-6).toLowerCase();
    expect(readdirSync(view("topics")).toSorted()).toEqual(
      [
        `decisions-${tail(ids[0]!)}`,
        `2026-w49-${tail(ids[1]!)}`,
        `topic-${tail(ids[2]!)}`,
        `untitled-${tail(ids[3]!)}`,
      ].toSorted(),
    );
    for (const folder of readdirSync(view("topics"))) {
      expect(readdirSync(view(`topics/${folder}`))).toEqual([`${folder}.md`]);
    }
  });

  test("a private region of a title gives the page name no word", () => {
    // Such a record never reaches the view; a local caller's read of the topic names it so.
    const folderOf = (title: string): string | undefined =>
      topicFolders(
        foldTopics([
          foldRecord({
            physical: T0,
            kind: "topic-create",
            topic,
            body: { authority: "human", title, scope: "personal" },
          }),
        ]),
      ).get(topic);
    expect(folderOf("Plan <private>Dr. X</private> visit")).toBe("topics/plan-visit");
    expect(folderOf("<private>Dr. X</private>")).toMatch(/^topics\/untitled(?:-[0-9a-z]+)?$/u);
  });

  test("a private topic and a shared record carrying a private region stay off the view", () => {
    rec(
      "topic-create",
      { title: "Health", scope: "personal" },
      { partition: "private", topic: other },
    );
    createTopic();
    rec("decision", { text: "Ask <private>Dr. X</private> first" });
    render();
    expect(readdirSync(view("topics"))).toEqual(["brain-store"]);
    expect(page(topicPage)).not.toContain("Dr. X");
  });
});

describe("report and source pages", () => {
  test("ids that differ only in case render one page, and a device name renders none", () => {
    for (const entry of ["2026-11-02-vector", "2026-11-02-Vector", "con", "nul.txt"]) {
      seedLaneEntry(a, (clock += 1000), "reports", entry, { title: entry }, `Body of ${entry}.`);
    }
    render();
    expect(readdirSync(view("reports"))).toEqual(["2026-11-02-Vector.md"]);
  });

  test("a report and a source summary render from their lane entries; a removed one goes", () => {
    seedLaneEntry(
      a,
      T0,
      "reports",
      "2026-11-02-vector-stores",
      { title: "Vector stores", report_date: "2026-11-02" },
      "# Vector stores\n\n## Findings\n\n- SQLite is enough (cites: [[notes/sqlite|SQLite notes]])\n",
    );
    seedLaneEntry(
      a,
      T0 + 1,
      "sources",
      "src-paper-abc123",
      { source_path: "Papers/hlc.pdf", updated_at: "2026-11-03T10:00:00Z" },
      "Hybrid logical clocks order events across machines.",
    );
    render();
    expect(page("reports/2026-11-02-vector-stores.md")).toBe(
      [
        "<!-- open-second-brain-view store=<store> page=reports/2026-11-02-vector-stores.md -->",
        "",
        "# Vector stores",
        "",
        "Research report of 2026-11-02.",
        "",
        "## Findings",
        "",
        "- SQLite is enough (cites: SQLite notes)",
        "",
      ].join("\n"),
    );
    expect(page("sources/src-paper-abc123.md")).toBe(
      [
        "<!-- open-second-brain-view store=<store> page=sources/src-paper-abc123.md -->",
        "",
        "# Source: Papers/hlc.pdf",
        "",
        "Summary of a source, updated 2026-11-03.",
        "",
        "Hybrid logical clocks order events across machines.",
        "",
      ].join("\n"),
    );
    clock += 1000;
    seedLaneRemove(a, clock, "reports", "2026-11-02-vector-stores");
    render(1);
    expect(existsSync(view("reports"))).toBe(false);
  });
});
