/**
 * A hook and the load of its search groups: a disabled hook asks for no
 * group, and a group that cannot be loaded fails the hook open: exit code
 * zero, nothing for the host, and its process ceiling cancelled.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { rmSync } from "node:fs";
import { basename } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { homeEnv } from "../helpers/platform.ts";
import { PROCESS_MARK_ENV } from "../helpers/process-mark.ts";
import {
  REFUSED_LOAD,
  runWithRefusedLoad,
  type RefusedLoadRun,
} from "../helpers/refused-search-load.ts";
import { copyFixture, envFor, makeFixture, type Fixture } from "../helpers/rules-output-fixture.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

type RunOptions = Parameters<typeof runWithRefusedLoad>[3];

interface HookRow {
  readonly name: string;
  /** Launches the hook with every group refused, naming its script by a literal path. */
  readonly launch: (options: RunOptions) => Promise<RefusedLoadRun>;
  readonly event: string;
  /** The switch of the hook, for the hooks that have one. */
  readonly flag?: string;
  /** What the hook says on stderr about a run that failed; silent without it. */
  readonly report?: string;
}

const HOOKS: ReadonlyArray<HookRow> = [
  {
    name: "neighbour-updates",
    launch: (options) => runWithRefusedLoad("hooks/neighbour-updates.ts", [], ["*"], options),
    event: "UserPromptSubmit",
    flag: "OPEN_SECOND_BRAIN_NEIGHBOUR_UPDATES_ENABLED",
  },
  {
    name: "recall-inject",
    launch: (options) => runWithRefusedLoad("hooks/recall-inject.ts", [], ["*"], options),
    event: "UserPromptSubmit",
    flag: "OPEN_SECOND_BRAIN_RECALL_INJECT_ENABLED",
  },
  {
    name: "nav-inject",
    launch: (options) => runWithRefusedLoad("hooks/nav-inject.ts", [], ["*"], options),
    event: "UserPromptSubmit",
    flag: "OPEN_SECOND_BRAIN_NAV_TIER_ENABLED",
  },
  {
    name: "gap-promote",
    launch: (options) => runWithRefusedLoad("hooks/gap-promote.ts", [], ["*"], options),
    event: "SessionEnd",
    flag: "OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED",
    report: `gap-promote: gap loop failed [Error] ${REFUSED_LOAD}\n`,
  },
  {
    name: "active-inject",
    launch: (options) => runWithRefusedLoad("hooks/active-inject.ts", [], ["*"], options),
    event: "SessionStart",
  },
  {
    name: "session-capture",
    launch: (options) => runWithRefusedLoad("hooks/session-capture.ts", [], ["*"], options),
    event: "UserPromptSubmit",
  },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  template = makeFixture("o2b-hook-refused-load-");
});
afterAll(() => {
  for (const f of [...fresh, template]) rmSync(f.root, { recursive: true, force: true });
});

function run(hook: HookRow, enabled: boolean, payload?: string): Promise<RefusedLoadRun> {
  const f = copyFixture(template);
  fresh.push(f);
  return hook.launch({
    cwd: f.root,
    env: {
      ...homeEnv(f.root),
      ...envFor(f),
      HOME: f.root,
      OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0",
      ...lingerGuardEnv(),
      [PROCESS_MARK_ENV]: basename(f.root),
      ...(hook.flag === undefined ? {} : { [hook.flag]: String(enabled) }),
    },
    input:
      payload ??
      JSON.stringify({
        hook_event_name: hook.event,
        session_id: "refused-load-session",
        cwd: f.root,
        prompt: "Review the current notes.",
      }),
  });
}

describe("a hook that is switched off asks for no search group", () => {
  for (const hook of HOOKS.filter((row) => row.flag !== undefined)) {
    test(hook.name, async () => {
      const result = await run(hook, false);
      expect(result.asked).toEqual([]);
      expect(result.exitCode).toBe(0);
    });
  }
});

describe("an event the hook does not serve asks for no search group", () => {
  for (const name of ["recall-inject", "nav-inject", "active-inject"]) {
    test(name, async () => {
      const hook = HOOKS.find((row) => row.name === name)!;
      const result = await run(hook, true, JSON.stringify({ hook_event_name: "PreCompact" }));
      expect(result.asked).toEqual([]);
      expect(result.exitCode).toBe(0);
    });
  }
});

describe("a search group that cannot be loaded fails the hook open", () => {
  for (const hook of HOOKS) {
    test(hook.name, async () => {
      const result = await run(hook, true);
      expect(result.asked).not.toEqual([]);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe("");
      expect(result.stderr).toBe(hook.report ?? "");
      expect(result.ceilings).toBeGreaterThan(0);
      expect(result.ceilingsLeft).toBe(0);
    });
  }
});
