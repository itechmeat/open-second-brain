import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Replies by a token that named two items (design D2 "Seven days after a
 * renumber", D5.3; spec `pulse-board` "A renumbered item is marked for
 * seven days", "The owner works the board from a terminal"; spec
 * `pulse-session` "A displaced number"; scenario A4).
 *
 * Two machines raise `snb4` at once; after the sync and the renumber the
 * later item is `snb5`, marked "was `snb4`" for seven days. During those
 * days `snb4` names both items: the prompt hook lists them, the tool
 * refuses a change by it and lists them on a read, the command exits 1
 * listing them and naming `--item`; nothing is recorded. `snb5` names the
 * renumbered item, and `answer --item <id> snb4` records on the holder.
 * Eight days later `snb4` names its holder alone again. No page shows a
 * device id.
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { pulseRead, pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../../helpers/hook-linger.ts";
import { homeEnv } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import {
  deliver,
  foldOn,
  itemOf,
  machines,
  o2bOn,
  raiseOn,
  recordsOn,
  snapshotOn,
  writeOn as writeOnRaw,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { on } from "./fixtures/store-on.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import type { PulseWriteAnswer, PulseWriteInput } from "../../../src/core/pulse/handler.ts";

/** A write on `m` whose changes of an item carry the fixture's change text (design D15). */
const writeOn = (m: Machine, caller: PulseCaller, input: PulseWriteInput): PulseWriteAnswer =>
  writeOnRaw(m, caller, withChangeText(input));

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "hooks",
  "pulse-reply.ts",
);
const DAY = 86_400_000;
const mkTemp = tempDirs();

const stores: TestStore[] = [];
afterEach(() => {
  setSystemTime();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const SNB = repoProject("sample-notes-box");
const caller: PulseCaller = {
  project: SNB,
  agent: "agent-1",
  // A session of its own: its work lines are kept per session (design D11).
  session: "collision-cli-session",
  authority: "agent",
};

interface Collided {
  readonly a: Machine;
  readonly b: Machine;
  /** The holder of `snb4`, raised on a. */
  readonly holder: string;
  /** The item renumbered from `snb4` to `snb5`, raised on b. */
  readonly moved: string;
}

/**
 * Two machines that each raised `snb4`, synced, and the renumber appended
 * by a write on b and delivered to a. With `at`, every record carries that
 * time (the clock is put back afterwards).
 */
function collided(at?: number): Collided {
  if (at !== undefined) setSystemTime(new Date(at));
  try {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    for (const summary of ["one", "two", "three"]) raiseOn(a, caller, summary);
    deliver(a, b);
    expect(raiseOn(a, caller, "holder of the number")).toBe("snb4");
    expect(raiseOn(b, caller, "moved to the next number")).toBe("snb4");
    deliver(a, b);
    deliver(b, a);
    expect(writeOn(b, caller, { lines: { now: "board work" } }).status).toBe("ok");
    deliver(b, a);
    const fold = foldOn(b);
    const holder = itemOf(fold, "holder of the number");
    const moved = itemOf(fold, "moved to the next number");
    return { a, b, holder: holder.id, moved: moved.id };
  } finally {
    setSystemTime();
  }
}

/** The working folder of a session of the project: a repository named like it. */
function projectDir(): string {
  const dir = join(mkTemp("o2b-pulse-cli-work-"), "sample-notes-box");
  mkdirSync(join(dir, ".git"), { recursive: true });
  return dir;
}

/** The prompt hook run on machine `m` with `prompt`, from `cwd`; the text it injects. */
async function hook(m: Machine, prompt: string, cwd: string): Promise<string> {
  const parent = mkTemp("o2b-pulse-cli-hook-");
  const vault = join(parent, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(parent, "home"), { recursive: true });
  const proc = Bun.spawn(["bun", "run", HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(join(parent, "home")),
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      VAULT_DIR: vault,
      OPEN_SECOND_BRAIN_STORE_ROOT: m.root,
      O2B_DEVICE_ID: m.device,
      ...lingerGuardEnv(),
    },
  });
  proc.stdin.write(
    JSON.stringify({
      hook_event_name: "UserPromptSubmit",
      session_id: "collision-session",
      cwd,
      prompt,
    }),
  );
  await proc.stdin.end();
  const [stdout] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  expect(await proc.exited).toBe(0);
  return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;
}

/** `o2b brain pulse <args>` on machine `m`, as the owner. */
const o2b = (m: Machine, args: ReadonlyArray<string>) =>
  o2bOn(m, args, mkTemp("o2b-pulse-cli-run-"));

const stateOf = (m: Machine, id: string): string => foldOn(m).items.get(id)!.state;

function noDevice(m: Machine): void {
  const page = renderPulsePage(snapshotOn(m));
  expect(page).not.toMatch(/dev-[ab]/);
  expect(page).not.toContain("@");
}

describe("within seven days of a renumber", () => {
  test("the hook lists both items for =snb4 and records nothing", async () => {
    const c = collided();
    const before = recordsOn(c.b).length;
    const text = await hook(c.b, "=snb4 yes", projectDir());
    expect(text).toContain("snb4 (project sample-notes-box, raised ");
    expect(text).toContain("snb5 (project sample-notes-box, raised ");
    expect(text).toContain("holder of the number");
    expect(text).toContain("moved to the next number");
    expect(recordsOn(c.b).length).toBe(before);
    noDevice(c.a);
    noDevice(c.b);
  });

  test("the hook names the renumbered item for =snb5", async () => {
    const c = collided();
    const text = await hook(c.b, "=snb5 yes", projectDir());
    expect(text).toContain(
      '=snb5 (notice, open, project sample-notes-box), summary "moved to the next',
    );
    expect(text).not.toContain("holder of the number");
  });

  test("the tool refuses a change by snb4 and lists both on a read", () => {
    const c = collided();
    const before = recordsOn(c.b).length;
    const answer = on(c.b.root, c.b.device, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
        withChangeText({ changes: [{ action: "close", number: "snb4" }] }),
      ),
    );
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ field: "number", reason: "invalid" }],
    });
    expect(recordsOn(c.b).length).toBe(before);
    const read = on(c.b.root, c.b.device, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
        { tokens: ["snb4"] },
      ),
    );
    expect(read.status).toBe("ok");
    // Both are open notices, listed from the newest number to the oldest (change pulse-notices).
    expect("items" in read ? read.items.map((i) => [i.token, i.summary]) : null).toEqual([
      ["snb5", "moved to the next number"],
      ["snb4", "holder of the number"],
    ]);
  });

  test("the command exits 1 for snb4, lists both and names --item; snb5 and --item record", async () => {
    const c = collided();
    const before = recordsOn(c.b).length;
    const refused = await o2b(c.b, ["answer", "snb4", "yes"]);
    expect(refused.returncode).toBe(1);
    const said = refused.stdout + refused.stderr;
    for (const part of [
      "snb4 (project sample-notes-box, raised ",
      "snb5 (project sample-notes-box, raised ",
      "holder of the number",
      "moved to the next number",
      c.holder,
      c.moved,
      "--item",
    ]) {
      expect(said).toContain(part);
    }
    expect(recordsOn(c.b).length).toBe(before);

    expect((await o2b(c.b, ["answer", "snb5", "use the second"])).returncode).toBe(0);
    expect(stateOf(c.b, c.moved)).toBe("answered");
    expect(stateOf(c.b, c.holder)).toBe("open");

    const chosen = await o2b(c.b, ["answer", "--item", c.holder, "snb4", "use the first"]);
    expect({ code: chosen.returncode, stderr: chosen.stderr }).toEqual({ code: 0, stderr: "" });
    expect(stateOf(c.b, c.holder)).toBe("answered");
    noDevice(c.b);
  });

  test("--item that snb4 does not name is refused naming --item, and nothing is written", async () => {
    const c = collided();
    const before = recordsOn(c.b).length;
    const other = await o2b(c.b, ["answer", "--item", c.moved, "snb5", "fine"]);
    expect(other.returncode).toBe(0);
    const wrong = await o2b(c.b, ["answer", "--item", c.moved, "snb1", "no"]);
    expect(wrong.returncode).toBe(1);
    expect(wrong.stderr).toContain("(--item)");
    expect(recordsOn(c.b).length).toBe(before + 1);
  });
});

describe("eight days after a renumber", () => {
  test("=snb4 and the command name the holder alone again", async () => {
    const c = collided(Date.now() - 8 * DAY - 60_000);
    const text = await hook(c.b, "=snb4 yes", projectDir());
    expect(text).toContain(
      '=snb4 (notice, open, project sample-notes-box), summary "holder of the number',
    );
    expect(text).not.toContain("moved to the next number");

    expect((await o2b(c.b, ["answer", "snb4", "use the first"])).returncode).toBe(0);
    expect(stateOf(c.b, c.holder)).toBe("answered");
    expect(stateOf(c.b, c.moved)).toBe("open");
    noDevice(c.b);
  });
});
