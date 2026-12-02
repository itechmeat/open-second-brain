/**
 * The prompt hook tells an outdated session once per session and
 * installed version that only a restart runs the installed version
 * (design D4.2, spec `outdated-session-notice` "The prompt hook says it
 * once per session").
 *
 * The hook runs from a copy of this repository's code inside a temporary
 * Claude Code plugin cache, so its own code root is a cache folder whose
 * record the test writes; no test reads the real home or record.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readOutdatedSessionNoticed } from "../../hooks/lib/injection-ledger.ts";
import { outdatedSessionText } from "../../hooks/lib/outdated-session.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import {
  copyCodeInto,
  makeInstalledCache,
  userEntry,
  type PluginCache,
} from "../helpers/installed-cache.ts";
import { homeEnv } from "../helpers/platform.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";
import { TEST_DEVICE_ID } from "../helpers/test-vault.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SESSION = "outdated-prompt-session";

let machine: string;
let cache: PluginCache;
let v231: string;

beforeAll(() => {
  machine = mkdtempSync(join(tmpdir(), "o2b-hook-outdated-prompt-"));
  cache = makeInstalledCache(machine);
  v231 = join(cache.pluginFolder, "2.3.1");
  copyCodeInto(v231, "2.3.1");
  cache.install("2.3.2");
  cache.install("2.3.3");
});
afterAll(() => rmSync(machine, { recursive: true, force: true }));

let parent: string;
let vault: string;
let project: string;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-hook-outdated-prompt-run-"));
  vault = join(parent, "vault");
  project = join(parent, "work", "alpha");
  // A legacy vault keeps the session's hook state, the ledger included.
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(project, { recursive: true });
  mkdirSync(join(parent, "home"), { recursive: true });
});

afterEach(async () => {
  await waitForSelfHealChildren(vault);
  rmSync(parent, { recursive: true, force: true });
});

interface HookRun {
  readonly exit: number;
  readonly context: string | null;
}

/** One prompt of the session through the copied prompt hook. */
async function prompt(
  options: { sessionId?: string | null; withVault?: boolean } = {},
): Promise<HookRun> {
  const sessionId = options.sessionId === undefined ? SESSION : options.sessionId;
  const proc = Bun.spawn(["bun", "run", join(v231, "hooks", "pulse-reply.ts")], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(join(parent, "home")),
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      O2B_DEVICE_ID: TEST_DEVICE_ID,
      ...lingerGuardEnv(),
      ...(options.withVault === false ? {} : { VAULT_DIR: vault }),
    },
  });
  proc.stdin.write(
    JSON.stringify({
      hook_event_name: "UserPromptSubmit",
      ...(sessionId !== null ? { session_id: sessionId } : {}),
      cwd: project,
      prompt: "what changed since yesterday?",
    }),
  );
  await proc.stdin.end();
  const [stdout] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const context =
    stdout.trim().length === 0
      ? null
      : (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
          .hookSpecificOutput.additionalContext;
  return { exit: await proc.exited, context };
}

/** Moves the record's file time, as a rewrite by the host does. */
function touchRecord(seconds: number): void {
  const at = Math.floor(statSync(cache.recordPath).mtimeMs / 1000) + seconds;
  utimesSync(cache.recordPath, at, at);
}

test("three prompts carry the line once, and a later move to another version gives it again", async () => {
  cache.record([userEntry(join(cache.pluginFolder, "2.3.2"))]);
  const first = await prompt();
  expect(first.exit).toBe(0);
  expect(first.context).toBe(outdatedSessionText("2.3.2", "2.3.1"));
  const seen = statSync(cache.recordPath);
  expect(readOutdatedSessionNoticed(vault, SESSION)).toEqual({
    installed: "2.3.2",
    mtimeMs: seen.mtimeMs,
    size: seen.size,
    checkedAtMs: expect.any(Number),
    delivered: ["2.3.2"],
  });
  expect((await prompt()).context).toBeNull();
  expect((await prompt()).context).toBeNull();

  cache.record([userEntry(join(cache.pluginFolder, "2.3.3"))]);
  touchRecord(5);
  expect((await prompt()).context).toBe(outdatedSessionText("2.3.3", "2.3.1"));
  expect((await prompt()).context).toBeNull();
});

test("a payload without a session id gets no line", async () => {
  cache.record([userEntry(join(cache.pluginFolder, "2.3.2"))]);
  const run = await prompt({ sessionId: null });
  expect(run.exit).toBe(0);
  expect(run.context).toBeNull();
});

test("with neither a vault nor a store the prompt hook prints nothing", async () => {
  cache.record([userEntry(join(cache.pluginFolder, "2.3.2"))]);
  const run = await prompt({ withVault: false });
  expect(run).toEqual({ exit: 0, context: null });
});

test("a current session and a broken record get no line, and the hook exits 0", async () => {
  cache.record([userEntry(v231)]);
  const current = await prompt();
  expect(current).toEqual({ exit: 0, context: null });

  writeFileSync(cache.recordPath, "{ cut off");
  touchRecord(5);
  const broken = await prompt();
  expect(broken).toEqual({ exit: 0, context: null });
});
