/**
 * The pulse board through its CLI routes on the base (pulse-board-door,
 * task 1.4): each owned subcommand of `brain pulse` answers as the board's
 * function does on a second vault with the same records; a read leaves the
 * shared records byte-identical, and its snapshot and vault page effects
 * equal those of the original functions, with this machine holding the
 * view writer role and with the role switched to another machine.
 */
import { PULSE_SETTINGS } from "../helpers/pulse-settings.ts";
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
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { PULSE_HOST_FACTS } from "../../src/core/maintenance/pulse-operations.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { readPulseRecords, foldPulse } from "../../src/core/pulse/fold.ts";
import { pulseDispatcherHost } from "../../src/core/runtime/pulse-command.ts";
import {
  pulseRead,
  pulseWrite,
  type PulseCall,
  type PulseCaller,
} from "../../src/core/pulse/handler.ts";
import { pulseSnapshotPath, refreshPulse } from "../../src/core/pulse/snapshot.ts";
import {
  clearPulseProjectOrder,
  writePulseProjectOrder,
  type PulseOrderContext,
} from "../../src/core/pulse/project-order.ts";
import {
  clearPulseProjectName,
  writePulseProjectName,
  type PulseNameContext,
} from "../../src/core/pulse/project-names.ts";
import { adoptPulseGroup } from "../../src/core/pulse/adopt.ts";
import { movePulseItem } from "../../src/core/pulse/move.ts";
import { testPulseCommand } from "../../src/core/pulse/trigger-run.ts";
import { PULSE_OUTSIDE_ID } from "../../src/core/pulse/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import { putRecords } from "../core/pulse/fixtures/machines.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { itemRec, raiseRec, ref, slotRec } from "../core/pulse/fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../helpers/pulse-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const mkTemp = tempDirs();
const fixtureParents: string[] = [];

const TEMPLATE_T0 = Date.UTC(2026, 10, 15, 12, 0, 0);
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const WRITER = "dev-a";

let templateStore: string;
let meta: {
  tokens: Record<string, string>;
  alphaLetters: string;
  betaLetters: string;
  alphaId: string;
};

function dirsFor(parent: string) {
  return {
    platform: process.platform,
    home: join(parent, "home"),
    env: {
      XDG_STATE_HOME: join(parent, "state"),
      LOCALAPPDATA: join(parent, "state"),
    },
  };
}

function envFor(parent: string, storeRoot: string, config: string): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "",
    HOME: join(parent, "home"),
    XDG_CONFIG_HOME: join(parent, "config-home"),
    XDG_STATE_HOME: join(parent, "state"),
    XDG_DATA_HOME: join(parent, "data"),
    LOCALAPPDATA: join(parent, "state"),
    OPEN_SECOND_BRAIN_CONFIG: config,
    OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
    OPEN_SECOND_BRAIN_VIEW_TARGET: join(parent, "view"),
    O2B_DEVICE_ID: "dev-a",
  };
}

function withEnv<T>(env: Record<string, string>, fn: () => T): T {
  const saved = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function withEnvAsync<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const saved = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function withOk(answer: unknown): Record<string, unknown> {
  return { ok: true, ...(JSON.parse(JSON.stringify(answer)) as Record<string, unknown>) };
}

function humanCall(configPath: string): PulseCall {
  return {
    caller: { project: null, session: null, authority: "human" },
    configPath,
    view: PULSE_VIEW_OPERATIONS,
  };
}

function ownerOrderCtx(fx: Fixture): PulseOrderContext {
  return {
    vault: fx.vault,
    configPath: fx.config,
    agent: "owner-agent",
    settings: PULSE_SETTINGS,
  };
}

function ownerNameCtx(fx: Fixture): PulseNameContext {
  return {
    vault: fx.vault,
    configPath: fx.config,
    agent: "owner-agent",
    settings: PULSE_SETTINGS,
  };
}

function treeBytes(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(dir)) return out;
  for (const rel of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const path = join(dir, rel);
    if (!statSync(path).isFile()) continue;
    out[rel.split("\\").join("/")] = readFileSync(path).toString("base64");
  }
  return out;
}

function snapshotOf(fx: Fixture): Record<string, unknown> {
  const parsed = JSON.parse(readFileSync(pulseSnapshotPath(fx.handle), "utf8")) as Record<
    string,
    unknown
  >;
  parsed["source"] = Object.keys(parsed["source"] as object).toSorted();
  return parsed;
}

interface Fixture {
  readonly parent: string;
  readonly storeRoot: string;
  readonly vault: string;
  readonly view: string;
  readonly config: string;
  readonly env: Record<string, string>;
  readonly handle: StoreHandle;
  readonly writer: string;
}

function makeFixture(prefix: string, writer = WRITER): Fixture {
  const parent = mkTemp(prefix);
  fixtureParents.push(parent);
  const storeRoot = join(parent, "store");
  cpSync(templateStore, storeRoot, { recursive: true });
  const vault = join(parent, "vault");
  mkdirSync(vault, { recursive: true });
  const view = join(parent, "view");
  mkdirSync(view, { recursive: true });
  const config = join(parent, "config.yaml");
  writeFileSync(
    config,
    [
      `vault: ${vault}`,
      `store_root: ${storeRoot}`,
      "device_id: dev-a",
      "agent_name: owner-agent",
      "",
    ].join("\n"),
  );
  const env = envFor(parent, storeRoot, config);
  const handle = openStore({ root: storeRoot, device: "dev-a", dirs: dirsFor(parent) });
  appendRecord(
    handle,
    {
      partition: "shared",
      stream: "settings",
      kind: "view-writer-claim",
      agent: "o2b",
      body: { authority: "human", device: writer },
    },
    { now: () => NOW },
  );
  return { parent, storeRoot, vault, view, config, env, handle, writer };
}

async function cli(fx: Fixture, args: readonly string[]) {
  return await withEnvAsync(fx.env, () =>
    runCli(["brain", "pulse", ...args], { env: fx.env, cwd: fx.parent }),
  );
}

function directCaller(project: ReturnType<typeof repoProject>): PulseCaller {
  return { project, agent: "agent-1", session: "s-alpha", authority: "agent" };
}

function raiseItem(call: PulseCall, kind: string, summary: string): string {
  const answer = pulseWrite(
    call,
    withChangeText({
      changes: [
        {
          action: "raise",
          kind,
          summary,
          waiting: kind === "question" ? "blocked" : undefined,
        },
      ],
    }),
  );
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  return answer.results[0]!.token!;
}

beforeAll(() => {
  setSystemTime(new Date(TEMPLATE_T0));
  const parent = mkTemp("o2b-pulse-door-template-");
  templateStore = join(parent, "store");
  initStore({ root: templateStore });
  const vault = join(parent, "vault");
  mkdirSync(vault, { recursive: true });
  const config = join(parent, "config.yaml");
  writeFileSync(
    config,
    `vault: ${vault}\nstore_root: ${templateStore}\ndevice_id: dev-a\nagent_name: owner-agent\n`,
  );
  const env = envFor(parent, templateStore, config);
  const tokens: Record<string, string> = {};
  withEnv(env, () => {
    const alpha = humanCall(config);
    const alphaCaller: PulseCall = {
      ...alpha,
      caller: directCaller(repoProject("alpha")),
    };
    const betaCaller: PulseCall = {
      ...alpha,
      caller: directCaller(repoProject("beta")),
    };
    tokens["question"] = raiseItem(alphaCaller, "question", "Which database?");
    tokens["notice"] = raiseItem(alphaCaller, "notice", "Alpha notice");
    tokens["closed"] = raiseItem(alphaCaller, "question", "Closed alpha");
    tokens["beta"] = raiseItem(betaCaller, "notice", "Beta notice");
    const closed = pulseWrite(
      alphaCaller,
      withChangeText({
        changes: [{ action: "close", number: tokens["closed"]!, checkpoint: "release 3" }],
      }),
    );
    if (closed.status !== "ok") throw new Error(JSON.stringify(closed));
    const oldClaim = ref(TEMPLATE_T0 - 10_000);
    putRecords({ root: templateStore, device: "dev-a" }, [
      slotRec({ ref: oldClaim, at: TEMPLATE_T0 - 10_000, device: "dev-a", agent: "agent-1" }),
      itemRec({
        ref: ref(TEMPLATE_T0 - 9_000),
        claim: oldClaim,
        n: 1,
        at: TEMPLATE_T0 - 9_000,
        device: "dev-a",
        agent: "agent-1",
        project: "oldproj",
        kind: "notice",
        summary: "Old group notice",
      }),
    ]);
  });
  const board = withEnv(env, () => pulseRead(humanCall(config), { scope: "all" }));
  if (board.status !== "ok" || !("groups" in board)) throw new Error(JSON.stringify(board));
  const groups = new Map(board.groups.map((g) => [g.project, g]));
  const letterOf = (project: string): string => {
    const items = groups.get(project)!.items;
    const token = items[0]!.token;
    return token.replace(/\d+$/u, "");
  };
  const templateFold = foldPulse(
    readPulseRecords(openStore({ root: templateStore, device: "dev-a", dirs: dirsFor(parent) }))
      .records,
    { now: TEMPLATE_T0 },
  );
  meta = {
    tokens,
    alphaLetters: letterOf("alpha"),
    betaLetters: letterOf("beta"),
    alphaId: templateFold.projects.get("alpha")!.id,
  };
  setSystemTime();
});

afterEach(() => {
  setSystemTime();
  for (const parent of fixtureParents.splice(0)) {
    rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

afterAll(() => {
  setSystemTime();
});

describe("reading equal to the board's function", () => {
  test("list answers as pulseRead does on a second vault with the same records", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-cli-list-a-");
    const b = makeFixture("o2b-pulse-cli-list-b-");
    const result = await cli(a, ["list", "--json"]);
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    const direct = withEnv(b.env, () => pulseRead(humanCall(b.config), { scope: "all" }));
    expect(JSON.parse(result.stdout)).toEqual(withOk(direct));
  });

  test("show answers as pulseRead does for the same token", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-cli-show-a-");
    const b = makeFixture("o2b-pulse-cli-show-b-");
    const token = meta.tokens["question"]!;
    const result = await cli(a, ["show", token, "--json"]);
    expect(result.returncode).toBe(0);
    const direct = withEnv(b.env, () => pulseRead(humanCall(b.config), { tokens: [token] }));
    expect(JSON.parse(result.stdout)).toEqual(withOk(direct));
  });
});

describe("writes equal to the board's function", () => {
  const CASES: ReadonlyArray<{
    readonly name: string;
    readonly args: readonly string[];
    readonly input: Record<string, unknown>;
  }> = [
    {
      name: "answer",
      args: ["answer", "__TOKEN__", "Postgres"],
      input: { action: "answer", number: "__TOKEN__", text: "Postgres" },
    },
    { name: "done", args: ["done", "__TOKEN__"], input: { action: "close", number: "__TOKEN__" } },
    {
      name: "withdraw",
      args: ["withdraw", "__TOKEN__"],
      input: { action: "withdraw", number: "__TOKEN__" },
    },
    {
      name: "reopen",
      args: ["reopen", "__CLOSED__", "--reason", "one more case"],
      input: { action: "reopen", number: "__CLOSED__", reason: "one more case" },
    },
    {
      name: "checkpoint",
      args: ["checkpoint", "release 3", "--project", "alpha"],
      input: { action: "checkpoint", label: "release 3", project: "alpha" },
    },
  ];

  test.each(CASES)("$name answers as pulseWrite does", async ({ args, input }) => {
    setSystemTime(new Date(NOW));
    const a = makeFixture(`o2b-pulse-cli-${args[0]}-a-`);
    const b = makeFixture(`o2b-pulse-cli-${args[0]}-b-`);
    const resolvedArgs = args.map((arg) =>
      arg === "__TOKEN__"
        ? meta.tokens["question"]!
        : arg === "__CLOSED__"
          ? meta.tokens["closed"]!
          : arg,
    );
    const changes = structuredClone(input);
    if (changes["number"] === "__TOKEN__") changes["number"] = meta.tokens["question"]!;
    if (changes["number"] === "__CLOSED__") changes["number"] = meta.tokens["closed"]!;
    const result = await cli(a, [...resolvedArgs, "--json"]);
    expect(result.returncode).toBe(0);
    const direct = withEnv(b.env, () =>
      pulseWrite(humanCall(b.config), { changes: [changes as never] }),
    );
    expect(JSON.parse(result.stdout)).toEqual(withOk(direct));
  });

  test("rename answers as pulseWrite does", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-cli-rename-a-");
    const b = makeFixture("o2b-pulse-cli-rename-b-");
    const result = await cli(a, ["rename", meta.alphaLetters, "ax", "--json"]);
    expect(result.returncode).toBe(0);
    const direct = withEnv(b.env, () =>
      pulseWrite(humanCall(b.config), {
        changes: [{ action: "rename", from: meta.alphaLetters, letters: "ax" }],
      }),
    );
    expect(JSON.parse(result.stdout)).toEqual(withOk(direct));
  });

  test("order and order --clear answer as the order functions do", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-cli-order-a-");
    const b = makeFixture("o2b-pulse-cli-order-b-");
    const foldB = foldPulse(readPulseRecords(b.handle).records, { now: NOW });
    const alphaId = foldB.projects.get("alpha")!.id;
    const betaId = foldB.projects.get("beta")!.id;
    const result = await cli(a, ["order", "beta", "q", "alpha", "--json"]);
    expect(result.returncode).toBe(0);
    const direct = withEnv(b.env, () =>
      writePulseProjectOrder(b.handle, [betaId, PULSE_OUTSIDE_ID, alphaId], ownerOrderCtx(b)),
    );
    const answer = JSON.parse(result.stdout) as {
      status: string;
      order: Array<{ id: string; letters: string; name: string }>;
    };
    expect(answer.status).toBe("ok");
    expect(direct).toEqual({ kind: "saved", order: [betaId, PULSE_OUTSIDE_ID, alphaId] });
    expect(answer.order.map((o) => o.id)).toEqual(direct.kind === "saved" ? [...direct.order] : []);
    expect(answer.order.map((o) => o.name)).toEqual(["beta", "Outside projects", "alpha"]);

    const c = makeFixture("o2b-pulse-cli-order-clear-a-");
    const d = makeFixture("o2b-pulse-cli-order-clear-b-");
    await cli(c, ["order", "beta", "--json"]);
    const cleared = await cli(c, ["order", "--clear", "--json"]);
    expect(cleared.returncode).toBe(0);
    expect(JSON.parse(cleared.stdout)).toEqual({ ok: true, status: "ok", order: [] });
    const directClear = withEnv(d.env, () => clearPulseProjectOrder(d.handle, ownerOrderCtx(d)));
    expect(directClear).toEqual({ kind: "cleared" });
  });

  test("name and name --clear answer as the name functions do", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-cli-name-a-");
    const b = makeFixture("o2b-pulse-cli-name-b-");
    const result = await cli(a, ["name", "alpha", "Work board", "--json"]);
    expect(result.returncode).toBe(0);
    const direct = withEnv(b.env, () =>
      writePulseProjectName(b.handle, "alpha", "Work board", ownerNameCtx(b)),
    );
    const answer = JSON.parse(result.stdout) as {
      status: string;
      key: string;
      letters: string;
      name: string;
    };
    expect(direct).toEqual({ kind: "saved", key: "alpha", name: "Work board" });
    expect(answer).toMatchObject({ status: "ok", key: "alpha", name: "Work board" });
    expect(answer.letters).toBe(meta.alphaLetters);

    const c = makeFixture("o2b-pulse-cli-name-clear-a-");
    const d = makeFixture("o2b-pulse-cli-name-clear-b-");
    await cli(c, ["name", "alpha", "Work board", "--json"]);
    withEnv(d.env, () => writePulseProjectName(d.handle, "alpha", "Work board", ownerNameCtx(d)));
    const cleared = await cli(c, ["name", "alpha", "--clear", "--json"]);
    expect(cleared.returncode).toBe(0);
    const directClear = withEnv(d.env, () =>
      clearPulseProjectName(d.handle, "alpha", ownerNameCtx(d)),
    );
    expect(directClear).toEqual({ kind: "cleared", key: "alpha" });
    expect(JSON.parse(cleared.stdout)).toMatchObject({
      status: "ok",
      key: "alpha",
      letters: meta.alphaLetters,
      name: null,
    });
  });

  test("adopt answers as adoptPulseGroup does", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-cli-adopt-a-");
    const b = makeFixture("o2b-pulse-cli-adopt-b-");
    const foldB = foldPulse(readPulseRecords(b.handle).records, { now: NOW });
    const alphaId = foldB.projects.get("alpha")!.id;
    const result = await cli(a, ["adopt", "oldproj", "alpha", "--json"]);
    expect(result.returncode).toBe(0);
    const direct = withEnv(b.env, () =>
      adoptPulseGroup(b.handle, "oldproj", alphaId, { configPath: b.config, agent: "owner-agent" }),
    );
    expect(direct).toMatchObject({ kind: "adopted", key: "oldproj", target: alphaId, items: 1 });
    expect(JSON.parse(result.stdout)).toEqual({
      ok: true,
      status: "ok",
      key: "oldproj",
      target: "alpha",
      items: direct.kind === "adopted" ? direct.items : -1,
    });
  });

  test("move answers as movePulseItem does", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-cli-move-a-");
    const b = makeFixture("o2b-pulse-cli-move-b-");
    const token = meta.tokens["beta"]!;
    const result = await cli(a, ["move", token, "alpha", "--json"]);
    expect(result.returncode).toBe(0);
    const direct = withEnv(b.env, () =>
      movePulseItem(b.handle, token, "alpha", {
        configPath: b.config,
        agent: "owner-agent",
        view: PULSE_VIEW_OPERATIONS,
      }),
    );
    expect(direct.kind).toBe("moved");
    if (direct.kind !== "moved") return;
    expect(JSON.parse(result.stdout)).toEqual({
      ok: true,
      status: "ok",
      outcome: "recorded",
      item: direct.item,
      previous_token: direct.previousToken,
      token: direct.token,
      target: "alpha",
    });
  });

  test("trigger test answers as testPulseCommand does and writes no board record", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-cli-trigger-a-");
    const b = makeFixture("o2b-pulse-cli-trigger-b-");
    for (const fx of [a, b]) {
      writeFileSync(
        fx.config,
        `vault: ${fx.vault}\nstore_root: ${fx.storeRoot}\ndevice_id: dev-a\nagent_name: owner-agent\npulse_command: echo ok\n`,
      );
    }
    const before = treeBytes(join(a.storeRoot, "shared"));
    const result = await cli(a, ["trigger", "test", "--json"]);
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    const direct = await withEnvAsync(b.env, () =>
      testPulseCommand(b.handle, b.config, pulseDispatcherHost(), PULSE_HOST_FACTS),
    );
    expect(direct.kind).toBe("ran");
    if (direct.kind !== "ran") return;
    expect(JSON.parse(result.stdout)).toEqual({
      ok: true,
      status: direct.run.status,
      signal: direct.run.signal,
      timed_out: direct.run.timedOut,
      error: direct.run.error,
      truncated: direct.run.truncated,
      timeout_ms: direct.timeoutMs,
      stdout: direct.run.stdout,
      stderr: direct.run.stderr,
    });
    expect(treeBytes(join(a.storeRoot, "shared"))).toEqual(before);
  });

  test("trigger run with no command answers 0 as the dispatcher does", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-cli-trigger-run-a-");
    const b = makeFixture("o2b-pulse-cli-trigger-run-b-");
    writeFileSync(
      a.config,
      `vault: ${a.vault}\nstore_root: ${a.storeRoot}\ndevice_id: dev-a\nagent_name: owner-agent\n`,
    );
    writeFileSync(
      b.config,
      `vault: ${b.vault}\nstore_root: ${b.storeRoot}\ndevice_id: dev-a\nagent_name: owner-agent\n`,
    );
    const result = await cli(a, ["trigger", "run"]);
    expect({ code: result.returncode, stdout: result.stdout }).toEqual({ code: 0, stdout: "" });
    const { runPulseDispatcher } = await import("../../src/core/pulse/trigger-run.ts");
    const direct = await withEnvAsync(b.env, () =>
      runPulseDispatcher(b.handle, {
        configPath: b.config,
        now: Date.now,
        host: pulseDispatcherHost(),
        settings: PULSE_HOST_FACTS,
      }),
    );
    expect(direct).toBe(0);
  });
});

describe("a read's records, snapshot and vault page", () => {
  for (const writer of ["dev-a", "dev-b"] as const) {
    test(`list with the view writer role on ${writer} leaves shared records byte-identical and matches the function's snapshot and page`, async () => {
      setSystemTime(new Date(NOW));
      const a = makeFixture(`o2b-pulse-cli-effect-${writer}-a-`, writer);
      const b = makeFixture(`o2b-pulse-cli-effect-${writer}-b-`, writer);
      for (const fx of [a, b]) {
        withEnv(fx.env, () =>
          refreshPulse(fx.handle, {
            now: () => NOW - 60_000,
            view: PULSE_VIEW_OPERATIONS,
            configPath: fx.config,
          }),
        );
      }
      const fresh = raiseRec({
        at: NOW - 10_000,
        device: "dev-a",
        agent: "agent-1",
        n: 5,
        item: ref(NOW - 20_000),
        project_id: meta.alphaId,
        kind: "notice",
        summary: "Fresh board change",
      });
      putRecords({ root: a.storeRoot, device: "dev-a" }, [fresh]);
      putRecords({ root: b.storeRoot, device: "dev-a" }, [fresh]);
      const beforeA = treeBytes(join(a.storeRoot, "shared"));
      const beforeB = treeBytes(join(b.storeRoot, "shared"));
      const result = await cli(a, ["list", "--json"]);
      expect(result.returncode).toBe(0);
      const direct = withEnv(b.env, () => pulseRead(humanCall(b.config), { scope: "all" }));
      expect(JSON.parse(result.stdout)).toEqual(withOk(direct));
      expect(treeBytes(join(a.storeRoot, "shared"))).toEqual(beforeA);
      expect(treeBytes(join(b.storeRoot, "shared"))).toEqual(beforeB);
      expect(snapshotOf(a)).toEqual(snapshotOf(b));
      expect(treeBytes(a.view)).toEqual(treeBytes(b.view));
      if (writer === "dev-a") {
        expect(existsSync(join(a.view, "pulse.md"))).toBe(true);
        expect(readFileSync(join(a.view, "pulse.md"), "utf8")).toContain("Fresh board change");
      } else {
        expect(existsSync(join(a.view, "pulse.md"))).toBe(false);
        expect(treeBytes(a.view)).toEqual({});
      }
    });
  }
});
