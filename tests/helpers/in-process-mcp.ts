/**
 * Test helper: a tool call on a server object over a temporary vault, in
 * the test process.
 *
 * Many test files build `MCPServer` themselves, each with its own wrapper
 * around a call. `mcpHarness` is the one wrapper: a vault and a config
 * file in a directory the calling test file removes, a server over them
 * at local reach unless told otherwise, and requests sent through
 * `handleRequest` as one tool call each (`withToolCall`), so a call never
 * overlaps an in-process CLI run (`in-process-cli.ts`).
 *
 * The harness names its vault and config file to the server explicitly
 * and leaves the environment and the working directory alone. A test
 * whose tool needs a store sets one up with `test-store.ts`, as before.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { MCPServer, type MCPServerRuntimeOptions } from "../../src/mcp/server.ts";
import { type JsonRpcResponse } from "../../src/core/serving/index.ts";
import { withToolCall } from "./in-process-cli.ts";

export interface McpHarnessOptions {
  /** Create the `Brain/` tree (default true). */
  readonly brain?: boolean;
  /** Lines appended to the configuration file. */
  readonly config?: string;
  /** Options of the server; `reach` is local unless given. */
  readonly runtime?: MCPServerRuntimeOptions;
}

export interface McpToolOutcome {
  readonly isError: boolean;
  readonly text: string;
  readonly structured: unknown;
  readonly response: JsonRpcResponse;
}

export interface McpHarness {
  readonly root: string;
  readonly vault: string;
  readonly configPath: string;
  readonly server: MCPServer;
  call(name: string, args?: Record<string, unknown>): Promise<McpToolOutcome>;
  request(method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse>;
}

/** The shape of a `tools/call` result this reads; anything else reads as empty. */
interface ToolResultShape {
  readonly isError?: unknown;
  readonly content?: ReadonlyArray<{ readonly text?: unknown }>;
  readonly structuredContent?: unknown;
}

/**
 * The outcome of one `tools/call` response. A JSON-RPC error is a failure
 * with its message as the text and its data as the structured content;
 * otherwise the result's own `isError`, the text of its first content
 * entry and its structured content.
 */
export function toolOutcome(response: JsonRpcResponse): McpToolOutcome {
  if (response.error !== undefined) {
    return {
      isError: true,
      text: response.error.message,
      structured: response.error.data ?? null,
      response,
    };
  }
  const result = (response.result ?? {}) as ToolResultShape;
  const first = Array.isArray(result.content) ? result.content[0] : undefined;
  return {
    isError: result.isError === true,
    text: typeof first?.text === "string" ? first.text : "",
    structured: result.structuredContent ?? null,
    response,
  };
}

/**
 * A server over a new vault in a directory from `mkTemp`, the factory
 * `tempDirs()` returns, so the calling test file removes it.
 */
export function mcpHarness(
  mkTemp: (prefix: string) => string,
  options: McpHarnessOptions = {},
): McpHarness {
  const root = mkTemp("o2b-mcp-harness-");
  const vault = join(root, "vault");
  mkdirSync(options.brain === false ? vault : join(vault, "Brain"), { recursive: true });
  const configPath = join(root, "config.yaml");
  // The vault line in the form `test-vault.ts` writes, then the caller's.
  const extra = options.config === undefined ? "" : options.config.replace(/\n?$/, "\n");
  writeFileSync(configPath, `vault: ${vault}\n${extra}`);
  const server = new MCPServer(
    { vault, configPath },
    { ...options.runtime, reach: options.runtime?.reach ?? TRANSPORT_REACH.local },
  );
  let nextId = 1;

  async function request(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<JsonRpcResponse> {
    const label =
      method === "tools/call" && typeof params["name"] === "string"
        ? `tools/call ${params["name"]}`
        : method;
    const id = nextId++;
    const response = await withToolCall(label, () =>
      server.handleRequest({ jsonrpc: "2.0", id, method, params }),
    );
    if (response === null) {
      throw new Error(`mcpHarness: the server sent no response to ${label}`);
    }
    return response;
  }

  return {
    root,
    vault,
    configPath,
    server,
    request,
    call: async (name, args) =>
      toolOutcome(await request("tools/call", { name, arguments: args ?? {} })),
  };
}
