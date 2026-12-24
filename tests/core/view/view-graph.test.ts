/**
 * The brain's pages as a graph (spec `human-view` "Pages link by
 * meaning"): an invented store of three projects' topics, eight weeks of
 * notes and decisions, rendered into a temp vault; every page's outgoing
 * links are parsed from the files and checked as a notes application would
 * draw them.
 *
 *  - no file is named `topic.md` or `archive.md`;
 *  - every link resolves to a file that exists;
 *  - every active topic has at least two edges (pages it links or that
 *    link it, its own archive left out);
 *  - no page links to more than {@link MAX_LINKS} others, but a history
 *    week that names many topics;
 *  - About me and the rules page link no topic, and no page is an index of
 *    every topic;
 *  - nothing private reaches a page; a second render changes no byte, and
 *    the render writes no record but its own view records.
 *
 * And the link lines are fixed: an edit of one is ignored and the next
 * render writes it again.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import type { StorePartition } from "../../../src/core/store-engine/index.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { seedTopicRecord } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

/** The most pages any page but a busy history week links. */
const MAX_LINKS = 12;
const DAY = 86_400_000;
/** The Monday of the first of the eight weeks. */
const W0 = Date.UTC(2026, 9, 19, 9, 0, 0);
/** Late enough that the first weeks' decisions are on their year's page. */
const NOW = Date.UTC(2027, 0, 25, 9, 0, 0);
const MARKER = "KESTREL-PRIVATE-7731";

let clock = W0;
const now = () => clock;
let m: Machines;
let a: StoreHandle;

beforeEach(() => {
  clock = W0;
  m = makeMachines(["dev-a"]);
  a = m.open("dev-a");
});
afterEach(() => m.cleanup());

function logEvent(
  at: number,
  type: string,
  body: Record<string, unknown>,
  partition: StorePartition = "shared",
): string {
  return appendRecord(
    a,
    {
      partition,
      stream: "log",
      kind: "log-event",
      agent: "seed",
      body: { timestamp: new Date(at).toISOString(), event_type: type, body },
    },
    { now: () => at },
  ).record.id;
}

function topicRecord(
  at: number,
  kind: string,
  topic: string,
  body: Record<string, unknown>,
  partition: StorePartition = "shared",
): void {
  seedTopicRecord(a, at, kind, topic, body, { authority: "agent", partition });
}

interface Seeded {
  readonly topics: ReadonlyArray<string>;
}

/**
 * Seven shared topics (two of each of three projects, one personal) and a
 * private one; each shared topic holds notes of three of the eight weeks,
 * four of them a decision, all of them a note of week five; two topics are
 * linked by a `link` record.
 */
/** The seven shared topics {@link seed} makes, in order: title and scope. */
const SEED_TOPICS: ReadonlyArray<readonly [string, string]> = [
  ["Search index rebuild", "project:alpha"],
  ["Search ranking signals", "project:alpha"],
  ["Billing export", "project:beta"],
  ["Billing retries", "project:beta"],
  ["Render farm queue", "project:gamma"],
  ["Render farm costs", "project:gamma"],
  ["Garden watering plan", "personal"],
];

/** Their titles, in the same order. */
const SEEDED_TITLES: readonly string[] = SEED_TOPICS.map(([title]) => title);

function seed(): Seeded {
  const titles = SEED_TOPICS;
  const topics = titles.map(([title, scope], i) => {
    const id = newUlid(W0 + i);
    topicRecord(W0 + i, "topic-create", id, { title, scope });
    return id;
  });
  const secret = newUlid(W0 + 50);
  topicRecord(
    W0 + 50,
    "topic-create",
    secret,
    { title: `Health ${MARKER}`, scope: "personal" },
    "private",
  );
  topicRecord(W0 + 60, "link", topics[0]!, { to: topics[1]! });
  for (let week = 0; week < 8; week++) {
    const monday = W0 + week * 7 * DAY;
    topics.forEach((topic, i) => {
      // Each topic speaks in three of the eight weeks, and all of them in week five.
      if (week !== 4 && (week + i) % 3 !== 0) return;
      const at = monday + (i + 1) * 3_600_000;
      const note = logEvent(at, "note", { text: `${titles[i]![0]}: progress of week ${week + 1}` });
      topicRecord(at + 1, "assign", topic, { record: note });
      if (i < 4 && week % 4 === i % 4) {
        const decision = logEvent(at + 2, "decision-record", {
          decision: `[[decision-${i}-${week}]]`,
          title: `${titles[i]![0]} choice ${week + 1}`,
          chosen: "the simpler option",
        });
        topicRecord(at + 3, "assign", topic, { record: decision });
      }
    });
    const hidden = logEvent(
      monday + 20 * 3_600_000,
      "note",
      { text: `Doctor visit ${MARKER}` },
      "private",
    );
    topicRecord(monday + 20 * 3_600_000 + 1, "assign", secret, { record: hidden }, "private");
  }
  clock = NOW;
  return { topics };
}

function render(): void {
  claimViewWriter(a, { agent: "t", now });
  for (let i = 0; i < 2; i++) {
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

/** Every Markdown file of the view, view-relative with `/`. */
function pages(): string[] {
  const root = m.view("dev-a");
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) =>
      posix.join(
        ...join(e.parentPath, e.name)
          .slice(root.length + 1)
          .split(/[\\/]/u),
      ),
    )
    .toSorted();
}

const text = (page: string): string => readFileSync(join(m.view("dev-a"), page), "utf8");

/** The view-relative pages `page` links, parsed from its file. */
function outgoing(page: string): string[] {
  const out = new Set<string>();
  for (const match of text(page).matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/gu)) {
    const target = decodeURI(match[1]!);
    out.add(posix.normalize(posix.join(posix.dirname(page), target)));
  }
  return [...out];
}

function nonViewRecords(): number {
  return (["shared", "private"] as const)
    .flatMap((p) => readPartition(join(m.root("dev-a"), p)))
    .flatMap((s) => s.records)
    .filter((r) => !r.kind.startsWith("view-")).length;
}

test("the rendered pages form a graph whose links carry meaning", () => {
  const { topics } = seed();
  const before = nonViewRecords();
  render();
  // A render writes its own view records only: the links need no store write.
  expect(nonViewRecords()).toBe(before);

  const all = pages();
  const names = all.map((p) => p.split("/").at(-1)!);
  expect(names).not.toContain("topic.md");
  expect(names).not.toContain("archive.md");
  const topicPages = all.filter((p) => p.startsWith("topics/"));
  expect(topicPages).toHaveLength(topics.length);
  expect(all.filter((p) => p.startsWith("history/"))).toHaveLength(8);
  expect(all).toContain("decisions/2026.md");

  const edges = new Map<string, Set<string>>();
  const touch = (x: string, y: string): void => {
    edges.set(x, (edges.get(x) ?? new Set()).add(y));
    edges.set(y, (edges.get(y) ?? new Set()).add(x));
  };
  for (const page of all) {
    const links = outgoing(page);
    for (const target of links) {
      expect({ page, target, exists: existsSync(join(m.view("dev-a"), target)) }).toEqual({
        page,
        target,
        exists: true,
      });
      touch(page, target);
    }
    if (!page.startsWith("history/")) expect(links.length).toBeLessThanOrEqual(MAX_LINKS);
    expect(text(page)).not.toContain(MARKER);
  }
  for (const page of topicPages) {
    const own = page.replace(/\.md$/u, "-archive.md");
    const neighbours = [...(edges.get(page) ?? [])].filter((p) => p !== own);
    expect({ page, edges: neighbours.length >= 2 }).toEqual({ page, edges: true });
  }
  for (const page of ["about-me.md", "rules.md"]) {
    if (all.includes(page)) expect(outgoing(page).some((t) => t.startsWith("topics/"))).toBe(false);
  }
  // No index of every topic but a week in which every topic spoke.
  for (const page of all.filter((p) => !p.startsWith("history/"))) {
    const linked = outgoing(page).filter((t) => t.startsWith("topics/"));
    expect(linked.length).toBeLessThan(topicPages.length);
  }
  // Week five names every topic; a week links its neighbours.
  const busy = all.filter((p) => p.startsWith("history/"))[4]!;
  expect(outgoing(busy).filter((t) => t.startsWith("topics/"))).toHaveLength(topics.length);
  expect(outgoing(busy).filter((t) => t.startsWith("history/"))).toHaveLength(2);
  // Only a link record links two topics.
  const linkedTopics = topicPages.flatMap((p) =>
    outgoing(p).filter((t) => t.startsWith("topics/") && !t.endsWith("-archive.md")),
  );
  expect(linkedTopics).toHaveLength(2);

  const bytes = all.map(text);
  render();
  expect(pages()).toEqual(all);
  expect(pages().map(text)).toEqual(bytes);
});

test("a topic's weeks, a week's topics and a decision's topic are one click apart", () => {
  seed();
  render();
  const topic = "topics/search-index-rebuild/search-index-rebuild.md";
  const page = text(topic);
  expect(page).toContain("## Weeks\n\n- [2026-W49](../../history/2026-W49.md)\n");
  const week = text("history/2026-W47.md");
  expect(week).toContain("## Topics this week\n");
  expect(week).toContain(
    "- [Search index rebuild](../topics/search-index-rebuild/search-index-rebuild.md)\n",
  );
  expect(week).toContain(
    "Earlier week: [2026-W46](2026-W46.md); Later week: [2026-W48](2026-W48.md)",
  );
  const decisions = text("decisions.md");
  expect(decisions).toContain("## Decisions by topic\n");
  expect(decisions).toMatch(
    /- \[Billing retries\]\(topics\/billing-retries\/billing-retries\.md\): 2026-11-09\n/u,
  );
  expect(text("decisions/2026.md")).toContain("](../topics/");
});

test("every project has a hub: its topics, weeks and recent decisions one click away, and back", () => {
  const { topics } = seed();
  // A decision of the last weeks on the alpha project's first topic.
  const recent = logEvent(NOW - 3 * DAY, "decision-record", {
    decision: "[[decision-recent]]",
    title: "Index shard size",
    chosen: "64 MB",
  });
  topicRecord(NOW - 3 * DAY + 1, "assign", topics[0]!, { record: recent });
  clock = NOW;
  render();
  const all = pages();
  expect(all.filter((p) => p.startsWith("hubs/"))).toEqual([
    "hubs/alpha.md",
    "hubs/beta.md",
    "hubs/gamma.md",
  ]);
  const hub = text("hubs/alpha.md");
  expect(hub).toContain("# Project alpha\n");
  expect(hub).toContain("## Living topics\n");
  expect(hub).toContain(
    "[Search index rebuild](../topics/search-index-rebuild/search-index-rebuild.md)",
  );
  expect(hub).toContain(
    "[Search ranking signals](../topics/search-ranking-signals/search-ranking-signals.md)",
  );
  expect(hub).not.toContain("Billing");
  expect(hub).toContain("## Decisions of the last weeks\n");
  expect(hub).toMatch(
    /- 2027-01-22: Index shard size: 64 MB \(\[Search index rebuild\]\(\.\.\/topics\//u,
  );
  expect(hub).toContain("Every decision: [decisions](../decisions.md)");
  expect(hub).toContain("## Weeks\n");
  expect(hub).toContain("](../history/2026-W47.md)");
  // A topic links its hub; a week links the hubs of the topics it shows.
  expect(text("topics/search-index-rebuild/search-index-rebuild.md")).toContain(
    "- Project: [alpha](../../hubs/alpha.md)\n",
  );
  const busy = all.filter((p) => p.startsWith("history/"))[4]!;
  expect(
    outgoing(busy)
      .filter((t) => t.startsWith("hubs/"))
      .toSorted(),
  ).toEqual(["hubs/alpha.md", "hubs/beta.md", "hubs/gamma.md"]);
  // A personal topic has no hub, and no hub names it.
  expect(text("topics/garden-watering-plan/garden-watering-plan.md")).not.toContain("hubs/");
  for (const page of all.filter((p) => p.startsWith("hubs/"))) {
    expect(text(page)).not.toContain("Garden");
    expect(text(page)).not.toContain(MARKER);
  }
  // An edit of a hub line writes nothing and comes back.
  const was = text("hubs/alpha.md");
  const before = sharedIds();
  writeFileSync(join(m.view("dev-a"), "hubs/alpha.md"), was.replace("## Living topics", "## Mine"));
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
  expect(text("hubs/alpha.md")).toBe(was);
  expect(viewEditsSince(before)).toEqual([]);
  // An idle render at the same clock changes no byte.
  const bytes = pages().map(text);
  runViewPass(a, {
    pulse: VIEW_PULSE,
    board: VIEW_BOARD,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
    target: m.view("dev-a"),
    vault: null,
    agent: "t",
    now: () => clock,
  });
  expect(pages().map(text)).toEqual(bytes);
});

test("a decision whose events two topics hold is listed under each of them", () => {
  const plan = newUlid(W0);
  const ship = newUlid(W0 + 1);
  topicRecord(W0, "topic-create", plan, { title: "Release plan", scope: "personal" });
  topicRecord(W0 + 1, "topic-create", ship, { title: "Shipping day", scope: "personal" });
  const made = logEvent(W0 + DAY, "decision-record", {
    decision: "[[decision-cadence]]",
    title: "Release cadence",
    chosen: "per release",
  });
  const closed = logEvent(W0 + 2 * DAY, "decision-resolved", {
    decision: "[[decision-cadence]]",
    title: "Release cadence",
    choice: "per release",
  });
  topicRecord(W0 + 3 * DAY, "assign", plan, { record: made });
  topicRecord(W0 + 3 * DAY + 1, "assign", ship, { record: closed });
  clock = W0 + 10 * DAY;
  render();
  const decisions = text("decisions.md");
  expect(decisions).toContain(
    "- [Release plan](topics/release-plan/release-plan.md): 2026-10-20\n",
  );
  expect(decisions).toContain(
    "- [Shipping day](topics/shipping-day/shipping-day.md): 2026-10-20\n",
  );
});

test("an edit of a link line is ignored and the next render writes it again", () => {
  seed();
  render();
  const topic = "topics/search-index-rebuild/search-index-rebuild.md";
  const week = "history/2026-W47.md";
  const original = new Map([topic, week].map((p) => [p, text(p)]));
  const before = sharedIds();
  writeFileSync(
    join(m.view("dev-a"), topic),
    original.get(topic)!.replace("- [2026-W49](../../history/2026-W49.md)", "- [my week](x.md)"),
  );
  writeFileSync(
    join(m.view("dev-a"), week),
    original.get(week)!.replace(/Earlier week: .*\n/u, ""),
  );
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
  for (const [page, was] of original) expect(text(page)).toBe(was);
  // New records by id, not by their place in the read: the shards read in
  // path order, and the edits land in `events`, before `log` and `topics`.
  expect(viewEditsSince(before)).toEqual([]);
  expect(existsSync(join(dirname(join(m.view("dev-a"), topic)), "x.md"))).toBe(false);
});

const sharedIds = (): Set<string> =>
  new Set(
    readPartition(join(m.root("dev-a"), "shared"))
      .flatMap((s) => s.records)
      .map((r) => r.id),
  );

/** The view corrections and additions written since the ids `before` were read. */
function viewEditsSince(before: ReadonlySet<string>) {
  return readPartition(join(m.root("dev-a"), "shared"))
    .flatMap((s) => s.records)
    .filter((r) => !before.has(r.id))
    .filter((r) => r.kind === "view-correction" || r.kind === "view-addition");
}

test("a link section deleted whole, its blank lines too, comes back byte for byte", () => {
  seed();
  render();
  const week = "history/2026-W47.md";
  const original = text(week);
  const section = /\n## Topics this week\n\n(?:- .*\n)+/u.exec(original)![0];
  const before = sharedIds();
  writeFileSync(join(m.view("dev-a"), week), original.replace(section, "\n"));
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
  expect(text(week)).toBe(original);
  expect(viewEditsSince(before)).toEqual([]);
});

test("a line the user adds inside a link section is anchored to its heading, not to a link", () => {
  const { topics } = seed();
  render();
  const topic = "topics/search-index-rebuild/search-index-rebuild.md";
  const original = text(topic);
  const before = sharedIds();
  writeFileSync(
    join(m.view("dev-a"), topic),
    original.replace(
      "- [2026-W49](../../history/2026-W49.md)\n",
      "- [2026-W49](../../history/2026-W49.md)\nThe busiest week was the release.\n",
    ),
  );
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
  const added = viewEditsSince(before);
  expect(added).toHaveLength(1);
  expect(added[0]!.body).toMatchObject({
    after: `fixed:${topics[0]!}:h:weeks`,
    text: "The busiest week was the release.",
  });
  expect(text(topic)).toContain("The busiest week was the release.");
});

test("a line the user adds right before a link that changes in the same pass shows once, beside the new link", () => {
  const { topics } = seed();
  render();
  const week = "history/2026-W47.md";
  const original = text(week);
  const first = /\n## Topics this week\n\n(- .*)\n/u.exec(original)![1]!;
  const title = /^- \[([^\]]+)\]/u.exec(first)![1]!;
  const topic = topics[SEEDED_TITLES.indexOf(title)]!;
  writeFileSync(
    join(m.view("dev-a"), week),
    original.replace(`${first}\n`, `- Call the printer.\n${first}\n`),
  );
  clock += 1000;
  topicRecord(clock, "topic-rename", topic, { title: `${title} renamed` });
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
  const page = text(week);
  expect(page.split("- Call the printer.").length - 1).toBe(1);
  expect(page).toContain(`- [${title} renamed](`);
  expect(page).not.toContain(`${first}\n`);
  // The next pass, with nothing edited, writes the same bytes.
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
  expect(text(week)).toBe(page);
});

test("a line the user adds inside a link section shows once in the pass that reads it", () => {
  seed();
  render();
  const topic = "topics/search-index-rebuild/search-index-rebuild.md";
  const original = text(topic);
  writeFileSync(
    join(m.view("dev-a"), topic),
    original.replace(
      "- [2026-W49](../../history/2026-W49.md)\n",
      "- [2026-W49](../../history/2026-W49.md)\nThe busiest week was the release.\n",
    ),
  );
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
  const page = text(topic);
  expect(page.split("The busiest week was the release.").length - 1).toBe(1);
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
  expect(text(topic)).toBe(page);
});

/** How many topic pages `page` links. */
const topicLinks = (page: string): number =>
  outgoing(page).filter((t) => t.startsWith("topics/")).length;

test("a week of many topics, and a decisions page of many, link the busiest few and count the rest", () => {
  const monday = W0 + 7 * DAY;
  for (let i = 0; i < 30; i++) {
    const id = newUlid(W0 + i);
    topicRecord(W0 + i, "topic-create", id, {
      title: `Theme ${String(i).padStart(2, "0")}`,
      scope: "personal",
    });
    // Topic i holds i % 3 + 1 notes of the week, and one decision.
    for (let n = 0; n <= i % 3; n++) {
      const at = monday + i * 60_000 + n;
      topicRecord(at + 1, "assign", id, {
        record: logEvent(at, "note", { text: `Theme ${i} note ${n}` }),
      });
    }
    const decided = monday + i * 60_000 + 10;
    topicRecord(decided + 1, "assign", id, {
      record: logEvent(decided, "decision-record", {
        decision: `[[theme-${i}]]`,
        title: `Theme ${i} choice`,
        chosen: "the first option",
      }),
    });
  }
  clock = monday + 3 * DAY;
  render();
  const week = text("history/2026-W44.md");
  expect(topicLinks("history/2026-W44.md")).toBe(10);
  expect(week).toContain("- and 20 more topics\n");
  // The busiest topics are linked: those that hold three notes of the week.
  expect(week).toContain("[Theme 29](");
  expect(week).not.toContain("[Theme 00](");
  expect(topicLinks("decisions.md")).toBe(10);
  expect(text("decisions.md")).toContain("- and 20 more topics\n");
  // An idle render changes no byte.
  const before = pages().map((p) => [p, text(p)]);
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
  expect(pages().map((p) => [p, text(p)])).toEqual(before);
});
