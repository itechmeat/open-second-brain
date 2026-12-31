import { defaultConfigPath } from "../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { STOP_GUARDRAIL_DEFERRED_TEXT, STOP_GUARDRAIL_TEXT } from "../../hooks/lib/messages.ts";
import { pulseAskText } from "../../hooks/lib/pulse-ask-check.ts";
import { stopAdvisoryHandoverDir } from "../../hooks/lib/stop-advisory-handover.ts";
import { openPulseStore, pulseWrite } from "../../src/core/pulse/handler.ts";
import { PULSE_SNAPSHOT_MAX_BYTES, pulseSnapshotPath } from "../../src/core/pulse/snapshot.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { withSpokenText } from "../core/pulse/fixtures/change-text.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { answerAll, startFakeSystemOne } from "../helpers/fake-decision-provider.ts";
import { deviceHookAuditDir } from "../../hooks/lib/device-audit-dir.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";
import { PULSE_HOST_FACTS } from "../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../helpers/pulse-operations.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOKS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "hooks");
const HOOK = join(HOOKS_DIR, "stop-log-guardrail.ts");
const DELIVER = join(HOOKS_DIR, "stop-advisory-deliver.ts");
/** How long a hook may run before a test that feeds it a FIFO kills it. */
const FIFO_KILL_AFTER_MS = 15_000;

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-hook-stop-"));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  rmSync(stopAdvisoryHandoverDir(), { recursive: true, force: true });
});

function ccUser(text: string): string {
  return JSON.stringify({
    type: "user",
    message: { role: "user", content: [{ type: "text", text }] },
  });
}

function ccAssistantToolUse(name: string, input: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "tool_use", id: "toolu_" + name, name, input }],
    },
  });
}

function writeTranscript(lines: readonly string[]): string {
  const path = join(tmp, "transcript.jsonl");
  writeFileSync(path, lines.join("\n") + "\n");
  return path;
}

/**
 * A transcript of one turn: a brain_pulse write raising a question and
 * the board's `answer` to it. Only an answer that took the raise silences
 * the ask check.
 */
function transcriptWith(name: string, answer: unknown): string {
  const path = join(tmp, `transcript-${name}.jsonl`);
  writeFileSync(
    path,
    [
      JSON.stringify({ type: "user", message: { role: "user", content: "Pick a schema." } }),
      JSON.stringify({
        type: "assistant",
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "toolu_pulse",
              name: "mcp__open-second-brain__brain_pulse",
              input: {
                op: "write",
                changes: [{ action: "raise", kind: "question", summary: "Which schema?" }],
              },
            },
          ],
        },
      }),
      JSON.stringify({
        type: "user",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_pulse",
              content: [{ type: "text", text: JSON.stringify(answer) }],
            },
          ],
        },
      }),
    ].join("\n") + "\n",
  );
  return path;
}

interface RunResult {
  readonly stdout: string;
  readonly exit: number;
}

async function runHook(
  payload: unknown,
  envOverrides: Record<string, string> = {},
  hook: string = HOOK,
  killAfterMs?: number,
): Promise<RunResult> {
  const proc = Bun.spawn(["bun", "run", hook], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    // Bun hands a child without `env` the environment this process STARTED
    // with, not the live `process.env`: pass it so the child sees the
    // throwaway config tests/setup.ts installs, not the operator's real one.
    env: { ...process.env, ...envOverrides },
  });
  // A hook that would wait forever (a FIFO read) is killed: its exit is then the signal's.
  const timer =
    killAfterMs === undefined ? undefined : setTimeout(() => proc.kill("SIGKILL"), killAfterMs);
  proc.stdin.write(JSON.stringify(payload));
  await proc.stdin.end();
  const stdout = await new Response(proc.stdout).text();
  const exit = await proc.exited;
  if (timer !== undefined) clearTimeout(timer);
  return { stdout, exit };
}

/** A Claude Code transcript under `.claude/projects` with one Write. */
function claudeTranscript(): string {
  // Reuse the per-test `tmp` so afterEach cleans this up too.
  const transcript_path = join(tmp, ".claude", "projects", "session.jsonl");
  mkdirSync(dirname(transcript_path), { recursive: true });
  writeFileSync(
    transcript_path,
    [ccUser("write something"), ccAssistantToolUse("Write", { file_path: "/tmp/x.md" })].join(
      "\n",
    ) + "\n",
  );
  return transcript_path;
}

/** The stream the async deliver hook prints for the guardrail's line alone. */
const DEFERRED_STREAM =
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "Stop",
      additionalContext: STOP_GUARDRAIL_DEFERRED_TEXT,
    },
  }) + "\n";

describe("stop-log-guardrail hook", () => {
  test("blocks once when artifact was produced and no brain event was recorded", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
    ]);
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: false,
    });
    expect(r.exit).toBe(0);
    expect(r.stdout.endsWith("\n")).toBe(true);
    const out = JSON.parse(r.stdout);
    // An unrecognised runtime gets the portable one-line block.
    expect(out).toEqual({ decision: "block", reason: STOP_GUARDRAIL_TEXT });
    // §32 (v0.10.8): event_log_append must not appear in the guardrail
    // body — the tool is retired across every runtime.
    expect(out.reason).not.toContain("event_log_append");
  });

  test("passes through when brain_feedback was called this turn", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
      ccAssistantToolUse("brain_feedback", {
        topic: "x",
        signal: "positive",
        principle: "p",
      }),
    ]);
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: false,
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("passes through when brain_note was called this turn (§32B)", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
      ccAssistantToolUse("brain_note", { text: "added /tmp/x.md" }),
    ]);
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: false,
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("passes through when no artifact was produced", async () => {
    const transcript_path = writeTranscript([
      ccUser("what's in the README?"),
      ccAssistantToolUse("Read", { file_path: "/tmp/README.md" }),
    ]);
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: false,
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("never blocks twice in a row (stop_hook_active === true)", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
    ]);
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: true,
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("stays silent when transcript_path is missing", async () => {
    const r = await runHook({
      hook_event_name: "Stop",
      stop_hook_active: false,
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("stays silent when transcript_path does not exist on disk", async () => {
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path: join(tmp, "missing.jsonl"),
      stop_hook_active: false,
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("passes through when the agent logged via Bash (`o2b brain feedback`)", async () => {
    const transcript_path = writeTranscript([
      ccUser("add a file and record a signal via bash"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
      JSON.stringify({
        type: "assistant",
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "toolu_b",
              name: "Bash",
              input: {
                command: "o2b brain feedback --topic x --signal positive --principle p",
              },
            },
          ],
        },
      }),
    ]);
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: false,
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("blocks even when the deprecated `o2b append-event` bash needle is used (§32)", async () => {
    // §32 (v0.10.8) drops `o2b append-event` from the brain-event
    // detector. The CLI still works for humans / cron, but it no
    // longer suppresses the stop guardrail.
    const transcript_path = writeTranscript([
      ccUser("add a file and write the legacy log line"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
      JSON.stringify({
        type: "assistant",
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "toolu_b",
              name: "Bash",
              input: { command: "o2b append-event 'added /tmp/x.md'" },
            },
          ],
        },
      }),
    ]);
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: false,
    });
    const out = JSON.parse(r.stdout);
    expect(out.decision).toBe("block");
  });

  test("blocks even when the deprecated MCP-prefixed event_log_append is called (§32)", async () => {
    const transcript_path = writeTranscript([
      ccUser("add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
      ccAssistantToolUse("mcp__plugin_open-second-brain_open-second-brain__event_log_append", {
        message: "added /tmp/x.md",
      }),
    ]);
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: false,
    });
    const out = JSON.parse(r.stdout);
    expect(out.decision).toBe("block");
  });

  test("blocks for Codex apply_patch with no logging", async () => {
    const transcript_path = writeTranscript([
      JSON.stringify({
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "patch the file" }],
        },
      }),
      JSON.stringify({
        type: "response_item",
        payload: { type: "custom_tool_call", name: "apply_patch", call_id: "c1", input: "" },
      }),
    ]);
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: false,
    });
    const out = JSON.parse(r.stdout);
    expect(out.decision).toBe("block");
  });

  // Only this producer runs in these tests: the deliver hook must not wait
  // for a quote check that never starts.
  const ONLY_GUARDRAIL = { OPEN_SECOND_BRAIN_QUOTE_CHECK_ENABLED: "0" };

  test("Claude Code: the synchronous hook prints nothing and the async deliver hook prints the deferred line once", async () => {
    const payload = {
      hook_event_name: "Stop",
      session_id: "sess-guardrail-1",
      prompt_id: "prompt-1",
      transcript_path: claudeTranscript(),
      stop_hook_active: false,
      last_assistant_message: "done",
    };
    // A synchronous Stop hook with no output shows nothing in the chat and
    // adds no turn; its line waits in the hand-over.
    const sync = await runHook(payload);
    expect(sync.exit).toBe(0);
    expect(sync.stdout).toBe("");
    // The exact stream Claude Code receives from the async entry: it hands
    // this additionalContext to the model with the next user message.
    const first = await runHook(payload, ONLY_GUARDRAIL, DELIVER);
    expect(first.exit).toBe(0);
    expect(first.stdout).toBe(DEFERRED_STREAM);
    const second = await runHook(payload, ONLY_GUARDRAIL, DELIVER);
    expect(second.stdout).toBe("");
  });

  test("a Claude Code Stop payload outside ~/.claude is handed over too", async () => {
    // A CLAUDE_CONFIG_DIR such as ~/.claude-work misses the path needle;
    // the Stop payload shape (stop_hook_active + last_assistant_message,
    // no Codex turn_id) still names the runtime.
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
    ]);
    const payload = {
      hook_event_name: "Stop",
      session_id: "sess-guardrail-2",
      transcript_path,
      stop_hook_active: false,
      last_assistant_message: "done",
    };
    expect((await runHook(payload)).stdout).toBe("");
    expect((await runHook(payload, ONLY_GUARDRAIL, DELIVER)).stdout).toBe(DEFERRED_STREAM);
  });

  test("stop_advisory_delivery sync: the synchronous hook prints the line itself and nothing is handed over", async () => {
    const payload = {
      hook_event_name: "Stop",
      session_id: "sess-guardrail-3",
      transcript_path: claudeTranscript(),
      stop_hook_active: false,
      last_assistant_message: "done",
    };
    const env = { ...ONLY_GUARDRAIL, OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY: "sync" };
    const sync = await runHook(payload, env);
    // The form for one-shot `claude -p` runs: Claude Code prints it as
    // "Stop hook says: ..." and continues the turn once.
    expect(sync.stdout).toBe(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: "Stop", additionalContext: STOP_GUARDRAIL_TEXT },
      }) + "\n",
    );
    expect((await runHook(payload, env, DELIVER)).stdout).toBe("");
  });

  test("a Claude Code payload with no session id falls back to the synchronous line", async () => {
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path: claudeTranscript(),
      stop_hook_active: false,
    });
    expect(JSON.parse(r.stdout)).toEqual({
      hookSpecificOutput: { hookEventName: "Stop", additionalContext: STOP_GUARDRAIL_TEXT },
    });
  });

  test("stop_guardrail_enabled false in the machine config silences the hook", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
    ]);
    const configPath = join(tmp, "config.yaml");
    writeFileSync(configPath, 'stop_guardrail_enabled: "false"\n');
    const r = await runHook(
      { hook_event_name: "Stop", transcript_path, stop_hook_active: false },
      { OPEN_SECOND_BRAIN_CONFIG: configPath, OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED: "" },
    );
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  // Review note: a config whose path is a directory cannot give the ask
  // check's switch; that costs the ask check alone, not the reminder.
  test("an unreadable config turns off the ask check alone: the guardrail on from the environment still reminds", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
    ]);
    const dirAsConfig = join(tmp, "config-dir");
    mkdirSync(dirAsConfig);
    const r = await runHook(
      { hook_event_name: "Stop", transcript_path, stop_hook_active: false },
      {
        OPEN_SECOND_BRAIN_CONFIG: dirAsConfig,
        OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED: "true",
        OPEN_SECOND_BRAIN_PULSE_ASK_CHECK_ENABLED: "",
      },
    );
    expect(r.exit).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ decision: "block", reason: STOP_GUARDRAIL_TEXT });
  });

  // Review note: with the guardrail's own switch unset, an unreadable
  // config must not silence the reminder either: the switch defaults on.
  test("an unreadable config and no switch in the environment: the reminder still runs", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
    ]);
    const dirAsConfig = join(tmp, "config-dir");
    mkdirSync(dirAsConfig);
    const r = await runHook(
      { hook_event_name: "Stop", transcript_path, stop_hook_active: false },
      {
        OPEN_SECOND_BRAIN_CONFIG: dirAsConfig,
        OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED: "",
        OPEN_SECOND_BRAIN_PULSE_ASK_CHECK_ENABLED: "",
        OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY: "",
      },
    );
    expect(r.exit).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ decision: "block", reason: STOP_GUARDRAIL_TEXT });
  });

  test("Claude Code with an unreadable config: the synchronous hook prints the line, the deliver hook prints nothing", async () => {
    const dirAsConfig = join(tmp, "config-dir");
    mkdirSync(dirAsConfig);
    const payload = {
      hook_event_name: "Stop",
      session_id: "sess-guardrail-unreadable",
      transcript_path: claudeTranscript(),
      stop_hook_active: false,
      last_assistant_message: "done",
    };
    const env = {
      OPEN_SECOND_BRAIN_CONFIG: dirAsConfig,
      OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED: "",
      OPEN_SECOND_BRAIN_PULSE_ASK_CHECK_ENABLED: "",
      OPEN_SECOND_BRAIN_QUOTE_CHECK_ENABLED: "",
      OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED: "",
      OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY: "",
    };
    const sync = await runHook(payload, env);
    expect(sync.exit).toBe(0);
    expect(sync.stdout).toBe(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: "Stop", additionalContext: STOP_GUARDRAIL_TEXT },
      }) + "\n",
    );
    const deliver = await runHook(payload, env, DELIVER);
    expect(deliver.exit).toBe(0);
    expect(deliver.stdout).toBe("");
  });

  test("OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED=0 silences the hook over a config that says on", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
    ]);
    const configPath = join(tmp, "config.yaml");
    writeFileSync(configPath, 'stop_guardrail_enabled: "true"\n');
    const r = await runHook(
      { hook_event_name: "Stop", transcript_path, stop_hook_active: false },
      { OPEN_SECOND_BRAIN_CONFIG: configPath, OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED: "0" },
    );
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("a declared child session is asked nothing; another value of the role changes nothing", async () => {
    const payload = {
      hook_event_name: "Stop",
      transcript_path: claudeTranscript(),
      stop_hook_active: false,
    };
    const child = await runHook(payload, { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" });
    expect(child).toEqual({ stdout: "", exit: 0 });
    const main = await runHook(payload, { OPEN_SECOND_BRAIN_SESSION_ROLE: "main" });
    expect(main.stdout).toContain(STOP_GUARDRAIL_TEXT);
  });

  test("Codex transcript path gets the one-line block reason", async () => {
    // Reuse the per-test `tmp` so afterEach cleans this up too.
    const transcript_path = join(tmp, ".codex", "sessions", "session.jsonl");
    mkdirSync(dirname(transcript_path), { recursive: true });
    writeFileSync(
      transcript_path,
      [
        JSON.stringify({
          type: "response_item",
          payload: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: "patch the file" }],
          },
        }),
        JSON.stringify({
          type: "response_item",
          payload: {
            type: "custom_tool_call",
            name: "apply_patch",
            call_id: "c1",
            input: "",
          },
        }),
      ].join("\n") + "\n",
    );
    const r = await runHook({
      hook_event_name: "Stop",
      transcript_path,
      stop_hook_active: false,
    });
    const out = JSON.parse(r.stdout);
    // Codex documents only decision/reason for Stop; the reason becomes the
    // continuation prompt, so it stays one line.
    expect(out).toEqual({ decision: "block", reason: STOP_GUARDRAIL_TEXT });
  });

  test("Grok Build payload gets the one-line block reason", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
    ]);
    const r = await runHook({
      hookEventName: "Stop",
      workspaceRoot: tmp,
      transcript_path,
      stop_hook_active: false,
    });
    expect(JSON.parse(r.stdout)).toEqual({ decision: "block", reason: STOP_GUARDRAIL_TEXT });
  });
});

/**
 * What counts as a record of the turn beside the three brain events (change
 * lighter-faster-context, design D15): a board write and a decision, by what
 * the tool answered.
 */
describe("a board write and a decision as records of the turn", () => {
  const PULSE = "mcp__open-second-brain__brain_pulse";
  const DECISION = "mcp__open-second-brain__brain_decision";

  interface Call {
    readonly name: string;
    readonly input: Record<string, unknown>;
    readonly answer: unknown;
    readonly isError?: boolean;
    /** The records of a subagent the host kept in the same transcript. */
    readonly subagent?: boolean;
  }

  /** Whether the hook asks for a record after a turn that changed a file and made `call`. */
  async function asks(call: Call, name: string): Promise<boolean> {
    const mark = call.subagent === true ? { isSidechain: true } : {};
    const transcript_path = join(tmp, `turn-${name}.jsonl`);
    const text = typeof call.answer === "string" ? call.answer : JSON.stringify(call.answer);
    const lines = [
      JSON.parse(ccUser("change the file")),
      JSON.parse(ccAssistantToolUse("Write", { file_path: "/tmp/x.md" })),
      ...(call.subagent === true ? [{ ...JSON.parse(ccUser("look at it")), ...mark }] : []),
      { ...JSON.parse(ccAssistantToolUse(call.name, call.input)), ...mark },
      {
        type: "user",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: `toolu_${call.name}`,
              content: [{ type: "text", text }],
              ...(call.isError === true ? { is_error: true } : {}),
            },
          ],
        },
        ...mark,
      },
    ];
    writeFileSync(transcript_path, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    const run = await runHook({ hook_event_name: "Stop", transcript_path });
    expect(run.exit).toBe(0);
    return run.stdout !== "";
  }

  /** The names of the calls after which the hook still asks. */
  async function stillAsked(calls: Readonly<Record<string, Call>>): Promise<string[]> {
    const names = Object.keys(calls);
    const asked = await Promise.all(names.map((name, i) => asks(calls[name]!, String(i))));
    return names.filter((_, i) => asked[i]);
  }

  const wrote = (...outcomes: string[]) => ({
    status: "ok",
    lines: null,
    results: outcomes.map((outcome, index) => ({ index, action: "raise", token: "al1", outcome })),
  });
  const pulse = (answer: unknown, more: Partial<Call> = {}): Call => ({
    name: PULSE,
    input: { op: "write", changes: [] },
    answer,
    ...more,
  });
  const decision = (action: string, more: Partial<Call> = {}): Call => ({
    name: DECISION,
    input: { action },
    answer: { action, id: "decision-port" },
    ...more,
  });
  /** The same call through the shell bridge, which prints the envelope. */
  const bridged = (command: string, answer: unknown, more: Partial<Call> = {}): Call => ({
    name: "Bash",
    input: { command },
    answer: JSON.stringify(
      {
        content: [{ type: "text", text: JSON.stringify(answer) }],
        structuredContent: answer,
        isError: false,
      },
      null,
      2,
    ),
    ...more,
  });
  const SHELL_PULSE = "o2b tool-call brain_pulse --tool-arg op=write --tool-arg 'changes=[]'";
  const shellDecision = (action: string) =>
    `cd /tmp && o2b tool-call --tool-arg action=${action} brain_decision`;

  const RECORDING = ["record", "outcome", "rate", "open", "resolve", "discard"];
  const READING = [
    "show",
    "list",
    "similar",
    "compare",
    "history",
    "recall",
    "list_open",
    "show_open",
  ];

  test("each that recorded something counts, as a tool and through the shell bridge", async () => {
    expect(
      await stillAsked({
        "a raise": pulse(wrote("recorded")),
        "an edit": pulse(wrote("updated")),
        "one new beside one that stood": pulse(wrote("already_recorded", "recorded")),
        "a raise from the shell": bridged(SHELL_PULSE, wrote("recorded")),
        ...Object.fromEntries(RECORDING.map((action) => [action, decision(action)])),
        ...Object.fromEntries(
          RECORDING.map((action) => [
            `${action} from the shell`,
            bridged(shellDecision(action), { action, id: "decision-port" }),
          ]),
        ),
      }),
    ).toEqual([]);
  });

  test("a read, a refusal, a write that changed nothing and a subagent's call do not", async () => {
    const refusal = { status: "refused", reason: "invalid", refusals: [{ index: 0 }] };
    const calls: Record<string, Call> = {
      "a read of the board": pulse({ status: "ok", board: "" }, { input: { op: "read" } }),
      "a refused write": pulse(refusal),
      "a write that failed": pulse("MCP error -32603: the board is busy", { isError: true }),
      "a write with no answer yet": pulse(""),
      "a write that changed nothing": pulse(wrote("already_recorded", "already_recorded")),
      "work lines alone": pulse({ status: "ok", lines: "recorded", results: [] }),
      "a subagent's write": pulse(wrote("recorded"), { subagent: true }),
      "a subagent's decision": decision("record", { subagent: true }),
      "a refused decision": decision("record", {
        answer: "MCP error -32602: brain_decision: missing required argument: chosen",
        isError: true,
      }),
      "a refused decision a host does not mark": decision("record", {
        answer: "MCP error -32602: brain_decision: missing required argument: chosen",
      }),
      "a refused write from the shell": bridged(SHELL_PULSE, refusal),
      "a refused decision from the shell": bridged(
        shellDecision("record"),
        { action: "record", id: "decision-port" },
        { answer: '{ "error": { "code": -32602 } }', isError: true },
      ),
      "an answer printed by another command": bridged("cat answer.json", wrote("recorded")),
      "a decision printed by another command": bridged("cat answer.json", { action: "record" }),
      ...Object.fromEntries(
        READING.map((action) => [action, decision(action, { answer: { action } })]),
      ),
      ...Object.fromEntries(
        READING.map((action) => [
          `${action} from the shell`,
          bridged(shellDecision(action), { action }),
        ]),
      ),
    };
    expect(await stillAsked(calls)).toEqual(Object.keys(calls));
  });

  test("a subagent's prompt starts no turn: the record made before it counts", async () => {
    const beside = (line: string) => JSON.stringify({ ...JSON.parse(line), isSidechain: true });
    const own = [
      ccUser("change the file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
      ccAssistantToolUse("mcp__open-second-brain__brain_note", { text: "changed" }),
    ];
    const subagents = [
      beside(ccUser("look at it")),
      beside(ccAssistantToolUse("Write", { file_path: "/tmp/y.md" })),
    ];
    const transcript_path = writeTranscript([...own, ...subagents]);
    const run = await runHook({ hook_event_name: "Stop", transcript_path });
    expect(run).toMatchObject({ exit: 0, stdout: "" });
  });
});

describe("STOP_GUARDRAIL_TEXT and STOP_GUARDRAIL_DEFERRED_TEXT", () => {
  test("each is one short line that names the three brain-event tools", () => {
    for (const text of [STOP_GUARDRAIL_TEXT, STOP_GUARDRAIL_DEFERRED_TEXT]) {
      expect(text).not.toContain("\n");
      expect(text.length).toBeLessThanOrEqual(200);
      expect(text).toStartWith("Open Second Brain:");
      expect(text).not.toContain("!");
      for (const tool of ["brain_feedback", "brain_apply_evidence", "brain_note", "brain-memory"]) {
        expect(text).toContain(tool);
      }
    }
  });

  test("the deferred line names the previous turn, the continuation line this turn", () => {
    expect(STOP_GUARDRAIL_DEFERRED_TEXT).toContain("the previous turn");
    expect(STOP_GUARDRAIL_TEXT).toContain("this turn");
  });
});

/*
 * The end-of-turn ask check inside this hook (change
 * stale-session-after-update, design D7.2; spec `pulse-owner-asks` "The
 * check runs only where an owner can be asked", "An uncovered question
 * continues the turn once without an error", "One continuation carries
 * both texts", "The end-of-turn check states its limits and can be switched
 * off"). Each test runs on a store of its own whose board holds the open
 * item `al1` of the repository `alpha`, the payload's working folder; the
 * snapshot is the one the write left in this machine's device-local state,
 * which the hook process shares through the environment it inherits.
 */
/** The Claude Code continuation of the ask check carrying `text`. */
const claudeAsk = (text: string): string =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: "Stop", additionalContext: text } }) + "\n";

describe("the end-of-turn ask check", () => {
  let store: TestStore;
  let alpha: string;
  beforeEach(() => {
    store = makeTestStore("o2b-hook-stop-ask-");
    alpha = join(tmp, "work", "alpha");
    mkdirSync(join(alpha, ".git"), { recursive: true });
    const written = pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          project: repoProject("alpha"),
          agent: "agent-one",
          session: null,
          authority: "agent",
        },
        configPath: defaultConfigPath(),
      },
      withSpokenText({
        changes: [
          {
            action: "raise",
            kind: "question",
            summary: "Which schema should I keep?",
            waiting: "blocked",
            change_text: "A question for the owner was raised.",
          },
        ],
      }),
    );
    expect(written).toMatchObject({ status: "ok", results: [{ token: "al1" }] });
  });
  afterEach(() => store.cleanup());

  /** A person's main session: no automated run, no child role, the guardrail's partners off. */
  const PERSON = {
    CI: "",
    OPEN_SECOND_BRAIN_SESSION_ROLE: "",
    OPEN_SECOND_BRAIN_QUOTE_CHECK_ENABLED: "0",
    OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED: "0",
  };
  const QUESTION = "Which schema should I keep?";
  const ASK = pulseAskText([QUESTION], "question_mark");
  const MESSAGE = `The parser is done.\n${QUESTION}`;

  /** A Claude Code Stop payload of the alpha folder ending with `message`. */
  const claudeStop = (message: string = MESSAGE, extra: Record<string, unknown> = {}) => ({
    hook_event_name: "Stop",
    session_id: "sess-ask-1",
    prompt_id: "prompt-ask-1",
    cwd: alpha,
    stop_hook_active: false,
    last_assistant_message: message,
    ...extra,
  });

  /** The same Stop as Codex sends it (`turn_id`). */
  const codexStop = (message: string = MESSAGE, extra: Record<string, unknown> = {}) => ({
    hook_event_name: "Stop",
    session_id: "sess-ask-codex",
    turn_id: "turn-1",
    cwd: alpha,
    stop_hook_active: false,
    last_assistant_message: message,
    ...extra,
  });

  test("Claude Code: an uncovered question prints additionalContext and no decision, once", async () => {
    const sync = await runHook(claudeStop(), PERSON);
    expect(sync.exit).toBe(0);
    expect(sync.stdout).toBe(claudeAsk(ASK));
    expect(JSON.parse(sync.stdout)).not.toHaveProperty("decision");
    // The guardrail had nothing to say: its hand-over is empty.
    expect((await runHook(claudeStop(), PERSON, DELIVER)).stdout).toBe("");
    // The next Stop of the turn, continued once already, ends it.
    const again = await runHook(claudeStop(MESSAGE, { stop_hook_active: true }), PERSON);
    expect(again).toEqual({ stdout: "", exit: 0 });
  });

  test("Codex: an uncovered question continues the turn with decision block and the text as reason", async () => {
    const run = await runHook(codexStop(), PERSON);
    expect(run.exit).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({ decision: "block", reason: ASK });
    const again = await runHook(codexStop(MESSAGE, { stop_hook_active: true }), PERSON);
    expect(again).toEqual({ stdout: "", exit: 0 });
  });

  test("a question that names the open item's token, and a message that asks nothing, print nothing", async () => {
    for (const message of [
      "Which schema should I keep (=al1)?",
      "The parser is done.",
      "Should I proceed.",
      "```\nContinue?\n```",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook process at a time
      expect(await runHook(claudeStop(message), PERSON)).toEqual({ stdout: "", exit: 0 });
      // oxlint-disable-next-line no-await-in-loop -- one hook process at a time
      expect(await runHook(codexStop(message), PERSON)).toEqual({ stdout: "", exit: 0 });
    }
  });

  // Change pulse-notices: a notice is news and asks the owner nothing, so
  // its token covers no question.
  test("a question that names only a notice continues the turn once, with a text that says a notice asks nothing", async () => {
    expect(ASK).toContain("names no pulse item that asks the owner (a notice asks nothing)");
    const noticed = pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          project: repoProject("alpha"),
          agent: "agent-one",
          session: null,
          authority: "agent",
        },
        configPath: defaultConfigPath(),
      },
      withSpokenText({
        changes: [
          {
            action: "raise",
            kind: "notice",
            summary: "The release is out.",
            change_text: "A release was published.",
          },
        ],
      }),
    );
    expect(noticed).toMatchObject({ status: "ok", results: [{ token: "al2" }] });
    const line = "The release is out. Shall I announce it? =al2";
    const text = pulseAskText([line], "question_mark");
    expect(await runHook(claudeStop(line), PERSON)).toEqual({ stdout: claudeAsk(text), exit: 0 });
    expect(JSON.parse((await runHook(codexStop(line), PERSON)).stdout)).toEqual({
      decision: "block",
      reason: text,
    });
    const again = await runHook(claudeStop(line, { stop_hook_active: true }), PERSON);
    expect(again).toEqual({ stdout: "", exit: 0 });
    // The open question's token beside the notice's covers the line.
    const both = await runHook(claudeStop("Shall I announce it (=al2, =al1)?"), PERSON);
    expect(both).toEqual({ stdout: "", exit: 0 });
  });

  test("where no owner can be asked, or the board is not there, the check prints nothing", async () => {
    const config = join(tmp, "config-ask-off.yaml");
    writeFileSync(config, 'pulse_ask_check_enabled: "false"\n');
    const freshRoot = join(tmp, "fresh-store");
    initStore({ root: freshRoot, partitions: ["shared", "private"] });
    const cases: Array<[string, Record<string, unknown>, Record<string, string>]> = [
      ["a subagent", claudeStop(MESSAGE, { agent_id: "agent-x" }), PERSON],
      ["a child session", claudeStop(), { ...PERSON, OPEN_SECOND_BRAIN_SESSION_ROLE: "child" }],
      ["an automated run", claudeStop(), { ...PERSON, CI: "true" }],
      ["no store", claudeStop(), { ...PERSON, [STORE_ROOT_ENV]: join(tmp, "no-store") }],
      ["no snapshot", claudeStop(), { ...PERSON, [STORE_ROOT_ENV]: freshRoot }],
      ["no working folder", claudeStop(MESSAGE, { cwd: undefined }), PERSON],
      ["no final message", claudeStop(MESSAGE, { last_assistant_message: undefined }), PERSON],
      ["the setting off", claudeStop(), { ...PERSON, OPEN_SECOND_BRAIN_CONFIG: config }],
      [
        "the variable off",
        claudeStop(),
        { ...PERSON, OPEN_SECOND_BRAIN_PULSE_ASK_CHECK_ENABLED: "0" },
      ],
    ];
    for (const [label, payload, env] of cases) {
      // oxlint-disable-next-line no-await-in-loop -- one hook process at a time
      expect({ label, run: await runHook(payload, env) }).toEqual({
        label,
        run: { stdout: "", exit: 0 },
      });
    }
  });

  // The pulse ask rule: a closing line that waits for the owner's word has
  // no question mark; where a decision model is enabled the hook asks it.
  test("with a decision model enabled, a turn that waits for the owner's word continues once from the model's verdict, and the audit names the source", async () => {
    const server = await startFakeSystemOne();
    try {
      server.setReply((req) => ({ json: answerAll(req, () => 0.9) }));
      const config = join(tmp, "config-ask-model.yaml");
      writeFileSync(
        config,
        `decision_model_enabled: "true"\ndecision_model_provider: "laya"\ndecision_model_base_url: ${server.url}\n`,
      );
      const env = { ...PERSON, OPEN_SECOND_BRAIN_CONFIG: config };
      const WAITING = "The patch is ready. Waiting for your word.";
      const text = pulseAskText(["The patch is ready. Waiting for your word."], "model");
      const run = await runHook(claudeStop(WAITING), env);
      expect(run).toEqual({ stdout: claudeAsk(text), exit: 0 });
      // The model saw the closing prose alone, under the use's one question.
      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]!.body["questions"]).toHaveProperty("waits");
      expect(server.requests[0]!.body["state"]).toEqual({
        prompt: "",
        answer: "The patch is ready. Waiting for your word.",
      });
      expect(server.requests[0]!.bodyText).toContain("Waiting for your word.");
      // The audit line names where the verdict came from.
      const dir = deviceHookAuditDir();
      expect(dir).not.toBeNull();
      const lines = readdirSync(dir!)
        .flatMap((name) => readFileSync(join(dir!, name), "utf8").split("\n"))
        .filter((line) => line.includes('"pulse_ask_check"'));
      expect(lines.length).toBeGreaterThanOrEqual(1);
      expect(JSON.parse(lines.at(-1)!)).toMatchObject({
        action: "pulse_ask_check",
        details: { source: "model", verdict_source: "decision model" },
      });
      // Under the threshold the same turn ends: the model said complete.
      server.setReply((req) => ({ json: answerAll(req, () => 0.2) }));
      expect(await runHook(claudeStop(WAITING), env)).toEqual({ stdout: "", exit: 0 });
      // The question-mark rule is audited with its own source.
      expect(await runHook(claudeStop(MESSAGE), env)).toEqual({ stdout: claudeAsk(ASK), exit: 0 });
      const audited = readdirSync(dir!)
        .flatMap((name) => readFileSync(join(dir!, name), "utf8").split("\n"))
        .filter((line) => line.includes('"pulse_ask_check"'));
      expect(JSON.parse(audited.at(-1)!)).toMatchObject({
        details: { source: "question_mark", verdict_source: "question mark" },
      });
    } finally {
      await server.close();
    }
  });

  // A model that never answers holds the hook no longer than its budget:
  // the turn ends as if no model were there, and the process exits.
  test("a decision model that never answers holds the hook only for its budget, and the hook process ends", async () => {
    const server = await startFakeSystemOne();
    try {
      server.setReply(() => ({ hang: true }));
      const config = join(tmp, "config-ask-hang.yaml");
      writeFileSync(
        config,
        `decision_model_enabled: "true"\ndecision_model_provider: "laya"\ndecision_model_base_url: ${server.url}\n`,
      );
      const env = { ...PERSON, OPEN_SECOND_BRAIN_CONFIG: config };
      const started = performance.now();
      const run = await runHook(
        claudeStop("The patch is ready. Waiting for your word."),
        env,
        HOOK,
        30_000,
      );
      const took = performance.now() - started;
      expect(server.requests).toHaveLength(1);
      expect(run).toEqual({ stdout: "", exit: 0 });
      // The budget is under two seconds; the process start adds a little.
      expect(took).toBeLessThan(8_000);
    } finally {
      await server.close();
    }
  }, 40_000);

  test("a turn whose ask the board took is left alone; a refused attempt is not", async () => {
    // The raise the board took, and the snapshot it refreshed.
    const raise = pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          project: repoProject("alpha"),
          agent: "agent-one",
          session: null,
          authority: "agent",
        },
        configPath: defaultConfigPath(),
      },
      withSpokenText({
        changes: [
          {
            action: "raise",
            kind: "question",
            summary: "Which schema?",
            waiting: "blocked",
            change_text: "A question for the owner was raised.",
          },
        ],
      }),
    );
    expect(raise).toMatchObject({ status: "ok", results: [{ token: "al2" }] });
    // The answer as the board gives it: every accepted change of an item
    // carries the item's kind and state after it.
    const taken = transcriptWith("taken", {
      status: "ok",
      results: [
        {
          index: 0,
          action: "raise",
          token: "al2",
          outcome: "recorded",
          kind: "question",
          state: "open",
        },
      ],
    });
    const refused = transcriptWith("refused", {
      status: "refused",
      reason: "invalid",
      refusals: [{ index: 0, action: "raise", field: "change_text" }],
    });
    expect(await runHook(claudeStop(QUESTION, { transcript_path: taken }), PERSON)).toEqual({
      stdout: "",
      exit: 0,
    });
    expect(await runHook(claudeStop(QUESTION, { transcript_path: refused }), PERSON)).toEqual({
      stdout: claudeAsk(ASK),
      exit: 0,
    });
  });

  // Review finding 1: the snapshot is read only when it is a regular file
  // under a size cap. A FIFO at its place blocks any read until a writer
  // comes, and none comes, so the hook ending in time with exit 0 proves
  // the check never opened it.
  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null)(
    "a FIFO at the snapshot's place is not read: the hook ends in time and prints nothing",
    async () => {
      const opened = openPulseStore(undefined, PULSE_HOST_FACTS);
      if (opened.store === null) throw new Error("the test store did not open");
      const snapshot = pulseSnapshotPath(opened.store);
      rmSync(snapshot, { force: true });
      expect(spawnSync("mkfifo", [snapshot]).status).toBe(0);
      const run = await runHook(claudeStop(), PERSON, HOOK, FIFO_KILL_AFTER_MS);
      expect(run).toEqual({ stdout: "", exit: 0 });
    },
    FIFO_KILL_AFTER_MS + 5_000,
  );

  test("a snapshot over the size cap is not read: the hook prints nothing", async () => {
    const opened = openPulseStore(undefined, PULSE_HOST_FACTS);
    if (opened.store === null) throw new Error("the test store did not open");
    const snapshot = pulseSnapshotPath(opened.store);
    const board = readFileSync(snapshot, "utf8");
    // The same board with white space after it, past the cap: still valid JSON.
    writeFileSync(snapshot, board + " ".repeat(PULSE_SNAPSHOT_MAX_BYTES));
    expect(await runHook(claudeStop(), PERSON)).toEqual({ stdout: "", exit: 0 });
    writeFileSync(snapshot, board);
    expect((await runHook(claudeStop(), PERSON)).stdout).toBe(claudeAsk(ASK));
  });

  test("Claude Code: with the guardrail firing too, one continuation holds both texts and the hand-over none", async () => {
    const payload = claudeStop(MESSAGE, { transcript_path: claudeTranscript() });
    const sync = await runHook(payload, PERSON);
    expect(sync.exit).toBe(0);
    expect(sync.stdout).toBe(claudeAsk(`${ASK}\n\n${STOP_GUARDRAIL_TEXT}`));
    // The deliver hook finds the guardrail's hand-over with no text.
    expect((await runHook(payload, PERSON, DELIVER)).stdout).toBe("");
  });

  test("Codex: with the guardrail firing too, one block carries both texts", async () => {
    const transcript_path = writeTranscript([
      ccUser("please add a file"),
      ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
    ]);
    const run = await runHook(codexStop(MESSAGE, { transcript_path }), PERSON);
    expect(JSON.parse(run.stdout)).toEqual({
      decision: "block",
      reason: `${ASK}\n\n${STOP_GUARDRAIL_TEXT}`,
    });
  });

  test("a recorded decision silences the guardrail alone: the open question still continues the turn", async () => {
    const transcript_path = join(tmp, "transcript-decision.jsonl");
    writeFileSync(
      transcript_path,
      [
        ccUser("Pick a schema."),
        ccAssistantToolUse("Write", { file_path: "/tmp/x.md" }),
        ccAssistantToolUse("brain_decision", { action: "record" }),
        JSON.stringify({
          type: "user",
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: "toolu_brain_decision",
                content: JSON.stringify({ action: "record", id: "decision-schema" }),
              },
            ],
          },
        }),
      ].join("\n") + "\n",
    );
    const run = await runHook(claudeStop(MESSAGE, { transcript_path }), PERSON);
    expect(run).toEqual({ stdout: claudeAsk(ASK), exit: 0 });
  });

  test("with only the guardrail firing on the same board, it behaves as before", async () => {
    const payload = claudeStop("The parser is done.", { transcript_path: claudeTranscript() });
    expect((await runHook(payload, PERSON)).stdout).toBe("");
    expect((await runHook(payload, PERSON, DELIVER)).stdout).toBe(DEFERRED_STREAM);
  });

  // Review note (major): a configured vault that cannot be examined is no
  // vaultless machine. Its opt-out cannot be read, so nothing goes to a
  // model; the question-mark rule still runs.
  test("a configured vault that cannot be examined sends nothing to a model, and the question-mark rule still runs", async () => {
    const server = await startFakeSystemOne();
    try {
      server.setReply((req) => ({ json: answerAll(req, () => 0.9) }));
      const config = join(tmp, "config-ask-gone-vault.yaml");
      writeFileSync(
        config,
        `vault: ${join(tmp, "vault-not-there")}\ndecision_model_enabled: "true"\n` +
          `decision_model_provider: "laya"\ndecision_model_base_url: ${server.url}\n`,
      );
      const env = { ...PERSON, OPEN_SECOND_BRAIN_CONFIG: config };
      const WAITING = "The patch is ready. Waiting for your word.";
      expect(await runHook(claudeStop(WAITING), env)).toEqual({ stdout: "", exit: 0 });
      expect(server.requests).toHaveLength(0);
      expect(await runHook(claudeStop(MESSAGE), env)).toEqual({ stdout: claudeAsk(ASK), exit: 0 });
      expect(server.requests).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  // Review note: an ask the owner closed from another session before the
  // Stop no longer covers the turn, though the transcript still holds it.
  test("an ask the turn raised and the owner withdrew since covers nothing; one still open does", async () => {
    const raised = pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          project: repoProject("alpha"),
          agent: "agent-one",
          session: null,
          authority: "agent",
        },
        configPath: defaultConfigPath(),
      },
      withSpokenText({
        changes: [
          {
            action: "raise",
            kind: "question",
            summary: "Keep the old schema?",
            waiting: "blocked",
            change_text: "A question for the owner was raised.",
          },
        ],
      }),
    );
    expect(raised).toMatchObject({ status: "ok", results: [{ token: "al2" }] });
    const taken = transcriptWith("taken-live", {
      status: "ok",
      results: [
        {
          index: 0,
          action: "raise",
          token: "al2",
          outcome: "recorded",
          kind: "question",
          state: "open",
        },
      ],
    });
    // Still open on the board: the turn is covered.
    expect(await runHook(claudeStop(QUESTION, { transcript_path: taken }), PERSON)).toEqual({
      stdout: "",
      exit: 0,
    });
    // The owner withdraws it from elsewhere (the page or a terminal).
    const withdrawn = pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: { project: null, session: null, authority: "human" },
        configPath: defaultConfigPath(),
      },
      withSpokenText({
        changes: [
          { action: "withdraw", number: "al2", change_text: "The question was withdrawn." },
        ],
      }),
    );
    expect(withdrawn).toMatchObject({ status: "ok" });
    expect(await runHook(claudeStop(QUESTION, { transcript_path: taken }), PERSON)).toEqual({
      stdout: claudeAsk(ASK),
      exit: 0,
    });
  });

  // Review note: with the guardrail off and the ask check on, the transcript
  // is read for the ask check alone; a FIFO at its path is not opened.
  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null)(
    "a FIFO at the transcript's path is not read: the hook ends in time",
    async () => {
      const fifo = join(tmp, "transcript.fifo");
      expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
      const off = { ...PERSON, OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED: "0" };
      const run = await runHook(
        claudeStop("The parser is done.", { transcript_path: fifo }),
        off,
        HOOK,
        FIFO_KILL_AFTER_MS,
      );
      expect(run).toEqual({ stdout: "", exit: 0 });
    },
    FIFO_KILL_AFTER_MS + 5_000,
  );

  test("with the guardrail switched off, the ask check still runs and nothing is handed over", async () => {
    const off = { ...PERSON, OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED: "0" };
    const payload = claudeStop(MESSAGE, { transcript_path: claudeTranscript() });
    const run = await runHook(payload, off);
    expect(run).toEqual({ stdout: claudeAsk(ASK), exit: 0 });
    expect((await runHook(payload, off, DELIVER)).stdout).toBe("");
  });
});
