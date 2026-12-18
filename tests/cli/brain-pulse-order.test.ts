import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * `o2b brain pulse order` (change pulse-project-order, design D4; spec
 * `pulse-board` "The owner orders the projects from a terminal"): the
 * owner's order of the projects by letters, name, id or `q`; an unknown
 * name refused with nothing written; a project named twice a usage
 * error; `--clear`; `--json`; refused in a child session.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PULSE_STREAM, SESSION_ROLE_ENV } from "../../src/core/pulse/constants.ts";
import { pulseWrite } from "../../src/core/pulse/handler.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { parseHlc } from "../../src/core/store-engine/index.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { listShards } from "../../src/core/store/shard-list.ts";
import { partitionDir } from "../../src/core/store/store-paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { claimAndItem } from "../core/pulse/fixtures/records.ts";
import { wordsOutsideLatin } from "../helpers/unicode-samples.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let parent: string;
let env: Record<string, string>;
beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-pulse-order-cli-"));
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

function raise(project: string | "outside", summary: string): void {
  const answer = onMachine(() =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          project: project === "outside" ? "outside" : repoProject(project),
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

/** The board's groups as `o2b brain pulse list --json` lists them: key and letters. */
async function listed(): Promise<Array<{ project: string; letters: string }>> {
  const result = await o2b(["list", "--json"]);
  expect(result.returncode).toBe(0);
  const answer = JSON.parse(result.stdout) as {
    groups: Array<{ project: string; items: Array<{ token: string }> }>;
  };
  return answer.groups.map((g) => ({
    project: g.project,
    letters: (g.items[0]?.token ?? "").replace(/\d+$/, ""),
  }));
}

const orderRecords = () =>
  readStreamRecords(env[STORE_ROOT_ENV]!, "shared", { stream: "settings" }).records.filter(
    (r) => r.body["key"] === "pulse.project_order",
  );

async function board(): Promise<Record<string, string>> {
  const init = await runCli(["store", "init", "--partitions", "shared,private", "--json"], { env });
  expect(init.returncode).toBe(0);
  raise("alpha", "first of alpha");
  raise("beta", "first of beta");
  raise("gamma", "first of gamma");
  raise("outside", "one outside");
  return Object.fromEntries((await listed()).map((g) => [g.project, g.letters] as const));
}

describe("o2b brain pulse order", () => {
  test("letters, a name and q set the order; the others follow; the line names the letters", async () => {
    const letters = await board();
    const result = await o2b(["order", letters["gamma"]!, "q", "alpha"]);
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    expect(result.stdout).toContain(
      `project order: ${letters["gamma"]}, q, ${letters["alpha"]}; the projects not named follow`,
    );
    expect((await listed()).map((g) => g.project)).toEqual([
      "gamma",
      "outside projects",
      "alpha",
      "beta",
    ]);
    expect(orderRecords()).toHaveLength(1);
    expect(orderRecords()[0]?.body["authority"]).toBe("human");
  });

  test("--json answers the order with each project's id, letters and name", async () => {
    const letters = await board();
    const result = await o2b(["order", letters["beta"]!, "--json"]);
    expect(result.returncode).toBe(0);
    const answer = JSON.parse(result.stdout) as {
      status: string;
      order: Array<{ id: string; letters: string; name: string }>;
    };
    expect(answer.status).toBe("ok");
    expect(answer.order.map((p) => [p.letters, p.name])).toEqual([[letters["beta"]!, "beta"]]);
    expect(answer.order[0]?.id).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  test("a name that is no project is refused with exit 1 and nothing written", async () => {
    const letters = await board();
    const result = await o2b(["order", letters["gamma"]!, "zz"]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("no project of the board is named zz");
    expect(orderRecords()).toEqual([]);
  });

  test("a project named twice and no project at all are usage errors", async () => {
    const letters = await board();
    const twice = await o2b(["order", letters["gamma"]!, "gamma"]);
    expect(twice.returncode).toBe(2);
    expect(twice.stderr).toContain("names gamma twice");
    const none = await o2b(["order"]);
    expect(none.returncode).toBe(2);
    expect(orderRecords()).toEqual([]);
  });

  test("--clear removes the order: the projects come back in their order of first appearance", async () => {
    const letters = await board();
    expect((await o2b(["order", letters["gamma"]!])).returncode).toBe(0);
    expect((await listed())[0]?.project).toBe("gamma");
    const cleared = await o2b(["order", "--clear"]);
    expect(cleared.returncode).toBe(0);
    expect(cleared.stdout).toContain("project order cleared");
    expect((await listed()).map((g) => g.project)).toEqual([
      "alpha",
      "beta",
      "gamma",
      "outside projects",
    ]);
  });

  test("a board that cannot be read whole refuses the command with exit 1, and nothing is written", async () => {
    const letters = await board();
    const shard = listShards(partitionDir(env[STORE_ROOT_ENV]!, "shared"), {
      stream: PULSE_STREAM,
    })[0]!;
    rmSync(shard.path);
    mkdirSync(shard.path);
    const result = await o2b(["order", letters["gamma"]!]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("incomplete-read");
    expect(result.stderr).toContain("could not be read whole");
    expect(orderRecords()).toEqual([]);
  });

  test("a group 2.2.0 wrote and nobody adopted is named by its key", async () => {
    await board();
    const now = Date.now();
    for (const r of claimAndItem({
      at: now - 3_600_000,
      device: "dev-old",
      project: "notes",
      kind: "notice",
    }).records) {
      const month = new Date(parseHlc(r.hlc)!.physical).toISOString().slice(0, 7);
      const dir = join(partitionDir(env[STORE_ROOT_ENV]!, "shared"), PULSE_STREAM, r.device);
      mkdirSync(dir, { recursive: true });
      appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(r)}\n`);
    }
    const result = await o2b(["order", "notes", "q"]);
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    expect(result.stdout).toContain("project order: notes, q;");
    expect((await listed()).map((g) => g.project).slice(0, 2)).toEqual([
      "notes",
      "outside projects",
    ]);
    expect(orderRecords()[0]?.body["value"]).toEqual(["old:notes", "outside"]);
  });

  test("a child session is refused with exit 1 and nothing is written", async () => {
    const letters = await board();
    const child = await o2b(["order", letters["gamma"]!], { [SESSION_ROLE_ENV]: "child" });
    expect(child.returncode).toBe(1);
    expect(child.stderr).toContain("child-session");
    expect(orderRecords()).toEqual([]);
  });
});

describe("the closure review of the order command (change pulse-project-order)", () => {
  /** A group 2.2.0 wrote under `key`, which nobody adopted. */
  function legacyGroup(key: string, device = "dev-old"): void {
    for (const r of claimAndItem({
      at: Date.now() - 3_600_000,
      device,
      project: key,
      kind: "notice",
    }).records) {
      const month = new Date(parseHlc(r.hlc)!.physical).toISOString().slice(0, 7);
      const dir = join(partitionDir(env[STORE_ROOT_ENV]!, "shared"), PULSE_STREAM, r.device);
      mkdirSync(dir, { recursive: true });
      appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(r)}\n`);
    }
  }

  test("a group of a key in another script is ordered by its key and by old:<key> (finding 3)", async () => {
    // A key of lowercase letters outside the Latin script: it has no ASCII form.
    const key = wordsOutsideLatin(1, 8, "lower")[0]!;
    await board();
    legacyGroup(key);
    const result = await o2b(["order", `old:${key}`, "q"]);
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    expect(orderRecords()[0]?.body["value"]).toEqual([`old:${key}`, "outside"]);
    expect((await listed()).map((g) => g.project).slice(0, 2)).toEqual([key, "outside projects"]);
    expect((await o2b(["order", key])).returncode).toBe(0);
    expect(orderRecords().at(-1)?.body["value"]).toEqual([`old:${key}`]);
  });

  test("an explicit old:<key> names the old group before a project whose folder bears that name (finding 5)", async () => {
    await board();
    legacyGroup("notes");
    raise("old:notes", "of the project named old:notes");
    const result = await o2b(["order", "old:notes"]);
    expect(result.returncode).toBe(0);
    expect(orderRecords().at(-1)?.body["value"]).toEqual(["old:notes"]);
    expect((await listed())[0]?.project).toBe("notes");
  });
});
