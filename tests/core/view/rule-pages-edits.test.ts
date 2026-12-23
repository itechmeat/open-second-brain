/**
 * Edits and settings around the rule pages: an unset of the About me cap
 * brings the default back; the owner's rewording of a rule held back from
 * About me ends the hold (what the owner wrote is never held back); and a
 * reworded line loses only the marks the page put at its very end.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { withoutRuleMarks } from "../../../src/core/view/rule-pages.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { seedPreference, seedSetting, seedSubject } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const MON = Date.UTC(2026, 10, 2, 9, 0, 0);
let clock = MON + 30 * 86_400_000;
const now = () => clock;

let m: Machines;
let a: StoreHandle;
beforeEach(() => {
  clock = MON + 30 * 86_400_000;
  m = makeMachines(["dev-a"], "o2b-view-rule-edits-");
  a = m.open("dev-a");
});
afterEach(() => m.cleanup());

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

const page = (name: string): string => readFileSync(join(m.view("dev-a"), name), "utf8");

describe("the About me cap", () => {
  test("an unset brings the default back", () => {
    for (let i = 0; i < 5; i++) {
      seedPreference(a, MON + i, `pref-p${i}`, {
        principle: `Invented person rule ${i}.`,
        status: "confirmed",
      });
    }
    seedSetting(a, MON + 10, "view.about_me_limit", 2);
    render();
    expect(page("about-me.md").match(/^- Invented person rule/gmu)?.length).toBe(2);
    appendRecord(
      a,
      {
        partition: "shared",
        stream: "settings",
        kind: "setting-unset",
        agent: "seed",
        body: { authority: "human", key: "view.about_me_limit" },
      },
      { now: () => MON + 20 },
    );
    render();
    expect(page("about-me.md").match(/^- Invented person rule/gmu)?.length).toBe(5);
  });
});

describe("a rule held back from About me", () => {
  test("reworded by the owner on rules.md, it is held back no more", () => {
    seedPreference(
      a,
      MON,
      "pref-held",
      { principle: "Works on Alpha at night.", status: "confirmed" },
      "shared",
      "agent",
      null,
    );
    const subject = seedSubject(a, MON + 1, "pref-held", { about: "person", facet: "tone" });
    appendRecord(a, {
      partition: "shared",
      stream: "events",
      kind: "rule-subject-quarantine",
      agent: "seed",
      body: { authority: "agent", preference: "pref-held", subject, reason: "it names Alpha" },
    });
    render();
    expect(page("about-me.md")).not.toContain("at night");
    expect(page("rules.md")).toContain("held back: it names Alpha");
    const path = join(m.view("dev-a"), "rules.md");
    const text = readFileSync(path, "utf8").replace(
      /^- Works on Alpha at night\..*$/mu,
      "- Works late at night.",
    );
    writeFileSync(path, text);
    render();
    expect(page("about-me.md")).toContain("Works late at night.");
    expect(page("rules.md")).not.toContain("held back: it names Alpha");
  });
});

describe("the marks of a rule line", () => {
  test("only a mark at the very end is taken off", () => {
    const mark = ` _(${VIEW_STRINGS.notSeenInUse})_`;
    expect(withoutRuleMarks(`Say it plainly.${mark}`, VIEW_STRINGS)).toBe("Say it plainly.");
    const odd = `Quote${mark} in notes, then close it (a)_`;
    expect(withoutRuleMarks(odd, VIEW_STRINGS)).toBe(odd);
  });
});
