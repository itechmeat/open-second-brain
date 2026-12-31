/**
 * `brain_pinned_context` names the register the note lives in
 * (`store:<partition>/pinned/<project>`), never `Brain/pinned.md` or an
 * absolute vault path.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { brainTreeDigest, switchDevice } from "../core/brain/store-only/fixtures.ts";
import { repository } from "../helpers/pinned-note.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

async function pinned(
  server: MCPServer,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const r = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: { name: "brain_pinned_context", arguments: args },
  })) as { result: { content: ReadonlyArray<{ text: string }>; isError?: boolean } };
  expect(r.result.isError).not.toBe(true);
  return JSON.parse(r.result.content[0]!.text) as Record<string, unknown>;
}

async function serverFor(e: StoreEnv): Promise<MCPServer> {
  const server = new MCPServer(
    { vault: e.vault, configPath: e.configPath },
    { reach: TRANSPORT_REACH.local, workspaceDir: repository(join(e.parent, "alpha")) },
  );
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "t", version: "0" },
    },
  });
  return server;
}

describe("brain_pinned_context result paths", () => {
  test.each([
    ["private", ["shared", "private"]],
    ["shared", ["shared"]],
  ] as const)("every call names the register in %s, not a path", async (partition, partitions) => {
    env = makeStoreEnv("o2b-pinned-name-", { partitions });
    switchDevice(env.storeRoot);
    const before = brainTreeDigest(env.vault);
    const server = await serverFor(env);
    const name = `store:${partition}/pinned/alpha`;
    for (const args of [
      { operation: "write", content: "task facts" },
      { operation: "read" },
      { operation: "append", content: "more" },
      { operation: "clear" },
      { operations: [{ op: "write", content: "batched" }] },
    ]) {
      const result = await pinned(server, args);
      expect(result["path"]).toBe(name);
      expect(result["absolute_path"]).toBe(name);
      expect(JSON.stringify(result)).not.toContain(env.vault);
      expect(JSON.stringify(result)).not.toContain("pinned.md");
    }
    expect(brainTreeDigest(env.vault)).toBe(before);
  });
});
