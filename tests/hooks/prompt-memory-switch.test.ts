/**
 * One switch for the prompt side (change session-start-context, design
 * D6): with `OPEN_SECOND_BRAIN_PROMPT_MEMORY=deferred` no hook puts memory
 * into a prompt. The rule files the operator wrote stay, nothing counts as
 * shown, and any other value is as no value. A lane whose fixture lives in
 * a test file of its own holds its case there (`LANES_ELSEWHERE`).
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import { addPledge } from "../../src/core/commitments/pledges.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/paths/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { RECALL_CHANNEL } from "../../src/core/audit/gate-telemetry.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeConfig } from "../helpers/link-project.ts";
import { homeEnv } from "../helpers/platform.ts";
import { makeConfig } from "../helpers/search-fixtures.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOKS_DIR = join(import.meta.dir, "..", "..", "hooks");
const SWITCH = "OPEN_SECOND_BRAIN_PROMPT_MEMORY";
const NOW = new Date("2026-06-01T12:00:00Z");
const RUN = "dream-2026-06-01-100000";

const STANDING_RULE = "Never publish without a word of the operator.";
const MEMORY_TEXT = "Prefer stable keys in every record.";

let root: string;
let vault: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-prompt-memory-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
});
afterEach(async () => {
  await waitForSelfHealChildren(vault);
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** The text one hook hands to the agent, or `null` when it says nothing. */
async function contextOf(
  hook: string,
  payload: Record<string, unknown>,
  env: Record<string, string>,
  of: string = vault,
): Promise<string | null> {
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  const proc = Bun.spawn([process.execPath, "run", join(HOOKS_DIR, `${hook}.ts`)], {
    cwd: home,
    stdin: Buffer.from(JSON.stringify(payload)),
    stdout: "pipe",
    stderr: "ignore",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(home),
      TMPDIR: root,
      TEMP: root,
      TMP: root,
      VAULT_DIR: of,
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      ...env,
    },
  });
  const stdout = await new Response(proc.stdout).text();
  expect(await proc.exited).toBe(0);
  if (stdout.trim() === "") return null;
  return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;
}

/** What the rules of the operator, the learned memory and the last dream give a session start. */
function seedStart(withRules: boolean): void {
  if (withRules) writeFileSync(join(vault, "Brain", "standing-rules.md"), `${STANDING_RULE}\n`);
  writeFileSync(join(vault, "Brain", "active.md"), `# Active\n\n${MEMORY_TEXT}\n`);
  mkdirSync(join(vault, "Brain", "log", "dream-runs"), { recursive: true });
  appendLogEvent(
    vault,
    {
      timestamp: NOW.toISOString(),
      eventType: "dream",
      body: { run_id: RUN, new_unconfirmed: ["[[pref-rule-a|Keep changes small]]"] },
    },
    { deviceId: "" },
  );
  writeFileSync(
    join(vault, "Brain", "log", "dream-runs", `${RUN}.jsonl`),
    '{"phase":"started"}\n{"phase":"finalized"}\n',
  );
}

const START = { hook_event_name: "SessionStart", source: "startup", session_id: "start-1" };

interface Lane {
  readonly hook: string;
  readonly payload: Record<string, unknown>;
  readonly env?: Record<string, string>;
  /** A part of what the lane says without the switch. */
  readonly says: string;
  readonly seed: () => void | Promise<void>;
}

const PROMPT = { hook_event_name: "UserPromptSubmit", session_id: "prompt-1" };

const LANES: ReadonlyArray<Lane> = [
  {
    hook: "nav-inject",
    payload: { ...PROMPT, prompt: "orient me" },
    env: { OPEN_SECOND_BRAIN_NAV_TIER_ENABLED: "true" },
    says: "a.md",
    seed: async () => {
      writeFileSync(join(vault, "a.md"), "# A\n\nSee [[b]].\n");
      writeFileSync(join(vault, "b.md"), "# B\n\nSee [[a]].\n");
      const dbPath = join(vault, ".open-second-brain", "brain.sqlite");
      const { indexVault } = await openSearch().index();
      await indexVault(makeConfig({ vault, dbPath }));
    },
  },
  {
    hook: "gap-agenda",
    payload: START,
    env: {
      OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED: "true",
      OPEN_SECOND_BRAIN_GAP_LOOP_THRESHOLD: "2",
    },
    says: "alpha topic",
    seed: async () => {
      const { emitRecallTelemetry } = await openSearch().recallTelemetry();
      for (const day of [1, 2, 3]) {
        emitRecallTelemetry(vault, {
          host: "test",
          channel: RECALL_CHANNEL.cli,
          mode: "search",
          status: "empty",
          durationMs: 0,
          resultCount: 0,
          gaps: ["alpha topic"],
          createdAt: `2026-05-2${day}T09:00:00.000Z`,
        });
      }
      await contextOf(
        "gap-promote",
        { hook_event_name: "SessionEnd" },
        { OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED: "true", OPEN_SECOND_BRAIN_GAP_LOOP_THRESHOLD: "2" },
      );
    },
  },
  {
    hook: "log-catchup",
    payload: START,
    env: { OPEN_SECOND_BRAIN_LOG_CATCHUP_ENABLED: "true", VAULT_AGENT_NAME: "agent-b" },
    says: "agent a did a thing",
    seed: () => {
      appendLogEvent(
        vault,
        {
          timestamp: NOW.toISOString(),
          eventType: BRAIN_LOG_EVENT_KIND.note,
          agent: "agent-a",
          body: { text: "agent a did a thing" },
        },
        { deviceId: "" },
      );
    },
  },
  {
    hook: "counterparty-brief",
    payload: { ...PROMPT, prompt: "meet Ada Lovelace tomorrow to plan the launch" },
    env: { OPEN_SECOND_BRAIN_COUNTERPARTY_BRIEF_ENABLED: "true" },
    says: "Ship the parser",
    seed: async () => {
      const { upsertEntity } = await openClaims().entities();
      const config = homeConfig(join(root, "home"));
      mkdirSync(dirname(config), { recursive: true });
      writeFileSync(config, "counterparty_brief_triggers: meet, call\n");
      const { entity } = upsertEntity(vault, {
        category: "people",
        name: "Ada Lovelace",
        agent: "test-agent",
        now: NOW,
        platformDirsEnv: processDirsEnv(),
      });
      mkdirSync(join(vault, "notes"));
      writeFileSync(join(vault, "notes", "scratch.md"), "The promise was made in prose here.\n");
      addPledge(vault, {
        title: "Ship the parser",
        due: "2026-06-05",
        source: "notes/scratch.md",
        evidence: ["The promise was made in prose here."],
        counterparties: [entity.id],
        agent: "test-agent",
        now: NOW,
      });
    },
  },
  {
    hook: "post-write-reminder",
    payload: {
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      session_id: "write-1",
      transcript_path: "/tmp/.claude/projects/x/session.jsonl",
      tool_input: { file_path: "/tmp/x.md" },
      tool_response: {},
    },
    says: "brain_",
    seed: () => {},
  },
];

describe("the memory of the prompt side, deferred", () => {
  test("a session start keeps the operator's rules and drops the rest; the next ordinary start still announces the digest", async () => {
    seedStart(true);
    const deferred = await contextOf("active-inject", START, { [SWITCH]: " Deferred " });
    expect(deferred).toContain(STANDING_RULE);
    expect(deferred).not.toContain(MEMORY_TEXT);
    expect(deferred).not.toContain("Keep changes small");
    expect(deferred).not.toContain("untrusted_source");
    const ordinary = await contextOf("active-inject", START, {});
    expect(ordinary).toContain(STANDING_RULE);
    expect(ordinary).toContain(MEMORY_TEXT);
    expect(ordinary).toContain("Keep changes small");
  });

  test("any other value is as no value", async () => {
    seedStart(true);
    const copies = await Promise.all(
      [{}, { [SWITCH]: "on" }, { [SWITCH]: "" }].map(async (env, i) => {
        const copy = join(root, `copy-${i}`, "vault");
        cpSync(vault, copy, { recursive: true });
        const text = await contextOf("active-inject", START, env as Record<string, string>, copy);
        await waitForSelfHealChildren(copy);
        return text?.replaceAll(join(root, `copy-${i}`), "");
      }),
    );
    expect(copies[0]).toContain(MEMORY_TEXT);
    expect(copies[1]).toBe(copies[0]!);
    expect(copies[2]).toBe(copies[0]!);
  });

  test("without a rule file a session start says nothing", async () => {
    seedStart(false);
    expect(await contextOf("active-inject", START, { [SWITCH]: "deferred" })).toBeNull();
  });

  test("a session start still drops the state files of sessions long gone", async () => {
    seedStart(true);
    const states = (): string[] =>
      readdirSync(root, { recursive: true, encoding: "utf8" })
        .filter((path) => /hook-state[\\/][^\\/]+\.json$/u.test(path))
        .map((path) => join(root, path));
    await contextOf("active-inject", START, { [SWITCH]: "deferred" });
    const [old, ...more] = states();
    expect(more).toEqual([]);
    const lastMonth = Date.now() / 1000 - 30 * 86_400;
    utimesSync(old!, lastMonth, lastMonth);
    const next = { ...START, session_id: "start-2" };
    await contextOf("active-inject", next, { [SWITCH]: "deferred" });
    expect(states()).toHaveLength(1);
    expect(states()).not.toContain(old);
  });

  test("a subagent gets the operator's rules and no memory", async () => {
    seedStart(true);
    const payload = {
      hook_event_name: "SubagentStart",
      agent_id: "agent-1",
      agent_type: "general",
      session_id: "subagent-session-1",
    };
    const deferred = await contextOf("subagent-inject", payload, { [SWITCH]: "deferred" });
    expect(deferred).toContain(STANDING_RULE);
    expect(deferred).not.toContain(MEMORY_TEXT);
    expect(await contextOf("subagent-inject", payload, {})).toContain(MEMORY_TEXT);
  });

  for (const lane of LANES) {
    test(`${lane.hook} says nothing, and its text waits for an ordinary run`, async () => {
      await lane.seed();
      const env = lane.env ?? {};
      expect(await contextOf(lane.hook, lane.payload, { ...env, [SWITCH]: "deferred" })).toBeNull();
      expect(await contextOf(lane.hook, lane.payload, { ...env, [SWITCH]: "on" })).toContain(
        lane.says,
      );
    });
  }
});

/** The lanes whose case stands beside their other tests, by the file that holds it. */
const LANES_ELSEWHERE: Readonly<Record<string, string>> = {
  "backlog-nudge": "backlog-nudge.test.ts",
  "hygiene-digest": "hygiene-digest-store-only.test.ts",
  "neighbour-updates": "neighbour-updates.test.ts",
  "pulse-reply": "pulse-reply-reminder.test.ts",
  "recall-inject": "recall-inject-dedupe.test.ts",
  "reground-deliver": "reground-deliver.test.ts",
  "session-resume": "session-resume.test.ts",
  "stop-advisory-deliver": "stop-advisory-handover.test.ts",
};

/** The hooks that put no memory into a prompt, with what they do. */
const NOT_ASKED: Readonly<Record<string, string>> = {
  "answer-quote-check": "a check of the finished answer",
  "gap-promote": "writes gap tasks, says nothing",
  "pretool-host-backup": "a copy of a settings file before a write",
  "pretool-orient": "a hint on the tool call itself",
  "pulse-gate": "refuses a write",
  "pulse-session-end": "records the end, says nothing",
  "session-capture": "captures, says nothing",
  "stop-log-guardrail": "a check of the finished turn",
  "view-render": "starts a render, says nothing",
};

describe("every registered hook has its place in the switch", () => {
  const registered = [
    ...new Set(
      [
        ...readFileSync(join(HOOKS_DIR, "hooks.json"), "utf8").matchAll(
          /scripts\/o2b-hook\\" ([a-z-]+)/g,
        ),
      ].map((match) => match[1]!),
    ),
  ].toSorted();

  test("it asks the switch and has a case, or it is listed with what it does", () => {
    const here = ["active-inject", "subagent-inject", ...LANES.map((lane) => lane.hook)];
    const asked = [...here, ...Object.keys(LANES_ELSEWHERE)];
    expect([...asked, ...Object.keys(NOT_ASKED)].toSorted()).toEqual(registered);
    const asks = (hook: string): boolean =>
      readFileSync(join(HOOKS_DIR, `${hook}.ts`), "utf8").includes("promptMemoryDeferred(");
    expect(asked.filter((hook) => !asks(hook))).toEqual([]);
    expect(Object.keys(NOT_ASKED).filter(asks)).toEqual([]);
    for (const file of Object.values(LANES_ELSEWHERE)) {
      expect(readFileSync(join(import.meta.dir, file), "utf8")).toContain(SWITCH);
    }
  });
});
