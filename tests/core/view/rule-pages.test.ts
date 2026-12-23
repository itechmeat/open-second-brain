/**
 * The two rule pages on a store of 300 invented rules with mixed subjects
 * (person by facet, project, environment, unclassified), authorities,
 * confidences and evidence: `about-me.md` holds only rules about the
 * person, in sections by facet, the strongest first, at most the cap,
 * with a closing line that counts the rest; `rules.md` holds every
 * confirmed rule once; an idle render changes no byte; edits on either
 * page reword or retire the rule.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import { catchUp } from "../../../src/core/view/catch-up.ts";
import { sharedPreferences } from "../../../src/core/view/pages.ts";
import { partitionRecords } from "../../../src/core/store/catch-up.ts";
import { runViewPass, type ViewPassReport } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { seedSetting } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const MON = Date.UTC(2026, 10, 2, 9, 0, 0);
const DAY = 86_400_000;
let clock = MON + 30 * DAY;
const now = () => clock;

let m: Machines;
let a: StoreHandle;
beforeEach(() => {
  clock = MON + 30 * DAY;
  m = makeMachines(["dev-a"], "o2b-view-rules-");
  a = m.open("dev-a");
});
afterEach(() => m.cleanup());

const FACETS = ["identity", "tone", "working-style", "personal-project"] as const;
const FACET_HEADINGS: Record<(typeof FACETS)[number], string> = {
  identity: "## Who you are",
  tone: "## How to talk to you",
  "working-style": "## How you work",
  "personal-project": "## Personal projects",
};
const SCOPES = ["writing", "Writing", "git-workflow", "git", "tools", "tooling", "", "process"];

interface Invented {
  readonly id: string;
  readonly principle: string;
  readonly about: "person" | "project" | "environment" | null;
  readonly facet: (typeof FACETS)[number] | null;
  readonly project: string | null;
  readonly human: boolean;
  readonly confidence: number | null;
  readonly applied: number;
  readonly confirmedAt: number;
  readonly status: "confirmed" | "unconfirmed";
}

/** A small deterministic generator, so every run invents the same store. */
function generator(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (x * 1_664_525 + 1_013_904_223) >>> 0;
    return x / 2 ** 32;
  };
}

function invent(count: number): Invented[] {
  const rnd = generator(7);
  const out: Invented[] = [];
  for (let i = 0; i < count; i++) {
    const roll = rnd();
    const about =
      roll < 0.45 ? "person" : roll < 0.65 ? "project" : roll < 0.8 ? "environment" : null;
    out.push({
      id: `pref-r${String(i).padStart(3, "0")}`,
      principle: `Invented rule number ${i} for the test.`,
      about,
      facet: about === "person" ? FACETS[Math.floor(rnd() * FACETS.length)]! : null,
      project: about === "project" ? (rnd() < 0.5 ? "alpha" : "Beta Site") : null,
      human: rnd() < 0.1,
      confidence: rnd() < 0.3 ? Math.round(rnd() * 100) / 100 : rnd() < 0.5 ? 0 : null,
      applied: rnd() < 0.25 ? 1 + Math.floor(rnd() * 5) : 0,
      confirmedAt: MON + Math.floor(rnd() * 20) * DAY,
      status: rnd() < 0.05 ? "unconfirmed" : "confirmed",
    });
  }
  return out;
}

function seedInvented(rules: ReadonlyArray<Invented>): void {
  const inputs: AppendInput[] = [];
  for (const r of rules) {
    inputs.push({
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "seed",
      body: {
        authority: r.human ? "human" : "agent",
        preference: r.id,
        fields: {
          principle: r.principle,
          status: r.status,
          scope: SCOPES[Number(r.id.slice(-3)) % SCOPES.length]!,
          confirmed_at: new Date(r.confirmedAt).toISOString(),
          ...(r.confidence !== null ? { confidence_value: r.confidence } : {}),
        },
      },
    });
    for (let k = 0; k < r.applied; k++) {
      inputs.push({
        partition: "shared",
        stream: "events",
        kind: "preference-evidence",
        agent: "seed",
        body: { preference: r.id, result: "applied", artifact: `[[a-${k}]]` },
      });
    }
    if (r.about !== null) {
      inputs.push({
        partition: "shared",
        stream: "events",
        kind: "rule-subject",
        agent: "agent-x",
        body: {
          authority: "agent",
          preference: r.id,
          about: r.about,
          ...(r.about === "person" ? { facet: r.facet } : {}),
          ...(r.about === "project" ? { project: r.project } : {}),
        },
      });
    }
  }
  appendRecords(a, inputs, { now: () => MON });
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

function pass(): ViewPassReport {
  clock += 1000;
  return runViewPass(a, {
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

function page(rel: string): string {
  return readFileSync(join(m.view("dev-a"), rel), "utf8");
}

/** The stated order: the owner's words, confidence, applied count, newest confirmation. */
function strengthKey(r: Invented): number[] {
  return [r.human ? 1 : 0, r.confidence ?? -1, r.applied, r.confirmedAt];
}

function stronger(x: Invented, y: Invented): boolean {
  const a1 = strengthKey(x);
  const b1 = strengthKey(y);
  for (let i = 0; i < a1.length; i++) if (a1[i] !== b1[i]) return a1[i]! > b1[i]!;
  return x.id < y.id;
}

const rules = invent(300);
const byPrinciple = new Map(rules.map((r) => [r.principle, r]));
const confirmed = rules.filter((r) => r.status === "confirmed");
const person = confirmed.filter((r) => r.about === "person");

/** The rules a page's lines name, in page order. */
function rulesOn(text: string): Invented[] {
  return text
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => byPrinciple.get(l.slice(2).replace(/ _\(.*\)_$/u, ""))!)
    .filter((r) => r !== undefined);
}

describe("about-me.md and rules.md over 300 invented rules", () => {
  test("About me holds only rules about the person, by facet, the strongest first, at most 40", () => {
    seedInvented(rules);
    render();
    const about = page("about-me.md");
    const shown = rulesOn(about);
    expect(person.length).toBeGreaterThan(40);
    expect(shown.length).toBe(40);
    expect(shown.every((r) => r.about === "person")).toBe(true);
    // The 40 shown are the 40 strongest of all the person rules.
    const strongest = person.toSorted((x, y) => (stronger(x, y) ? -1 : 1)).slice(0, 40);
    expect(new Set(shown.map((r) => r.id))).toEqual(new Set(strongest.map((r) => r.id)));
    // Sections in facet order; inside each, the strongest first.
    const sections = about.split("\n## ").slice(1);
    const headings = sections.map((s) => `## ${s.split("\n")[0]}`);
    expect(headings).toEqual(
      FACETS.filter((f) => shown.some((r) => r.facet === f)).map((f) => FACET_HEADINGS[f]),
    );
    for (const section of sections) {
      const inSection = rulesOn(section);
      const facet = FACETS.find((f) => FACET_HEADINGS[f] === `## ${section.split("\n")[0]}`)!;
      expect(inSection.every((r) => r.facet === facet)).toBe(true);
      for (let i = 1; i < inSection.length; i++) {
        expect(stronger(inSection[i - 1]!, inSection[i]!)).toBe(true);
      }
    }
    expect(about.trimEnd().split("\n").at(-1)).toBe(
      `${person.length - 40} more rule(s) about you, and every rule about projects and tools, are on rules.md.`,
    );
    // No project, environment or unclassified rule, and no unconfirmed one.
    for (const r of rules.filter((x) => x.about !== "person" || x.status !== "confirmed")) {
      expect(about).not.toContain(r.principle);
    }
  });

  test("the cap is a setting; with room for all, the closing line names rules.md only", () => {
    seedInvented(rules);
    seedSetting(a, MON, "view.about_me_limit", 500);
    render();
    expect(rulesOn(page("about-me.md")).length).toBe(person.length);
    expect(page("about-me.md").trimEnd().split("\n").at(-1)).toBe(
      "Every rule your agents follow, about projects and tools too, is on rules.md.",
    );
  });

  test("rules.md holds every confirmed rule once, by whom it is about, then by normalised subject", () => {
    seedInvented(rules);
    render();
    const text = page("rules.md");
    const listed = rulesOn(text);
    expect(listed.length).toBe(confirmed.length);
    expect(new Set(listed.map((r) => r.id)).size).toBe(confirmed.length);
    const sections = text
      .split("\n## ")
      .slice(1)
      .map((s) => s.split("\n")[0]);
    expect(sections).toEqual([
      "About you",
      "Project: alpha",
      "Project: Beta Site",
      "Tools, models, accounts and machines",
      "Not yet classified",
    ]);
    // Subjects folded for the headings: one Writing, one Git, one Tooling per section.
    const aboutYou = text.split("\n## ")[1]!;
    const subjects = aboutYou
      .split("\n### ")
      .slice(1)
      .map((s) => s.split("\n")[0]);
    expect(subjects).toEqual(["Git", "Process", "Tooling", "Writing", "General"]);
    // The honest mark: an agent's rule with no recorded use.
    for (const line of text.split("\n").filter((l) => l.startsWith("- "))) {
      const r = byPrinciple.get(line.slice(2).replace(/ _\(.*\)_$/u, ""))!;
      expect(line.endsWith(" _(not yet seen in use)_")).toBe(r.applied === 0 && !r.human);
    }
  });

  test("an idle second render changes no byte of either page", () => {
    seedInvented(rules);
    render();
    const before = [page("about-me.md"), page("rules.md")];
    const report = pass();
    expect(report.status).toBe("rendered");
    if (report.status === "rendered") {
      for (const p of report.pages.filter(
        (x) => x.page === "about-me.md" || x.page === "rules.md",
      )) {
        expect(p.status).toBe("unchanged");
      }
    }
    expect([page("about-me.md"), page("rules.md")]).toEqual(before);
  });

  test("edits round-trip on both pages: a reworded line rewords the rule, a deleted line retires it", () => {
    seedInvented(rules);
    render();
    const onAbout = rulesOn(page("about-me.md"));
    const reword = onAbout[0]!;
    const retire = onAbout[1]!;
    const aboutPath = join(m.view("dev-a"), "about-me.md");
    writeFileSync(
      aboutPath,
      readFileSync(aboutPath, "utf8")
        .replace(`- ${reword.principle}`, "- Speak plainly, in short sentences.")
        .replace(`- ${retire.principle}\n`, ""),
    );
    pass();
    pass();
    const onRules = rulesOn(page("rules.md")).filter((r) => r.about === "environment");
    const marked = onRules.find((r) => r.applied === 0 && !r.human)!;
    const gone = onRules.find((r) => r.id !== marked.id)!;
    const rulesPath = join(m.view("dev-a"), "rules.md");
    writeFileSync(
      rulesPath,
      readFileSync(rulesPath, "utf8")
        .replace(
          `- ${marked.principle} _(not yet seen in use)_`,
          "- Run the review agent last. _(not yet seen in use)_",
        )
        .replace(new RegExp(`- ${gone.principle.replaceAll(".", "\\.")}( _\\(.*\\)_)?\\n`), ""),
    );
    pass();
    pass();
    const prefs = new Map(
      sharedPreferences(partitionRecords(catchUp(a, now), "shared")).map((p) => [p.id, p]),
    );
    expect(prefs.get(reword.id)!.fields["principle"]).toBe("Speak plainly, in short sentences.");
    expect(prefs.get(retire.id)!.fields["status"]).toBe("retired");
    // The mark the page adds is not taken into the rule's words.
    expect(prefs.get(marked.id)!.fields["principle"]).toBe("Run the review agent last.");
    expect(prefs.get(gone.id)!.fields["status"]).toBe("retired");
    expect(page("about-me.md")).toContain("- Speak plainly, in short sentences.");
    expect(page("rules.md")).toContain("- Run the review agent last.");
    expect(page("rules.md")).not.toContain(retire.principle);
  });
});
