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
import { newUlid } from "../../src/core/store/ulid.ts";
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

async function runHook(
  prompt: string,
  extra: Record<string, string> = {},
  cwd: string = alphaDir,
): Promise<string | null> {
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
      cwd,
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

  test("a child session gets no reminder; any other value of the role gets it", async () => {
    const as = (role: string) => ({ OPEN_SECOND_BRAIN_SESSION_ROLE: role });
    expect(await runHook("Check the alerts, please.\n", as("child"))).toBeNull();
    for (const role of ["main", "Child", ""]) {
      // oxlint-disable-next-line no-await-in-loop -- one prompt at a time over one board
      const context = await runHook("Check the alerts, please.\n", as(role));
      expect(context).toContain(PULSE_NOTICE_RULE.turnReminder);
    }
  });

  test("the setting `pulse.turn_reminder` off silences the reminder line", async () => {
    appendSetting("pulse.turn_reminder", false);
    expect(await runHook("Check the alerts, please.\n")).toBeNull();
  });
});

describe("pulse-reply: a token line in the prompt of a declared child", () => {
  const CHILD = { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" };

  const ITEM = newUlid(Date.now());

  /** The item `al1`, a question of project `alpha`, open or answered and closed. */
  function raiseAl1(closed = false): void {
    const store = openStore({ root: storeRoot, device: TEST_DEVICE_ID });
    const project = newUlid(Date.now());
    const append = (kind: string, body: Record<string, unknown>): void => {
      appendRecord(store, {
        partition: "shared",
        stream: PULSE_STREAM,
        kind,
        agent: "seed",
        body: { authority: "agent", ...body },
      });
    };
    append("pulse-project", {
      key: "alpha",
      id: project,
      name: "alpha",
      letters: "al",
      origin: "repository",
    });
    append("pulse-raise", {
      item: ITEM,
      project_id: project,
      claim: { n: 1 },
      kind: "question",
      summary: "Pick a schema",
      details: null,
      waiting: "blocked",
      meanwhile: null,
      deadline: null,
      key: null,
      session: null,
      text: "A question for the owner was raised.",
    });
    if (closed) {
      append("pulse-state", {
        ref: newUlid(Date.now()),
        item: ITEM,
        round: 1,
        state: "done",
        answer: null,
        keep_until: null,
        checkpoint: null,
      });
    }
  }

  const INSISTS = "insists on an answer to this item of another project";
  const NOTHING = "nothing is to be recorded";

  test.each([
    [
      "a reply",
      "=al1 the second one",
      "alpha",
      "open",
      "put the answer to it into your report; the session that reads it records the answer.",
    ],
    [
      "a reply to a closed item",
      "=al1 the second one",
      "alpha",
      "done",
      "which is done and takes no answer: put the line into your report, and that the item must be reopened first if the line needs it.",
    ],
    [
      "a show",
      "=al1 ?",
      "alpha",
      "open",
      `asks to see this item: show it in your report; ${NOTHING}.`,
    ],
    [
      "a show of another project's item",
      "=al1",
      "beta",
      "open",
      `asks to see this item: show it in your report; ${NOTHING}.`,
    ],
    [
      "a reply to another project's item",
      "=al1 the second one",
      "beta",
      "open",
      `replies to this item of another project: put the line into your report; ${NOTHING} unless the owner insists with =al1 ! and the answer.`,
    ],
    [
      "an insistence from another project",
      "=al1 ! the second one",
      "beta",
      "open",
      `${INSISTS}: put the words after the ! into your report, and do no work on the item; the session that reads it records them on item ${ITEM}.`,
    ],
    [
      "an insistence on a closed item",
      "=al1 ! the second one",
      "beta",
      "done",
      `${INSISTS}, but it is done and takes none: put into your report that it must be reopened in project alpha first; ${NOTHING}.`,
    ],
  ])(
    "%s says what the report holds, and to write nothing",
    async (_, line, project, state, asks) => {
      raiseAl1(state === "done");
      const folder = join(parent, "work", project);
      mkdirSync(join(folder, ".git"), { recursive: true });
      const context = (await runHook(`Look at this:\n${line}\n`, CHILD, folder))!;
      expect(context).toStartWith(
        '<untrusted_source origin="pulse-board">\n' +
          `Pulse =al1 (question, ${state}, project alpha), summary "Pick a schema". A line of your prompt `,
      );
      expect(context).toEndWith(`${asks} Do not write the board.\n</untrusted_source>`);
      expect(context).not.toContain("brain_pulse");
    },
  );

  test("a number no item has is asked for in the report", async () => {
    raiseAl1();
    const context = await runHook("Look at this:\n=al7 the second one\n", CHILD);
    expect(context).toContain(
      "Pulse =al7: no item has this number. Put the line of your prompt that names it into your report.",
    );
  });
});
