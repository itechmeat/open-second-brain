/**
 * What a subagent is told ahead of the rules: on a machine whose brain
 * store opens, one line that its report is read by the session that started
 * it, and where outcomes, findings and questions for the owner go. It names
 * no board. The line rides the delivery even when the rest of the payload is
 * empty, and is absent without a store. What only the main session is told
 * stays out.
 *
 * Spawn-based like tests/hooks/subagent-inject.test.ts: the contract under
 * test is the process boundary (payload in, at most one stdout line out).
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { NAMES_THE_BOARD } from "../../benchmarks/lib/questions.ts";
import { BLOCK_SEPARATOR } from "../../hooks/lib/active-context.ts";
import { renderStandingBlock } from "../../hooks/lib/standing-block.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { STANDING_RULES_MAX_CHARS_DEFAULT } from "../../src/core/paths/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv } from "../helpers/platform.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";
import {
  A_RULE,
  OWNERS_LANES,
  PENDING_DIGEST,
  toldBrain,
  type ToldBrain,
} from "./fixtures/told-brain.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "hooks",
  "subagent-inject.ts",
);

const REPORTING_LINE =
  "You work for the session that started you. Put outcomes, findings and questions for the owner " +
  "into your report; the session that reads it tells the owner.";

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

describe("subagent-inject: the reporting line", () => {
  test("a machine with a store gets the line ahead of the rest of the payload", async () => {
    store = makeTestStore("o2b-subagent-pulse-store-");
    writeRules("Always run the test suite before committing.");
    const context = delivered(await runHook(startPayload()));
    expect(context).toBe(
      `${REPORTING_LINE}${BLOCK_SEPARATOR}${renderStandingBlock(vault, STANDING_RULES_MAX_CHARS_DEFAULT)}`,
    );
  });

  test("the line is delivered alone when the rest of the payload is empty", async () => {
    store = makeTestStore("o2b-subagent-pulse-store-");
    expect(delivered(await runHook(startPayload()))).toBe(REPORTING_LINE);
  });

  test("a store-only machine with no vault gets the line ahead of its memory context", async () => {
    store = makeTestStore("o2b-subagent-pulse-store-");
    const context = delivered(await runHook(startPayload(), { withVault: false }));
    expect(context.startsWith(`${REPORTING_LINE}${BLOCK_SEPARATOR}`)).toBe(true);
    expect(context.split(REPORTING_LINE).length).toBe(2);
  });

  test("on a switched machine whose vault is out of reach the rules are named as not read", async () => {
    store = makeTestStore("o2b-subagent-pulse-store-");
    appendRecord(openStore({ root: store.root, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: "device-switched",
      agent: "o2b",
      body: { authority: "human", device: "dev-a" },
    });
    rmSync(vault, { recursive: true });
    const context = delivered(await runHook({ ...startPayload(), cwd: parent }));
    expect(context).toContain("UNAVAILABLE:");
    expect(context).toContain("Brain/standing-rules.md");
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
    expect(context).not.toContain(REPORTING_LINE);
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

// The brain is made through the shell entry, which Windows has in another form.
const onPosix = process.platform === "win32" ? describe.skip : describe;

onPosix("subagent-inject: a brain with something to say in every lane", () => {
  let work: string;
  let runTold: ToldBrain["runHook"];

  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), "o2b-subagent-told-"));
    ({ runHook: runTold } = await toldBrain(work));
  });
  afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));

  const start = { hook_event_name: "SubagentStart", session_id: "told-1", agent_id: AGENT };

  test("a subagent gets the line and the rules, and nothing of the main session's own", async () => {
    const { text, event } = await runTold("subagent-inject", start);
    expect(event).toBe("SubagentStart");
    expect(text.startsWith(`${REPORTING_LINE}${BLOCK_SEPARATOR}`)).toBe(true);
    expect(text).toContain(A_RULE);
    for (const said of [...Object.values(OWNERS_LANES), PENDING_DIGEST]) {
      expect(text).not.toContain(said);
    }
    expect(text).not.toMatch(NAMES_THE_BOARD);
    // The main session that starts after it is told all of it.
    const main = await runTold("active-inject", {
      hook_event_name: "SessionStart",
      session_id: "told-2",
      source: "startup",
    });
    for (const said of [...Object.values(OWNERS_LANES), PENDING_DIGEST]) {
      expect(main.text).toContain(said);
    }
    expect(main.text).not.toContain(REPORTING_LINE);
  });

  test("a later start of the same subagent gets the whole text again", async () => {
    const first = await runTold("subagent-inject", start);
    expect(first.text).toContain(A_RULE);
    expect(await runTold("subagent-inject", start)).toEqual(first);
  });
});
