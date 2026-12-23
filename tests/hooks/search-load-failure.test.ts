/**
 * A hook and the load of its search groups: a disabled hook asks for no
 * group, and a group that cannot be loaded fails the hook open: exit code
 * zero, nothing for the host, and its process ceiling cancelled.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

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
  /** What the payload carries beside the fields every event has. */
  readonly extra?: Readonly<Record<string, unknown>>;
  /** The payload names a transcript in which the session wrote a note. */
  readonly wroteNote?: boolean;
  /** The hook runs without a process ceiling. */
  readonly armsNoCeiling?: boolean;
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
    name: "subagent-inject",
    launch: (options) => runWithRefusedLoad("hooks/subagent-inject.ts", [], ["*"], options),
    event: "SubagentStart",
    extra: { agent_id: "refused-load-agent", agent_type: "general-purpose" },
    armsNoCeiling: true,
  },
  {
    name: "hygiene-digest",
    launch: (options) => runWithRefusedLoad("hooks/hygiene-digest.ts", [], ["*"], options),
    event: "Stop",
    flag: "OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED",
    wroteNote: true,
    armsNoCeiling: true,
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
        ...hook.extra,
        ...(hook.wroteNote === true ? { transcript_path: noteTranscript(f) } : {}),
      }),
  });
}

/** A transcript in which the session wrote one note of the vault. */
function noteTranscript(f: Fixture): string {
  const folder = join(f.root, ".claude", "projects", "example");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "session.jsonl");
  const input = { file_path: join(f.vault, "Brain", "note.md"), content: "An example." };
  const content = [{ type: "tool_use", id: "example", name: "Write", input }];
  const rows = [
    { type: "user", message: { role: "user", content: "Review the current notes." } },
    { type: "assistant", message: { role: "assistant", content } },
  ];
  writeFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
  return path;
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
      if (hook.armsNoCeiling === true) expect(result.ceilings).toBe(0);
      else expect(result.ceilings).toBeGreaterThan(0);
      expect(result.ceilingsLeft).toBe(0);
    });
  }
});

test("a prompt whose recall could not be loaded leaves an error decision in the audit", async () => {
  await run(
    HOOKS.find((row) => row.name === "recall-inject")!,
    true,
  );
  const root = fresh.at(-1)!.root;
  const audited = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".jsonl"))
    .flatMap((path) => readFileSync(join(root, path), "utf8").split("\n"))
    .filter((line) => line.includes('"recall_inject_decision"'));
  expect(audited).toHaveLength(1);
  expect(JSON.parse(audited[0]!)).toMatchObject({ ok: false, details: { decision: "error" } });
});
