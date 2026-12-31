/**
 * The session start tells an outdated session that only a restart runs the
 * installed version (design D4.2, spec `outdated-session-notice` "The
 * session start says the session runs another version").
 *
 * The hook runs from a copy of this repository's code inside a temporary
 * Claude Code plugin cache, so its own code root is a cache folder whose
 * record the test writes; its launcher step writes into a temporary data
 * folder. No test reads the real home, record or data folder.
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
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HOST_CONTEXT_CEILING_CHARS } from "../../hooks/lib/host-context-ceiling.ts";
import { outdatedSessionText } from "../../hooks/lib/outdated-session.ts";
import { loadSessionRole } from "../../src/core/runtime/index.ts";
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

const { REPORTING_LINE, SESSION_ROLE_ENV } = await loadSessionRole();

const UPDATE_LINE = outdatedSessionText("2.3.2", "2.3.1");

let machine: string;
let cache: PluginCache;
let v231: string;
let v232: string;

beforeAll(() => {
  machine = mkdtempSync(join(tmpdir(), "o2b-hook-outdated-start-"));
  cache = makeInstalledCache(machine);
  v231 = join(cache.pluginFolder, "2.3.1");
  v232 = join(cache.pluginFolder, "2.3.2");
  copyCodeInto(v231, "2.3.1");
  copyCodeInto(v232, "2.3.2");
});
afterAll(() => rmSync(machine, { recursive: true, force: true }));

let parent: string;
let vault: string;
let project: string;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-hook-outdated-run-"));
  vault = join(parent, "vault");
  project = join(parent, "work", "alpha");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(project, { recursive: true });
  mkdirSync(join(parent, "home"), { recursive: true });
  writeFileSync(
    join(vault, "Brain", "active.md"),
    "# Active Brain Preferences\n\n## Confirmed (1)\n\n- `pref-plain-words` (scope: writing) — Write plainly.\n",
  );
});

afterEach(async () => {
  await waitForSelfHealChildren(vault);
  rmSync(parent, { recursive: true, force: true });
});

interface HookRun {
  readonly exit: number;
  readonly stdout: string;
}

/** Runs the session start of the code in `folder`, with a vault unless `withVault` is false. */
async function runStart(
  folder: string,
  source: string,
  withVault = true,
  extra: Record<string, string> = {},
): Promise<HookRun> {
  const proc = Bun.spawn(["bun", "run", join(folder, "hooks", "active-inject.ts")], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(join(parent, "home")),
      // The session start keeps the launcher, which writes into the data
      // folder: the test's own, never the real one.
      XDG_DATA_HOME: join(parent, "data"),
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      O2B_DEVICE_ID: TEST_DEVICE_ID,
      ...lingerGuardEnv(),
      ...(withVault ? { VAULT_DIR: vault } : {}),
      ...extra,
    },
  });
  proc.stdin.write(
    JSON.stringify({
      hook_event_name: "SessionStart",
      source,
      session_id: "outdated-start-session",
      cwd: project,
    }),
  );
  await proc.stdin.end();
  const [stdout] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exit: await proc.exited, stdout };
}

function injected(stdout: string): string {
  return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;
}

test("after an update, every session start source opens with the line", async () => {
  cache.record([userEntry(v232)]);
  for (const source of ["startup", "resume", "clear", "compact"]) {
    // oxlint-disable-next-line no-await-in-loop -- one session start at a time over one vault
    const run = await runStart(v231, source);
    expect(run.exit).toBe(0);
    const context = injected(run.stdout);
    expect({ source, first: context.startsWith(`${UPDATE_LINE}\n\n`) }).toEqual({
      source,
      first: true,
    });
    expect(context).toContain("pref-plain-words");
  }
});

test("a declared child is told as well, before the line about its report", async () => {
  cache.record([userEntry(v232)]);
  const run = await runStart(v231, "startup", true, { [SESSION_ROLE_ENV]: "child" });
  const context = injected(run.stdout);
  expect(context.startsWith(`${UPDATE_LINE}\n\n${REPORTING_LINE}\n\n`)).toBe(true);
  expect(context).toContain("pref-plain-words");
});

test("after a rollback, the line names the older version as installed", async () => {
  cache.record([userEntry(v231)]);
  const run = await runStart(v232, "resume");
  expect(run.exit).toBe(0);
  expect(injected(run.stdout).startsWith(`${outdatedSessionText("2.3.1", "2.3.2")}\n\n`)).toBe(
    true,
  );
});

test("with no vault the line is printed alone", async () => {
  cache.record([userEntry(v232)]);
  const run = await runStart(v231, "startup", false);
  expect(run.exit).toBe(0);
  expect(injected(run.stdout)).toBe(UPDATE_LINE);
});

test("a payload that fills the host ceiling still carries the whole line first", async () => {
  cache.record([userEntry(v232)]);
  const rules = Array.from(
    { length: 300 },
    (_, i) =>
      `- \`pref-rule-${i}\` (scope: writing, confidence: high (0.9)) — ` +
      `Rule ${i}: ${"keep the wording plain and the claims sourced ".repeat(3)}`,
  );
  writeFileSync(
    join(vault, "Brain", "active.md"),
    ["# Active Brain Preferences", "", "## Confirmed (300)", "", ...rules, ""].join("\n"),
  );
  const run = await runStart(v231, "startup");
  expect(run.exit).toBe(0);
  const context = injected(run.stdout);
  expect(context.startsWith(`${UPDATE_LINE}\n\n`)).toBe(true);
  expect(context.length).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
  expect(context).toContain("pref-rule-0");
});

test("a current session and a broken record get no line, and the hook exits 0", async () => {
  cache.record([userEntry(v231)]);
  const current = await runStart(v231, "startup");
  expect(current.exit).toBe(0);
  expect(injected(current.stdout)).not.toContain("is installed, this session runs");

  writeFileSync(cache.recordPath, '{"plugins": {"open-second-brain@open-sec');
  const broken = await runStart(v231, "resume");
  expect(broken.exit).toBe(0);
  expect(injected(broken.stdout)).not.toContain("is installed, this session runs");
});
