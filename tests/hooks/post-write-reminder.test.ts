import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HOST_CONTEXT_CEILING_CHARS, utf8Bytes } from "../../hooks/lib/host-context-ceiling.ts";
import { postWriteNudge, SHORT_CONTEXT_CHARS } from "../../hooks/lib/messages.ts";
import { PULSE_NOTICE_RULE } from "../../src/core/pulse/notice-rule.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "hooks",
  "post-write-reminder.ts",
);

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-hook-post-"));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

interface RunResult {
  readonly stdout: string;
  readonly exit: number;
}

async function runHook(payload: unknown, env: Record<string, string> = {}): Promise<RunResult> {
  const proc = Bun.spawn(["bun", "run", HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    // Bun hands a child without `env` the environment this process STARTED
    // with, not the live `process.env`: pass it so the child sees the
    // throwaway config tests/setup.ts installs, not the operator's real one.
    env: { ...process.env, ...env },
  });
  proc.stdin.write(JSON.stringify(payload));
  await proc.stdin.end();
  const stdout = await new Response(proc.stdout).text();
  const exit = await proc.exited;
  return { stdout, exit };
}

describe("a short context needs no cut", () => {
  test("the widest text of the short length fits the ceiling in bytes and in characters", () => {
    // A noncharacter of three UTF-8 bytes, the most one UTF-16 unit takes.
    const widest = String.fromCharCode(0xffff).repeat(SHORT_CONTEXT_CHARS);
    expect(utf8Bytes(widest)).toBe(3 * SHORT_CONTEXT_CHARS);
    expect(utf8Bytes(widest)).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
  });

  test("a reminder past the short length is still cut to the ceiling", async () => {
    const r = await runHook({
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { file_path: `/tmp/${"d".repeat(HOST_CONTEXT_CEILING_CHARS)}.md` },
    });
    expect(r.exit).toBe(0);
    const { hookSpecificOutput } = JSON.parse(r.stdout) as {
      hookSpecificOutput: { additionalContext: string };
    };
    const { length } = hookSpecificOutput.additionalContext;
    expect(length).toBeGreaterThan(SHORT_CONTEXT_CHARS);
    expect(length).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
  });
});

describe("post-write-reminder hook", () => {
  test("emits additionalContext for Claude Code Write", async () => {
    const r = await runHook({
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { file_path: "/tmp/foo.md", content: "hello" },
    });
    expect(r.exit).toBe(0);
    // Line-oriented runtimes (stream-json on Claude Code) parse hook
    // stdout line-by-line, so the terminator is part of the contract.
    expect(r.stdout.endsWith("\n")).toBe(true);
    const out = JSON.parse(r.stdout);
    expect(out.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(out.hookSpecificOutput.additionalContext).toContain("`Write`");
    expect(out.hookSpecificOutput.additionalContext).toContain("/tmp/foo.md");
    expect(out.hookSpecificOutput.additionalContext).toContain("brain_feedback");
    expect(out.hookSpecificOutput.additionalContext).toContain("brain_apply_evidence");
    expect(out.hookSpecificOutput.additionalContext).not.toContain("event_log_append");
  });

  test("a child session is not reminded, and leaves no mark; any other value of the role is", async () => {
    const payload = {
      hook_event_name: "PostToolUse",
      session_id: "child-edit",
      transcript_path: "/tmp/.claude/projects/x/session.jsonl",
      tool_name: "Write",
      tool_input: { file_path: "/tmp/foo.md" },
    };
    const as = (role: string) => ({
      OPEN_SECOND_BRAIN_SESSION_ROLE: role,
      O2B_REMINDER_STATE_DIR: join(tmp, "markers"),
    });
    expect(await runHook(payload, as("child"))).toEqual({ stdout: "", exit: 0 });
    expect(existsSync(join(tmp, "markers"))).toBe(false);
    expect((await runHook(payload, as("main"))).stdout).toContain("brain_apply_evidence");
  });

  test("a subagent's edit is not reminded and leaves no mark; the main session's first edit after it gets the whole reminder", async () => {
    const env = { O2B_REMINDER_STATE_DIR: join(tmp, "markers") };
    const payload = {
      hook_event_name: "PostToolUse",
      session_id: "delegating",
      transcript_path: "/tmp/.claude/projects/x/session.jsonl",
      tool_name: "Write",
      tool_input: { file_path: "/tmp/foo.md" },
    };
    const said = async (extra: object) => (await runHook({ ...payload, ...extra }, env)).stdout;
    expect(await said({ agent_id: "a1b2c3", agent_type: "general-purpose" })).toBe("");
    expect(existsSync(join(tmp, "markers"))).toBe(false);
    // A main session started with an agent of its own names a type and no id.
    expect(await said({ agent_type: "reviewer" })).toContain("`Write`");
    // The reminder of the main session is steady now, and a subagent still gets none.
    expect(await said({})).toContain(JSON.stringify(postWriteNudge()).slice(1, -1));
    expect(await said({ agent_id: "a1b2c3" })).toBe("");
  });

  test("emits additionalContext for Codex apply_patch with patch body", async () => {
    const patch =
      "*** Begin Patch\n*** Update File: /srv/projects/x/src/index.ts\n@@\n-foo\n+bar\n*** End Patch\n";
    const r = await runHook({
      hook_event_name: "PostToolUse",
      tool_name: "apply_patch",
      tool_input: { input: patch },
    });
    expect(r.exit).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.hookSpecificOutput.additionalContext).toContain("apply_patch");
    expect(out.hookSpecificOutput.additionalContext).toContain("/srv/projects/x/src/index.ts");
  });

  test("stays silent when Claude's tool_response reports an error", async () => {
    const r = await runHook({
      hook_event_name: "PostToolUse",
      tool_name: "Edit",
      tool_input: { file_path: "/tmp/foo.md", old_string: "x", new_string: "y" },
      tool_response: { is_error: true, error: "old_string not found" },
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("stays silent when tool_response.success === false", async () => {
    const r = await runHook({
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { file_path: "/tmp/foo.md", content: "hi" },
      tool_response: { success: false },
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("stays silent for non-artifact tools", async () => {
    const r = await runHook({
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("stays silent on empty payload", async () => {
    const proc = Bun.spawn(["bun", "run", HOOK], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      // Bun hands a child without `env` the environment this process STARTED
      // with, not the live `process.env`: pass it so the child sees the
      // throwaway config tests/setup.ts installs, not the operator's real one.
      env: { ...process.env },
    });
    await proc.stdin.end();
    const stdout = await new Response(proc.stdout).text();
    const exit = await proc.exited;
    expect(exit).toBe(0);
    expect(stdout).toBe("");
  });

  test("Claude Code transcript path triggers the claudecode cadence line", async () => {
    const r = await runHook({
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { file_path: "/tmp/foo.md", content: "hi" },
      transcript_path: "/Users/x/.claude/projects/-srv/foo.jsonl",
    });
    expect(r.exit).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.hookSpecificOutput.additionalContext).toContain("Claude Code session");
  });

  test("Codex apply_patch shape triggers the codex cadence line", async () => {
    const patch = "*** Begin Patch\n*** Update File: /tmp/x\n*** End Patch\n";
    const r = await runHook({
      hook_event_name: "PostToolUse",
      tool_name: "apply_patch",
      tool_input: { input: patch },
    });
    expect(r.exit).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.hookSpecificOutput.additionalContext).toContain("codex exec");
  });

  test("unknown runtime renders without either cadence line (v0.10.4 baseline)", async () => {
    const r = await runHook({
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { file_path: "/tmp/foo.md", content: "hi" },
      // No transcript_path, no Claude triple, no apply_patch shape.
    });
    expect(r.exit).toBe(0);
    const out = JSON.parse(r.stdout);
    const text = out.hookSpecificOutput.additionalContext as string;
    expect(text).not.toContain("Claude Code session");
    expect(text).not.toContain("codex exec");
    // Spot-check the original body is intact.
    expect(text).toContain("brain_feedback");
    expect(text).toContain("brain_apply_evidence");
  });
});

// ── Session cadence (token-diet, t_9cc4f400) ────────────────────────────────

async function runHookEnv(payload: unknown, env: Record<string, string>): Promise<RunResult> {
  const proc = Bun.spawn(["bun", "run", HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...env },
  });
  proc.stdin.write(JSON.stringify(payload));
  await proc.stdin.end();
  const stdout = await new Response(proc.stdout).text();
  const exit = await proc.exited;
  return { stdout, exit };
}

const claudePayload = (file: string) => ({
  hook_event_name: "PostToolUse",
  tool_name: "Write",
  tool_input: { file_path: file, content: "hi" },
  transcript_path: "/Users/x/.claude/projects/-srv/foo.jsonl",
  session_id: "sess-cadence-1",
});

describe("post-write-reminder session cadence", () => {
  test("first Claude Code write gets the full reminder, later writes a short nudge", async () => {
    const stateDir = join(tmp, "markers");
    const env = { O2B_REMINDER_STATE_DIR: stateDir };

    const first = await runHookEnv(claudePayload("/tmp/a.md"), env);
    const firstText = JSON.parse(first.stdout).hookSpecificOutput.additionalContext as string;
    expect(firstText).toContain("Trivial edits");

    const second = await runHookEnv(claudePayload("/tmp/b.md"), env);
    const secondText = JSON.parse(second.stdout).hookSpecificOutput.additionalContext as string;
    expect(secondText).not.toContain("Trivial edits");
    expect(secondText.length).toBeLessThanOrEqual(200);
    expect(secondText).toContain("brain_");
  });

  test("a different session id gets the full reminder again", async () => {
    const stateDir = join(tmp, "markers");
    const env = { O2B_REMINDER_STATE_DIR: stateDir };
    await runHookEnv(claudePayload("/tmp/a.md"), env);

    const other = await runHookEnv({ ...claudePayload("/tmp/b.md"), session_id: "sess-2" }, env);
    const text = JSON.parse(other.stdout).hookSpecificOutput.additionalContext as string;
    expect(text).toContain("Trivial edits");
  });

  test("missing session id falls back to the full reminder every time", async () => {
    const stateDir = join(tmp, "markers");
    const env = { O2B_REMINDER_STATE_DIR: stateDir };
    const payload = {
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { file_path: "/tmp/a.md", content: "hi" },
      transcript_path: "/Users/x/.claude/projects/-srv/foo.jsonl",
    };
    await runHookEnv(payload, env);
    const again = await runHookEnv(payload, env);
    const text = JSON.parse(again.stdout).hookSpecificOutput.additionalContext as string;
    expect(text).toContain("Trivial edits");
  });

  test("Codex one-shot runs keep the full reminder on every write", async () => {
    const stateDir = join(tmp, "markers");
    const env = { O2B_REMINDER_STATE_DIR: stateDir };
    const patch = "*** Begin Patch\n*** Update File: /tmp/x\n*** End Patch\n";
    const payload = {
      hook_event_name: "PostToolUse",
      tool_name: "apply_patch",
      tool_input: { input: patch },
      session_id: "sess-codex",
    };
    await runHookEnv(payload, env);
    const again = await runHookEnv(payload, env);
    const text = JSON.parse(again.stdout).hookSpecificOutput.additionalContext as string;
    expect(text).toContain("codex exec");
    expect(text).toContain("Trivial edits");
  });

  test("unwritable state dir fails soft to the full reminder", async () => {
    // A state dir nested under a regular file cannot be created on any
    // platform (ENOTDIR); `/proc/...` was only unwritable on Linux, and on
    // Windows it resolved to a real, writable `C:\proc`.
    const blocker = join(tmp, "not-a-dir");
    writeFileSync(blocker, "");
    const env = { O2B_REMINDER_STATE_DIR: join(blocker, "x") };
    const r = await runHookEnv(claudePayload("/tmp/a.md"), env);
    expect(r.exit).toBe(0);
    const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string;
    expect(text).toContain("Trivial edits");
  });
});

/*
 * The reminder and the pulse board (change pulse-notices, design D1, "The
 * other texts that carry the rule"): the reminder after a write no longer
 * sends a merged pull request or a shipped release to `brain_note` alone.
 * Its third paragraph says that the brain log is private memory the owner
 * does not read on the pulse board, and ends with the notice rule's own
 * sentence. The short nudge is not edited.
 */
/** The full reminder of a write by a runtime with no cadence line. */
async function fullReminder(): Promise<string> {
  const r = await runHook({
    hook_event_name: "PostToolUse",
    tool_name: "Write",
    tool_input: { file_path: "/tmp/foo.md", content: "hi" },
  });
  expect(r.exit).toBe(0);
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string;
}

describe("the reminder after a write and the pulse board", () => {
  test("the full reminder sends an outcome the owner should see to a notice", async () => {
    const text = await fullReminder();
    expect(text).toContain(PULSE_NOTICE_RULE.note);
    expect(text).toContain("the owner does not read on the pulse board");
    expect(text).not.toContain("release shipped");
    expect(text).not.toContain("PR merged");
    // The paragraphs before and after it are the ones it had.
    expect(text).toContain("look for an existing rule first");
    expect(text).toContain("About me is who the owner is");
    expect(text).toContain("Trivial edits");
  });

  test("its third paragraph is the one of the design, word for word", async () => {
    const paragraph = (await fullReminder())
      .split("\n\n")
      .find((block) => block.startsWith("If neither a new preference"));
    expect(paragraph).toBeDefined();
    expect(paragraph!.replace(/\s+/g, " ")).toBe(
      "If neither a new preference nor an evidence event fits but this turn still produced a " +
        "fact worth referencing later (a fact discovered), call " +
        "`brain_note` with a one-line description: it lands in today's brain log, private " +
        "memory the owner does not read on the pulse board. An outcome the owner should see " +
        "is raised as a notice with brain_pulse.",
    );
    expect(paragraph!.endsWith(PULSE_NOTICE_RULE.note)).toBe(true);
  });

  test("a decision is sent to brain_decision, never to the note log", async () => {
    const text = (await fullReminder()).replace(/\s+/g, " ");
    expect(text).toContain(
      "A decision (a choice between alternatives that binds later work) is recorded with " +
        "`brain_decision` action `record`: a title and the option chosen are enough.",
    );
    expect(text).not.toContain("a decision recorded");
  });

  test("the short nudge is unchanged and stays within 200 characters", () => {
    expect(postWriteNudge()).toBe(
      "Open Second Brain: artifact written. If a taste signal or scoped " +
        "preference applies, call brain_feedback / brain_apply_evidence / " +
        "brain_note (full contract earlier in this session).",
    );
    expect(postWriteNudge().length).toBeLessThanOrEqual(200);
  });
});
