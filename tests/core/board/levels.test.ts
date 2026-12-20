/**
 * Board levels, the project board's header and the project and portfolio
 * views (task-board WP5, task 5.2; design D9.3, D9.6, D22, D27.8, D27.9;
 * spec board-views "Board levels", "A project board names its key and how
 * projects are named", "Project and portfolio views").
 */
import { afterEach, describe, expect, test } from "bun:test";

import type { BoardActionAnswer } from "../../../src/core/board/actions.ts";
import { boardProjectKey } from "../../../src/core/board/project.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { dayFromToday, humanContext, ok, run } from "./fixtures/actions.ts";
import { card, milestone, obligation, topic, writeSource } from "./fixtures/projection.ts";
import { addPledge } from "../../../src/core/commitments/pledges.ts";
import { SOURCE_REL } from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  return env;
}

type Shown = Record<string, unknown> & {
  items: Array<Record<string, unknown>>;
  header: string[];
  level: Record<string, unknown>;
  elsewhere: number;
  captureDefaults: { line: string };
};

const shown = (answer: BoardActionAnswer): Shown => answer.answer as Shown;
const ids = (answer: BoardActionAnswer): string[] =>
  shown(answer)
    .items.map((i) => String(i.identity))
    .toSorted();

const APP = boardProjectKey("app")!;
const inApp = (via: "linked" | "repository" = "repository", fromServerStart = false) =>
  humanContext({ project: { key: APP, via, fromServerStart } });

function pledgeDue(vault: string, title: string): string {
  return addPledge(vault, {
    title,
    due: dayFromToday(3),
    source: SOURCE_REL,
    evidence: ["I will send the draft by Thursday"],
    agent: "a",
  }).slug;
}

describe("levels", () => {
  test("with a current project: its board and one line counting the items elsewhere", () => {
    const e = setup("o2b-levels-project-");
    const mine = card(e.vault, "App task", { project: "app" });
    card(e.vault, "Site one", { project: "site" });
    card(e.vault, "Site two", { project: "site" });
    card(e.vault, "Site three", { project: "site" });
    card(e.vault, "Loose one");
    pledgeDue(e.vault, "Send the draft");
    const answer = ok(e.vault, { action: "show" }, inApp());
    expect(ids(answer)).toEqual([mine]);
    expect(shown(answer).elsewhere).toBe(5);
    expect(shown(answer).header).toContain("5 more elsewhere");
  });

  test("without a current project the common board; board common names it too", () => {
    const e = setup("o2b-levels-common-");
    const a = card(e.vault, "App task", { project: "app" });
    const b = card(e.vault, "Loose task");
    for (const answer of [
      ok(e.vault, { action: "show" }),
      ok(e.vault, { action: "show", board: "common" }, inApp()),
    ]) {
      expect(shown(answer).level).toEqual({ kind: "common" });
      expect(ids(answer)).toEqual([a, b].toSorted());
      expect(shown(answer).header.some((line) => line.includes("more elsewhere"))).toBe(false);
    }
  });

  test("board project:Café and a context project keyed from Café give the same board, named café", () => {
    const e = setup("o2b-levels-cafe-");
    const mine = card(e.vault, "Order the beans", { project: "Café" });
    card(e.vault, "Elsewhere", { project: "site" });
    const named = ok(e.vault, { action: "show", board: "project:Café" });
    const context = humanContext({
      project: { key: boardProjectKey("Café")!, via: "linked", fromServerStart: false },
    });
    const current = ok(e.vault, { action: "show" }, context);
    expect(ids(named)).toEqual([mine]);
    expect(ids(current)).toEqual(ids(named));
    expect(shown(named).level).toEqual({ kind: "project", key: "café" });
    expect(shown(named).header[0]).toContain("café");
  });

  test("board project:!!! is refused invalid-project", () => {
    const e = setup("o2b-levels-invalid-");
    expect(run(e.vault, { action: "show", board: "project:!!!" }).refusal).toMatchObject({
      code: "invalid-project",
    });
  });

  test("on an empty board the defaults line names how the capture project was resolved", () => {
    const e = setup("o2b-levels-defaults-");
    const line = (via: "linked" | "repository") =>
      shown(ok(e.vault, { action: "show" }, humanContext({ captureProject: { key: APP, via } })))
        .captureDefaults.line;
    expect(line("linked")).toContain("linked");
    expect(line("repository")).toContain("repository");
    expect(line("linked")).not.toEqual(line("repository"));
    const fromServer = shown(ok(e.vault, { action: "show" }, inApp("repository", true)));
    expect(fromServer.level).toEqual({ kind: "project", key: APP });
    expect(fromServer.header.join("\n")).toContain("the server started in");
    expect(fromServer.captureDefaults.line).not.toContain(APP);
  });

  test("board no-project holds the items without a project and none of a project", () => {
    const e = setup("o2b-levels-no-project-");
    const loose = card(e.vault, "Loose task");
    card(e.vault, "App task", { project: "app" });
    const slug = pledgeDue(e.vault, "Send the draft");
    const occurrence = obligation(e.vault, "Pay the rent", "weekly", dayFromToday(1));
    const answer = ok(e.vault, { action: "show", board: "no-project" });
    expect(ids(answer)).toEqual(
      [loose, `pledge:${slug}`, `obligation:${occurrence}@${dayFromToday(1)}`].toSorted(),
    );
  });

  test("board topic:<id> holds its cards of any project and none, its milestones, a merged topic's cards", () => {
    const e = setup("o2b-levels-topic-");
    const kept = topic("App work", "project:app");
    const merged = topic("Old app work", "personal");
    milestone(kept, "m1", "Ship the release");
    const ofApp = card(e.vault, "App card", { project: "app", topic: kept });
    const ofSite = card(e.vault, "Site card", { project: "site", topic: kept });
    const none = card(e.vault, "Loose card", { topic: kept });
    const moved = card(e.vault, "Moved card", { project: "app", topic: merged });
    const other = card(e.vault, "Other app card", { project: "app" });
    runTopicAction(
      { action: "merge", topic: merged, into: kept, authority: "human" },
      { humanRequest: true },
    );
    const answer = ok(e.vault, { action: "show", board: `topic:${kept}` }, inApp());
    expect(ids(answer)).toEqual([ofApp, ofSite, none, moved, `milestone:${kept}/m1`].toSorted());
    expect(ids(answer)).not.toContain(other);
  });
});

describe("the project board's header", () => {
  test("it names the key, how its cards got it, and always the directory-name rule", () => {
    const e = setup("o2b-levels-header-");
    card(e.vault, "App task", { project: "app", project_via: "repository" });
    const header = shown(ok(e.vault, { action: "show", board: "project:app" })).header;
    expect(header[0]).toContain(APP);
    expect(header.join("\n")).toContain("repository");
    expect(header).toContainEqual(
      expect.stringContaining("directories with one name are one project"),
    );
    expect(header.join("\n")).not.toContain("share this key");
  });

  test("cards of a linked folder and of a repository add the line that they share the key", () => {
    const e = setup("o2b-levels-collision-");
    card(e.vault, "Linked task", { project: "app", project_via: "linked" });
    card(e.vault, "Repository task", { project: "app", project_via: "repository" });
    const header = shown(ok(e.vault, { action: "show", board: "project:app" })).header;
    expect(header.join("\n")).toContain("linked");
    expect(header.join("\n")).toContain("repository");
    expect(header).toContainEqual(expect.stringContaining("share this key"));
    expect(header).toContainEqual(
      expect.stringContaining("directories with one name are one project"),
    );
  });
});

describe("views", () => {
  test("view project groups the items by topic, personal included, items without a topic last", () => {
    const e = setup("o2b-levels-view-project-");
    const personal = topic("Reading", "personal");
    const scoped = topic("App work", "project:app");
    const a = card(e.vault, "App card", { project: "app", topic: scoped });
    const b = card(e.vault, "Read the paper", { project: "app", topic: personal });
    const c = card(e.vault, "Loose app card", { project: "app" });
    const answer = shown(ok(e.vault, { action: "show", board: "project:app", view: "project" }));
    const groups = answer.groups as Array<{ topic: string | null; identities: string[] }>;
    expect(groups.map((g) => [g.topic, g.identities])).toEqual([
      [scoped, [a]],
      [personal, [b]],
      [null, [c]],
    ]);
  });

  test("view project orders the topic groups by code units, not by the runtime's locale (review of WP3 and WP5, finding 6)", () => {
    const e = setup("o2b-levels-view-order-");
    // A locale compare puts "apple" first; code units put "Banana" (B, U+0042) before it.
    const lower = topic("apple", "personal");
    const upper = topic("Banana", "personal");
    const a = card(e.vault, "Lower card", { project: "app", topic: lower });
    const b = card(e.vault, "Upper card", { project: "app", topic: upper });
    const answer = shown(ok(e.vault, { action: "show", board: "project:app", view: "project" }));
    const groups = answer.groups as Array<{ title: string | null; identities: string[] }>;
    expect(groups.map((g) => [g.title, g.identities])).toEqual([
      ["Banana", [b]],
      ["apple", [a]],
    ]);
  });

  test("view portfolio counts per project and one no-project row", () => {
    const e = setup("o2b-levels-portfolio-");
    card(e.vault, "App one", { project: "app" });
    card(e.vault, "App two", { project: "app", due: dayFromToday(-2) });
    card(e.vault, "Loose one");
    card(e.vault, "Loose two", { column: "inbox", origin: "candidate" });
    card(e.vault, "Loose three");
    pledgeDue(e.vault, "Send the draft");
    const rows = shown(ok(e.vault, { action: "show", view: "portfolio" })).portfolio as Array<
      Record<string, unknown>
    >;
    expect(rows).toEqual([
      { project: APP, todo: 2, doing: 0, waiting: 0, inbox: 0, overdue: 1 },
      { project: null, todo: 3, doing: 0, waiting: 0, inbox: 1, overdue: 0 },
    ]);
  });
});
