/**
 * A caller that leaves out an operation of the pulse board loses the
 * board's part alone (spec `pulse-board-module` "A missing operation is
 * refused by name"): the member is named on standard error, the hook
 * still ends with exit 0, writes no record and gives everything that does
 * not come from the board. Each run is a real process whose composer lacks
 * one member; the same run with every member is the control.
 */

import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { sessionKey } from "../../src/core/delivery/agent-context/session-identity.ts";
import { PULSE_STREAM } from "../../src/core/pulse/constants.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { newUlid } from "../../src/core/store/ulid.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { homeEnv } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { TEST_DEVICE_ID } from "../helpers/test-vault.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const PRELOAD = resolve(import.meta.dir, "fixtures", "pulse-member-preload.ts");
const START_HOOK = resolve(import.meta.dir, "..", "..", "hooks", "active-inject.ts");
const REPLY_HOOK = resolve(import.meta.dir, "..", "..", "hooks", "pulse-reply.ts");
const END_HOOK = resolve(import.meta.dir, "..", "..", "hooks", "pulse-session-end.ts");
const CLI = resolve(import.meta.dir, "..", "..", "src", "cli", "main.ts");

const RULE = "Memory body line.";
const SESSION = "member-session";
const QUESTION = "Which colour should the door have";

const mkTemp = tempDirs();
let parent: string;
let vault: string;
let storeRoot: string;
let project: string;

beforeEach(() => {
  parent = mkTemp("o2b-hook-pulse-member-");
  vault = join(parent, "vault");
  storeRoot = join(parent, "store");
  project = join(parent, "work", "alpha");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(project, ".git"), { recursive: true });
  mkdirSync(join(parent, "home"), { recursive: true });
  writeFileSync(join(vault, "Brain", "active.md"), `${RULE}\n`);
  initStore({ root: storeRoot });
  const id = newUlid(Date.now());
  append("pulse-project", {
    key: "alpha",
    id,
    name: "alpha",
    letters: "al",
    origin: "repository",
  });
  append("pulse-raise", {
    item: newUlid(Date.now()),
    project_id: id,
    claim: { n: 1 },
    kind: "question",
    summary: QUESTION,
    details: null,
    waiting: "blocked",
    meanwhile: null,
    deadline: null,
    key: null,
    session: null,
    text: "Asked for the colour of the door",
  });
  append("pulse-lines-session", {
    project_id: id,
    session: sessionKey(SESSION),
    now: "Painting",
    recent: [],
    next: [],
  });
});

function append(kind: string, body: Record<string, unknown>): void {
  appendRecord(openStore({ root: storeRoot, device: TEST_DEVICE_ID }), {
    partition: "shared",
    stream: PULSE_STREAM,
    kind,
    agent: "seed",
    body: { authority: "agent", ...body },
  });
}

const count = (): number =>
  readStreamRecords(storeRoot, "shared", { stream: PULSE_STREAM }).records.length;

interface Run {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The run of `proc` on `messages`, one per line, until it ends by itself. */
async function finish(
  proc: Bun.Subprocess<"pipe", "pipe", "pipe">,
  ...messages: ReadonlyArray<unknown>
): Promise<Run> {
  proc.stdin.write(messages.map((message) => `${JSON.stringify(message)}\n`).join(""));
  await proc.stdin.end();
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exit: await proc.exited, stdout, stderr };
}

/**
 * The environment of a run whose composer lacks `member`; `null` drops
 * nothing. Every run has the preload, which changes nothing without a member,
 * so each command is a literal list the test selection can follow.
 */
const spawnOptions = (member: string | null) =>
  ({
    cwd: project,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(join(parent, "home")),
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
      VAULT_DIR: vault,
      CLAUDE_PROJECT_DIR: project,
      VAULT_AGENT_NAME: "agent-1",
      O2B_DEVICE_ID: TEST_DEVICE_ID,
      ...lingerGuardEnv(),
      ...(member === null ? {} : { O2B_TEST_DROPPED_MEMBER: member }),
    },
  }) as const;

const payload = (event: string, extra: Record<string, unknown> = {}) => ({
  hook_event_name: event,
  session_id: SESSION,
  cwd: project,
  ...extra,
});

/** A client that asks a server of its own for the pulled context and leaves. */
const CONTEXT_CALL = [
  {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    },
  },
  { jsonrpc: "2.0", method: "notifications/initialized" },
  {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "brain_context", arguments: {} },
  },
];

const DROPPED = "refreshPage";

describe("a caller that lacks an operation of the board", () => {
  for (const member of [null, DROPPED]) {
    const what = member === null ? "with every member" : "without the page refresh";

    test(`session start ${what} gives the rules`, async () => {
      const run = await finish(
        Bun.spawn(["bun", "--preload", PRELOAD, START_HOOK], spawnOptions(member)),
        payload("SessionStart", { source: "startup" }),
      );
      expect(run.exit).toBe(0);
      expect(run.stdout).toContain(RULE);
      expect(run.stdout.includes(QUESTION)).toBe(member === null);
      expect(run.stderr.includes(DROPPED)).toBe(member !== null);
    });

    test(`the prompt hook ${what} ends with exit 0`, async () => {
      const run = await finish(
        Bun.spawn(["bun", "--preload", PRELOAD, REPLY_HOOK], spawnOptions(member)),
        payload("UserPromptSubmit", { prompt: "=al1 green" }),
      );
      expect(run.exit).toBe(0);
      expect(run.stdout.includes(QUESTION)).toBe(member === null);
      expect(run.stderr.includes(DROPPED)).toBe(member !== null);
    });

    test(`the end of a session ${what} ends with exit 0`, async () => {
      const before = count();
      const run = await finish(
        Bun.spawn(["bun", "--preload", PRELOAD, END_HOOK], spawnOptions(member)),
        payload("SessionEnd", { reason: "exit" }),
      );
      expect(run.exit).toBe(0);
      expect(run.stdout).toBe("");
      expect(count() > before).toBe(member === null);
      expect(run.stderr.includes(DROPPED)).toBe(member !== null);
    });

    test(`the pulled context ${what} gives the rules`, async () => {
      const run = await finish(
        Bun.spawn(
          ["bun", "--preload", PRELOAD, CLI, "mcp", "--vault", vault],
          spawnOptions(member),
        ),
        ...CONTEXT_CALL,
      );
      expect(run.exit).toBe(0);
      expect(run.stdout).toContain("# Active Brain Preferences");
      expect(run.stdout.includes(QUESTION)).toBe(member === null);
      expect(run.stderr.includes(DROPPED)).toBe(member !== null);
    });
  }
});
