import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The subagent context carrier (context-injection-pipeline, A2):
 * delivers the operator's context payload into a delegated sub-agent.
 * Primary channel: SubagentStart, at the sub-agent's conversation
 * start, answering every event: the host decides what it injects.
 * Fallback channel: PostToolUse write-shaped tool calls, once per
 * agent id per session-scope ledger, for runtimes without the
 * SubagentStart event.
 *
 * Spawn-based like its carrier siblings: the contract under test is the
 * process boundary (payload in, at most one stdout line out), not the
 * module surface.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  LEDGER_KEY_SUBAGENT_INJECT,
  SUBAGENT_PATHS_MAX,
  SUBAGENT_SET_MAX,
  readSubagentDeliveredIds,
  readSubagentDeliveredPaths,
  recordSubagentDeliveredId,
} from "../../hooks/lib/injection-ledger.ts";
import { renderStandingBlock } from "../../hooks/lib/standing-block.ts";
import { hookStateFilePath } from "../../hooks/lib/session-state.ts";
import { budgetActiveBodyContent } from "../../src/core/rules/active-budget.ts";
import { HOST_CONTEXT_CEILING_CHARS } from "../../hooks/lib/host-context-ceiling.ts";
import {
  renderDigestCutNote,
  type DigestCut,
} from "../../src/core/delivery/agent-context/digest-cut-note.ts";
import { neutralizeUntrustedText } from "../../src/core/text/index.ts";
import { untrustedBindingFramingHeader } from "../../src/core/brain/policy/untrusted-source.ts";
import { SOURCE_ACTIVE_BODY, SOURCE_LESSONS_BODY } from "../../hooks/lib/active-context.ts";
import { homeConfig, linkProject } from "../helpers/link-project.ts";
import { INJECT_BUDGET_CHARS_DEFAULT } from "../../src/core/brain/policy/config-exports.ts";
import { readScopedRules } from "../../src/core/rules/scoped-rules.ts";
import { scopedRuleKey } from "../../src/core/text/index.ts";
import { STANDING_RULES_MAX_CHARS_DEFAULT } from "../../src/core/paths/index.ts";
import { parseFrontmatterText } from "../../src/core/vault.ts";
import { CHMOD_CANNOT_DENY, homeEnv } from "../helpers/platform.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { wordsOutsideLatin } from "../helpers/unicode-samples.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../helpers/search-ports.ts";
import { searchMembers } from "../helpers/search-members.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "hooks",
  "subagent-inject.ts",
);

const SESSION = "subagent-session-0001";
const AGENT = "agent-aaaa";
const TOOL_USE_ID = "toolu-01";

let vault: string;
let configHome: string;
/** Linked project dirs created by {@link linkedProject}; removed after each test. */
let projects: string[];

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-subagent-inject-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-subagent-inject-cfg-"));
  projects = [];
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
  for (const dir of projects) rmSync(dir, { recursive: true, force: true });
});

function writeRules(body: string): string {
  const path = join(vault, "Brain", "standing-rules.md");
  writeFileSync(path, body, "utf8");
  return path;
}

const ACTIVE_BODY =
  "---\nkind: brain-active\ngenerated_at: 2026-05-15T10:00:00Z\n---\n\n" +
  "# Active Brain Preferences\n\n## Confirmed (1)\n\n- `pref-foo` — Rule body\n";

const LESSONS_BODY =
  "---\nkind: brain-lessons\ngenerated_at: 2026-05-15T10:00:00Z\n---\n\n" +
  "# Lessons\n\n## Dead ends (1)\n\n- Do not cache scoped rules vault-wide.\n";

function writeActive(body: string): void {
  writeFileSync(join(vault, "Brain", "active.md"), body, "utf8");
}

function writeLessons(body: string): void {
  writeFileSync(join(vault, "Brain", "lessons.md"), body, "utf8");
}

/**
 * One memory body as the assembly renders it: frontmatter dropped,
 * neutralized, set under the light framing header, with the header's
 * overhead charged against `budget` before the budget core runs. The
 * body carries no note; what it cut is pushed to `cuts`.
 */
function expectedFramedBody(
  origin: "active-body" | "lessons-body",
  fmBody: string,
  budget: number,
  cuts: DigestCut[],
): string {
  const overhead = untrustedBindingFramingHeader(origin).length + 1;
  const inner = Math.max(0, budget - overhead);
  const budgeted = budgetActiveBodyContent(neutralizeUntrustedText(fmBody.trim()), inner);
  if (budgeted.cut !== null) cuts.push({ source: origin, ...budgeted.cut });
  return `${untrustedBindingFramingHeader(origin)}\n${budgeted.content}`;
}

/** The active.md body as the assembly renders it: frontmatter dropped, guarded, budgeted. */
function expectedActiveBody(budget: number, cuts: DigestCut[]): string {
  const raw = readFileSync(join(vault, "Brain", "active.md"), "utf8");
  const [, fmBody] = parseFrontmatterText(raw);
  return expectedFramedBody(SOURCE_ACTIVE_BODY, fmBody, budget, cuts);
}

/** The lessons.md body as the assembly renders it, or "" without the file. */
function expectedLessonsBody(budget: number, cuts: DigestCut[]): string {
  try {
    const raw = readFileSync(join(vault, "Brain", "lessons.md"), "utf8");
    const [, fmBody] = parseFrontmatterText(raw);
    return expectedFramedBody(SOURCE_LESSONS_BODY, fmBody, budget, cuts);
  } catch {
    return "";
  }
}

/**
 * The budgeted memory context the way the assembly joins it: the runtime
 * notices are disabled for the tests that call this, the active body
 * leads, the lessons body rides along, and the one note for whatever the
 * budget cut closes the payload.
 */
function expectedMemoryContext(budget: number): string {
  const cuts: DigestCut[] = [];
  return [
    expectedActiveBody(budget, cuts),
    expectedLessonsBody(budget, cuts),
    renderDigestCutNote(cuts, undefined, undefined, "subagent"),
  ]
    .filter((block) => block.length > 0)
    .join("\n\n");
}

/**
 * A project directory OUTSIDE the vault, linked by a vault pointer, as
 * the scoped-rules project axis resolves it. The scoped rule written for
 * it renders under `readScopedRules` with that project key.
 */
function linkedProject(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `${name}-`));
  linkProject(dir, vault, homeConfig(configHome));
  projects.push(dir);
  return dir;
}

interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exit: number;
}

async function runHook(payload: unknown, env: Record<string, string> = {}): Promise<RunResult> {
  const proc = Bun.spawn(["bun", "run", HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(configHome),
      VAULT_DIR: vault,
      // Isolate the payload composition from the runtime-notice channel
      // by default, like the active-inject suite; the dedicated notice
      // test re-enables it.
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      ...env,
    },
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

/** A write-shaped PostToolUse payload as Claude Code sends it from inside a sub-agent. */
function subagentPayload(
  opts: { agentId?: string; toolName?: string } = {},
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    hook_event_name: "PostToolUse",
    session_id: SESSION,
    tool_name: opts.toolName ?? "Write",
    tool_input: { file_path: join(vault, "notes.txt") },
    tool_use_id: TOOL_USE_ID,
    cwd: vault,
  };
  if (opts.agentId !== undefined) payload["agent_id"] = opts.agentId;
  return payload;
}

/**
 * A SubagentStart payload as Claude Code sends it when the Task tool
 * spawns a sub-agent: no tool call has happened yet, so there is no
 * tool_name / tool_input / tool_use_id to gate on.
 */
function subagentStartPayload(opts: { agentId?: string } = {}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    hook_event_name: "SubagentStart",
    session_id: SESSION,
    cwd: vault,
  };
  if (opts.agentId !== undefined) payload["agent_id"] = opts.agentId;
  return payload;
}

/** The parsed one-line output of a delivering run. */
function deliveredContext(stdout: string): { hookEventName: string; additionalContext: string } {
  const parsed = JSON.parse(stdout) as {
    hookSpecificOutput: { hookEventName: string; additionalContext: string };
  };
  return parsed.hookSpecificOutput;
}

function expectedBlock(): string {
  return renderStandingBlock(vault, STANDING_RULES_MAX_CHARS_DEFAULT);
}

describe("subagent-inject hook", () => {
  test("a payload without a non-empty agent_id emits nothing", async () => {
    writeRules("Always run the test suite before committing.");
    const missing = await runHook(subagentPayload());
    expect(missing.exit).toBe(0);
    expect(missing.stdout).toBe("");
    const empty = await runHook(subagentPayload({ agentId: "" }));
    expect(empty.exit).toBe(0);
    expect(empty.stdout).toBe("");
  });

  test("the first write-shaped subagent call delivers exactly one additionalContext line", async () => {
    writeRules("Always run the test suite before committing.");
    const first = await runHook(subagentPayload({ agentId: AGENT }));
    expect(first.exit).toBe(0);
    expect(first.stderr).toBe("");
    // Exactly one line: the JSON object and its single trailing newline.
    expect(first.stdout.endsWith("\n")).toBe(true);
    expect(first.stdout.trimEnd().includes("\n")).toBe(false);
    const parsed = JSON.parse(first.stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(parsed.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(parsed.hookSpecificOutput.additionalContext).toBe(expectedBlock());
  });

  test("a second call with the same agent_id is silent", async () => {
    writeRules("Always run the test suite before committing.");
    await runHook(subagentPayload({ agentId: AGENT }));
    const second = await runHook(subagentPayload({ agentId: AGENT }));
    expect(second.exit).toBe(0);
    expect(second.stdout).toBe("");
  });

  test("a subagent whose start was missed gets the text of a start once, on its first edit", async () => {
    writeRules("Always run the test suite before committing.");
    writeActive(ACTIVE_BODY);
    const text = (stdout: string): string =>
      (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext;
    // An edit of the main session comes first and uses nothing up.
    expect((await runHook(subagentPayload())).stdout).toBe("");
    const edit = await runHook(subagentPayload({ agentId: AGENT }));
    const again = await runHook(subagentPayload({ agentId: AGENT }));
    const start = await runHook(subagentStartPayload({ agentId: "agent-bbbb" }));
    expect(text(edit.stdout)).toContain("pref-foo");
    expect(text(edit.stdout)).toBe(text(start.stdout));
    expect(again.stdout).toBe("");
  });

  test("SubagentStart delivers at the subagent conversation start, with no tool call", async () => {
    writeRules("Always run the test suite before committing.");
    const first = await runHook(subagentStartPayload({ agentId: AGENT }));
    expect(first.exit).toBe(0);
    expect(first.stderr).toBe("");
    // Exactly one line: the JSON object and its single trailing newline.
    expect(first.stdout.endsWith("\n")).toBe(true);
    expect(first.stdout.trimEnd().includes("\n")).toBe(false);
    const out = deliveredContext(first.stdout);
    // The envelope names the event it rode in on: emitting a SubagentStart
    // delivery under the PostToolUse name (or the reverse) would be
    // rejected by the host's per-event output schema.
    expect(out.hookEventName).toBe("SubagentStart");
    expect(out.additionalContext).toBe(expectedBlock());
  });

  test("a SubagentStart payload without a non-empty agent_id emits nothing", async () => {
    writeRules("Always run the test suite before committing.");
    const missing = await runHook(subagentStartPayload());
    expect(missing.exit).toBe(0);
    expect(missing.stdout).toBe("");
    const empty = await runHook(subagentStartPayload({ agentId: "" }));
    expect(empty.exit).toBe(0);
    expect(empty.stdout).toBe("");
  });

  test("a sessionless SubagentStart is silent - the ledger has no scope to dedupe against", async () => {
    writeRules("rules no sessionless host may receive");
    const { session_id: _session, ...scopeless } = subagentStartPayload({ agentId: AGENT });
    const r = await runHook(scopeless);
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("a PostToolUse after a delivered SubagentStart stays silent", async () => {
    writeRules("Always run the test suite before committing.");
    // The primary channel delivered; the ledger it fed keeps the
    // sub-agent's later write-shaped calls from repeating the payload.
    const start = await runHook(subagentStartPayload({ agentId: AGENT }));
    expect(deliveredContext(start.stdout).hookEventName).toBe("SubagentStart");
    const fallback = await runHook(subagentPayload({ agentId: AGENT }));
    expect(fallback.exit).toBe(0);
    expect(fallback.stdout).toBe("");
  });

  test("a later SubagentStart of the same agent_id, which the host fires with a message, gets the whole text", async () => {
    writeRules("Always run the test suite before committing.");
    const first = await runHook(subagentStartPayload({ agentId: AGENT }));
    expect(deliveredContext(first.stdout).hookEventName).toBe("SubagentStart");
    // The host fires SubagentStart again with a later message to the
    // sub-agent, and takes the text only when the first copy is gone. It
    // decides, so the primary channel never consults the delivery ledger.
    const second = await runHook(subagentStartPayload({ agentId: AGENT }));
    expect(second.exit).toBe(0);
    const out = deliveredContext(second.stdout);
    expect(out.hookEventName).toBe("SubagentStart");
    expect(out.additionalContext).toBe(expectedBlock());
    // The re-delivery re-records the id: the PostToolUse fallback stays
    // deduped behind it.
    const fallback = await runHook(subagentPayload({ agentId: AGENT }));
    expect(fallback.stdout).toBe("");
  });

  test("a vault with learned preferences but no standing rules still delivers", async () => {
    // The H2 gap: a carrier that only reads standing-rules.md delivers
    // nothing on the vaults whose operators never wrote one, even though
    // the card covers learned preferences, lessons and standing rules.
    writeActive(ACTIVE_BODY);
    const start = await runHook(subagentStartPayload({ agentId: AGENT }));
    expect(start.exit).toBe(0);
    const out = deliveredContext(start.stdout);
    expect(out.hookEventName).toBe("SubagentStart");
    expect(out.additionalContext).toBe(expectedMemoryContext(INJECT_BUDGET_CHARS_DEFAULT));
    // The PostToolUse fallback carries the same payload for a runtime
    // without the primary event.
    const fallback = await runHook(subagentPayload({ agentId: "agent-bbbb" }));
    expect(deliveredContext(fallback.stdout).additionalContext).toBe(
      expectedMemoryContext(INJECT_BUDGET_CHARS_DEFAULT),
    );
  });

  test("the payload composes standing rules, scoped rules, then the budgeted active context", async () => {
    writeRules("Never force-push to main.");
    writeActive(ACTIVE_BODY);
    writeLessons(LESSONS_BODY);
    const project = linkedProject("o2b-subagent-proj");
    const projectKey = scopedRuleKey(basename(project))!;
    mkdirSync(join(vault, "Brain", "standing-rules", "project"), { recursive: true });
    writeFileSync(
      join(vault, "Brain", "standing-rules", "project", `${projectKey}.md`),
      "Write the changelog before every release.",
      "utf8",
    );
    const noticesOff = { O2B_DEVICE_ID: "" };
    const r = await runHook(
      { ...subagentStartPayload({ agentId: AGENT }), cwd: project },
      noticesOff,
    );
    expect(r.exit).toBe(0);
    const out = deliveredContext(r.stdout);
    // Same composition as the session-start lane: constitution first,
    // then this project's scoped rules, then the budgeted memory body.
    const scoped = readScopedRules(
      vault,
      {
        project: projectKey,
        harness: null,
        host: null,
      },
      { platformDirsEnv: processDirsEnv() },
    ).text;
    expect(scoped).toContain("Write the changelog before every release.");
    const memoryBudget = Math.max(0, INJECT_BUDGET_CHARS_DEFAULT - scoped.length);
    expect(out.additionalContext).toBe(
      [
        renderStandingBlock(vault, STANDING_RULES_MAX_CHARS_DEFAULT),
        scoped,
        expectedMemoryContext(memoryBudget),
      ]
        .filter((block) => block.length > 0)
        .join("\n\n"),
    );
  });

  test("a Codex sub-agent gets the payload under Codex's byte-counted limit, with one note", async () => {
    // Codex counts a hook's context in UTF-8 bytes (ceil(bytes / 4) tokens
    // against 2,500); a digest of two-byte letters sized to the character ceiling is
    // far past that, so the carrier sizes it in bytes for Codex.
    // Lowercase letters outside the Latin script, two UTF-8 bytes a letter.
    const TWO_BYTE_RULE = wordsOutsideLatin(6, 6, "lower").join(" ");
    writeActive(
      "---\nkind: brain-active\ngenerated_at: 2026-05-15T10:00:00Z\n---\n\n## Confirmed (400)\n\n" +
        Array.from({ length: 400 }, (_, i) => `- \`pref-r${i}\` — ${TWO_BYTE_RULE} ${i}`).join(
          "\n",
        ) +
        "\n",
    );
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nactive:\n  inject_budget_chars: 60000\n",
      "utf8",
    );
    const r = await runHook({
      ...subagentStartPayload({ agentId: AGENT }),
      transcript_path: join(
        configHome,
        ".codex",
        "sessions",
        "2026",
        "11",
        "21",
        "rollout-x.jsonl",
      ),
    });
    expect(r.exit).toBe(0);
    const context = deliveredContext(r.stdout).additionalContext;
    const bytes = new TextEncoder().encode(context).length;
    expect(bytes).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
    expect(bytes).toBeGreaterThan(HOST_CONTEXT_CEILING_CHARS - 600);
    expect(context.split("_Injection truncated to budget:").length - 1).toBe(1);
    expect(context).not.toContain("to fit the host's context limit");
    const delivered = context.split("\n").filter((l) => l.startsWith("- `pref-r")).length;
    expect(context).toContain(`Not shown: ${400 - delivered} of 400 rule lines.`);
  });

  test("an oversized digest is budgeted, never dumped whole", async () => {
    writeActive(
      "---\nkind: brain-active\ngenerated_at: 2026-05-15T10:00:00Z\n---\n\n" +
        Array.from(
          { length: 200 },
          (_, i) => `- \`pref-b${i}\` — filler preference body line`,
        ).join("\n") +
        "\n",
    );
    // The budget is `active.inject_budget_chars` in `Brain/_brain.yaml`;
    // the tier ladder in the budget core degrades the oversized body the
    // same way the session-start lane degrades it.
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nactive:\n  inject_budget_chars: 1200\n",
      "utf8",
    );
    const r = await runHook(subagentStartPayload({ agentId: AGENT }));
    expect(r.exit).toBe(0);
    const out = deliveredContext(r.stdout);
    expect(out.additionalContext).toBe(expectedMemoryContext(1200));
    expect(out.additionalContext).toContain("Injection truncated to budget");
    expect(out.additionalContext).not.toMatch(/pinned note|o2b:\/\/lessons/);
  });

  test("runtime notices ride the carrier payload when the channel is on", async () => {
    writeRules("Never force-push to main.");
    const { collectRuntimeNotices, renderRuntimeNotices } =
      await import("../../src/core/brain/runtime-notices.ts");
    const r = await runHook(subagentStartPayload({ agentId: AGENT }), {
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "true",
    });
    expect(r.exit).toBe(0);
    const out = deliveredContext(r.stdout);
    // The same notices the session-start preamble carries, in the same
    // place: after the rules lanes, ahead of nothing (no active.md here).
    const noticesBlock = renderRuntimeNotices(
      collectRuntimeNotices(
        vault,
        { searchOperations, protectToOwner: restrictToOwner, platformDirsEnv: processDirsEnv() },
        defaultConfigPath(),
        searchMembers,
      ),
    );
    expect(noticesBlock).not.toBe("");
    expect(out.additionalContext).toBe(
      [renderStandingBlock(vault, STANDING_RULES_MAX_CHARS_DEFAULT), noticesBlock].join("\n\n"),
    );
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a failed rules read delivers the explicit failure block, once",
    async () => {
      const path = writeRules("rules that exist but cannot be read");
      chmodSync(path, 0o000);
      let first: RunResult;
      // The expected block is rendered inside the same denial window the
      // hook runs in: the failure block names the error, so it must be
      // captured while the file is still unreadable.
      let expected: string;
      try {
        first = await runHook(subagentPayload({ agentId: AGENT }));
        expected = renderStandingBlock(vault, STANDING_RULES_MAX_CHARS_DEFAULT);
      } finally {
        chmodSync(path, 0o644);
      }
      expect(first.exit).toBe(0);
      const parsed = JSON.parse(first.stdout) as {
        hookSpecificOutput: { additionalContext: string };
      };
      expect(parsed.hookSpecificOutput.additionalContext).toBe(expected);
      expect(parsed.hookSpecificOutput.additionalContext).toContain("UNAVAILABLE:");
      const second = await runHook(subagentPayload({ agentId: AGENT }));
      expect(second.stdout).toBe("");
    },
  );

  test("an absent rules file is silent and records no ledger", async () => {
    const r = await runHook(subagentPayload({ agentId: AGENT }));
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
    expect(existsSync(hookStateFilePath(vault, SESSION))).toBe(false);
  });

  test("an empty rules file is silent", async () => {
    writeRules("   \n\t\n");
    const r = await runHook(subagentPayload({ agentId: AGENT }));
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("a missing vault is silent", async () => {
    writeRules("rules in a vault that will not be resolved");
    const r = await runHook(subagentPayload({ agentId: AGENT }), {
      VAULT_DIR: join(configHome, "no-such-vault"),
    });
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("a missing session scope is silent", async () => {
    writeRules("rules no sessionless host may receive");
    const { session_id: _session, ...scopeless } = subagentPayload({ agentId: AGENT });
    const r = await runHook(scopeless);
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("a non-write tool call is silent", async () => {
    writeRules("rules a read-only call does not carry");
    const r = await runHook(subagentPayload({ agentId: AGENT, toolName: "Read" }));
    expect(r.exit).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("the ledger records the id only after a successful emission", async () => {
    // No rules yet: the call is silent and nothing is recorded.
    await runHook(subagentPayload({ agentId: AGENT }));
    expect(existsSync(hookStateFilePath(vault, SESSION))).toBe(false);
    // Rules arrive; the emission happens and only then is the id recorded.
    writeRules("Always run the test suite before committing.");
    const delivering = await runHook(subagentPayload({ agentId: AGENT }));
    expect(delivering.stdout).not.toBe("");
    expect(readSubagentDeliveredIds(vault, SESSION).has(AGENT)).toBe(true);
    expect(readHookStampKey(vault, SESSION)).toBe(LEDGER_KEY_SUBAGENT_INJECT);
  });

  test.skipIf(process.platform === "win32")(
    "a failed stdout write records no ledger id: the record happens only after the emission",
    async () => {
      writeRules("Always run the test suite before committing.");
      const payloadPath = join(configHome, "payload.json");
      writeFileSync(payloadPath, JSON.stringify(subagentPayload({ agentId: AGENT })), "utf8");
      // A completed run cannot tell the two orders apart, so the hook is
      // driven with a stdout pipe that is already closed, and its single
      // stdout write fails with EPIPE in a real process (the
      // stdout-epipe-guard precedent). The reader closes the pipe and only
      // then leaves a flag, and the hook starts only once the flag is
      // there, however slowly the reader starts; bash's pipefail carries
      // the hook's own exit past the reader.
      const closed = join(configHome, "pipe-closed");
      const script =
        "set -o pipefail; " +
        `{ for i in $(seq 200); do [ -e ${JSON.stringify(closed)} ] && break; sleep 0.05; done; ` +
        `bun run ${JSON.stringify(HOOK)} < ${JSON.stringify(payloadPath)}; }` +
        ` | { exec 0<&-; : > ${JSON.stringify(closed)}; }`;
      const proc = Bun.spawn(["bash", "-c", script], {
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PATH: process.env["PATH"] ?? "",
          ...homeEnv(configHome),
          VAULT_DIR: vault,
        },
      });
      const [stderr, exit] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
      // The hook never blocks on its own failure: the EPIPE throw is
      // swallowed by the fail-soft catch and exits 0.
      expect(stderr).toBe("");
      expect(exit).toBe(0);
      // The rules were deliverable and the write failed: recording the id
      // here would lose them, so the ledger must stay empty and the next
      // write-shaped call re-delivers.
      expect(existsSync(hookStateFilePath(vault, SESSION))).toBe(false);
      expect(readSubagentDeliveredIds(vault, SESSION).has(AGENT)).toBe(false);
    },
    20_000,
  );

  test("a runtime the host-shape detector cannot name still gets the additionalContext envelope", async () => {
    writeRules("Always run the test suite before committing.");
    // No transcript path, no cwd/tool_use_id triple: the detector would
    // resolve to `unknown`, and the carrier is runtime-agnostic anyway -
    // the PostToolUse envelope is the one additive-context channel on
    // this event, so every runtime gets it (post-write-reminder shape).
    const payload = subagentPayload({ agentId: AGENT });
    delete payload["tool_use_id"];
    delete payload["cwd"];
    const r = await runHook(payload);
    expect(r.exit).toBe(0);
    const parsed = JSON.parse(r.stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(parsed.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(parsed.hookSpecificOutput.additionalContext).toBe(expectedBlock());
  });
});

/** Reads the raw scope state and names the one key the carrier may write. */
function readHookStampKey(vaultDir: string, sessionId: string): string {
  const raw = JSON.parse(readFileSync(hookStateFilePath(vaultDir, sessionId), "utf8")) as Record<
    string,
    unknown
  >;
  const keys = Object.keys(raw);
  expect(keys.length).toBe(1);
  return keys[0]!;
}

describe("capped subagent delivered-id ledger", () => {
  test("records and reads back delivered ids, deduplicated", () => {
    expect(recordSubagentDeliveredId(vault, SESSION, AGENT)).toBe(true);
    expect(recordSubagentDeliveredId(vault, SESSION, AGENT)).toBe(true);
    expect(recordSubagentDeliveredId(vault, SESSION, "agent-bbbb")).toBe(true);
    expect([...readSubagentDeliveredIds(vault, SESSION)].toSorted()).toEqual([AGENT, "agent-bbbb"]);
  });

  test("keeps only the most recent ids past the cap", () => {
    const total = SUBAGENT_SET_MAX + 5;
    for (let i = 0; i < total; i++) {
      expect(recordSubagentDeliveredId(vault, SESSION, `agent-${String(i).padStart(4, "0")}`)).toBe(
        true,
      );
    }
    const delivered = readSubagentDeliveredIds(vault, SESSION);
    expect(delivered.size).toBe(SUBAGENT_SET_MAX);
    expect(delivered.has("agent-0000")).toBe(false);
    expect(delivered.has(`agent-${String(total - 1).padStart(4, "0")}`)).toBe(true);
  });
});

describe("subagent delivered-evidence paths", () => {
  /** The delivered note paths of one ledger read, sorted, truncation dropped. */
  const evidencePathsOf = (entries: ReturnType<typeof readSubagentDeliveredPaths>): string[] =>
    entries.map((entry) => (typeof entry === "string" ? entry : entry.path)).toSorted();

  test("records and reads back paths beside the ids, deduplicated", () => {
    expect(
      recordSubagentDeliveredId(vault, SESSION, AGENT, [
        "Brain/standing-rules.md",
        "Brain/active.md",
      ]),
    ).toBe(true);
    expect(
      recordSubagentDeliveredId(vault, SESSION, "agent-bbbb", [
        "Brain/active.md",
        "Brain/lessons.md",
      ]),
    ).toBe(true);
    expect(evidencePathsOf(readSubagentDeliveredPaths(vault, SESSION))).toEqual([
      "Brain/active.md",
      "Brain/lessons.md",
      "Brain/standing-rules.md",
    ]);
    expect(readSubagentDeliveredIds(vault, SESSION)).toEqual(new Set([AGENT, "agent-bbbb"]));
  });

  test("a truncated delivery keeps its flag, and a whole-note row never widens it back", () => {
    expect(
      recordSubagentDeliveredId(vault, SESSION, AGENT, [
        { path: "Brain/standing-rules.md", truncated: true },
      ]),
    ).toBe(true);
    const truncated = readSubagentDeliveredPaths(vault, SESSION);
    expect(truncated).toEqual([{ path: "Brain/standing-rules.md", truncated: true }]);
    expect(recordSubagentDeliveredId(vault, SESSION, AGENT, ["Brain/standing-rules.md"])).toBe(
      true,
    );
    expect(readSubagentDeliveredPaths(vault, SESSION)).toEqual([
      { path: "Brain/standing-rules.md", truncated: true },
    ]);
  });

  test("a record without paths reads as an empty path set - the legacy row shape", () => {
    expect(recordSubagentDeliveredId(vault, SESSION, AGENT)).toBe(true);
    expect(readSubagentDeliveredIds(vault, SESSION)).toEqual(new Set([AGENT]));
    expect(readSubagentDeliveredPaths(vault, SESSION)).toEqual([]);
  });

  test("a re-delivery without paths keeps the paths an earlier delivery merged", () => {
    expect(recordSubagentDeliveredId(vault, SESSION, AGENT, ["Brain/active.md"])).toBe(true);
    expect(recordSubagentDeliveredId(vault, SESSION, AGENT)).toBe(true);
    expect(evidencePathsOf(readSubagentDeliveredPaths(vault, SESSION))).toEqual([
      "Brain/active.md",
    ]);
  });

  test("keeps only the most recent paths past the cap", () => {
    const total = SUBAGENT_PATHS_MAX + 5;
    const all = Array.from(
      { length: total },
      (_, i) => `Brain/notes/n${String(i).padStart(4, "0")}.md`,
    );
    expect(recordSubagentDeliveredId(vault, SESSION, AGENT, all)).toBe(true);
    const paths = readSubagentDeliveredPaths(vault, SESSION);
    expect(paths.length).toBe(SUBAGENT_PATHS_MAX);
    expect(evidencePathsOf(paths)).not.toContain("Brain/notes/n0000.md");
    expect(evidencePathsOf(paths)).toContain(
      `Brain/notes/n${String(total - 1).padStart(4, "0")}.md`,
    );
  });

  test("the carrier records the note paths its payload was built from", async () => {
    writeRules("Always run the test suite before committing.");
    writeActive(ACTIVE_BODY);
    writeLessons(LESSONS_BODY);
    const delivering = await runHook(subagentStartPayload({ agentId: AGENT }));
    expect(delivering.exit).toBe(0);
    expect(deliveredContext(delivering.stdout).additionalContext).not.toBe("");
    expect(evidencePathsOf(readSubagentDeliveredPaths(vault, SESSION))).toEqual([
      "Brain/active.md",
      "Brain/lessons.md",
      "Brain/standing-rules.md",
    ]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a delivery whose rules read failed records no standing-rules path",
    async () => {
      // The failure block names the path; the payload never carried the
      // file's content, so the path is not delivered evidence.
      const path = writeRules("rules that exist but cannot be read");
      writeActive(ACTIVE_BODY);
      chmodSync(path, 0o000);
      try {
        const delivering = await runHook(subagentStartPayload({ agentId: AGENT }));
        expect(delivering.exit).toBe(0);
        expect(deliveredContext(delivering.stdout).additionalContext).toContain("UNAVAILABLE:");
      } finally {
        chmodSync(path, 0o644);
      }
      expect(evidencePathsOf(readSubagentDeliveredPaths(vault, SESSION))).toEqual([
        "Brain/active.md",
      ]);
    },
  );

  test("an absent memory body records only the lanes that rendered", async () => {
    writeRules("Always run the test suite before committing.");
    const delivering = await runHook(subagentStartPayload({ agentId: AGENT }));
    expect(delivering.exit).toBe(0);
    expect(evidencePathsOf(readSubagentDeliveredPaths(vault, SESSION))).toEqual([
      "Brain/standing-rules.md",
    ]);
  });

  test("a standing body over its cap records the path truncated", async () => {
    writeRules(`${"Always run the test suite before committing. ".repeat(400)}`);
    const delivering = await runHook(subagentStartPayload({ agentId: AGENT }));
    expect(delivering.exit).toBe(0);
    const entries = readSubagentDeliveredPaths(vault, SESSION);
    expect(entries).toEqual([{ path: "Brain/standing-rules.md", truncated: true }]);
  });

  test("a scoped file and a digest cut to their budget record their paths truncated", async () => {
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nactive:\n  scoped_rules_max_chars: 1000\n  inject_budget_chars: 2500\n",
      "utf8",
    );
    writeActive(ACTIVE_BODY + "- `pref-more` — Another rule body\n".repeat(200));
    const project = linkedProject("o2b-subagent-scoped");
    const file = `Brain/standing-rules/project/${scopedRuleKey(basename(project))!}.md`;
    mkdirSync(join(vault, "Brain", "standing-rules", "project"), { recursive: true });
    writeFileSync(join(vault, file), "Write the changelog. ".repeat(100), "utf8");
    const r = await runHook({ ...subagentStartPayload({ agentId: AGENT }), cwd: project });
    expect(r.exit).toBe(0);
    expect(readSubagentDeliveredPaths(vault, SESSION)).toEqual([
      { path: file, truncated: true },
      { path: "Brain/active.md", truncated: true },
    ]);
  });

  test("rules that leave little room get the short note, and are delivered whole", async () => {
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nactive:\n  standing_rules_max_chars: 20000\n",
      "utf8",
    );
    writeActive(ACTIVE_BODY);
    writeRules("x");
    const around = renderStandingBlock(vault, 20_000).length - 1;
    const start = async (room: number) => {
      const rules = "x".repeat(HOST_CONTEXT_CEILING_CHARS - around - room);
      writeRules(rules);
      const r = await runHook(subagentStartPayload({ agentId: AGENT }));
      const out = deliveredContext(r.stdout).additionalContext;
      return { rules, out, note: out.split("\n").at(-1)! };
    };
    const whole = (await start(600)).note;
    const { rules, out, note } = await start(whole.length);
    expect(out.length).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
    expect(out).toContain(rules);
    expect(note).toContain("not shown 1 rule line");
    expect(note.length).toBeLessThan(whole.length);
    expect(readSubagentDeliveredPaths(vault, SESSION)).toEqual(["Brain/standing-rules.md"]);
  });

  test("a payload the host ceiling cuts records only what it still carries", async () => {
    // Standing rules longer than the whole ceiling, read whole under a
    // raised cap: the last guard cuts inside them, so the scoped rules and
    // the memory bodies after them never reach the sub-agent.
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nactive:\n  standing_rules_max_chars: 20000\n",
      "utf8",
    );
    writeRules(
      Array.from({ length: 300 }, (_, i) => `- Standing rule ${i}: never skip the review.`).join(
        "\n",
      ),
    );
    writeActive(ACTIVE_BODY);
    writeLessons(LESSONS_BODY);
    const project = linkedProject("o2b-subagent-cut");
    const projectKey = scopedRuleKey(basename(project))!;
    mkdirSync(join(vault, "Brain", "standing-rules", "project"), { recursive: true });
    writeFileSync(
      join(vault, "Brain", "standing-rules", "project", `${projectKey}.md`),
      "Write the changelog before every release.",
      "utf8",
    );
    const r = await runHook({ ...subagentStartPayload({ agentId: AGENT }), cwd: project });
    expect(r.exit).toBe(0);
    const out = deliveredContext(r.stdout).additionalContext;
    expect(out).toContain("Standing rule 0");
    expect(out).not.toContain("Write the changelog before every release.");
    expect(out).not.toContain("pref-foo");
    expect(out).toContain("Injection truncated to budget");
    expect(readSubagentDeliveredPaths(vault, SESSION)).toEqual([
      { path: "Brain/standing-rules.md", truncated: true },
    ]);
  });
});
