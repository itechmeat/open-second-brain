/**
 * Which rules the brief about a counterparty may show (change
 * lighter-faster-context, design D13): those of the project the prompt was
 * sent from and those about no other one, as in the start text.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { openClaims } from "../../src/core/claims/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { ruledBrain, type RuledBrain } from "../helpers/ruled-brain.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let brain: RuledBrain;

beforeEach(async () => {
  const { upsertEntity } = await openClaims().entities();
  brain = ruledBrain();
  mkdirSync(dirname(brain.configPath), { recursive: true });
  appendFileSync(brain.configPath, "counterparty_brief_triggers: meet\n");
  upsertEntity(brain.vault, {
    category: "people",
    name: "Ada Lovelace",
    agent: "t",
    now: new Date("2026-06-01T12:00:00Z"),
    platformDirsEnv: processDirsEnv(),
  });
});

afterEach(() => rmSync(brain.parent, { recursive: true, force: true }));

function rulePage(id: string, day: string): void {
  const dir = join(brain.vault, "Brain", "preferences");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${id}.md`),
    `---\nid: ${id}\nprinciple: ${id} says so\ncreated_at: ${day}T00:00:00Z\n---\n\nAda Lovelace reviews it.\n`,
  );
}

const ask = (session: string, cwd: string): Promise<string> =>
  brain.runHook(
    "counterparty-brief",
    {
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt: "meet Ada Lovelace tomorrow",
      cwd,
    },
    { OPEN_SECOND_BRAIN_COUNTERPARTY_BRIEF_ENABLED: "true" },
  );

test("a rule about another project is not shown", async () => {
  rulePage("pref-of-alpha", "2026-05-01");
  rulePage("pref-of-beta", "2026-05-02");
  rulePage("pref-of-nobody", "2026-05-03");
  const inAlpha = await ask("brief-alpha", brain.project("alpha"));
  expect(inAlpha).toContain("pref-of-alpha says so");
  expect(inAlpha).toContain("pref-of-nobody says so");
  expect(inAlpha).not.toContain("pref-of-beta");
  const inBeta = await ask("brief-beta", brain.project("beta"));
  expect(inBeta).toContain("pref-of-beta says so");
  expect(inBeta).not.toContain("pref-of-alpha");
});

test("rules about another project take no place of this one's, however many and new they are", async () => {
  for (let i = 0; i < 30; i++) {
    const id = `pref-a-${String(i).padStart(2, "0")}`;
    rulePage(id, "2026-05-20");
    brain.subject(id, { about: "project", project: "beta" });
  }
  rulePage("pref-of-alpha", "2026-05-01");
  expect(await ask("brief-many", brain.project("alpha"))).toContain("pref-of-alpha says so");
});
