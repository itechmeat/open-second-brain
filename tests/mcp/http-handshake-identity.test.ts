/**
 * The `initialize` instructions name the agent the client's tool calls
 * are logged under (issue 403).
 *
 * Over HTTP a per-agent token mints the request identity before dispatch,
 * and every tool call of that token is attributed to the token's agent.
 * The handshake used to name the process config identity instead, so a
 * token client was told to log under one name while its writes landed
 * under another. A token's `initialize` now names the token's agent; the
 * shared key, an anonymous request and stdio keep the config identity,
 * and their instructions stay byte-identical to each other.
 */

import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { TOOL_SCOPE, type ToolScope } from "../../src/core/serving/index.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttp, type HttpServerHandle } from "../../src/core/serving/http.ts";
import { serveStdioFromString } from "../../src/core/serving/stdio.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { mintAgentToken } from "../../src/core/brain/secrets/token-store.ts";
import { writePreference } from "../../src/core/rules/preference.ts";
import { BRAIN_PREFERENCE_STATUS } from "../../src/core/brain/types.ts";
import { PROTOCOL_VERSION } from "../../src/mcp/protocol.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { plantAgentToken } from "../helpers/mcp-tokens.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { defaultConfigPath } from "../../src/core/config.ts";

const CONFIG_AGENT = "operator";
const TOKEN_AGENT = "bob";
const SHARED_KEY = fakeCredential("shared", "-master-", "4f03");

let vault: string;
let handle: HttpServerHandle | null = null;
const envSaved = new Map<string, string | undefined>();

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-http-handshake-identity-"));
  bootstrapBrain(vault, {});
  setEnv("VAULT_AGENT_NAME", CONFIG_AGENT);
});

afterEach(async () => {
  if (handle !== null) await handle.close();
  handle = null;
  rmSync(vault, { recursive: true, force: true });
  for (const [key, value] of envSaved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  envSaved.clear();
});

function setEnv(key: string, value: string | undefined): void {
  if (!envSaved.has(key)) envSaved.set(key, process.env[key]);
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function rpc(method: string, id: number, params: Record<string, unknown> = {}) {
  return { jsonrpc: JSONRPC_VERSION, id, method, params };
}

const INITIALIZE = rpc("initialize", 1, { protocolVersion: PROTOCOL_VERSION, capabilities: {} });

async function postJson(body: unknown, key?: string): Promise<Record<string, any>> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (key !== undefined) headers.authorization = `Bearer ${key}`;
  const res = await fetch(handle!.url, { method: "POST", headers, body: JSON.stringify(body) });
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, any>;
}

async function start(scope: ToolScope, apiKey?: string): Promise<void> {
  handle = await startHttp(
    MCP_ASSEMBLY,
    { vault },
    { host: "127.0.0.1", port: 0, ...(apiKey !== undefined ? { apiKey } : {}) },
    { scope },
  );
}

async function httpInstructions(key?: string): Promise<string> {
  const body = await postJson(INITIALIZE, key);
  expect(body.error).toBeUndefined();
  return body.result.instructions as string;
}

async function stdioInstructions(scope: ToolScope): Promise<string> {
  const out = await serveStdioFromString(
    MCP_ASSEMBLY,
    { vault },
    `${JSON.stringify(INITIALIZE)}\n`,
    { scope },
  );
  const frame = JSON.parse(out.trim().split("\n")[0]!) as Record<string, any>;
  return frame.result.instructions as string;
}

/** The name the identity line tells the client to log under. */
function namedAgent(instructions: string): string | null {
  return /^You are @(\S+) on this Open Second Brain vault\./.exec(instructions)?.[1] ?? null;
}

describe.each([TOOL_SCOPE.full, TOOL_SCOPE.writer])("the %s scope handshake", (scope) => {
  test("a token's initialize names the token's agent, the rest of the text unchanged", async () => {
    const { tokenMaterial } = mintAgentToken(
      vault,
      "mcp_token_bob",
      TOKEN_AGENT,
      defaultConfigPath(),
      restrictToOwner,
    );
    await start(scope);
    const anonymous = await httpInstructions();
    const token = await httpInstructions(tokenMaterial);
    expect(namedAgent(anonymous)).toBe(CONFIG_AGENT);
    expect(namedAgent(token)).toBe(TOKEN_AGENT);
    expect(token).not.toContain(`@${CONFIG_AGENT}`);
    // Only the identity line moves: everything after it is the text every
    // other caller of this server reads.
    expect(token).toBe(anonymous.replace(`@${CONFIG_AGENT} `, `@${TOKEN_AGENT} `));
  });

  test("the shared key, no credential and stdio all keep the config identity, byte for byte", async () => {
    mintAgentToken(vault, "mcp_token_bob", TOKEN_AGENT, defaultConfigPath(), restrictToOwner);
    await start(scope, SHARED_KEY);
    const sharedKey = await httpInstructions(SHARED_KEY);
    await handle!.close();
    handle = null;
    await start(scope);
    const anonymous = await httpInstructions();
    const stdio = await stdioInstructions(scope);
    expect(namedAgent(sharedKey)).toBe(CONFIG_AGENT);
    expect(sharedKey).toBe(anonymous);
    expect(stdio).toBe(anonymous);
    expect(anonymous).not.toContain(`@${TOKEN_AGENT}`);
  });
});

describe("a token client logs under the name its handshake gave", () => {
  test("a write tool call of the token is attributed to the handshake's agent", async () => {
    const { tokenMaterial } = mintAgentToken(
      vault,
      "mcp_token_bob",
      TOKEN_AGENT,
      defaultConfigPath(),
      restrictToOwner,
    );
    await start(TOOL_SCOPE.writer);
    const told = namedAgent(await httpInstructions(tokenMaterial));
    const body = await postJson(
      rpc("tools/call", 2, { name: "brain_note", arguments: { text: "shipped the handshake" } }),
      tokenMaterial,
    );
    expect(body.error).toBeUndefined();
    const receipt = body.result.structuredContent as Record<string, unknown>;
    expect(receipt["agent"]).toBe(TOKEN_AGENT);
    expect(told).toBe(receipt["agent"] as string);
  });
});

/** The agent each audit row of `kind` names, oldest first. */
function rowAgents(kind: string): unknown[] {
  const dir = join(vault, "Brain", "log");
  if (!existsSync(dir)) return [];
  const agents: unknown[] = [];
  for (const name of readdirSync(dir)
    .filter((n) => n.endsWith(".jsonl"))
    .toSorted()) {
    for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
      if (!line.trim()) continue;
      const row = JSON.parse(line) as Record<string, any>;
      if (row["kind"] === kind) agents.push(row["agent"] ?? row["payload"]?.["agent"]);
    }
  }
  return agents;
}

describe("a token minted for a placeholder name", () => {
  test("the handshake names it as minted, the name the identity-bearing writes record", async () => {
    // `codex` is a placeholder the identity layer drops from a caller's
    // own `agent` argument; a token minted for it, before the mint refused
    // such names, still writes under it.
    const tokenMaterial = plantAgentToken(vault, "mcp_token_codex", "codex");
    writePreference(
      vault,
      {
        slug: "handshake-name",
        topic: "handshake name",
        principle: "name the writer",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-08T00:00:00Z",
        status: BRAIN_PREFERENCE_STATUS.confirmed,
        evidenced_by: [],
        confirmed_at: "2026-05-02T00:00:00Z",
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    await start(TOOL_SCOPE.full);
    const told = namedAgent(await httpInstructions(tokenMaterial));
    const call = (id: number, name: string, args: Record<string, unknown>) =>
      postJson(rpc("tools/call", id, { name, arguments: args }), tokenMaterial);
    const feedback = await call(2, "brain_feedback", {
      topic: "handshake name",
      signal: "positive",
      principle: "name it",
    });
    const evidence = await call(3, "brain_apply_evidence", {
      pref_id: "pref-handshake-name",
      artifact: "[[handshake]]",
      result: "applied",
    });
    const expire = await call(4, "brain_expire", {
      id: "pref-handshake-name",
      expires: "2030-01-01",
    });
    const note = await call(5, "brain_note", { text: "named the writer" });
    expect([feedback.error, evidence.error, expire.error, note.error]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(told).toBe("codex");
    expect(rowAgents("feedback")).toEqual([told]);
    expect(rowAgents("apply-evidence")).toEqual([told]);
    expect(rowAgents("expiration-set")).toEqual([told]);
    expect(rowAgents("note")).toEqual([told]);
  });
});
