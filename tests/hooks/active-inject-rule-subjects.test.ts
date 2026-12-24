/**
 * The session start tells an agent how many rules await classification,
 * names the action that classifies them, and shows the agent its own
 * strikes, from the small summary the nightly pass keeps
 * (`rule-subject-summary.ts`); another agent's strikes are not shown.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ruleSessionLines } from "../../src/core/rules/rule-subject-summary.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { inspectStore } from "../../src/core/store/store-inspect.ts";
import { deviceStateDirFor } from "../../src/core/store/store-paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv } from "../helpers/platform.ts";
import { makeTriggerFixture, type TriggerFixture } from "../core/brain/dream-trigger/fixture.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = resolve(HERE, "..", "..", "hooks", "active-inject.ts");
const PRELOAD = join(HERE, "fixtures", "record-spawns-preload.ts");

let f: TriggerFixture;
beforeEach(() => {
  f = makeTriggerFixture();
});
afterEach(() => f.cleanup());

function keepSummary(summary: Record<string, unknown>): void {
  const store = inspectStore(f.storeRoot)!;
  const dir = deviceStateDirFor(store.storeId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "rules-summary.json"), JSON.stringify(summary));
}

async function sessionStart(): Promise<string> {
  const proc = Bun.spawn(["bun", "--preload", PRELOAD, HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      ...homeEnv(join(f.tmp, "home")),
      OPEN_SECOND_BRAIN_CONFIG: f.configPath,
      [STORE_ROOT_ENV]: f.storeRoot,
      O2B_DEVICE_ID: "dev-a",
      OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
      RECORD_SPAWNS_TO: join(f.tmp, "spawns.log"),
    },
  });
  proc.stdin.write(JSON.stringify({ hook_event_name: "SessionStart", source: "startup" }));
  await proc.stdin.end();
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  expect({ exit: await proc.exited, stderr }).toEqual({ exit: 0, stderr: "" });
  if (stdout.trim() === "") return "";
  return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;
}

test("the count of rules to classify and this agent's strikes ride the session start", async () => {
  keepSummary({
    at: "2026-12-11T00:00:00Z",
    unclassified: 282,
    held_back: 1,
    strikes: { claude: 3, "other-agent": 1 },
    limit: 3,
    person: [],
    person_shared: [],
    owner: [],
    owner_shared: [],
  });
  const context = await sessionStart();
  expect(context).toContain(
    "282 confirmed rule(s) await classification. At a pause in the user's work, never in the middle of a task, take one batch with brain_rules action batch",
  );
  expect(context).toContain(
    "Your rules about the person were refused or held back 3 time(s) in 30 days; until that ages out, a rule about the person from you needs the owner's own sentence in raw.",
  );
  expect(context).not.toContain("1 time(s)");
});

test("nothing to say, nothing shown", () => {
  expect(ruleSessionLines(null, "claude")).toEqual([]);
  expect(
    ruleSessionLines(
      {
        at: "x",
        unclassified: 0,
        held_back: 0,
        strikes: { other: 2 },
        limit: 3,
        person: [],
        person_shared: [],
        owner: [],
        owner_shared: [],
      },
      "claude",
    ),
  ).toEqual([]);
  expect(
    ruleSessionLines(
      {
        at: "x",
        unclassified: 0,
        held_back: 0,
        strikes: { claude: 1 },
        limit: 3,
        person: [],
        person_shared: [],
        owner: [],
        owner_shared: [],
      },
      "claude",
    ),
  ).toEqual([
    "Your rules about the person were refused or held back 1 time(s) in 30 days; from 3, they need the owner's own sentence in raw.",
  ]);
});
