/**
 * Spawn tests for the turn reminder of hooks/pulse-reply.ts (change
 * pulse-notices, design D11; spec `pulse-session` "A prompt without a
 * reply line carries the turn reminder"): on a prompt that holds no item
 * token the hook prints the reminder as one fenced line, on a prompt that
 * holds one it prints the reply lines instead, and the setting
 * `pulse.turn_reminder` off silences the line. It never appends a record.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PULSE_STREAM } from "../../src/core/pulse/constants.ts";
import { PULSE_ASK_RULE } from "../../src/core/pulse/ask-rule.ts";
import { PULSE_NOTICE_RULE } from "../../src/core/pulse/notice-rule.ts";
import { PULSE_LANGUAGE_RULE } from "../../src/core/pulse/language-rule.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { homeEnv } from "../helpers/platform.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";
import { TEST_DEVICE_ID } from "../helpers/test-vault.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "hooks",
  "pulse-reply.ts",
);

let parent: string;
let vault: string;
let storeRoot: string;
let alphaDir: string;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-hook-pulse-reminder-"));
  vault = join(parent, "vault");
  storeRoot = join(parent, "store");
  alphaDir = join(parent, "work", "alpha");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(alphaDir, ".git"), { recursive: true });
  mkdirSync(join(parent, "home"), { recursive: true });
  initStore({ root: storeRoot });
});

afterEach(async () => {
  await waitForSelfHealChildren(vault);
  rmSync(parent, { recursive: true, force: true });
});

async function runHook(prompt: string, extra: Record<string, string> = {}): Promise<string | null> {
  const proc = Bun.spawn(["bun", "run", HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(join(parent, "home")),
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      VAULT_DIR: vault,
      OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
      O2B_DEVICE_ID: TEST_DEVICE_ID,
      ...lingerGuardEnv(),
      ...extra,
    },
  });
  proc.stdin.write(
    JSON.stringify({
      hook_event_name: "UserPromptSubmit",
      session_id: "pulse-reminder-session",
      cwd: alphaDir,
      prompt,
    }),
  );
  await proc.stdin.end();
  const [stdout] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  await proc.exited;
  if (stdout === "") return null;
  return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;
}

function appendSetting(key: string, value: unknown): void {
  const store = openStore({ root: storeRoot, device: TEST_DEVICE_ID });
  appendRecord(store, {
    partition: "shared",
    stream: "settings",
    kind: "setting-set",
    agent: "owner",
    body: { key, value, authority: "human" },
  });
}

/** One open item of the session's project, as `brain_pulse` raises it. */
function raiseItem(): void {
  const store = openStore({ root: storeRoot, device: TEST_DEVICE_ID });
  appendRecord(store, {
    partition: "shared",
    stream: PULSE_STREAM,
    kind: "pulse-raise",
    agent: "seed",
    body: {
      authority: "agent",
      item: "o2b-reminder-item",
      project_id: "alpha",
      claim: { n: 12 },
      kind: "question",
      summary: "Use the first or the second option",
      details: null,
      waiting: "blocked",
      meanwhile: null,
      deadline: null,
      key: null,
      session: null,
      text: "A question for the owner was raised.",
    },
  });
}

describe("pulse-reply: the turn reminder (change pulse-notices, D11)", () => {
  test("a plain prompt prints the reminder as one fenced line, ending with the one instruction", async () => {
    const context = await runHook("Check the alerts, please.\n");
    expect(context).toBe(
      '<untrusted_source origin="pulse-board">\n' +
        `${PULSE_NOTICE_RULE.turnReminder} ${PULSE_ASK_RULE.turnReminder} ${PULSE_LANGUAGE_RULE}\n` +
        "</untrusted_source>",
    );
  });

  test("a pulse.language an earlier release stored changes nothing: the reminder names no language", async () => {
    appendSetting("pulse.language", "fr");
    const context = await runHook("Check the alerts, please.\n");
    expect(context).toBe(
      '<untrusted_source origin="pulse-board">\n' +
        `${PULSE_NOTICE_RULE.turnReminder} ${PULSE_ASK_RULE.turnReminder} ${PULSE_LANGUAGE_RULE}\n` +
        "</untrusted_source>",
    );
  });

  test("a prompt with an item token prints the reply lines and no reminder", async () => {
    raiseItem();
    const context = await runHook("=12 the second one\n");
    expect(context).toContain("Pulse =12");
    expect(context).not.toContain(PULSE_NOTICE_RULE.turnReminder);
  });

  test("with the prompt memory deferred the reminder stays out, and the owner's reply is still answered", async () => {
    raiseItem();
    const deferred = { OPEN_SECOND_BRAIN_PROMPT_MEMORY: "deferred" };
    expect(await runHook("Check the alerts, please.\n", deferred)).toBeNull();
    expect(await runHook("=12 the second one\n", deferred)).toContain("Pulse =12");
  });

  test("the setting `pulse.turn_reminder` off silences the reminder line", async () => {
    appendSetting("pulse.turn_reminder", false);
    expect(await runHook("Check the alerts, please.\n")).toBeNull();
  });
});
