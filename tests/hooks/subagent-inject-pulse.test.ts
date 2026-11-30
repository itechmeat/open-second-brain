/**
 * The pulse board line of the subagent context carrier: on a machine
 * whose brain store opens, the SubagentStart delivery tells the subagent
 * that it reads the board but never writes it, neither with
 * `brain_pulse` nor with `o2b brain pulse`, and puts its questions
 * for the owner into its report. The line rides the delivery even when the
 * rest of the payload is empty, and is absent without a store.
 *
 * Spawn-based like tests/hooks/subagent-inject.test.ts: the contract under
 * test is the process boundary (payload in, at most one stdout line out).
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { BLOCK_SEPARATOR } from "../../hooks/lib/active-context.ts";
import { renderStandingBlock } from "../../hooks/lib/standing-block.ts";
import { STANDING_RULES_MAX_CHARS_DEFAULT } from "../../src/core/brain/standing-rules.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv } from "../helpers/platform.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "hooks",
  "subagent-inject.ts",
);

const PULSE_LINE =
  "Do not write to the pulse board (brain_pulse or o2b brain pulse); " +
  "put questions for the owner into your report.";

const SESSION = "subagent-session-0001";
const AGENT = "agent-aaaa";

let parent: string;
let vault: string;
let store: TestStore | null;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-subagent-pulse-"));
  vault = join(parent, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  for (const dir of ["home", "state", "local"]) mkdirSync(join(parent, dir), { recursive: true });
  store = null;
});

afterEach(() => {
  store?.cleanup();
  rmSync(parent, { recursive: true, force: true });
});

function writeRules(body: string): void {
  writeFileSync(join(vault, "Brain", "standing-rules.md"), body, "utf8");
}

interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exit: number;
}

interface RunOptions {
  /** Configure the vault (default) or run as a machine with no vault. */
  readonly withVault?: boolean;
  /** The device id the hook sees (default `dev-a`; `""` for none). */
  readonly deviceId?: string;
}

async function runHook(payload: unknown, opts: RunOptions = {}): Promise<RunResult> {
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    ...homeEnv(join(parent, "home")),
    XDG_STATE_HOME: join(parent, "state"),
    LOCALAPPDATA: join(parent, "local"),
    OPEN_SECOND_BRAIN_CONFIG: join(parent, "config.yaml"),
    OPEN_SECOND_BRAIN_STORE_ROOT: store?.root ?? join(parent, "no-store"),
    O2B_DEVICE_ID: opts.deviceId ?? "dev-a",
    OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
  };
  if (opts.withVault !== false) env["VAULT_DIR"] = vault;
  const proc = Bun.spawn(["bun", "run", HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env,
  });
  proc.stdin.write(JSON.stringify(payload));
  await proc.stdin.end();
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exit = await proc.exited;
  return { stdout, stderr, exit };
}

function startPayload(): Record<string, unknown> {
  return { hook_event_name: "SubagentStart", session_id: SESSION, cwd: vault, agent_id: AGENT };
}

/** The delivered context of a run that printed one line. */
function delivered(run: RunResult): string {
  expect(run.exit).toBe(0);
  expect(run.stdout.endsWith("\n")).toBe(true);
  expect(run.stdout.trimEnd().includes("\n")).toBe(false);
  const parsed = JSON.parse(run.stdout) as {
    hookSpecificOutput: { hookEventName: string; additionalContext: string };
  };
  expect(parsed.hookSpecificOutput.hookEventName).toBe("SubagentStart");
  return parsed.hookSpecificOutput.additionalContext;
}

describe("subagent-inject: the pulse board line", () => {
  test("a machine with a store gets the line ahead of the rest of the payload", async () => {
    store = makeTestStore("o2b-subagent-pulse-store-");
    writeRules("Always run the test suite before committing.");
    const context = delivered(await runHook(startPayload()));
    expect(context).toBe(
      `${PULSE_LINE}${BLOCK_SEPARATOR}${renderStandingBlock(vault, STANDING_RULES_MAX_CHARS_DEFAULT)}`,
    );
  });

  test("the line is delivered alone when the rest of the payload is empty", async () => {
    store = makeTestStore("o2b-subagent-pulse-store-");
    expect(delivered(await runHook(startPayload()))).toBe(PULSE_LINE);
  });

  test("a store-only machine with no vault gets the line ahead of its memory context", async () => {
    store = makeTestStore("o2b-subagent-pulse-store-");
    const context = delivered(await runHook(startPayload(), { withVault: false }));
    expect(context.startsWith(`${PULSE_LINE}${BLOCK_SEPARATOR}`)).toBe(true);
    expect(context.split(PULSE_LINE).length).toBe(2);
  });

  test("the PostToolUse fallback carries no line", async () => {
    store = makeTestStore("o2b-subagent-pulse-store-");
    writeRules("Always run the test suite before committing.");
    const run = await runHook({
      hook_event_name: "PostToolUse",
      session_id: SESSION,
      cwd: vault,
      agent_id: AGENT,
      tool_name: "Write",
      tool_input: { file_path: join(vault, "notes.txt") },
      tool_use_id: "toolu-01",
    });
    expect(run.exit).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(parsed.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(parsed.hookSpecificOutput.additionalContext).toBe(
      renderStandingBlock(vault, STANDING_RULES_MAX_CHARS_DEFAULT),
    );
  });

  test("without a store the delivery carries no line", async () => {
    writeRules("Always run the test suite before committing.");
    const context = delivered(await runHook(startPayload()));
    expect(context).not.toContain("pulse board");
    expect(context).toBe(renderStandingBlock(vault, STANDING_RULES_MAX_CHARS_DEFAULT));
  });

  test("without a store and with nothing else to deliver the hook stays silent", async () => {
    const run = await runHook(startPayload());
    expect(run.exit).toBe(0);
    expect(run.stdout).toBe("");
  });

  test("a store this machine cannot open without a device id carries no line", async () => {
    store = makeTestStore("o2b-subagent-pulse-store-");
    const run = await runHook(startPayload(), { deviceId: "" });
    expect(run.exit).toBe(0);
    expect(run.stdout).toBe("");
  });
});
