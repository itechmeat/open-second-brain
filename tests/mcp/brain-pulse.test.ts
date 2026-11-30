/**
 * `brain_pulse` (design D8; spec `pulse-board` "The tool is on the
 * always-loaded writer server", "Every server scope teaches the reply
 * rule", "No caller names a project, an agent, a device or a session",
 * "The shape of the arguments is checked first"; spec `pulse-session`
 * "Hosts without hooks follow the rule from the instructions"), through
 * the MCP server in-process.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_PREVIEW_BUDGET,
  PULSE_SNAPSHOT_FILE,
  PULSE_STATE_DIR,
  PULSE_STREAM,
  SESSION_ROLE_ENV,
} from "../../src/core/pulse/constants.ts";
import { sessionKey, SESSION_ENV } from "../../src/core/agent-context/session-identity.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/graph/transport-reach.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { VIEW_TARGET_ENV } from "../../src/core/view/constants.ts";
import { PULSE_TOOLS } from "../../src/mcp/brain/pulse-tools.ts";
import {
  evaluateToolCapabilities,
  type RuntimeCapabilityWindow,
} from "../../src/mcp/capabilities.ts";
import { WITHHELD_BLOCK_HEADING } from "../../src/mcp/instruction-segments.ts";
import { buildInstructions } from "../../src/mcp/instructions.ts";
import { TOOL_SURFACE_PROFILES } from "../../src/mcp/profiles.ts";
import { INVALID_PARAMS, MCPError } from "../../src/mcp/protocol.ts";
import { auditToolDescriptions } from "../../src/mcp/registry-guard.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { TOOL_SCOPE, type ToolScope } from "../../src/mcp/tool-contract.ts";
import { TOOL_ERROR_CODE } from "../../src/mcp/tool-error-codes.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

let env: StoreEnv;
let alpha: string;
let beta: string;
beforeEach(() => {
  env = makeStoreEnv("o2b-brain-pulse-", { legacyTree: false });
  alpha = join(env.parent, "work", "alpha");
  beta = join(env.parent, "work", "beta");
  mkdirSync(alpha, { recursive: true });
  mkdirSync(beta, { recursive: true });
});
afterEach(() => {
  delete process.env[SESSION_ROLE_ENV];
  env.cleanup();
});

type Answer = Record<string, unknown>;

function server(reach: TransportReach = TRANSPORT_REACH.local, dir: string = alpha): MCPServer {
  return new MCPServer(
    { vault: env.vault, configPath: env.configPath },
    { reach, workspaceDir: dir },
  );
}

async function call(args: Answer, s: MCPServer = server()): Promise<Answer> {
  return (await s.callTool("brain_pulse", args))["structuredContent"] as Answer;
}

async function refusal(args: Answer, s: MCPServer = server()): Promise<MCPError> {
  try {
    await s.callTool("brain_pulse", args);
  } catch (err) {
    if (err instanceof MCPError) return err;
    throw err;
  }
  throw new Error("expected a refusal");
}

const codeOf = (err: MCPError): unknown => (err.data as { code?: unknown } | undefined)?.code;

const records = () => readStreamRecords(env.storeRoot, "shared", { stream: PULSE_STREAM }).records;

const snapshotPath = (): string =>
  join(
    openStore({ root: env.storeRoot, device: "dev-a" }).deviceStateDir,
    PULSE_STATE_DIR,
    PULSE_SNAPSHOT_FILE,
  );

const raise = (summary: string) => ({
  op: "write",
  changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
});

describe("brain_pulse round trips", () => {
  test("a write raises, a read shows the board and the item by number", async () => {
    const written = await call(raise("Which database?"));
    expect(written).toMatchObject({
      status: "ok",
      group: "alpha",
      results: [{ index: 0, action: "raise", number: "1", outcome: "recorded" }],
      board: { items: [{ number: "1", summary: "Which database?", state: "open" }], more: 0 },
    });
    const board = await call({ op: "read" });
    expect(board).toMatchObject({ status: "ok", group: "alpha", scope: "project" });
    expect((board["groups"] as Answer[]).map((g) => g["project"])).toEqual(["alpha"]);
    const byNumber = await call({ op: "read", numbers: ["1"] });
    expect(byNumber).toMatchObject({
      status: "ok",
      items: [{ number: "1", summary: "Which database?", project: "alpha", round: 1 }],
      unknown: [],
    });
    expect(records().map((r) => [r.kind, r.body["authority"]])).toEqual([
      ["pulse-slot", "agent"],
      ["pulse-item", "agent"],
    ]);
  });

  test("a child session reads and is refused a write", async () => {
    await call(raise("first"));
    process.env[SESSION_ROLE_ENV] = "child";
    expect(await call(raise("second"))).toMatchObject({
      status: "refused",
      reason: "child-session",
    });
    expect((await call({ op: "read" }))["status"]).toBe("ok");
    expect(records()).toHaveLength(2);
  });

  test("a remote caller reads every group and writes into the server's group with no session", async () => {
    await call(raise("alpha's"));
    await call(raise("beta's"), server(TRANSPORT_REACH.local, beta));
    const remote = server(TRANSPORT_REACH.remote, alpha);
    const all = await call({ op: "read", scope: "all" }, remote);
    expect((all["groups"] as Answer[]).map((g) => g["project"])).toEqual(["alpha", "beta"]);
    expect(await call(raise("from afar"), remote)).toMatchObject({ status: "ok", group: "alpha" });
    const item = records().findLast((r) => r.kind === "pulse-item")!;
    expect(item.body["project"]).toBe("alpha");
    expect(item.body["session"]).toBeNull();
  });
});

/** A context a transport would mint for a token caller at remote reach, in `dir`. */
const tokenContext = (dir: string) =>
  ({
    vault: env.vault,
    vaultOrNull: env.vault,
    configPath: env.configPath,
    repoRoot: null,
    reach: TRANSPORT_REACH.remote,
    ruleScope: { workspaceDir: dir, harness: null },
    requestIdentity: { agent: "remote-agent", via: "token" as const },
    agentName: "remote-agent",
  }) as unknown as Parameters<(typeof PULSE_TOOLS)[number]["handler"]>[0];

describe("the server stamps the caller", () => {
  test("a remote token caller's item carries the token's agent and no session", async () => {
    const saved = process.env[SESSION_ENV];
    process.env[SESSION_ENV] = "a-local-session";
    try {
      const answer = (await PULSE_TOOLS[0]!.handler(
        tokenContext(alpha),
        raise("from a token"),
      )) as Answer;
      expect(answer).toMatchObject({ status: "ok", group: "alpha" });
    } finally {
      if (saved === undefined) delete process.env[SESSION_ENV];
      else process.env[SESSION_ENV] = saved;
    }
    const item = records().findLast((r) => r.kind === "pulse-item")!;
    expect(item.agent).toBe("remote-agent");
    expect(item.body["session"]).toBeNull();
  });

  test("a local caller's item carries the session its host names", async () => {
    const saved = process.env[SESSION_ENV];
    process.env[SESSION_ENV] = "session-of-the-host";
    try {
      expect(await call(raise("from this session"))).toMatchObject({ status: "ok" });
    } finally {
      if (saved === undefined) delete process.env[SESSION_ENV];
      else process.env[SESSION_ENV] = saved;
    }
    const item = records().findLast((r) => r.kind === "pulse-item")!;
    expect(item.body["session"]).toBe(sessionKey("session-of-the-host"));
  });
});

describe("the page at the vault root", () => {
  test("brain_update_note on pulse.md is refused as a write into the human view folder", async () => {
    const saved = process.env[VIEW_TARGET_ENV];
    process.env[VIEW_TARGET_ENV] = env.vault;
    let text: string;
    try {
      text = JSON.stringify(
        await server()
          .callTool("brain_update_note", { path: "pulse.md", content: "- forged item\n" })
          .catch((err: unknown) => ({ error: err instanceof Error ? err.message : String(err) })),
      );
    } finally {
      if (saved === undefined) delete process.env[VIEW_TARGET_ENV];
      else process.env[VIEW_TARGET_ENV] = saved;
    }
    expect(text).toContain("human view folder");
    expect(existsSync(join(env.vault, "pulse.md"))).toBe(false);
  });
});

describe("the shape of the arguments", () => {
  test.each(["project", "agent", "device", "session", "command"])(
    "a top-level %s fails as invalid parameters",
    async (key) => {
      const err = await refusal({ ...raise("x"), [key]: "alpha" });
      expect(err.code).toBe(INVALID_PARAMS);
      expect(records()).toEqual([]);
    },
  );

  test.each([
    [
      "changes[0].project",
      { op: "write", changes: [{ ...raise("x").changes[0], project: "beta" }] },
    ],
    ["lines.bogus", { op: "write", lines: { now: "x", bogus: "y" } }],
  ] as const)(
    "a nested unknown property fails naming %s; nothing is read or written",
    async (path, args) => {
      const err = await refusal(args as unknown as Answer);
      expect(err.code).toBe(INVALID_PARAMS);
      expect(err.message).toContain(path);
      expect(records()).toEqual([]);
      expect(existsSync(snapshotPath())).toBe(false);
    },
  );

  const change = { action: "raise", kind: "notice", summary: "x" };
  test.each([
    ["21 changes", { op: "write", changes: Array.from({ length: 21 }, () => change) }],
    ["21 numbers", { op: "read", numbers: Array.from({ length: 21 }, (_, i) => String(i + 1)) }],
    ["four recent lines", { op: "write", lines: { recent: ["a", "b", "c", "d"] } }],
    [
      "summary on a close",
      { op: "write", changes: [{ action: "close", number: "1", summary: "x" }] },
    ],
    ["scope with numbers", { op: "read", scope: "all", numbers: ["1"] }],
    ["changes on a read", { op: "read", changes: [change] }],
    ["a write with neither lines nor changes", { op: "write" }],
    ["summary: 5", { op: "write", changes: [{ action: "raise", kind: "notice", summary: 5 }] }],
    ["an action outside its list", { op: "write", changes: [{ action: "delete", number: "1" }] }],
    ...["toString", "constructor", "__proto__", "hasOwnProperty"].map(
      (action) =>
        [
          `the action ${action}, a name of Object's prototype`,
          { op: "write", changes: [{ action }] },
        ] as const,
    ),
    ["a scope outside its list", { op: "read", scope: "mine" }],
  ] as const)("%s fails as invalid parameters", async (_name, args) => {
    const err = await refusal(args as unknown as Answer);
    expect(err.code).toBe(INVALID_PARAMS);
    expect(codeOf(err)).not.toBe(TOOL_ERROR_CODE.unknownOperation);
    expect(records()).toEqual([]);
  });

  test("waiting, meanwhile, details and deadline null on a raise and waiting null on a reopen are absent", async () => {
    const raised = await call({
      op: "write",
      changes: [
        {
          action: "raise",
          kind: "notice",
          summary: "with nulls",
          waiting: null,
          meanwhile: null,
          details: null,
          deadline: null,
        },
      ],
    });
    expect(raised).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
    const number = (raised["results"] as Answer[])[0]!["number"] as string;
    await call({ op: "write", changes: [{ action: "close", number }] });
    expect(
      await call({
        op: "write",
        changes: [{ action: "reopen", number, reason: "again", waiting: null, meanwhile: null }],
      }),
    ).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
  });

  test("an op outside its list answers unknown_operation", async () => {
    const err = await refusal({ op: "bogus" });
    expect(err.code).toBe(INVALID_PARAMS);
    expect(codeOf(err)).toBe(TOOL_ERROR_CODE.unknownOperation);
    expect(err.message).toBe("brain_pulse: 'op' must be one of read, write");
  });
});

describe("the tool's place", () => {
  test("descriptions stay within their caps and the answer has a preview budget", () => {
    expect(auditToolDescriptions(PULSE_TOOLS)).toEqual([]);
    expect(PULSE_TOOLS[0]!.description.length).toBeLessThanOrEqual(300);
    expect(PULSE_TOOLS[0]!.previewBudget).toBe(PULSE_PREVIEW_BUDGET);
    expect(PULSE_TOOLS[0]!.kind).toBe("write");
  });
});

const render = (scope: ToolScope, window?: RuntimeCapabilityWindow): string =>
  buildInstructions({
    agent: "pin-agent",
    scope,
    capabilities: evaluateToolCapabilities(buildToolTable(scope), {
      scope,
      serverName: "open-second-brain-test",
      window,
    }).report,
  });

describe("the instructions", () => {
  const RULES = [
    "a line in the owner's message that starts with = and an item number (=12) is a reply to that item",
    "A child session or a subagent never writes the board",
    "No agent runs o2b brain pulse answer, done, withdraw, reopen or checkpoint from a shell",
  ];
  // The full, writer and catalog bodies are byte-pinned in
  // tests/fixtures/instruction-bodies; the two profiles are new here.
  test.each([
    ["the recall profile", TOOL_SCOPE.full, TOOL_SURFACE_PROFILES["recall"]!.window],
    ["the minimal profile", TOOL_SCOPE.full, TOOL_SURFACE_PROFILES["minimal"]!.window],
  ] as const)("%s carries the reply rule", (_name, scope, window) => {
    const text = render(scope, window);
    for (const rule of RULES) expect(text).toContain(rule);
  });

  test.each([TOOL_SCOPE.full, TOOL_SCOPE.writer, TOOL_SCOPE.catalog])(
    "a window that withholds brain_pulse drops the paragraph and names the tool (%s)",
    (scope) => {
      const text = render(scope, { disabledTools: ["brain_pulse"] });
      const [body, withheld] = text.split(WITHHELD_BLOCK_HEADING);
      expect(withheld).toBeDefined();
      expect(body).not.toContain("brain_pulse");
      for (const rule of RULES) expect(body).not.toContain(rule);
      expect(withheld).toContain("brain_pulse");
    },
  );
});
