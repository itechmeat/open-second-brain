/**
 * The transports receive their server construction and response operations
 * (OpenSpec change `decouple-store-and-diagnostics`, Decision 1, "In-place
 * preparation"): the real operations stay in MCP, a transport given them
 * serves as before, and a transport started without them refuses by name
 * instead of serving a substitute. That the transports import no MCP
 * assembly is held by `tests/core/architecture/serving-move-set.test.ts`.
 */
import { describe, expect, test } from "bun:test";

import { TransportAssemblyMissingError } from "../../src/core/serving/index.ts";
import * as mcp from "../../src/mcp/index.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";
import { serveStdioFromString } from "../../src/core/serving/stdio.ts";
import { startHttp } from "../../src/core/serving/http.ts";

const INITIALIZE = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t" } },
});

describe("the supplied assembly", () => {
  test("a stdio handshake completes with the real operations", async () => {
    const out = await serveStdioFromString(MCP_ASSEMBLY, { vault: null }, `${INITIALIZE}\n`);
    const frame = JSON.parse(out.trim()) as { id: number; result?: unknown };
    expect(frame.id).toBe(1);
    expect(frame.result).toBeDefined();
  });

  test("a stdio transport without operations refuses by name", async () => {
    await expect(
      serveStdioFromString(undefined as never, { vault: null }, `${INITIALIZE}\n`),
    ).rejects.toBeInstanceOf(TransportAssemblyMissingError);
  });

  test("an HTTP transport without operations refuses by name before it listens", async () => {
    await expect(startHttp(undefined as never, { vault: null })).rejects.toBeInstanceOf(
      TransportAssemblyMissingError,
    );
  });

  test("two servers from one assembly are separate instances", () => {
    const a = MCP_ASSEMBLY.createServer({ vault: null }, {}, {});
    const b = MCP_ASSEMBLY.createServer({ vault: null }, {}, {});
    expect(a).not.toBe(b);
  });

  test("the MCP door no longer forwards a core string operation", () => {
    expect("slugify" in mcp).toBe(false);
    expect(mcp.MCP_ASSEMBLY).toBe(MCP_ASSEMBLY);
  });
});
