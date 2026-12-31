/**
 * The MCP servers of a declared child session (change
 * `lighter-faster-context`, design D8): the tools for looking something up,
 * a text that names its reader and no duty of recording, and a context
 * without the board and the pinned note. A profile or a window the launch
 * itself names wins; the machine config does not.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { appendFileSync, chmodSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../src/cli/dispatch.ts";
import { SHARED_CODE_ROOT } from "../../src/cli/mcp-shared.ts";
import { buildInstructions, childInstructions } from "../../src/mcp/instructions.ts";
import { SERVER_VERSION } from "../../src/mcp/protocol.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";
import { buildToolTable, evaluateToolSurface } from "../../src/mcp/tools.ts";
import { loadSharedListener, TOOL_SCOPE, type ToolScope } from "../../src/core/serving/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { helloFor, openShared, TEST_SURROUNDINGS } from "../helpers/shared-client.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROLE = "OPEN_SECOND_BRAIN_SESSION_ROLE";
const PROFILE = "OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE";
const LOOKING_UP = [
  "brain_artifact_get",
  "brain_context",
  "brain_query",
  "brain_read_note",
  "brain_search",
  "second_brain_capabilities",
];
const REPORTS_TO_ITS_PARENT = "Put outcomes, findings and questions for the owner into your report";

let env: StoreEnv;
let project: string;
const saved = new Map<string, string | undefined>();

function set(name: string, value: string | undefined): void {
  if (!saved.has(name)) saved.set(name, process.env[name]);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeEach(() => {
  env = makeStoreEnv("o2b-child-mcp-");
  appendFileSync(env.configPath, "agent_name: agent-b\n");
  project = join(env.parent, "work", "harbor");
  mkdirSync(join(project, ".git"), { recursive: true });
  set(ROLE, undefined);
  set(PROFILE, undefined);
});

afterEach(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  saved.clear();
  env.cleanup();
});

/** What a launch with `argv` serves, in the environment as it stands. */
async function served(argv: readonly string[]) {
  const launch = await resolveMcpLaunch(["--config", env.configPath, ...argv]);
  if (typeof launch === "number" || launch.kind !== "serve") throw new Error("no server");
  return evaluateToolSurface({
    scope: launch.scope,
    serverName: launch.serverName,
    ...(launch.capabilityWindow !== undefined ? { window: launch.capabilityWindow } : {}),
  });
}

/** The names a client of that launch gets in its list. */
async function listed(argv: readonly string[] = []): Promise<string[]> {
  const { tools } = await served(argv);
  return tools
    .filter((tool) => tool.hidden !== true)
    .map(({ name }) => name)
    .toSorted();
}

/** One server process, and clients that connect to it from sessions of their own. */
async function withSharedServer(
  use: (connect: (role: string, argv?: string[]) => Promise<Client>) => Promise<void>,
): Promise<void> {
  const folder = join(env.parent, "run");
  mkdirSync(folder);
  chmodSync(folder, 0o700);
  const socket = join(folder, "s.sock");
  const { startSharedServer } = await loadSharedListener();
  const handle = await startSharedServer({
    assembly: MCP_ASSEMBLY,
    socketPath: socket,
    configPath: env.configPath,
    root: SHARED_CODE_ROOT,
    version: SERVER_VERSION,
    idleExitMs: 60_000,
    log: () => {},
    ownEnv: { ...process.env },
    surroundings: TEST_SURROUNDINGS,
    resolveLaunch: resolveMcpLaunch,
  });
  const open: Array<{ close(): Promise<void> }> = [];
  try {
    await use(async (role, argv = []) => {
      const connected = await openShared(
        socket,
        helloFor({
          root: SHARED_CODE_ROOT,
          version: SERVER_VERSION,
          argv: ["--config", env.configPath, ...argv],
          cwd: project,
          env: { ...process.env, [ROLE]: role },
        }),
      );
      open.push(connected);
      expect(connected.reply["o2b_welcome"]).toBe(1);
      const ask = async (method: string, params: unknown) =>
        (await connected.request(method, params))["result"] as Record<string, unknown>;
      return {
        instructions: async () => (await ask("initialize", {}))["instructions"] as string,
        tools: async () =>
          ((await ask("tools/list", {}))["tools"] as Array<{ name: string }>)
            .map(({ name }) => name)
            .toSorted(),
        call: async (name, args = {}) =>
          (await ask("tools/call", { name, arguments: args }))["structuredContent"] as Record<
            string,
            unknown
          >,
      };
    });
  } finally {
    await Promise.all(open.map((connected) => connected.close()));
    await handle.drain();
  }
}

interface Client {
  instructions(): Promise<string>;
  tools(): Promise<string[]>;
  call(name: string, args?: Record<string, unknown>): Promise<Record<string, unknown>>;
}

const EVERY_TOOL = [...new Set(Object.values(TOOL_SCOPE).flatMap((s) => buildToolTable(s)))].map(
  ({ name }) => name,
);

describe("the tools of a child's server", () => {
  test("are the six for looking something up, and one on the writer server", async () => {
    set(ROLE, "child");
    expect(await listed()).toEqual(LOOKING_UP);
    expect(await listed(["--scope", "writer"])).toEqual(["brain_context"]);
    for (const role of [undefined, "", "main", "Child"]) {
      set(ROLE, role);
      // oxlint-disable-next-line no-await-in-loop -- the environment is the case
      expect((await listed(["--scope", "writer"])).length).toBe(6);
      // oxlint-disable-next-line no-await-in-loop -- the environment is the case
      expect((await listed()).length).toBeGreaterThan(80);
    }
  });

  test("give way to a profile or a window the launch names, and not to the config", async () => {
    const full = await listed();
    const minimal = await listed(["--tool-profile", "minimal"]);
    const narrowed = await listed(["--disable-tool", "brain_note"]);
    set(ROLE, "child");
    expect(await listed(["--tool-profile", "full"])).toEqual(full);
    expect(await listed(["--tool-profile", "minimal"])).toEqual(minimal);
    expect(await listed(["--disable-tool", "brain_note"])).toEqual(narrowed);
    set(PROFILE, "minimal");
    expect(await listed()).toEqual(minimal);
    set(PROFILE, " ");
    expect(await listed()).toEqual(LOOKING_UP);
    appendFileSync(env.configPath, "mcp_tool_profile: minimal\n");
    expect(await listed()).toEqual(LOOKING_UP);
    // Without the declaration the config names the profile, as before.
    set(ROLE, undefined);
    expect(await listed()).toEqual(minimal);
  });

  test("stay under the profile an installer wrote into the start command", async () => {
    const installed = ["--tool-profile", "working", "--host-target", "codex"];
    const working = await listed(installed);
    expect(working.length).toBeGreaterThan(LOOKING_UP.length);
    set(ROLE, "child");
    expect(await listed(installed)).toEqual(LOOKING_UP);
    // The person who starts this very session still has the last word.
    set(PROFILE, "working");
    expect(await listed(installed)).toEqual(working);
  });

  test("follow the profile of the environment, not the installed one beside it", async () => {
    const installed = ["--tool-profile", "working", "--host-target", "codex"];
    const working = await listed(installed);
    const minimal = await listed(["--tool-profile", "minimal"]);
    const full = await listed();
    set(PROFILE, "minimal");
    expect(await listed(installed)).toEqual(working);
    set(ROLE, "child");
    expect(await listed(installed)).toEqual(minimal);
    set(PROFILE, "full");
    expect(await listed(installed)).toEqual(full);
    // A flag the launcher typed wins over the environment, as in a main session.
    expect(await listed(["--tool-profile", "minimal"])).toEqual(minimal);
  });

  test("are refused for an unknown profile by the name of its source", async () => {
    set(ROLE, "child");
    set(PROFILE, "no-such-profile");
    const refused = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const argv = ["--tool-profile", "working", "--host-target", "codex"];
      expect(await resolveMcpLaunch(["--config", env.configPath, ...argv])).toBe(2);
      expect(refused.mock.calls.flat().join("")).toContain(
        'unknown tool profile "no-such-profile" (from mcp_tool_profile / ' + PROFILE,
      );
    } finally {
      refused.mockRestore();
    }
  });
});

describe("what the Hermes provider calls by itself", () => {
  const provider = readFileSync(join(import.meta.dir, "../../plugins/hermes/provider.py"), "utf8");
  const ownCalls = [
    ...new Set(
      [...provider.matchAll(/(?:_safe_call|call_tool)\(\s*"([a-z_]+)"/gu)].map(([, name]) => name!),
    ),
  ].toSorted();

  test("is read from the provider", () => {
    expect(ownCalls).toContain("brain_pre_compact_extract");
    expect(ownCalls).toContain("skills_attach");
  });

  test.each([
    ["a child", "child", []],
    ["the profile working", undefined, ["--tool-profile", "working"]],
  ] as const)("is served under %s, and listed no more than elsewhere", async (_, role, argv) => {
    set(ROLE, role);
    const elsewhere = await served(argv);
    const { tools, report } = await served([...argv, "--harness", "hermes"]);
    const callable = tools.map(({ name }) => name);
    expect(ownCalls.filter((name) => !callable.includes(name))).toEqual([]);
    expect(await listed([...argv, "--harness", "hermes"])).toEqual(await listed(argv));
    expect(report.available).toEqual(elsewhere.report.available);
    expect(report.advertised_tool_count).toBe(elsewhere.report.advertised_tool_count);
    const added = callable.filter((name) => !elsewhere.tools.some((tool) => tool.name === name));
    expect(added.filter((name) => !ownCalls.includes(name))).toEqual([]);
  });

  test("a tool the launch switches off stays off", async () => {
    const { tools } = await served(
      "--tool-profile working --harness hermes --disable-tool brain_memory_bridge".split(" "),
    );
    const callable = tools.map(({ name }) => name);
    expect(callable).toContain("brain_pre_compact_extract");
    expect(callable).not.toContain("brain_memory_bridge");
  });
});

describe("the text of a child's server", () => {
  const textOf = async (scope: ToolScope, window?: readonly string[]): Promise<string> => {
    const { report } = evaluateToolSurface({
      scope,
      serverName: "case",
      ...(window !== undefined ? { window: { allowedTools: window } } : {}),
    });
    return (await childInstructions("agent-b", report)) ?? "no child";
  };

  test("holds the identity, the reader of the report and how to look something up", async () => {
    set(ROLE, "child");
    const full = await textOf(TOOL_SCOPE.full, LOOKING_UP);
    const writer = await textOf(TOOL_SCOPE.writer, LOOKING_UP);
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      [full, LOOKING_UP],
      [writer, ["brain_context"]],
    ];
    for (const [text, tools] of cases) {
      expect(text).toStartWith("You are @agent-b on this Open Second Brain vault.");
      expect(text).toContain(REPORTS_TO_ITS_PARENT);
      const named = EVERY_TOOL.filter((name) => new RegExp(`\\b${name}\\b`).test(text));
      expect(named.filter((name) => !tools.includes(name))).toEqual([]);
      expect(text).toContain("brain_context");
      expect(text).not.toMatch(/\bboard\b|\bpulse\b|\blog\b|\brecord/i);
      expect(text).toContain("withholds its other tools");
    }
    expect(full).toContain("brain_search");
    expect(full.length).toBeLessThan(1000);
  });

  test("says nothing of withheld tools where none is, and why an identity is missing", async () => {
    set(ROLE, "child");
    expect(await textOf(TOOL_SCOPE.full)).not.toContain("withholds");
    const { report } = evaluateToolSurface({
      scope: TOOL_SCOPE.full,
      serverName: "case",
    });
    const unresolved = await childInstructions(new Error("the config cannot be read."), report);
    expect(unresolved).toContain("the config cannot be read.");
    expect(unresolved).toContain(REPORTS_TO_ITS_PARENT);
  });

  test("is a child's alone", async () => {
    for (const role of [undefined, "", "main", "Child"]) {
      set(ROLE, role);
      // oxlint-disable-next-line no-await-in-loop -- the environment is the case
      expect(await textOf(TOOL_SCOPE.full, LOOKING_UP)).toBe("no child");
    }
  });
});

describe("a main session and a child that share one process", () => {
  test("each get their own tools, text and context", async () => {
    await withSharedServer(async (connect) => {
      const [main, child] = await Promise.all([connect("main"), connect("child")]);
      const [mainTools, childTools] = await Promise.all([main.tools(), child.tools()]);
      expect(childTools).toEqual(LOOKING_UP);
      expect(mainTools).toContain("brain_pulse");

      const [mainText, childText] = await Promise.all([main.instructions(), child.instructions()]);
      expect(childText).toContain(REPORTS_TO_ITS_PARENT);
      expect(childText).not.toMatch(/\bbrain_(?:feedback|note|pulse|board)\b/);
      const { report } = evaluateToolSurface({
        scope: TOOL_SCOPE.full,
        serverName: "open-second-brain",
      });
      expect(mainText).toBe(buildInstructions({ agent: "agent-b", capabilities: report }));

      switchDevice(env.storeRoot);
      const note = "The scale at the north gate is wrong.";
      await main.call("brain_pinned_context", { operation: "write", content: note });
      const [told, asked] = await Promise.all([
        main.call("brain_context"),
        child.call("brain_context"),
      ]);
      expect(told["pulse"]).toContain("Pulse board");
      expect(told["pinned"]).toMatchObject({ present: true, project: "harbor" });
      expect(told["content"]).toContain(note);
      expect(asked["pulse"]).toBe("");
      expect(asked["pinned"]).toMatchObject({ present: false });
      expect(JSON.stringify(asked)).not.toContain(note);
      expect(asked["counts"]).toEqual(told["counts"]);
    });
  });

  test("a child whose launch lists the board reads it and may not write it", async () => {
    await withSharedServer(async (connect) => {
      const child = await connect("child", ["--tool-profile", "full"]);
      expect(await child.tools()).toContain("brain_pulse");
      expect(await child.instructions()).not.toContain("brain_pulse");
      const board = await child.call("brain_pulse", { op: "read" });
      expect(board).toMatchObject({ status: "ok", group: "harbor" });
      const refused = await child.call("brain_pulse", {
        op: "write",
        changes: [
          {
            action: "raise",
            kind: "question",
            summary: "Which scale?",
            waiting: "blocked",
            change_text: "A question on the scale.",
            spoken_text: "A question on the scale.",
          },
        ],
      });
      expect(refused).toMatchObject({ status: "refused", reason: "child-session" });
    });
  });
});
