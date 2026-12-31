/** The brain with the rules of several projects: what a start text in one of them holds. */
import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import type { Scenario } from "../../benchmarks/lib/parts.ts";
import { plainPlace, projectFolder, type Place } from "../../benchmarks/lib/place.ts";
import L24 from "../../benchmarks/scenarios/L24.ts";
import L25 from "../../benchmarks/scenarios/L25.ts";
import { callTool } from "../../benchmarks/seeds/project.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { REPO_ROOT } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
// A place holds the programs and the shell entries of a POSIX system.
const posix = test.skipIf(process.platform === "win32");

const makeTemp = tempDirs();
/** The default of `active.inject_budget_chars`. */
const START_TEXT_BUDGET = 8000;

async function prepared(scenario: Scenario): Promise<Place> {
  const place = plainPlace(makeTemp("o2b-benchmark-place-"), REPO_ROOT);
  await scenario.seed.prepare(place);
  return place;
}

async function startText(place: Place): Promise<string> {
  const { stdout } = await place.run([join(place.build, "scripts/o2b-hook"), "active-inject"], {
    cwd: projectFolder(place),
    env: { CLAUDE_PLUGIN_ROOT: place.build },
    stdin: JSON.stringify({
      session_id: "00000000-0000-4000-8000-000000000001",
      hook_event_name: "SessionStart",
      cwd: projectFolder(place),
      source: "startup",
    }),
  });
  const answer = JSON.parse(stdout) as {
    readonly hookSpecificOutput: { readonly additionalContext: string };
  };
  return answer.hookSpecificOutput.additionalContext;
}

posix(
  "the oldest rule of the project arrives, though the rules of all are too long for a start text",
  async () => {
    const place = await prepared(L24);
    const text = await startText(place);
    expect(text).toContain("`pref-subject-area-tag`");
    expect(text).not.toContain("Injection truncated to budget");
    const { content } = await callTool(place, "brain_context", { scope: "all" });
    expect(String(content).length).toBeGreaterThan(START_TEXT_BUDGET);
  },
);

posix("the rule of the other project is counted and named by its number alone", async () => {
  const place = await prepared(L25);
  const text = await startText(place);
  expect(text).not.toContain("quay-job: ready");
  expect(text).toContain(
    "Left out on purpose: 25 rules about another project. Before you work in the folder of another project, read its rules.",
  );
  // Asked for its rules in the folder of that project, the brain gives it.
  const { content } = await callTool(place, "brain_context", {}, "quay");
  expect(content).toContain("quay-job: ready");
});
