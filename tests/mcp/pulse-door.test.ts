/**
 * The pulse board through `brain_pulse` on the base (pulse-board-door, task
 * 1.4): both operations of the tool answer as the board's function does on
 * a second vault with the same records; a read leaves the shared records
 * byte-identical, and its snapshot and vault page effects equal those of
 * the original functions, with this machine holding the view writer role
 * and with the role switched to another machine.
 */
import {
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
import { callerEnv } from "../../src/core/runtime/connection-context.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { foldPulse, readPulseRecords } from "../../src/core/pulse/fold.ts";
import {
  pulseRead,
  pulseWrite,
  type PulseCall,
  type PulseCaller,
} from "../../src/core/pulse/handler.ts";
import {
  pulseEarlierProjectOf,
  pulseFolderKeyOf,
  pulseProjectOf,
  pulseSessionOf,
} from "../../src/core/pulse/identity.ts";
import { pulseSnapshotPath, refreshPulse } from "../../src/core/pulse/snapshot.ts";
import { raiseRec, ref } from "../core/pulse/fixtures/records.ts";
import { putRecords } from "../core/pulse/fixtures/machines.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { PULSE_VIEW_OPERATIONS } from "../helpers/pulse-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const mkTemp = tempDirs();
const createdDirs: string[] = [];
const trackedTemp = (prefix: string): string => {
  const dir = mkTemp(prefix);
  createdDirs.push(dir);
  return dir;
};

const TEMPLATE_T0 = Date.UTC(2026, 10, 15, 12, 0, 0);
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

let templateStore: string;
let meta: { alphaId: string; token: string };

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
    VAULT_AGENT_NAME: "owner-agent",
    OPEN_SECOND_BRAIN_SESSION_ROLE: "",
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

interface Fixture {
  readonly parent: string;
  readonly storeRoot: string;
  readonly vault: string;
  readonly view: string;
  readonly workspaceDir: string;
  readonly harness: McpHarness;
  readonly env: Record<string, string>;
  readonly handle: StoreHandle;
  readonly writer: string;
}

function makeFixture(prefix: string, writer = "dev-a"): Fixture {
  const parent = trackedTemp(prefix);
  const storeRoot = join(parent, "store");
  cpSync(templateStore, storeRoot, { recursive: true });
  const vault = join(parent, "vault");
  mkdirSync(vault, { recursive: true });
  const view = join(parent, "view");
  mkdirSync(view, { recursive: true });
  const workspaceDir = join(parent, "work", "alpha");
  mkdirSync(join(workspaceDir, ".git"), { recursive: true });
  const harness = mcpHarness(trackedTemp, { brain: false, runtime: { workspaceDir } });
  writeFileSync(
    harness.configPath,
    [
      `vault: ${harness.vault}`,
      `store_root: ${storeRoot}`,
      "device_id: dev-a",
      "agent_name: owner-agent",
      "",
    ].join("\n"),
  );
  const env = envFor(parent, storeRoot, harness.configPath);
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
  return { parent, storeRoot, vault, view, workspaceDir, harness, env, handle, writer };
}

function toolCall(fx: Fixture): PulseCall {
  const vault = fx.harness.vault;
  const dir = fx.workspaceDir;
  const caller: PulseCaller = {
    project: pulseProjectOf(dir, vault, PULSE_HOST_FACTS),
    folderKey: pulseFolderKeyOf(dir, vault, PULSE_HOST_FACTS),
    earlier: pulseEarlierProjectOf(dir, vault, PULSE_HOST_FACTS),
    agent: "owner-agent",
    session: pulseSessionOf(callerEnv(), null),
    authority: "agent",
  };
  return {
    caller,
    configPath: fx.harness.configPath,
    view: PULSE_VIEW_OPERATIONS,
    vault,
  };
}

function snapshotOf(fx: Fixture): Record<string, unknown> {
  const parsed = JSON.parse(readFileSync(pulseSnapshotPath(fx.handle), "utf8")) as Record<
    string,
    unknown
  >;
  parsed["source"] = Object.keys(parsed["source"] as object).toSorted();
  return parsed;
}

beforeAll(() => {
  setSystemTime(new Date(TEMPLATE_T0));
  const parent = mkTemp("o2b-pulse-mcp-template-");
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
  let token = "";
  withEnv(env, () => {
    const call: PulseCall = {
      caller: {
        project: repoProject("alpha"),
        agent: "agent-1",
        session: "s-alpha",
        authority: "agent",
      },
      configPath: config,
      view: PULSE_VIEW_OPERATIONS,
    };
    const raised = pulseWrite(
      call,
      withChangeText({
        changes: [
          { action: "raise", kind: "question", summary: "Which database?", waiting: "blocked" },
        ],
      }),
    );
    if (raised.status !== "ok") throw new Error(JSON.stringify(raised));
    token = raised.results[0]!.token!;
    const beta: PulseCall = {
      ...call,
      caller: { ...call.caller, project: repoProject("beta") },
    };
    const second = pulseWrite(
      beta,
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "Beta notice" }] }),
    );
    if (second.status !== "ok") throw new Error(JSON.stringify(second));
  });
  const fold = foldPulse(
    readPulseRecords(openStore({ root: templateStore, device: "dev-a", dirs: dirsFor(parent) }))
      .records,
    { now: TEMPLATE_T0 },
  );
  meta = { alphaId: fold.projects.get("alpha")!.id, token };
  setSystemTime();
});

afterEach(() => {
  setSystemTime();
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

describe("brain_pulse operations equal to the board's functions", () => {
  test("read answers as pulseRead does on a second vault with the same records", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-mcp-read-a-");
    const b = makeFixture("o2b-pulse-mcp-read-b-");
    const outcome = await withEnvAsync(a.env, () =>
      a.harness.call("brain_pulse", { op: "read", scope: "all" }),
    );
    expect(outcome.isError).toBe(false);
    const direct = withEnv(b.env, () => pulseRead(toolCall(b), { scope: "all" }));
    expect(outcome.structured).toEqual(JSON.parse(JSON.stringify(direct)));
    const tokensOutcome = await withEnvAsync(a.env, () =>
      a.harness.call("brain_pulse", { op: "read", tokens: [meta.token] }),
    );
    expect(tokensOutcome.isError).toBe(false);
    const directTokens = withEnv(b.env, () => pulseRead(toolCall(b), { tokens: [meta.token] }));
    expect(tokensOutcome.structured).toEqual(JSON.parse(JSON.stringify(directTokens)));
  });

  test("write answers as pulseWrite does on a second vault with the same records", async () => {
    setSystemTime(new Date(NOW));
    const a = makeFixture("o2b-pulse-mcp-write-a-");
    const b = makeFixture("o2b-pulse-mcp-write-b-");
    const input = withChangeText({
      changes: [
        { action: "raise", kind: "question", summary: "From the tool", waiting: "blocked" },
      ],
    });
    const outcome = await withEnvAsync(a.env, () =>
      a.harness.call("brain_pulse", { op: "write", changes: input.changes }),
    );
    expect(outcome.isError).toBe(false);
    expect(outcome.structured).toMatchObject({ status: "ok" });
    const direct = withEnv(b.env, () => pulseWrite(toolCall(b), input));
    expect(outcome.structured).toEqual(JSON.parse(JSON.stringify(direct)));
  });
});

describe("a tool read's records, snapshot and vault page", () => {
  for (const writer of ["dev-a", "dev-b"] as const) {
    test(`with the view writer role on ${writer}, shared records stay byte-identical and the snapshot and page match the function's`, async () => {
      setSystemTime(new Date(NOW));
      const a = makeFixture(`o2b-pulse-mcp-effect-${writer}-a-`, writer);
      const b = makeFixture(`o2b-pulse-mcp-effect-${writer}-b-`, writer);
      for (const fx of [a, b]) {
        withEnv(fx.env, () =>
          refreshPulse(fx.handle, {
            now: () => NOW - 60_000,
            view: PULSE_VIEW_OPERATIONS,
            configPath: fx.harness.configPath,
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
      const outcome = await withEnvAsync(a.env, () =>
        a.harness.call("brain_pulse", { op: "read", scope: "all" }),
      );
      expect(outcome.isError).toBe(false);
      const direct = withEnv(b.env, () => pulseRead(toolCall(b), { scope: "all" }));
      expect(outcome.structured).toEqual(JSON.parse(JSON.stringify(direct)));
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
