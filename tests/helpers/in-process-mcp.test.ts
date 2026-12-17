/**
 * The in-process tool call: a server over a temporary vault, its outcomes
 * read the same way for a JSON-RPC error and for a tool's own failure, and
 * no process-wide state touched.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import type { JsonRpcResponse } from "../../src/core/serving/index.ts";
import { GUARDED_ENV } from "./env-leak-guard.ts";
import { ConcurrentInProcessRunError, runInProcess } from "./in-process-cli.ts";
import { mcpHarness, toolOutcome } from "./in-process-mcp.ts";
import { tempDirs } from "./temp-dir.ts";

const mkTemp = tempDirs();

function toolNames(response: JsonRpcResponse): string[] {
  return ((response.result as { tools: Array<{ name: string }> }).tools ?? []).map((t) => t.name);
}

describe("the harness", () => {
  test("the default vault has a Brain directory, one built with brain: false has none", () => {
    const withBrain = mcpHarness(mkTemp);
    const without = mcpHarness(mkTemp, { brain: false });
    expect(existsSync(join(withBrain.vault, "Brain"))).toBe(true);
    expect(existsSync(without.vault)).toBe(true);
    expect(existsSync(join(without.vault, "Brain"))).toBe(false);
    expect(withBrain.vault).toBe(join(withBrain.root, "vault"));
    expect(withBrain.configPath).toBe(join(withBrain.root, "config.yaml"));
  });

  test("configuration lines follow the vault line", () => {
    const h = mcpHarness(mkTemp, { config: "# marker" });
    expect(readFileSync(h.configPath, "utf8")).toBe(`vault: ${h.vault}\n# marker\n`);
    expect(h.server.configPath).toBe(h.configPath);
    expect(h.server.vault).toBe(h.vault);
  });

  test("the reach is local unless the runtime options name one", () => {
    expect(mcpHarness(mkTemp).server.reach).toBe(TRANSPORT_REACH.local);
    const remote = mcpHarness(mkTemp, { runtime: { reach: TRANSPORT_REACH.remote } });
    expect(remote.server.reach).toBe(TRANSPORT_REACH.remote);
  });

  test("a known tool answers with text, an unknown one resolves as a failure", async () => {
    const h = mcpHarness(mkTemp);
    const status = await h.call("second_brain_status");
    expect(status.isError).toBe(false);
    expect(status.text.length).toBeGreaterThan(0);
    expect(status.response.id).toBeDefined();
    const unknown = await h.call("no_such_tool_here");
    expect(unknown.isError).toBe(true);
    expect(unknown.response.id).toBeDefined();
    expect(unknown.response.id).not.toBe(status.response.id);
  });

  test("the writer scope lists fewer tools than the default scope", async () => {
    const full = toolNames(await mcpHarness(mkTemp).request("tools/list"));
    const writer = toolNames(
      await mcpHarness(mkTemp, { runtime: { scope: "writer" } }).request("tools/list"),
    );
    expect(full.length).toBeGreaterThan(0);
    expect(writer.length).toBeGreaterThan(0);
    expect(writer.length).toBeLessThan(full.length);
  });

  test("a request the server does not answer rejects", async () => {
    const h = mcpHarness(mkTemp);
    await expect(h.request("notifications/initialized")).rejects.toThrow(
      "notifications/initialized",
    );
  });

  test("building and calling a harness leaves the process as it was", async () => {
    const env = process.env;
    const guarded = GUARDED_ENV.map((name) => [name, process.env[name]] as const);
    const cwd = process.cwd();
    const h = mcpHarness(mkTemp);
    await h.call("second_brain_status");
    await h.request("tools/list");
    expect(process.env).toBe(env);
    expect(GUARDED_ENV.map((name) => [name, process.env[name]] as const)).toEqual(guarded);
    expect(process.cwd()).toBe(cwd);
  });

  test("a tool call during an open CLI run is refused naming both", async () => {
    const h = mcpHarness(mkTemp);
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    const run = runInProcess(
      async () => {
        await gate;
        return 0;
      },
      ["pending", "entry"],
      { env: { ...(process.env as Record<string, string>) }, cwd: process.cwd() },
    );
    const err = await h.call("second_brain_status").then(
      () => null,
      (e: unknown) => e,
    );
    release();
    await run;
    expect(err).toBeInstanceOf(ConcurrentInProcessRunError);
    const message = (err as Error).message;
    expect(message).toContain("tools/call second_brain_status");
    expect(message).toContain(JSON.stringify(["pending", "entry"]));
  });
});

describe("toolOutcome", () => {
  const base = { jsonrpc: "2.0", id: 1 } as const;

  test("a JSON-RPC error is a failure with its message and data", () => {
    const data = { code: "invalid_params", detail: "x" };
    const response = {
      ...base,
      error: { code: -32602, message: "bad arguments", data },
    } as unknown as JsonRpcResponse;
    const outcome = toolOutcome(response);
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toBe("bad arguments");
    expect(outcome.structured).toEqual(data);
    expect(outcome.response).toBe(response);
  });

  test("a tool's own failure in its result is a failure without a JSON-RPC error", () => {
    const response: JsonRpcResponse = {
      ...base,
      result: { isError: true, content: [{ type: "text", text: "refused" }] },
    };
    const outcome = toolOutcome(response);
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toBe("refused");
    expect(outcome.structured).toBeNull();
    expect(outcome.response).toBe(response);
  });

  test("empty content with structured content is a success with empty text", () => {
    const structured = { count: 3 };
    const outcome = toolOutcome({
      ...base,
      result: { content: [], structuredContent: structured },
    });
    expect(outcome.isError).toBe(false);
    expect(outcome.text).toBe("");
    expect(outcome.structured).toBe(structured);
  });
});
