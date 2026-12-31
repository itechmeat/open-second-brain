/**
 * The optional lanes of the prompt side, each with a vault that gives it
 * something to say, for the tests of what silences them: the switch that
 * defers the memory of a prompt, and the role of a child session.
 */
import { expect } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { appendLogEvent } from "../../../src/core/brain/log.ts";
import { openClaims } from "../../../src/core/claims/index.ts";
import { addPledge } from "../../../src/core/commitments/pledges.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import { RECALL_CHANNEL } from "../../../src/core/audit/gate-telemetry.ts";
import { homeConfig } from "../../helpers/link-project.ts";
import { homeEnv } from "../../helpers/platform.ts";
import { makeConfig } from "../../helpers/search-fixtures.ts";

const HOOKS_DIR = join(import.meta.dir, "..", "..", "..", "hooks");
const NOW = new Date("2026-06-01T12:00:00Z");

/** A temporary folder and the vault in it. */
export interface LanePlace {
  readonly root: string;
  readonly vault: string;
}

/** The text one hook hands to the agent, or `null` when it says nothing. */
export async function contextOf(
  { root, vault }: LanePlace,
  hook: string,
  payload: Record<string, unknown>,
  env: Record<string, string>,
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
      VAULT_DIR: vault,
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

export const START = { hook_event_name: "SessionStart", source: "startup", session_id: "start-1" };

export interface Lane {
  readonly hook: string;
  readonly payload: Record<string, unknown>;
  readonly env?: Record<string, string>;
  /** A part of what the lane says without the switch. */
  readonly says: string;
  readonly seed: (place: LanePlace) => void | Promise<void>;
}

/** What the hook of `lane` says, and the files of the vault it opened. */
export async function saidAndRead(place: LanePlace, lane: Lane, env: Record<string, string>) {
  const log = join(place.root, "opened.txt");
  rmSync(log, { force: true });
  const said = await contextOf(place, lane.hook, lane.payload, {
    ...lane.env,
    ...env,
    BUN_OPTIONS: `--preload=${join(import.meta.dir, "record-opens-preload.ts")}`,
    RECORD_OPENS_TO: log,
  });
  const vault = place.vault.split("\\").join("/");
  const opened = readFileSync(log, "utf8").split("\n");
  return { said, read: opened.filter((path) => path.startsWith(vault)) };
}

const PROMPT = { hook_event_name: "UserPromptSubmit", session_id: "prompt-1" };

export const LANES: ReadonlyArray<Lane> = [
  {
    hook: "nav-inject",
    payload: { ...PROMPT, prompt: "orient me" },
    env: { OPEN_SECOND_BRAIN_NAV_TIER_ENABLED: "true" },
    says: "a.md",
    seed: async ({ vault }) => {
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
    seed: async (place) => {
      const { emitRecallTelemetry } = await openSearch().recallTelemetry();
      for (const day of [1, 2, 3]) {
        emitRecallTelemetry(place.vault, {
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
        place,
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
    seed: ({ vault }) => {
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
    seed: async ({ root, vault }) => {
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
