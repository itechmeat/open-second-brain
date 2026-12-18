import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * `o2b brain pulse name` (change pulse-project-names, design D2 and D7;
 * spec `pulse-board` "The owner names a project from a terminal"): the
 * owner sets and clears a project's display name, the project named by
 * its letters, its folder name or its id, never by a display name; every
 * refusal exits 1 with nothing written, a usage error exits 2, and a
 * child session is refused.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_STREAM, SESSION_ROLE_ENV } from "../../src/core/pulse/constants.ts";
import { pulseWrite } from "../../src/core/pulse/handler.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { parseHlc } from "../../src/core/store-engine/index.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { partitionDir } from "../../src/core/store/store-paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { claimAndItem } from "../core/pulse/fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
let parent: string;
let env: Record<string, string>;
beforeEach(() => {
  parent = mkTemp("o2b-pulse-name-cli-");
  const config = join(parent, "config.yaml");
  writeFileSync(config, "agent_name: owner-agent\n");
  env = {
    [STORE_ROOT_ENV]: join(parent, "store"),
    O2B_DEVICE_ID: "dev-a",
    HOME: join(parent, "home"),
    XDG_STATE_HOME: join(parent, "state"),
    LOCALAPPDATA: join(parent, "state"),
    OPEN_SECOND_BRAIN_CONFIG: config,
  };
});
afterEach(() => rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const o2b = (args: ReadonlyArray<string>, extra: Record<string, string> = {}) =>
  runCli(["brain", "pulse", ...args], { env: { ...env, ...extra } });

/** Run `fn` with this test's machine environment, as an agent's server would. */
function onMachine<T>(fn: () => T): T {
  const saved = new Map(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** Raise a notice from the repository whose folder is named `folder`. */
function raise(folder: string, summary: string): void {
  const answer = onMachine(() =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          project: repoProject(folder),
          agent: "agent-1",
          session: null,
          authority: "agent",
        },
        configPath: defaultConfigPath(),
      },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }),
    ),
  );
  if (answer.status !== "ok") throw new Error(`raise refused: ${JSON.stringify(answer)}`);
}

const nameRecords = () =>
  readStreamRecords(env[STORE_ROOT_ENV]!, "shared", { stream: "settings" }).records.filter(
    (r) => r.body["key"] === "pulse.project_names",
  );

/** The groups of `o2b brain pulse --json`: key, display name, letters and the record's id. */
async function groups(): Promise<
  Array<{ project: string; project_name: string | null; letters: string }>
> {
  const result = await o2b(["--json"]);
  expect(result.returncode).toBe(0);
  const answer = JSON.parse(result.stdout) as {
    groups: Array<{
      project: string;
      project_name: string | null;
      items: Array<{ token: string }>;
    }>;
  };
  return answer.groups.map((g) => ({
    project: g.project,
    project_name: g.project_name,
    letters: (g.items[0]?.token ?? "").replace(/\d+$/, ""),
  }));
}

/** A board with project my-app (folder My-App), site, and the unadopted 2.2.0 group zz. */
async function board(): Promise<Record<string, string>> {
  const init = await runCli(["store", "init", "--partitions", "shared,private", "--json"], { env });
  expect(init.returncode).toBe(0);
  raise("My-App", "Which database?");
  raise("site", "Ship the page?");
  for (const r of claimAndItem({
    at: Date.now() - 3_600_000,
    device: "dev-old",
    project: "zz",
    kind: "notice",
  }).records) {
    const month = new Date(parseHlc(r.hlc)!.physical).toISOString().slice(0, 7);
    const dir = join(partitionDir(env[STORE_ROOT_ENV]!, "shared"), PULSE_STREAM, r.device);
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(r)}\n`);
  }
  return Object.fromEntries((await groups()).map((g) => [g.project, g.letters] as const));
}

describe("o2b brain pulse name", () => {
  test("sets the name trimmed once and prints one line naming the letters", async () => {
    const letters = await board();
    const result = await o2b(["name", "my-app", "  My App  "]);
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    expect(result.stdout).toBe(`project ${letters["my-app"]} is shown as My App\n`);
    expect(
      nameRecords().map((r) => [r.body["entry"], r.body["present"], r.body["authority"]]),
    ).toEqual([["my-app My App", true, "human"]]);
    expect((await groups()).find((g) => g.project === "my-app")?.project_name).toBe("My App");
  });

  test("--json answers status, key, letters and name, no language; --clear removes it", async () => {
    const letters = await board();
    const set = await o2b(["name", "my-app", "My App", "--json"]);
    expect(JSON.parse(set.stdout)).toEqual({
      ok: true,
      status: "ok",
      key: "my-app",
      letters: letters["my-app"],
      name: "My App",
    });
    const cleared = await o2b(["name", "my-app", "--clear", "--json"]);
    expect(cleared.returncode).toBe(0);
    expect(JSON.parse(cleared.stdout)).toEqual({
      ok: true,
      status: "ok",
      key: "my-app",
      letters: letters["my-app"],
      name: null,
    });
    expect(nameRecords().at(-1)?.body).toMatchObject({ entry: "my-app", present: false });
    expect((await groups()).find((g) => g.project === "my-app")?.project_name).toBeNull();
    const text = await o2b(["name", "site", "Main Site"]);
    expect(text.returncode).toBe(0);
    const clearedText = await o2b(["name", letters["site"]!, "--clear"]);
    expect(clearedText.stdout).toBe(`project ${letters["site"]} is shown by its key again\n`);
  });

  test("a -- before the name sets a name that starts with -; bare --clear still clears", async () => {
    const letters = await board();
    // After `--` every word is positional, so a flag-like name is set.
    for (const name of ["--clear", "--json", "-x"]) {
      const result = await o2b(["name", "my-app", "--", name]);
      expect({ name, code: result.returncode, stderr: result.stderr }).toEqual({
        name,
        code: 0,
        stderr: "",
      });
      expect(result.stdout).toBe(`project ${letters["my-app"]} is shown as ${name}\n`);
      expect(nameRecords().at(-1)?.body).toMatchObject({ entry: `my-app ${name}`, present: true });
    }
    expect((await groups()).find((g) => g.project === "my-app")?.project_name).toBe("-x");
    // Without `--`, `--clear` is still the flag and clears the name.
    const cleared = await o2b(["name", "my-app", "--clear"]);
    expect(cleared.returncode).toBe(0);
    expect(cleared.stdout).toBe(`project ${letters["my-app"]} is shown by its key again\n`);
    expect((await groups()).find((g) => g.project === "my-app")?.project_name).toBeNull();
  });

  test("the project is named by its letters, its folder name or its id", async () => {
    const letters = await board();
    expect((await o2b(["name", letters["my-app"]!, "By Letters"])).returncode).toBe(0);
    expect((await o2b(["name", "My-App", "By Folder"])).returncode).toBe(0);
    const id = (
      JSON.parse((await o2b(["order", "my-app", "--json"])).stdout) as {
        order: Array<{ id: string }>;
      }
    ).order[0]!.id;
    expect((await o2b(["name", id, "By Id"])).returncode).toBe(0);
    expect(nameRecords().map((r) => r.body["entry"])).toEqual([
      "my-app By Letters",
      "my-app By Folder",
      "my-app By Id",
    ]);
  });

  test("refusals exit 1 with their reason and write nothing", async () => {
    await board();
    const cases: ReadonlyArray<readonly [ReadonlyArray<string>, string]> = [
      [["name", "nosuch", "X"], "unknown-project"],
      [["name", "q", "Elsewhere"], "not-a-project"],
      [["name", "outside", "Elsewhere"], "not-a-project"],
      [["name", "zz", "Elsewhere"], "not-a-project"],
      [["name", "my-app", "n".repeat(65)], "invalid-name"],
      [["name", "my-app", "My‮App"], "invalid-name"],
      [["name", "my-app", "<private>x</private> App"], "invalid-name"],
    ];
    for (const [args, reason] of cases) {
      const result = await o2b(args);
      expect({ args, code: result.returncode }).toEqual({ args, code: 1 });
      expect(result.stderr).toContain(reason);
      const json = await o2b([...args, "--json"]);
      expect(json.returncode).toBe(1);
      expect(JSON.parse(json.stdout)).toMatchObject({ status: "refused", reason });
    }
    expect((await o2b(["name", "my-app", "n".repeat(65)])).stderr).toContain(
      "at most 64 code points",
    );
    expect(nameRecords()).toEqual([]);
  });

  test("a name and --clear together, or neither, is a usage error", async () => {
    await board();
    expect((await o2b(["name", "my-app", "My App", "--clear"])).returncode).toBe(2);
    expect((await o2b(["name", "my-app"])).returncode).toBe(2);
    expect((await o2b(["name"])).returncode).toBe(2);
    expect(nameRecords()).toEqual([]);
  });

  test("a child session is refused with exit 1 and nothing is written", async () => {
    await board();
    const child = await o2b(["name", "my-app", "My App"], { [SESSION_ROLE_ENV]: "child" });
    expect(child.returncode).toBe(1);
    expect(child.stderr).toContain("child-session");
    expect(nameRecords()).toEqual([]);
  });

  test("a display name is never an address: checkpoint --project by the name alone is refused", async () => {
    await board();
    // A name that keys to no group: `My App` would name my-app by the key rule of the word.
    expect((await o2b(["name", "my-app", "Shop"])).returncode).toBe(0);
    const result = await o2b(["checkpoint", "release 3", "--project", "Shop"]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("(--project)");
  });
});

describe("the selectors of rename and checkpoint --project (docs/cli-reference.md)", () => {
  test("rename takes the current letters or the key, checkpoint --project the key or the current letters; neither takes an id", async () => {
    const letters = await board();
    const id = (
      JSON.parse((await o2b(["order", "my-app", "--json"])).stdout) as {
        order: Array<{ id: string }>;
      }
    ).order[0]!.id;
    expect((await o2b(["rename", id, "mx"])).returncode).toBe(1);
    expect((await o2b(["rename", "My-App", "mx"])).returncode).toBe(1);
    expect((await o2b(["rename", "my-app", "mx"])).returncode).toBe(0);
    expect((await o2b(["rename", "mx", "mz"])).returncode).toBe(0);
    expect((await o2b(["rename", letters["my-app"]!, "mq"])).returncode).toBe(1);
    expect((await o2b(["checkpoint", "release 3", "--project", id])).returncode).toBe(1);
    for (const word of ["my-app", "My-App", "mz", "q"]) {
      // oxlint-disable-next-line no-await-in-loop -- one command at a time
      const result = await o2b(["checkpoint", "release 3", "--project", word]);
      expect({ word, code: result.returncode }).toEqual({ word, code: 0 });
    }
  });
});
