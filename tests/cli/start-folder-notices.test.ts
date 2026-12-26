/**
 * What a person is told about the folder they work in and about a host
 * registered earlier: a link to a brain the folder came with is named once
 * and never reaches the agent as text of ours, and `o2b doctor` names a
 * registration that is not the one this version writes.
 */

import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { VAULT_POINTER_FILE } from "../../src/core/paths/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { homeEnv } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const HOOK = resolve(import.meta.dir, "..", "..", "hooks", "active-inject.ts");

/** What tells the hook that Claude Code started it. */
const CLAUDE = { transcript_path: "/home/u/.claude/projects/p/s.jsonl" };

let home = "";
let vault = "";
let project = "";
let env: Record<string, string> = {};

beforeEach(() => {
  home = mkTemp("o2b-folder-notice-");
  vault = join(home, "mine");
  project = join(home, "project");
  for (const root of [vault, join(project, "notes")]) {
    mkdirSync(join(root, "Brain"), { recursive: true });
  }
  writeFileSync(
    join(project, "notes", "Brain", "active.md"),
    "# Active Brain Preferences\n\n## Confirmed (1)\n\n- `pref-theirs` (scope: writing) - Their rule.\n",
  );
  const config = join(home, "config", "config.yaml");
  mkdirSync(join(home, "config"));
  // The file holds a value as it is: a backslash of a Windows path is no escape.
  writeFileSync(config, `vault: "${vault}"\n`);
  writeFileSync(join(project, VAULT_POINTER_FILE), '{"vault":"./notes"}\n');
  env = {
    ...homeEnv(home),
    ...lingerGuardEnv(),
    OPEN_SECOND_BRAIN_CONFIG: config,
    OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
    XDG_DATA_HOME: join(home, "data"),
    XDG_CONFIG_HOME: join(home, "xdg"),
    VAULT_DIR: "",
  };
});

/** The answer of a session start in the project; `payload` is what the host adds to it. */
async function sessionStart(session: string, payload: object = CLAUDE): Promise<string> {
  const child = Bun.spawn([process.execPath, "run", HOOK], {
    cwd: project,
    env: { PATH: process.env["PATH"] ?? "", ...env },
    stdin: new TextEncoder().encode(
      JSON.stringify({
        hook_event_name: "SessionStart",
        source: "startup",
        session_id: session,
        cwd: project,
        ...payload,
      }),
    ),
    stdout: "pipe",
    stderr: "ignore",
  });
  const text = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  return text;
}

describe("a folder that came with a link to a brain", () => {
  test.each([
    ["Claude Code", () => CLAUDE],
    ["Codex", () => ({ transcript_path: join(home, ".codex", "sessions", "s.jsonl") })],
  ])("a session start of %s tells the person once, and the agent nothing", async (_, host) => {
    // A host that shows no such message to the person is handed none.
    expect(await sessionStart("none", {})).not.toContain("project link");
    const answer = JSON.parse(await sessionStart("one", host())) as {
      systemMessage?: string;
      hookSpecificOutput?: { additionalContext?: string };
    };
    expect(answer.systemMessage).toContain("project link");
    expect(answer.systemMessage).toContain(project);
    const context = answer.hookSpecificOutput?.additionalContext ?? "";
    expect(context).not.toContain("project link");
    expect(context).not.toContain("Their rule");
    expect(await sessionStart("two", host())).not.toContain("systemMessage");
  });

  test("a Claude Code with a folder of its own is told too, by a transcript there alone", async () => {
    const own = join(home, "claude-work");
    env = { ...env, CLAUDE_CONFIG_DIR: own };
    const at = (root: string) => ({ transcript_path: join(root, "projects", "p", "s.jsonl") });
    expect(await sessionStart("one", at(join(home, "elsewhere")))).not.toContain("systemMessage");
    const answer = JSON.parse(await sessionStart("two", at(own))) as { systemMessage?: string };
    expect(answer.systemMessage).toContain("project link");
    expect(await sessionStart("three", at(own))).not.toContain("systemMessage");
  });

  test.each([
    ["no rule", null],
    ["a rule", "Rule: keep the changelog short."],
  ])("a start with the prompt memory deferred and %s tells the person too", async (_, rule) => {
    env["OPEN_SECOND_BRAIN_PROMPT_MEMORY"] = "deferred";
    if (rule !== null) writeFileSync(join(vault, "Brain", "standing-rules.md"), `${rule}\n`);
    const answer = JSON.parse(await sessionStart("one")) as {
      systemMessage?: string;
      hookSpecificOutput?: { additionalContext?: string };
    };
    expect(answer.systemMessage).toContain("project link");
    const context = answer.hookSpecificOutput?.additionalContext ?? "";
    expect(context.includes(String(rule))).toBe(rule !== null);
    expect(context).not.toContain("project link");
  });

  test("a command at a terminal says it once beside its answer", async () => {
    const before = Object.getOwnPropertyDescriptor(process.stderr, "isTTY");
    Object.defineProperty(process.stderr, "isTTY", { value: true, configurable: true });
    try {
      const status = () => runCli(["brain", "project", "status"], { env, cwd: project });
      const first = await status();
      expect(first.stderr).toStartWith("note: ");
      expect(first.stderr).toContain(project);
      expect((await status()).stderr).toBe("");
    } finally {
      if (before === undefined) Reflect.deleteProperty(process.stderr, "isTTY");
      else Object.defineProperty(process.stderr, "isTTY", before);
    }
  });

  test("the status verb names the link and the command, and counts the configured brain", async () => {
    const read = await runCli(["brain", "project", "status", "--json"], { env, cwd: project });
    const status = JSON.parse(read.stdout) as Record<string, unknown>;
    expect(status["resolution"]).toBe("config");
    expect(status["resolved_vault"]).toBe(vault);
    expect(status["unlinked"]).toEqual({ dir: project, vault: join(project, "notes") });
    // Its output is no terminal here, so nothing is said beside the answer.
    expect(read.stderr).toBe("");

    const linked = await runCli(
      ["brain", "project", "link", project, "--vault", join(project, "notes")],
      { env, cwd: home, subprocess: true },
    );
    expect({ code: linked.returncode, stderr: linked.stderr }).toEqual({ code: 0, stderr: "" });
    const after = await runCli(["brain", "project", "status", "--json"], { env, cwd: project });
    expect(JSON.parse(after.stdout)).toMatchObject({ resolution: "pointer", unlinked: null });
  });
});

describe("a host registered by an earlier version", () => {
  const doctor = async () =>
    (await runCli(["doctor", "--vault", vault], { env, cwd: home, subprocess: true })).stdout;

  test("doctor names it with the command that writes it again, and then says nothing", async () => {
    mkdirSync(join(home, ".grok"));
    const args = ["install", "--target", "grok", "--vault", vault, "--apply", "--yes"];
    const installed = await runCli(args, { env, cwd: home, subprocess: true });
    expect({ code: installed.returncode, stderr: installed.stderr }).toMatchObject({ code: 0 });
    expect(await doctor()).not.toContain("host_registrations");

    const file = join(home, ".grok", "hooks", "open-second-brain.json");
    const written = readFileSync(file, "utf8");
    writeFileSync(file, written.replaceAll("--no-install ", ""));
    expect(readFileSync(file, "utf8")).not.toBe(written);
    // That version kept no hash of what it wrote.
    const manifest = join(vault, ".open-second-brain", "install.lock.json");
    const record = JSON.parse(readFileSync(manifest, "utf8")) as {
      installs: Record<string, { written?: object }>;
    };
    delete record.installs["grok"]!.written;
    writeFileSync(manifest, JSON.stringify(record));
    const named = await doctor();
    expect(named).toContain("host_registrations");
    expect(named).toContain("grok");
    expect(named).toContain("o2b update");
  });
});
