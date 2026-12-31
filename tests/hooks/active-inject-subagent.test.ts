/**
 * The host announces a compaction inside a subagent as a session start that
 * carries the `agent_id` of that subagent. It gets its own start text again,
 * and nothing that is kept about the main session changes.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { projectFolder } from "../../benchmarks/lib/place.ts";
import { NAMES_THE_BOARD } from "../../benchmarks/lib/questions.ts";
import { loadSessionRole } from "../../src/core/runtime/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";
import { LANES, saidAndRead, START, type LanePlace } from "./fixtures/prompt-lanes.ts";
import {
  A_RULE,
  OWNERS_LANES,
  PENDING_DIGEST,
  toldBrain,
  type ToldBrain,
} from "./fixtures/told-brain.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { REPORTING_LINE } = await loadSessionRole();

const MAIN = "main-1";
const AGENT = { agent_id: "a1b2c3d4", agent_type: "general-purpose" };

// The brain is made through the shell entry, which Windows has in another form.
const onPosix = process.platform === "win32" ? describe.skip : describe;

onPosix("a compaction inside a subagent", () => {
  let work: string;
  let brain: ToldBrain;
  // One for each test: a main session uses up what is told once.
  beforeEach(async () => {
    work = mkdtempSync(join(tmpdir(), "o2b-compacted-"));
    brain = await toldBrain(work);
  });
  afterEach(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));

  const compacted = (more: Record<string, unknown> = {}, session = MAIN) => ({
    hook_event_name: "SessionStart",
    session_id: session,
    source: "compact",
    ...more,
  });

  /**
   * Every file of the place with its bytes: brain, home, device state. Left out are two caches
   * that any reader refreshes: the runtime's, and what this device verified of the store.
   */
  const files = (): Record<string, string> =>
    Object.fromEntries(
      readdirSync(work, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .filter((path) => !/\/\.cache\/bun\/|\/verified-prefixes-/.test(path))
        .toSorted()
        .map((path) => [path.slice(work.length + 1), readFileSync(path, "base64")]),
    );

  test("gives the text of its start, and nothing kept of the main session changes", async () => {
    const start = { hook_event_name: "SubagentStart", session_id: MAIN, ...AGENT };
    const first = await brain.runHook("subagent-inject", start);
    const before = files();
    const again = await brain.runHook("active-inject", compacted(AGENT));
    const after = files();

    expect(again.event).toBe("SessionStart");
    expect(again.text).toBe(first.text);
    expect(again.text.startsWith(`${REPORTING_LINE}\n\n`)).toBe(true);
    expect(again.text).toContain(A_RULE);
    expect(again.text).not.toMatch(NAMES_THE_BOARD);
    expect(Object.keys(after).filter((path) => after[path] !== before[path])).toEqual([]);
    expect(Object.keys(after)).toEqual(Object.keys(before));

    // What is told once was not used up: the main session is still told all of it.
    const main = await brain.runHook("active-inject", { ...compacted(), source: "startup" });
    for (const said of [...Object.values(OWNERS_LANES), PENDING_DIGEST]) {
      expect(main.text).toContain(said);
    }
  });

  test("a main session of an agent type of its own gets the main session's text", async () => {
    const { text } = await brain.runHook(
      "active-inject",
      compacted({ agent_type: "reviewer" }, "main-2"),
    );
    for (const said of Object.values(OWNERS_LANES)) expect(text).toContain(said);
    expect(text).not.toContain(REPORTING_LINE);
  });

  test("where the project stands is not told to a subagent, whatever the source", async () => {
    const git = ["git", "-c", "user.name=A", "-c", "user.email=a@example.org"];
    const commit = [...git, "commit", "--allow-empty", "-q", "-m", "the scale moves"];
    const { code } = await brain.place.run(commit, { cwd: projectFolder(brain.place) });
    expect(code).toBe(0);
    const env = { OPEN_SECOND_BRAIN_PROJECT_RESUME_BUDGET_MS: "20000" };
    const started = { ...compacted({}, "main-3"), source: "startup" };
    const told = await brain.runHook("session-resume", { ...started, ...AGENT }, env);
    expect(told.text).toBe("");
    expect((await brain.runHook("session-resume", started, env)).text).toContain("the scale moves");
  });
});

describe("the optional lanes of a session start, switched on", () => {
  let place: LanePlace;
  beforeEach(() => {
    const root = mkdtempSync(join(tmpdir(), "o2b-compacted-lanes-"));
    place = { root, vault: join(root, "vault") };
    mkdirSync(join(place.vault, "Brain"), { recursive: true });
  });
  afterEach(async () => {
    await waitForSelfHealChildren(place.vault);
    rmSync(place.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  // `backlog-nudge.test.ts` holds the case of its own lane.
  for (const lane of LANES.filter(({ payload }) => payload === START)) {
    test(`${lane.hook} says nothing to a subagent and reads nothing of the brain`, async () => {
      await lane.seed(place);
      const payload = { ...lane.payload, source: "compact" };
      const inSubagent = { ...lane, payload: { ...payload, ...AGENT } };
      expect(await saidAndRead(place, inSubagent, {})).toEqual({ said: null, read: [] });
      const typed = { ...lane, payload: { ...payload, agent_type: "reviewer" } };
      expect((await saidAndRead(place, typed, {})).said).toContain(lane.says);
    });
  }
});
