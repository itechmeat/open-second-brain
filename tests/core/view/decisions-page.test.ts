/**
 * The decisions pages of the human view: one line per decision (a
 * resolve's two events are one line), a forgotten decision (its page
 * tombstoned or removed) leaves `decisions.md` and its history week, the
 * owner's answers to questions and approvals on the pulse board are
 * lines grouped by project, and the page holds the last 90 days by month,
 * newest first, with older months on one page per year. Records are
 * invented; the store is a temp one.
 */
import { appendRecord } from "../../../src/core/store/appender.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import { readPulseRecords } from "../../../src/core/pulse/fold.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { parseHlc } from "../../../src/core/store-engine/index.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { runViewPass, type ViewPassReport } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { answerRec, closeRec, projectRec, raiseRec, ref } from "../pulse/fixtures/records.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { seedLaneEntry, seedLaneRemove, seedLogEvent } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const DAY = 86_400_000;
/** The render's clock: 2026-12-11 12:00 UTC. */
const NOW = Date.UTC(2026, 11, 11, 12, 0, 0);
const at = (iso: string): number => Date.parse(iso);
let clock = NOW;
const now = () => clock;

let m: Machines;
let a: StoreHandle;
beforeEach(() => {
  clock = NOW;
  m = makeMachines(["dev-a"], "o2b-view-decisions-");
  a = m.open("dev-a");
});
afterEach(() => m.cleanup());

/** Put invented board records into the board stream, as a syncer would deliver them. */
function putBoard(records: ReadonlyArray<StoreRecord>): void {
  for (const record of records) {
    const month = new Date(parseHlc(record.hlc)!.physical).toISOString().slice(0, 7);
    const dir = join(partitionDir(m.root("dev-a"), "shared"), PULSE_STREAM, record.device);
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(record)}\n`);
  }
}

function render(): ViewPassReport {
  claimViewWriter(a, { agent: "t", now });
  let report: ViewPassReport = { status: "no-writer" };
  for (let i = 0; i < 2; i++) {
    clock += 1000;
    report = runViewPass(a, {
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
  return report;
}

function page(rel: string): string {
  return readFileSync(join(m.view("dev-a"), ...rel.split("/")), "utf8").replaceAll(
    a.storeId,
    "<store>",
  );
}

function decisionPage(entry: string, title: string, extra: Record<string, unknown> = {}): void {
  seedLaneEntry(a, at("2026-08-01T00:00:00Z"), "decisions", entry, { title, ...extra }, "body");
}

function seedRecorded(): void {
  // A plain decision.
  decisionPage("decision-store", "Where the store lives");
  seedLogEvent(a, at("2026-12-01T10:00:00Z"), "decision-record", {
    decision: "[[decision-store]]",
    title: "Where the store lives",
    chosen: "Outside the vault",
  });
  // A resolve: two events for one decision.
  decisionPage("decision-cache", "Which cache");
  seedLogEvent(a, at("2026-12-03T10:00:00Z"), "decision-record", {
    decision: "[[decision-cache]]",
    title: "Which cache",
    chosen: "An in-memory map",
    review_date: "2026-12-03",
  });
  seedLogEvent(a, at("2026-12-03T10:00:01Z"), "decision-resolved", {
    open: "[[open-which-cache]]",
    decision: "[[decision-cache]]",
    title: "Which cache",
    choice: "An in-memory map",
  });
  // Forgotten: a tombstoned page and a removed page.
  decisionPage("decision-sample", "Breakfast ranking", { _status: "tombstoned" });
  seedLogEvent(a, at("2026-12-02T10:00:00Z"), "decision-record", {
    decision: "[[decision-sample]]",
    title: "Breakfast ranking",
    chosen: "Muesli",
  });
  decisionPage("decision-gone", "A removed one");
  seedLaneRemove(a, at("2026-08-02T00:00:00Z"), "decisions", "decision-gone");
  seedLogEvent(a, at("2026-12-04T10:00:00Z"), "decision-record", {
    decision: "[[decision-gone]]",
    title: "A removed one",
    chosen: "Nothing",
  });
  // 101 days before the render: its year's page. And one of the year before.
  seedLogEvent(a, NOW - 101 * DAY, "decision-record", {
    title: "Which licence",
    chosen: "MIT",
  });
  seedLogEvent(a, at("2025-11-20T10:00:00Z"), "decision-record", {
    title: "First name of the product",
    chosen: "Second brain",
  });
}

const PROJECT = ref(at("2026-08-01T00:00:00Z"));

function seedBoard(): { answered: string; withdrawn: string } {
  const answered = ref(at("2026-12-04T09:00:00Z"));
  const approval = ref(at("2026-12-06T09:00:00Z"));
  const agentClosed = ref(at("2026-12-07T09:00:00Z"));
  const withdrawn = ref(at("2026-12-08T09:00:00Z"));
  const notice = ref(at("2026-12-08T09:30:00Z"));
  const old = ref(at("2026-08-20T09:00:00Z"));
  const outside = ref(at("2026-12-09T09:00:00Z"));
  const close = (ms: number) => ref(ms);
  putBoard([
    projectRec({ at: at("2026-08-01T00:00:00Z"), key: "alpha", id: PROJECT, letters: "al" }),
    raiseRec({
      at: at("2026-12-04T09:00:00Z"),
      item: answered,
      project_id: PROJECT,
      n: 1,
      summary: "Which database for the reports?",
    }),
    answerRec({ at: at("2026-12-05T08:00:00Z"), item: answered, text: "Postgres, one schema" }),
    raiseRec({
      at: at("2026-12-06T09:00:00Z"),
      item: approval,
      project_id: PROJECT,
      n: 2,
      kind: "approval",
      summary: "Ship the export",
    }),
    closeRec({
      at: at("2026-12-06T18:00:00Z"),
      item: approval,
      ref: close(at("2026-12-06T18:00:00Z")),
      answer: "Yes, after the review",
      authority: "human",
    }),
    raiseRec({
      at: at("2026-12-07T09:00:00Z"),
      item: agentClosed,
      project_id: PROJECT,
      n: 3,
      summary: "Rename the folder",
    }),
    closeRec({
      at: at("2026-12-07T10:00:00Z"),
      item: agentClosed,
      ref: close(at("2026-12-07T10:00:00Z")),
      answer: "Not needed any more",
    }),
    raiseRec({
      at: at("2026-12-08T09:00:00Z"),
      item: withdrawn,
      project_id: PROJECT,
      n: 4,
      summary: "Keep the old page",
    }),
    answerRec({ at: at("2026-12-08T09:10:00Z"), item: withdrawn, text: "Keep it" }),
    closeRec({
      at: at("2026-12-08T09:20:00Z"),
      item: withdrawn,
      ref: close(at("2026-12-08T09:20:00Z")),
      state: "withdrawn",
      authority: "human",
    }),
    raiseRec({
      at: at("2026-12-08T09:30:00Z"),
      item: notice,
      project_id: PROJECT,
      n: 5,
      kind: "notice",
      summary: "Release done",
    }),
    raiseRec({
      at: at("2026-08-20T09:00:00Z"),
      item: old,
      project_id: PROJECT,
      n: 6,
      summary: "Which colour",
    }),
    answerRec({ at: at("2026-08-21T09:00:00Z"), item: old, text: "Green" }),
    raiseRec({
      at: at("2026-12-09T09:00:00Z"),
      item: outside,
      project_id: "outside",
      n: 1,
      summary: "Renew the domain?",
    }),
    answerRec({ at: at("2026-12-09T12:00:00Z"), item: outside, text: "Yes, for two years" }),
  ]);
  return { answered, withdrawn };
}

describe("decisions pages", () => {
  test("snapshot: one line per decision, forgotten ones gone, board answers by project, months newest first", () => {
    seedRecorded();
    seedBoard();
    render();
    expect(page("decisions.md")).toBe(
      [
        "<!-- open-second-brain-view store=<store> page=decisions.md -->",
        "",
        "# Decisions",
        "",
        "Decisions of the last 90 days, newest first: the ones recorded by you and your agents, and your answers to questions and approvals on the pulse board, by project. Deleting a line hides it on this page; deleting an answer's line changes nothing on the board.",
        "",
        "## December 2026",
        "",
        "- 2026-12-03: Which cache: An in-memory map (resolved open decision, review on 2026-12-03)",
        "- 2026-12-01: Where the store lives: Outside the vault",
        "",
        "### alpha",
        "",
        "- 2026-12-06: Ship the export: Yes, after the review",
        "- 2026-12-05: Which database for the reports? Postgres, one schema",
        "",
        "### Outside projects",
        "",
        "- 2026-12-09: Renew the domain? Yes, for two years",
        "",
        "Older decisions, one page per year: [2026](decisions/2026.md), [2025](decisions/2025.md)",
        "",
      ].join("\n"),
    );
    expect(page("decisions/2026.md")).toBe(
      [
        "<!-- open-second-brain-view store=<store> page=decisions/2026.md -->",
        "",
        "# Decisions of 2026",
        "",
        "Decisions older than 90 days, by month, newest first. Deleting a line hides it on this page.",
        "",
        "## September 2026",
        "",
        "- 2026-09-01: Which licence: MIT",
        "",
        "## August 2026",
        "",
        "### alpha",
        "",
        "- 2026-08-21: Which colour: Green",
        "",
        "[Back to the decisions](../decisions.md)",
        "",
      ].join("\n"),
    );
    expect(page("decisions/2025.md")).toContain("## November 2025");
    expect(page("decisions/2025.md")).toContain(
      "- 2025-11-20: First name of the product: Second brain",
    );
    // The history week shows the resolve once and no forgotten decision.
    const week = page("history/2026-W49.md");
    expect(week.match(/Which cache/g)?.length).toBe(1);
    expect(week).not.toContain("Breakfast ranking");
    expect(week).not.toContain("A removed one");
  });

  test("an idle render changes no byte; a deleted board line hides it and leaves the board as it was", () => {
    seedRecorded();
    seedBoard();
    render();
    const before = page("decisions.md");
    const idle = runViewPass(a, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: m.view("dev-a"),
      vault: null,
      agent: "t",
      now,
    });
    expect(idle.status).toBe("rendered");
    if (idle.status === "rendered") {
      expect(idle.pages.filter((p) => p.status !== "unchanged" && p.page !== "pulse.md")).toEqual(
        [],
      );
    }
    expect(page("decisions.md")).toBe(before);
    const boardBefore = readPulseRecords(a).records.length;
    const path = join(m.view("dev-a"), "decisions.md");
    const edited = readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => !l.includes("Postgres"))
      .join("\n");
    writeFileSync(path, edited);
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
    expect(page("decisions.md")).not.toContain("Postgres");
    expect(page("decisions.md")).toContain("Ship the export");
    expect(readPulseRecords(a).records.length).toBe(boardBefore);
  });

  test("a decision older than the window moves to its year page when the clock passes it", () => {
    seedLogEvent(a, NOW - 89 * DAY, "decision-record", { title: "Edge", chosen: "Inside" });
    render();
    expect(page("decisions.md")).toContain("Edge: Inside");
    expect(existsSync(join(m.view("dev-a"), "decisions", "2026.md"))).toBe(false);
    clock = NOW + 2 * DAY;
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
    expect(page("decisions.md")).not.toContain("Edge: Inside");
    expect(page("decisions.md")).toContain("No decisions in the last 90 days.");
    expect(page("decisions/2026.md")).toContain("Edge: Inside");
  });

  test("a line deleted or reworded on the decisions page stays so on its year page", () => {
    seedLogEvent(a, NOW - 80 * DAY, "decision-record", { title: "Gone line", chosen: "Hide me" });
    seedLogEvent(a, NOW - 80 * DAY + 1000, "decision-record", {
      title: "Kept line",
      chosen: "Old",
    });
    render();
    const path = join(m.view("dev-a"), "decisions.md");
    const edited = readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => !l.includes("Gone line"))
      .map((l) =>
        l.includes("Kept line: Old") ? l.replace("Kept line: Old", "Kept line: Reworded") : l,
      )
      .join("\n");
    writeFileSync(path, edited);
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
    expect(page("decisions.md")).not.toContain("Gone line");
    expect(page("decisions.md")).toContain("Kept line: Reworded");
    // Past the window both move to the year page, as the owner left them.
    clock = NOW + 15 * DAY;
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
    const year = page("decisions/2026.md");
    expect(year).not.toContain("Gone line");
    expect(year).toContain("Kept line: Reworded");
    expect(page("decisions.md")).not.toContain("Kept line");
  });

  test("a decision page held in quarantine lends no title to the pages", () => {
    decisionPage("decision-held", "Sample title");
    appendRecord(a, {
      partition: "shared",
      stream: "events",
      kind: "content-quarantine",
      agent: "owner",
      body: {
        authority: "human",
        target: "lane:decisions/decision-held",
        quarantined: true,
        reason: "test-sample",
      },
    });
    seedLogEvent(a, NOW - 3 * DAY, "decision-record", {
      decision: "[[decision-held]]",
      chosen: "Kept choice",
    });
    render();
    expect(page("decisions.md")).not.toContain("Sample title");
  });

  test("nothing private reaches the page: a board item with a private region is no line", () => {
    const item = ref(at("2026-12-04T09:00:00Z"));
    putBoard([
      projectRec({ at: at("2026-08-01T00:00:00Z"), key: "alpha", id: PROJECT, letters: "al" }),
      raiseRec({
        at: at("2026-12-04T09:00:00Z"),
        item,
        project_id: PROJECT,
        n: 1,
        summary: "Which <private>secret vendor</private>?",
      }),
      answerRec({ at: at("2026-12-05T08:00:00Z"), item, text: "The first one" }),
    ]);
    render();
    expect(page("decisions.md")).not.toContain("secret");
    expect(page("decisions.md")).not.toContain("The first one");
    expect(page("decisions.md")).toContain("No decisions yet.");
  });
});
