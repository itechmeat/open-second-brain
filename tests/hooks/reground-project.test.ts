/**
 * Whom a queued part of a start text may reach (change lighter-faster-context,
 * design D13 and D14): the parts hold the rules and the pinned note of the
 * project the session started in, so they go to work in that project alone.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  beginInjectionEpoch,
  LEDGER_KEY_REGROUND,
  readActiveDelivered,
  readActiveEmittedPaths,
} from "../../hooks/lib/injection-ledger.ts";
import { REGROUND_QUEUE_VERSION } from "../../hooks/lib/reground-marks.ts";
import {
  hookStateFilePath,
  readHookStamp,
  updateHookState,
} from "../../hooks/lib/session-state.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { hookAuditDir } from "../../src/core/state/machine-state-paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { writeEditPreload } from "../helpers/edit-preload.ts";
import { SUBJECTS, ruledBrain, type RuledBrain } from "../helpers/ruled-brain.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SESSION = "reground-project-0001";
const SPLIT = {
  OPEN_SECOND_BRAIN_REGROUND_PARTS_ENABLED: "true",
  OPEN_SECOND_BRAIN_REGROUND_PART_CHARS: "2000",
};
const LEFT_BEHIND = "was kept by an earlier version and is not delivered";

let brain: RuledBrain;

beforeEach(() => {
  brain = ruledBrain();
  // Long enough that the rule about `alpha` waits in a later part.
  brain.writeRules(
    [...Object.keys(SUBJECTS).filter((id) => id !== "pref-of-alpha"), "pref-of-alpha"],
    "Keep it plain and say what it is for. ".repeat(20).trim(),
  );
});

afterEach(async () => {
  await waitForSelfHealChildren(brain.vault);
  rmSync(brain.parent, { recursive: true, force: true });
});

const start = (cwd: string, env: Record<string, string> = SPLIT): Promise<string> =>
  brain.runHook(
    "active-inject",
    {
      hook_event_name: "SessionStart",
      source: "startup",
      session_id: SESSION,
      transcript_path: `/home/u/.claude/projects/p/${SESSION}.jsonl`,
      cwd,
    },
    env,
  );

const event = (cwd: string, env: Record<string, string> = {}): Promise<string> =>
  brain.runHook(
    "reground-deliver",
    { hook_event_name: "PostToolUse", tool_name: "Read", session_id: SESSION, cwd },
    { ...SPLIT, ...env },
  );

const queue = (): Record<string, unknown> | undefined =>
  readHookStamp(brain.vault, SESSION, LEDGER_KEY_REGROUND)?.data;

/** Everything the events of a folder are handed, one part per event. */
async function drain(cwd: string): Promise<string> {
  const parts: string[] = [];
  for (let part = await event(cwd); part !== ""; part = await event(cwd)) parts.push(part);
  return parts.join("\n");
}

/** A git checkout named `api` with this remote. */
function checkout(place: string, remote: string): string {
  const dir = join(brain.parent, place, "api");
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "remote", "add", "origin", remote]);
  return dir;
}

/** Where the hook has read the scoped rules of the folder, the first thing of a project it reads. */
const SCOPED_RULES_READ = {
  file: "hooks/lib/active-context.ts",
  anchor:
    'if (block.length === 0) return "";\n  meter.sources.push({\n    name: SOURCE_SCOPED_RULES',
};
/** Where the rules are bound to the project, before the parts are queued. */
const RULES_BOUND = {
  file: "hooks/lib/rules-for-reader.ts",
  anchor: "return {\n    chooseRules:",
};

/** The variables of a start under which `change` runs in the hook's process at that place. */
function changedMidway(change: string, { file, anchor } = RULES_BOUND): Record<string, string> {
  const preload = writeEditPreload(
    join(brain.parent, "midway.ts"),
    file,
    anchor,
    `const fs = process.getBuiltinModule("node:fs");\n  ${change};\n  ${anchor}`,
  );
  return { ...SPLIT, BUN_OPTIONS: `--preload=${preload}` };
}

function audited(action: string): number {
  const dir = hookAuditDir(brain.vault);
  return readdirSync(dir)
    .flatMap((name) => readFileSync(join(dir, name), "utf8").split("\n"))
    .filter((line) => line.includes(`"${action}"`)).length;
}

test("the version of a queue is raised with the version of the choice of rules", async () => {
  const { RULE_CHOICE_VERSION } = await openRules().groups("choice");
  expect({ choice: RULE_CHOICE_VERSION, queue: REGROUND_QUEUE_VERSION }).toEqual({
    choice: 2,
    queue: 2,
  });
});

describe("a queued part of a start text", () => {
  test("waits while the session works in another project, and follows it back", async () => {
    const first = await start(brain.project("alpha"));
    expect(first).toContain("part 1 of");
    expect(first).not.toContain("pref-of-alpha");

    const before = queue();
    expect(await event(brain.project("beta"))).toBe("");
    expect(await event(brain.parent)).toBe("");
    expect(queue()).toEqual(before);

    expect(await drain(brain.project("alpha"))).toContain("pref-of-alpha");
  });

  test("does not reach a repository of the same name with another address", async () => {
    await start(checkout("one", "https://one.example/team/api.git"));
    expect(queue()).toBeDefined();
    expect(await event(checkout("two", "https://two.example/team/api.git"))).toBe("");
    // Another clone of the same address is the same project.
    expect(await event(checkout("again", "git@one.example:team/api.git"))).toContain("part 2 of");
  });

  test("goes to any folder when the session started outside every project", async () => {
    await start(brain.parent);
    expect(queue()).toBeDefined();
    expect(await event(brain.project("beta"))).toContain("part 2 of");
  });

  test("is not kept when the folder is no project any more by the time it is queued", async () => {
    const dir = checkout("one", "https://one.example/team/api.git");
    const git = JSON.stringify(join(dir, ".git"));
    const text = await start(dir, changedMidway(`fs.renameSync(${git}, ${git} + "-gone")`));
    expect(text).toContain("pref-");
    expect(text).not.toContain("part 1 of");
    expect(queue()).toBeUndefined();
    expect(await event(brain.project("beta"))).toBe("");
  });

  test("is not kept when the folder is no project any more once its scoped rules were read", async () => {
    const rules = join(brain.vault, "Brain", "standing-rules");
    mkdirSync(join(rules, "project"), { recursive: true });
    writeFileSync(
      join(brain.vault, "Brain", "standing-rules.md"),
      `${"Say what a change is for. ".repeat(66).trim()}\n`,
    );
    writeFileSync(join(rules, "project", "api.md"), `${"A rule of the api. ".repeat(27).trim()}\n`);
    const dir = checkout("one", "https://one.example/team/api.git");
    const git = JSON.stringify(join(dir, ".git"));
    const change = `fs.renameSync(${git}, ${git} + "-gone")`;
    const text = await start(dir, changedMidway(change, SCOPED_RULES_READ));
    expect(text).toContain("A rule of the api.");
    expect(text).not.toContain("part 1 of");
    expect(queue()).toBeUndefined();
    expect(await event(brain.project("beta"))).toBe("");
  });

  test("is not kept when the folder is of another project by the time it is queued", async () => {
    const dir = checkout("one", "https://one.example/team/api.git");
    const config = join(dir, ".git", "config");
    const other = readFileSync(config, "utf8").replace("one.example", "two.example");
    const text = await start(
      dir,
      changedMidway(`fs.writeFileSync(${JSON.stringify(config)}, ${JSON.stringify(other)})`),
    );
    expect(text).not.toContain("part 1 of");
    expect(queue()).toBeUndefined();
  });

  test("is not made where the origin of the project is not certain", async () => {
    brain.writeRules(
      Object.keys(SUBJECTS),
      "Keep it plain and say what it is for. ".repeat(60).trim(),
    );
    writeFileSync(
      join(brain.vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nactive:\n  inject_budget_chars: 20000\n",
    );
    const text = await start(checkout("odd", "https://one.example/team/../api.git"));
    // Sized for one text from the start, and not a long one cut at its end.
    expect(text).not.toContain("part 1 of");
    expect(text).toContain("rule lines");
    expect(text).not.toContain("to fit the host's context limit");
    expect(queue()).toBeUndefined();
  });

  test("goes to no declared child", async () => {
    await start(brain.project("alpha"));
    const before = queue();
    const child = { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" };
    expect(await event(brain.project("alpha"), child)).toBe("");
    expect(queue()).toEqual(before);
  });

  test("of an earlier project stays with it when the new start could not be recorded", async () => {
    await start(brain.project("alpha"));
    const before = queue();
    const lock = `${hookStateFilePath(brain.vault, SESSION)}.lock`;
    writeFileSync(lock, "held by another process\n");
    const second = await start(brain.project("beta"));
    rmSync(lock);
    expect(second).not.toContain("part 1 of");
    expect(queue()).toEqual(before);
    expect(await event(brain.project("beta"))).toBe("");
  });

  test("that is dropped leaves its rules to the recall and out of the quote check", async () => {
    await start(brain.project("alpha"));
    const own = "Brain/preferences/pref-of-alpha.md";
    expect(readActiveEmittedPaths(brain.vault, SESSION)).toContain(own);
    updateHookState(brain.vault, SESSION, (state) => {
      const { data } = state[LEDGER_KEY_REGROUND] as { data: Record<string, unknown> };
      data["marks"] = { ...(data["marks"] as object), version: REGROUND_QUEUE_VERSION - 1 };
      return { state, result: true };
    });
    expect(await event(brain.project("alpha"))).toContain(LEFT_BEHIND);
    const emitted = readActiveEmittedPaths(brain.vault, SESSION);
    expect(emitted).not.toContain(own);
    expect(emitted).not.toContain("Brain/active.md");
    // What the first part held stays.
    expect([...emitted]).toEqual([...readActiveDelivered(brain.vault, SESSION).keys()]);
    expect(emitted.size).toBeGreaterThan(0);
  });

  test("that an earlier version kept is dropped, and one line says so", async () => {
    expect(
      beginInjectionEpoch(brain.vault, SESSION, {
        epoch: "startup:1",
        emittedPaths: [],
        regroundParts: ["the note of beta", "more"],
        partCeilingChars: 9000,
      }),
    ).toBe(true);
    const told = await event(brain.project("alpha"));
    expect(told).toContain(LEFT_BEHIND);
    expect(told).toContain("`brain_context`");
    expect(told).not.toContain("the note of beta");
    expect(queue()).toBeUndefined();
    expect(await event(brain.project("alpha"))).toBe("");
    expect(audited("reground_queue_dropped")).toBe(1);
  });
});
