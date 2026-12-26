/**
 * The minimal view pages (task 2.9): `about-me.md`, `history/<YYYY>-W<ww>.md`
 * and `decisions.md`, rendered from store records only, with one HTML id
 * comment, no frontmatter and no Obsidian-only links. Generated prose is
 * English (a `view.language` an earlier release stored changes nothing);
 * quoted source lines stay in the language they were written in. Nothing
 * private reaches a page.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { runViewPass } from "../../../src/core/view/render.ts";
import { isoWeek, isViewInput } from "../../../src/core/view/pages.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { catchUpWhere } from "../../../src/core/store/catch-up.ts";
import { LEDGER_ROW_KIND } from "../../../src/core/store/constants.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { seedLogEvent, seedPreference, seedSetting } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const MON = Date.UTC(2026, 10, 2, 9, 0, 0); // Monday of ISO week 45
const DAY = 86_400_000;
let clock = MON + 10 * DAY;
const now = () => clock;

let m: Machines;
let a: StoreHandle;
beforeEach(() => {
  clock = MON + 10 * DAY;
  m = makeMachines(["dev-a"]);
  a = m.open("dev-a");
});
afterEach(() => m.cleanup());

function seed(): void {
  seedPreference(a, MON, "pref-no-bang", {
    principle: "Do not use exclamation marks in docs.",
    scope: "writing",
    status: "confirmed",
  });
  seedPreference(a, MON + 1, "pref-tests", {
    principle: "Run only the targeted tests.",
    status: "confirmed",
  });
  seedPreference(a, MON + 2, "pref-draft", { principle: "Still a draft.", status: "unconfirmed" });
  seedLogEvent(a, MON + 3600_000, "note", { text: "Shipped [[release-1-2|release 1.2]]." });
  seedLogEvent(a, MON + 2 * DAY, "decision-record", {
    decision: "[[decision-store]]",
    chosen: "Keep the store outside the vault",
    review_date: "2026-12-01",
  });
  seedLogEvent(a, MON + 3 * DAY, "note", { text: "Une note de l’équipe, à relire." });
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

function page(rel: string): string {
  return readFileSync(join(m.view("dev-a"), ...rel.split("/")), "utf8").replaceAll(
    a.storeId,
    "<store>",
  );
}

describe("view pages", () => {
  test("English snapshot", () => {
    seed();
    render();
    expect(readdirSync(join(m.view("dev-a"), "history"))).toEqual(["2026-W45.md"]);
    expect(page("about-me.md")).toBe(
      [
        "<!-- open-second-brain-view store=<store> page=about-me.md -->",
        "",
        "# About me",
        "",
        "Who you are and how you want to be spoken to and worked with, as your agents know it: only rules about you as a person that hold in any project. Reword a line to correct its rule, or delete the line to retire the rule.",
        "",
        "## How you work",
        "",
        "- Do not use exclamation marks in docs.",
        "- Run only the targeted tests.",
        "",
        "Every rule your agents follow, about projects and tools too, is on rules.md.",
        "",
      ].join("\n"),
    );
    expect(page("rules.md")).toBe(
      [
        "<!-- open-second-brain-view store=<store> page=rules.md -->",
        "",
        "# Rules",
        "",
        "Every confirmed rule your agents follow, by whom it is about and then by subject. Reword a line to correct its rule, or delete the line to retire the rule. A rule marked not yet seen in use was recorded by an agent and no use of it was recorded since.",
        "",
        "## About you",
        "",
        "### Writing",
        "",
        "- Do not use exclamation marks in docs. _(not yet seen in use)_",
        "",
        "### General",
        "",
        "- Run only the targeted tests. _(not yet seen in use)_",
        "",
      ].join("\n"),
    );
    expect(page("decisions.md")).toBe(
      [
        "<!-- open-second-brain-view store=<store> page=decisions.md -->",
        "",
        "# Decisions",
        "",
        "Decisions of the last 90 days, newest first: the ones recorded by you and your agents, and your answers to questions and approvals on the pulse board, by project. Deleting a line hides it on this page; deleting an answer's line changes nothing on the board.",
        "",
        "## November 2026",
        "",
        "- 2026-11-04: Keep the store outside the vault (review on 2026-12-01)",
        "",
      ].join("\n"),
    );
    expect(page("history/2026-W45.md")).toBe(
      [
        "<!-- open-second-brain-view store=<store> page=history/2026-W45.md -->",
        "",
        "# Week 45 of 2026",
        "",
        "What happened this week, day by day.",
        "",
        "## Monday, 2026-11-02",
        "",
        "- New rule: Do not use exclamation marks in docs.",
        "- New rule: Run only the targeted tests.",
        "- Shipped release 1.2.",
        "",
        "## Wednesday, 2026-11-04",
        "",
        "- Decision: Keep the store outside the vault",
        "",
        "## Thursday, 2026-11-05",
        "",
        "- Une note de l’équipe, à relire.",
        "",
      ].join("\n"),
    );
  });

  test("a view.language an earlier release stored is read and ignored: fixed words stay English, quoted lines as written", () => {
    seed();
    seedSetting(a, MON + 4 * DAY, "view.language", "fr");
    render();
    const english = page("history/2026-W45.md");
    expect(english).toContain("# Week 45 of 2026");
    expect(english).toContain("## Thursday, 2026-11-05");
    expect(english).toContain("- Une note de l’équipe, à relire.");
    expect(page("about-me.md")).toContain("# About me");
    expect(page("decisions.md")).toContain(
      "- 2026-11-04: Keep the store outside the vault (review on 2026-12-01)",
    );
  });

  test("pages carry no frontmatter and no Obsidian-only links", () => {
    seed();
    render();
    for (const rel of ["about-me.md", "decisions.md", "history/2026-W45.md"]) {
      const text = page(rel);
      expect(text.startsWith("---")).toBe(false);
      expect(text).not.toContain("[[");
      expect(text.split("\n").filter((l) => l.startsWith("<!--"))).toHaveLength(1);
    }
  });

  test("private records never reach a page; a rule with a private edit shows its last shared version", () => {
    seed();
    seedPreference(
      a,
      MON + 5,
      "pref-secret",
      { principle: "Secret rule.", status: "confirmed" },
      "private",
    );
    seedPreference(a, MON + 6, "pref-tests", { scope: "work" }, "private");
    seedPreference(a, MON + 7, "pref-region", {
      principle: "Call <private>my doctor</private> on Fridays.",
      status: "confirmed",
    });
    seedLogEvent(a, MON + 8, "note", { text: "Private note." }, "private");
    render();
    const all = ["about-me.md", "rules.md", "decisions.md", "history/2026-W45.md"]
      .map(page)
      .join("\n");
    expect(all).not.toContain("Secret rule");
    // The private edit's scope must not surface (as a "### Work" section or anywhere).
    expect(page("rules.md")).not.toMatch(/\bwork\b/i);
    expect(page("rules.md")).toContain("### General\n\n- Run only the targeted tests.");
    expect(all).not.toContain("doctor");
    expect(all).not.toContain("Private note");
    expect(all).toContain("Do not use exclamation marks in docs.");
  });

  test("records imported later are placed by the time their body states", () => {
    // The store migration writes old events with the clock of the import:
    // the later one first, both long after they happened.
    const imported = MON + 9 * DAY;
    const write = (at: number, eventType: string, body: Record<string, unknown>) =>
      appendRecord(
        a,
        {
          partition: "shared",
          stream: "log",
          kind: "log-event",
          agent: "migration",
          body: { timestamp: new Date(at).toISOString(), event_type: eventType, body },
        },
        { now: () => imported },
      );
    write(MON + 3 * 3600_000, "note", { text: "Afternoon note." });
    write(MON + 1 * 3600_000, "note", { text: "Morning note." });
    write(MON + 2 * DAY, "decision-record", { chosen: "Later choice" });
    write(MON + 1 * DAY, "decision-record", { chosen: "Earlier choice" });
    render();
    const history = page("history/2026-W45.md");
    expect(history.indexOf("Morning note.")).toBeLessThan(history.indexOf("Afternoon note."));
    const decisions = page("decisions.md");
    expect(decisions.indexOf("Later choice")).toBeLessThan(decisions.indexOf("Earlier choice"));
    expect(decisions).toContain("2026-11-03: Earlier choice");
  });

  test("a decision entry names the decision's title with the option chosen", () => {
    seedLogEvent(a, MON + 1 * DAY, "decision-record", {
      decision: "[[decision-release-page-format]]",
      title: "Release page format",
      chosen: "one markdown page",
    });
    seedLogEvent(a, MON + 2 * DAY, "decision-resolved", {
      open: "[[open-decision-cadence]]",
      title: "Which release cadence?",
      choice: "per release",
    });
    // An event written before decision events carried a title.
    seedLogEvent(a, MON + 3 * DAY, "decision-record", {
      decision: "[[decision-store]]",
      chosen: "Keep the store outside the vault",
    });
    render();
    const decisions = page("decisions.md");
    expect(decisions).toContain("- 2026-11-03: Release page format: one markdown page\n");
    expect(decisions).toContain(
      "- 2026-11-04: Which release cadence? per release (resolved open decision)\n",
    );
    expect(decisions).toContain("- 2026-11-05: Keep the store outside the vault\n");
    const week = page("history/2026-W45.md");
    expect(week).toContain("- Decision: Release page format: one markdown page\n");
    expect(week).toContain("- Decision: Which release cadence? per release\n");
  });

  test("with no view folder configured, the writer writes no page", () => {
    seed();
    claimViewWriter(a, { agent: "t", now });
    runViewPass(a, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: null,
      vault: null,
      agent: "t",
      now,
    });
    expect(
      runViewPass(a, {
        pulse: VIEW_PULSE,
        board: VIEW_BOARD,
        rules: VIEW_RULES,
        topics: VIEW_TOPICS,
        target: null,
        vault: null,
        agent: "t",
        now,
      }),
    ).toEqual({
      status: "no-target",
    });
    expect(existsSync(m.view("dev-a"))).toBe(false);
  });

  test("a rule confirmed again is new on the day of the confirmation in force", () => {
    seedPreference(a, MON, "pref-back", { principle: "Comes back.", status: "confirmed" });
    seedPreference(a, MON + DAY, "pref-back", { status: "retired" });
    seedPreference(a, MON + 3 * DAY, "pref-back", { status: "confirmed" });
    render();
    const week = page("history/2026-W45.md");
    const lines = week.split("\n");
    const ruleLine = lines.findIndex((l) => l.includes("Comes back."));
    expect(ruleLine).toBeGreaterThan(-1);
    const dayHeading = lines.slice(0, ruleLine).findLast((l) => l.startsWith("## "));
    expect(dayHeading).toContain("2026-11-05");
  });

  test("the read of a render keeps no ledger row, and the pages are those of a store without one", () => {
    seed();
    render();
    const paths = (readdirSync(m.view("dev-a"), { recursive: true }) as string[]).filter((path) =>
      path.endsWith(".md"),
    );
    const without = paths.map((path) => [path, page(path)]);
    for (let i = 0; i < 3; i++) {
      clock += 1000;
      appendRecord(
        a,
        {
          partition: "shared",
          stream: "ledgers",
          ledger: "continuity",
          kind: LEDGER_ROW_KIND,
          agent: "seed",
          body: { row: { kind: "context_injected", at: i } },
        },
        { now },
      );
    }
    const seen: string[] = [];
    const read = catchUpWhere(
      a,
      (record) => {
        seen.push(record.kind);
        return isViewInput(record, VIEW_TOPICS);
      },
      now,
    );
    expect(seen.filter((kind) => kind === LEDGER_ROW_KIND)).toHaveLength(3);
    const kept = [...read.records.values()].flat().map((record) => record.kind);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept).not.toContain(LEDGER_ROW_KIND);
    rmSync(m.view("dev-a"), { recursive: true });
    render();
    expect(paths.map((path) => [path, page(path)])).toEqual(without);
  });

  test("ISO weeks: the year boundary belongs to the week's Thursday", () => {
    expect(isoWeek("2026-12-31")).toEqual({ year: 2026, week: 53 });
    expect(isoWeek("2027-01-01")).toEqual({ year: 2026, week: 53 });
    expect(isoWeek("2027-01-04")).toEqual({ year: 2027, week: 1 });
    expect(isoWeek("2024-12-30")).toEqual({ year: 2025, week: 1 });
  });
});
