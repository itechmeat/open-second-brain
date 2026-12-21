/**
 * The resolved load pins of every hook entry: each hook runs in a fresh
 * process against a copy of the rules-output fixture with the minimal
 * payload of its event, and its resolved `src/` files stay within the
 * figure measured on this tree.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  test,
} from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { homeEnv } from "../helpers/platform.ts";
import {
  CONCISE_PREFERENCE_ID,
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceHookEntry } from "../helpers/route-load-trace.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/**
 * The folder a traced hook runs from: the repository, never the temp fixture.
 * A SessionStart's detached search rebuild inherits the hook's working folder
 * and outlives its own completion row by a moment; on Windows a folder that is
 * a live process's working folder cannot be removed (EBUSY in the cleanup).
 * The payload's `cwd` still names the fixture.
 */
const REPO_ROOT = join(import.meta.dir, "..", "..");

/** Recursive removal that rides out a transient Windows refusal. */
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;
/** Teardown wait room inside the hook timeout, so the helper's error precedes it. */
const TEARDOWN_WAIT_BUDGET_MS = CLI_SPAWN_BUDGET_MS / 2;

interface HookPin {
  readonly name: string;
  readonly event: string;
  readonly pin: number;
  /** A row of its own when one entry is pinned on more than one route. */
  readonly route?: string;
  /** Payload fields beyond the minimal payload of the event. */
  readonly extra?: Readonly<Record<string, unknown>>;
  /** A file the route must load: proof that the run got past the entry's early gates. */
  readonly reaches?: string;
  /** The route must deliver the rendered memory context, not fail open to nothing. */
  readonly rendersMemory?: true;
}

/** The claims door the memory entries load at their memory path. */
const CLAIMS_DOOR = "src/core/claims/index.ts";

/** The fixture preference the rendered active body carries. */
const RENDERED_MEMORY_MARKER = CONCISE_PREFERENCE_ID;

interface HookOutput {
  readonly hookSpecificOutput?: { readonly additionalContext?: string };
}

/** The hook entries in event order with the measured figure of each. */
const HOOKS: ReadonlyArray<HookPin> = [
  // Measured on the inline capture route: the fixture hook disables deferred
  // capture so no worker outlives the traced process, and the inline route
  // loads the same figure (670) as the default deferred route at its exit.
  { name: "session-capture", event: "UserPromptSubmit", pin: 670 },
  { name: "recall-inject", event: "UserPromptSubmit", pin: 563 },
  { name: "nav-inject", event: "UserPromptSubmit", pin: 543 },
  { name: "neighbour-updates", event: "UserPromptSubmit", pin: 575 },
  { name: "counterparty-brief", event: "UserPromptSubmit", pin: 257 },
  { name: "pulse-reply", event: "UserPromptSubmit", pin: 551 },
  { name: "reground-deliver", event: "UserPromptSubmit", pin: 165 },
  { name: "post-write-reminder", event: "PostToolUse", pin: 84 },
  { name: "subagent-inject", event: "PostToolUse", pin: 688 },
  {
    name: "subagent-inject",
    event: "SubagentStart",
    pin: 734,
    route: "sub-agent delivery",
    extra: { agent_id: "hook-load-pin-agent" },
    reaches: CLAIMS_DOOR,
    rendersMemory: true,
  },
  { name: "pretool-orient", event: "PreToolUse", pin: 219 },
  { name: "pretool-host-backup", event: "PreToolUse", pin: 74 },
  { name: "pulse-gate", event: "PreToolUse", pin: 76 },
  {
    name: "active-inject",
    event: "SessionStart",
    pin: 1015,
    reaches: CLAIMS_DOOR,
    rendersMemory: true,
  },
  { name: "gap-agenda", event: "SessionStart", pin: 243 },
  { name: "backlog-nudge", event: "SessionStart", pin: 176 },
  { name: "log-catchup", event: "SessionStart", pin: 230 },
  { name: "view-render", event: "SessionStart", pin: 504 },
  { name: "stop-log-guardrail", event: "Stop", pin: 527 },
  { name: "answer-quote-check", event: "Stop", pin: 272 },
  { name: "hygiene-digest", event: "Stop", pin: 165 },
  { name: "stop-advisory-deliver", event: "Stop", pin: 97 },
  { name: "pulse-session-end", event: "SessionEnd", pin: 542 },
  { name: "gap-promote", event: "SessionEnd", pin: 558 },
];

const SESSION_ID = "hook-load-pin-session";
const PROMPT = "Review the current notes.";
const TOOL_NAME = "Write";

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-hook-load-template-");
});
async function removeFresh(): Promise<void> {
  const deadline = Date.now() + TEARDOWN_WAIT_BUDGET_MS;
  let failure: unknown;
  for (const f of fresh.splice(0)) {
    try {
      // A SessionStart on an initialised store-only vault with no search
      // index spawns a detached reindex that reads and writes the fixture;
      // wait for it to finish before removing the tree.
      await waitForSelfHealChildren(f.vault, Math.max(0, deadline - Date.now()));
    } catch (error) {
      failure ??= error;
    } finally {
      rmSync(f.root, REMOVE_TREE);
    }
  }
  if (failure !== undefined) throw failure;
}

afterEach(async () => {
  // The suite pins the mocked clock for the traces; the wait's deadline is
  // wall time, so teardown runs on the real clock and restores the pin.
  setSystemTime();
  try {
    await removeFresh();
  } finally {
    setSystemTime(new Date(ROUTE_NOW_ISO));
  }
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, REMOVE_TREE);
});

function newFixture(): Fixture {
  const f = copyFixture(template);
  fresh.push(f);
  return f;
}

/**
 * The child hook's environment: the fixture's own paths plus the
 * background switches that keep a hook from starting workers (the
 * deferred capture, refresh, repair, migration, dream and fresh index)
 * that would outlive it and hold files in the fixture on Windows. A
 * SessionStart's self-heal reindex still starts; the teardown waits for
 * it before removing the tree.
 */
function hookEnv(f: Fixture): Record<string, string> {
  return {
    ...homeEnv(f.root),
    ...envFor(f),
    HOME: f.root,
    OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0",
    ...lingerGuardEnv(),
  };
}

function payloadFor(hook: HookPin, f: Fixture): string {
  const payload: Record<string, unknown> = {
    hook_event_name: hook.event,
    session_id: SESSION_ID,
    cwd: f.root,
  };
  if (hook.event === "UserPromptSubmit") payload["prompt"] = PROMPT;
  if (hook.event === "PostToolUse" || hook.event === "PreToolUse") {
    payload["tool_name"] = TOOL_NAME;
    payload["tool_input"] = { file_path: join(f.vault, "Brain", "note.md") };
  }
  return JSON.stringify({ ...payload, ...hook.extra });
}

describe("the load pins of the hook entries", () => {
  for (const hook of HOOKS) {
    const label = hook.route === undefined ? hook.name : `${hook.name} (${hook.route})`;
    test(`${label} loads within its pinned figure`, () => {
      const f = newFixture();
      const trace = traceHookEntry(
        hook.name,
        payloadFor(hook, f),
        hookEnv(f),
        REPO_ROOT,
        ROUTE_NOW_ISO,
      );
      expect(trace.exitCode).toBe(0);
      const files = trace.files;
      console.log(`${label} loads ${files.length} src files`);
      if (hook.reaches !== undefined) expect(files).toContain(hook.reaches);
      if (hook.rendersMemory === true) {
        expect(trace.stdout.trim()).not.toBe("");
        const output = JSON.parse(trace.stdout) as HookOutput;
        expect(output.hookSpecificOutput?.additionalContext ?? "").toContain(
          RENDERED_MEMORY_MARKER,
        );
      }
      expect(files.length).toBeLessThanOrEqual(hook.pin);
    });
  }
});
