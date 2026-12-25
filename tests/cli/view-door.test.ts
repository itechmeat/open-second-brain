/**
 * The human view through its CLI routes on the base (human-view-door, task
 * 1.2): `view writer`, `view render`, `view recover`, `view accept` and
 * `store init` through `runInProcess`, with outputs, exit codes and the
 * records the writer request, render, accepted edit and store creation
 * append.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { main } from "../../src/cli/main.ts";
import { readPartition } from "../../src/core/store/state-digest.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { seedPreference } from "../core/view/fixtures/seed.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runInProcess } from "../helpers/in-process-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const mkTemp = tempDirs();

let root: string;
let config: string;
let storeRoot: string;
let vault: string;
let view: string;
let baseEnv: Record<string, string>;

beforeEach(() => {
  root = mkTemp("o2b-view-door-cli-");
  vault = join(root, "vault");
  storeRoot = join(root, "store");
  view = join(root, "view", "dev-a");
  mkdirSync(vault, { recursive: true });
  config = join(root, "config.yaml");
  writeFileSync(config, `vault: ${vault}\nagent_name: owner-agent\n`);
  baseEnv = {
    PATH: process.env["PATH"] ?? "",
    // A real child of the suite inherits the preload's marker, so the store
    // write isolation check recognises this in-process CLI run as the test's.
    O2B_TEST_PRELOAD: process.env["O2B_TEST_PRELOAD"] ?? "1",
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "config-home"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_DATA_HOME: join(root, "data"),
    LOCALAPPDATA: join(root, "state"),
    OPEN_SECOND_BRAIN_CONFIG: config,
    OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
    OPEN_SECOND_BRAIN_VIEW_TARGET: view,
    O2B_DEVICE_ID: "dev-a",
  };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function envFor(device = "dev-a"): Record<string, string> {
  return {
    ...baseEnv,
    O2B_DEVICE_ID: device,
    OPEN_SECOND_BRAIN_VIEW_TARGET: join(root, "view", device),
    XDG_STATE_HOME: join(root, `state-${device}`),
    LOCALAPPDATA: join(root, `state-${device}`),
  };
}

function cli(args: readonly string[], device = "dev-a") {
  return runInProcess(main, args, { env: envFor(device), cwd: root });
}

function records() {
  return (["shared", "private"] as const)
    .flatMap((partition) => readPartition(join(storeRoot, partition)))
    .flatMap((shard) => shard.records);
}

function storeHandle(device = "dev-a") {
  return openStore({
    root: storeRoot,
    device,
    dirs: {
      platform: process.platform,
      home: join(root, `home-${device}`),
      env: {
        XDG_STATE_HOME: join(root, `state-${device}`),
        LOCALAPPDATA: join(root, `state-${device}`),
      },
    },
  });
}

async function initStoreViaCli(): Promise<void> {
  const init = await cli(["store", "init", "--json"]);
  expect({ code: init.returncode, stderr: init.stderr }).toEqual({ code: 0, stderr: "" });
}

async function settleAndRender(): Promise<void> {
  const waiting = await cli(["view", "render", "--json"]);
  expect(waiting.returncode).toBe(0);
  expect(JSON.parse(waiting.stdout).status).toBe("waiting-for-claim");
  const rendered = await cli(["view", "render", "--json"]);
  expect(rendered.returncode).toBe(0);
  expect(JSON.parse(rendered.stdout).status).toBe("rendered");
}

describe("store init", () => {
  test("claims the view writer and appends its claim record", async () => {
    const init = await cli(["store", "init", "--json"]);
    expect({ code: init.returncode, stderr: init.stderr }).toEqual({ code: 0, stderr: "" });
    const out = JSON.parse(init.stdout) as Record<string, unknown>;
    expect(out["viewWriter"]).toMatchObject({ claimed: true, device: "dev-a" });
    const appended = records();
    expect(appended.map((r) => ({ kind: r.kind, writer: r.agent, body: r.body }))).toContainEqual({
      kind: "view-writer-claim",
      writer: "owner-agent",
      body: { authority: "human", device: "dev-a" },
    });
  });
});

describe("view writer", () => {
  test("shows the writer and appends the request and the forced move from another machine", async () => {
    await initStoreViaCli();
    const shown = await cli(["view", "writer"]);
    expect({ code: shown.returncode, stdout: shown.stdout, stderr: shown.stderr }).toEqual({
      code: 0,
      stdout: "The human view is rendered by dev-a (this machine).\n",
      stderr: "",
    });
    const before = records().length;
    const asked = await cli(["view", "writer", "--here"], "dev-b");
    expect(asked.returncode).toBe(0);
    expect(asked.stdout).toContain("Asked dev-a to hand the view writer role to dev-b");
    expect(asked.stderr).toBe("");
    const requested = records().slice(before);
    expect(requested).toHaveLength(1);
    expect(requested[0]).toMatchObject({
      kind: "view-writer-request",
      agent: "owner-agent",
      body: { authority: "human", device: "dev-b", force: false },
    });
    const forced = await cli(["view", "writer", "--here", "--force"], "dev-b");
    expect(forced.returncode).toBe(0);
    expect(forced.stdout).toContain("now renders the human view");
    expect(forced.stderr).toContain("warning:");
    const forcedRecord = records().at(-1)!;
    expect(forcedRecord).toMatchObject({
      kind: "view-writer-request",
      agent: "owner-agent",
      body: { authority: "human", device: "dev-b", force: true },
    });
  });
});

describe("view render", () => {
  test("renders the pages on the writer, appending one view-render record per page", async () => {
    await initStoreViaCli();
    const beforeIds = new Set(records().map((r) => r.id));
    await settleAndRender();
    const appended = records().filter((r) => !beforeIds.has(r.id));
    expect(appended.map((r) => ({ kind: r.kind, writer: r.agent, page: r.body["page"] }))).toEqual([
      { kind: "view-render", writer: "owner-agent", page: "about-me.md" },
      { kind: "view-render", writer: "owner-agent", page: "rules.md" },
      { kind: "view-render", writer: "owner-agent", page: "decisions.md" },
    ]);
    for (const r of appended) {
      expect(Object.keys(r.body).toSorted()).toEqual([
        "base",
        "bytes",
        "fixed_words",
        "page",
        "sum",
      ]);
      expect(r.body["fixed_words"]).toBe("en");
      expect(typeof r.body["bytes"]).toBe("number");
    }
    expect(readFileSync(join(view, "about-me.md"), "utf8")).toContain("# About me");
    const plain = await cli(["view", "render"]);
    expect(plain.returncode).toBe(0);
    expect(plain.stdout).toContain("none changed");
    const notWriter = await cli(["view", "render"], "dev-b");
    expect(notWriter.returncode).toBe(0);
    expect(notWriter.stdout).toContain("the view writer is dev-a");
  });

  test("a refused folder exits 1 with the error on stderr", async () => {
    await initStoreViaCli();
    const inside = await runInProcess(main, ["view", "render"], {
      env: { ...envFor("dev-a"), OPEN_SECOND_BRAIN_VIEW_TARGET: join(storeRoot, "shared", "view") },
      cwd: root,
    });
    expect(inside.returncode).toBe(1);
    expect(inside.stderr).toContain("is inside the brain store");
  });
});

describe("view recover", () => {
  test("lists a replaced version and prints it, and refuses an unknown id", async () => {
    await initStoreViaCli();
    await settleAndRender();
    const page = join(view, "about-me.md");
    writeFileSync(page, `${readFileSync(page, "utf8")}- A line the owner added.\n`);
    const render = await cli(["view", "render", "--json"]);
    expect(render.returncode).toBe(0);
    const listed = await cli(["view", "recover", "about-me.md", "--json"]);
    expect(listed.returncode).toBe(0);
    const versions = JSON.parse(listed.stdout).versions as Array<{
      id: string;
      reason: string;
      bytes: number;
    }>;
    expect(versions).toHaveLength(1);
    expect(versions[0]!.reason).toBe("edit");
    const printed = await cli(["view", "recover", "about-me.md", "--print", versions[0]!.id]);
    expect(printed.returncode).toBe(0);
    expect(printed.stdout).toContain("- A line the owner added.");
    const plain = await cli(["view", "recover", "about-me.md"]);
    expect(plain.returncode).toBe(0);
    expect(plain.stdout).toContain("Replaced versions of about-me.md");
    const missing = await cli(["view", "recover", "about-me.md", "--print", "unknown-id"]);
    expect(missing.returncode).toBe(1);
    expect(missing.stderr).toContain("no replaced version unknown-id");
  });
});

describe("view accept", () => {
  test("shows a refused large edit and applies it with the owner's agent records", async () => {
    await initStoreViaCli();
    const handle = storeHandle();
    const at = Date.now() - 100_000;
    for (let i = 0; i < 10; i++) {
      seedPreference(handle, at + i, `pref-r${i}`, {
        principle: `Invented rule ${i} about how the owner works.`,
        status: "confirmed",
      });
    }
    await settleAndRender();
    const page = join(view, "about-me.md");
    const lines = readFileSync(page, "utf8").split("\n");
    expect(lines.filter((line) => line.startsWith("- Invented rule "))).toHaveLength(10);
    writeFileSync(page, lines.filter((l) => !/^- Invented rule [1-8] /u.test(l)).join("\n"));
    const refused = await cli(["view", "render", "--json"]);
    expect(refused.returncode).toBe(0);
    const report = JSON.parse(refused.stdout) as {
      pages: Array<{ page: string; status: string; detail?: string }>;
    };
    const about = report.pages.find((p) => p.page === "about-me.md")!;
    expect(about.status).toBe("written");
    expect(about.detail).toContain("o2b view accept about-me.md shows");

    const untouched = records();
    const shown = await cli(["view", "accept", "about-me.md", "--json"]);
    expect(shown.returncode).toBe(0);
    const found = JSON.parse(shown.stdout) as {
      ok: boolean;
      id: string;
      counts: Record<string, number>;
      command: string;
      note: string;
    };
    expect(found.ok).toBe(true);
    expect(found.counts).toEqual({ retired: 8, hidden: 0, reworded: 0, added: 0 });
    // Run as it is, the command states nothing: the note says what the owner adds.
    expect(found.command).toBe(`o2b view accept about-me.md --apply ${found.id}`);
    expect(found.note).toContain("--as-owner");
    const plain = await cli(["view", "accept", "about-me.md"]);
    expect(plain.returncode).toBe(0);
    expect(plain.stdout).toContain("retires 8 rule(s)");
    expect(plain.stdout).toContain(`${found.command}\n${found.note}\n`);
    // The preview writes nothing, so it asks for no proof of the owner.
    expect(records()).toEqual(untouched);

    const beforeIds = new Set(records().map((r) => r.id));
    const applied = await cli(["view", "accept", "about-me.md", "--apply", found.id, "--json"]);
    expect(applied.returncode).toBe(0);
    const answer = JSON.parse(applied.stdout) as Record<string, unknown>;
    expect(answer).toMatchObject({
      ok: true,
      page: "about-me.md",
      id: found.id,
      counts: { retired: 8, hidden: 0, reworded: 0, added: 0 },
      applied: true,
    });
    const appended = records().filter((r) => !beforeIds.has(r.id));
    expect(appended.length).toBeGreaterThan(0);
    expect(new Set(appended.map((r) => r.kind))).toEqual(
      new Set(["preference-set", "view-replaced"]),
    );
    const preferenceSets = appended.filter((r) => r.kind === "preference-set");
    const replaced = appended.filter((r) => r.kind === "view-replaced");
    expect(replaced).toHaveLength(1);
    for (const r of preferenceSets) {
      expect(r.agent).toBe("owner-agent");
      expect(r.body["authority"]).toBe("human");
    }
    const retired = preferenceSets
      .map((r) => (r.body["fields"] as Record<string, unknown>)["status"])
      .filter((status) => status === "retired");
    expect(retired).toHaveLength(8);
    const next = await cli(["view", "render", "--json"]);
    expect(next.returncode).toBe(0);
    expect(JSON.parse(next.stdout).status).toBe("rendered");
    const accepted = await cli(["view", "accept", "about-me.md", "--json"]);
    expect(accepted.returncode).toBe(1);
    expect(JSON.parse(accepted.stdout).ok).toBe(false);
    expect(existsSync(page)).toBe(true);
  });
});
