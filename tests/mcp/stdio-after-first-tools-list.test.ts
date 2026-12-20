/**
 * `afterFirstToolsList` on the real stdio loop (ticket o2b-89muo).
 *
 * The background vault maintenance used to start before the loop read
 * its first line, so its synchronous part delayed the `initialize`
 * answer. It now starts from a callback the loop runs once, right after
 * the response frame of the FIRST `tools/list` request is written:
 * never before the `initialize` answer, never twice, never for a failed
 * dispatch that wrote no frame, and after an error frame too. A
 * throwing callback must not take the server down with it.
 *
 * The fixture is the real `serveStdio` over a PassThrough pair.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import { serveStdio } from "../../src/core/serving/stdio.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { type JsonRpcRequest, type JsonRpcResponse } from "../../src/core/serving/index.ts";
import { PROTOCOL_VERSION } from "../../src/mcp/protocol.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";

const temps: string[] = [];

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

function tempVault(): string {
  const dir = mkdtempSync(join(tmpdir(), "o2b-stdio-after-first-tools-list-"));
  temps.push(dir);
  return dir;
}

/** Poll a condition the loop reaches on its own schedule, or say what failed. */
async function until(condition: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (condition()) return;
    // oxlint-disable-next-line no-await-in-loop -- polling: each wait follows the check before it
    await Bun.sleep(5);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Let the loop run anything it would run right after a frame. */
const settle = (): Promise<void> => Bun.sleep(50);

function frame(id: number | undefined, method: string): string {
  return (
    JSON.stringify({
      jsonrpc: JSONRPC_VERSION,
      ...(id !== undefined ? { id } : {}),
      method,
      ...(method === "initialize" ? { params: { protocolVersion: PROTOCOL_VERSION } } : {}),
    }) + "\n"
  );
}

interface Frame {
  readonly id?: unknown;
  readonly error?: unknown;
}

function parsed(frames: string[]): Frame[] {
  return frames.map((line) => JSON.parse(line) as Frame);
}

/** A server whose `tools/list` dispatch fails, as a broken handler would. */
class FailingList extends MCPServer {
  override handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    if (request.method === "tools/list") return Promise.reject(new Error("list failed"));
    return super.handleRequest(request);
  }
}

interface Loop {
  readonly done: Promise<number>;
  readonly stdin: PassThrough;
  readonly frames: () => string[];
  readonly end: () => Promise<number>;
}

/**
 * Start the real loop. `atCall` receives, per call of the callback, the
 * frames that were written when it ran.
 */
function start(
  opts: { server?: MCPServer; afterFirstToolsList?: () => void } = {},
): Loop & { readonly calls: string[][] } {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const chunks: string[] = [];
  stdout.on("data", (c: Buffer) => chunks.push(c.toString("utf8")));
  const frames = (): string[] => chunks.join("").split("\n").filter(Boolean);
  const calls: string[][] = [];
  const vault = opts.server?.vault ?? tempVault();
  const done = serveStdio(
    MCP_ASSEMBLY,
    { vault },
    {
      stdin,
      stdout,
      server: opts.server,
      afterFirstToolsList: () => {
        calls.push(frames());
        opts.afterFirstToolsList?.();
      },
    },
  );
  return { done, stdin, frames, calls, end: async () => (stdin.end(), await done) };
}

describe("afterFirstToolsList", () => {
  test("runs once, after the first tools/list answer frame: not after initialize, not after a second tools/list", async () => {
    const vault = tempVault();
    bootstrapBrain(vault);
    const loop = start();

    loop.stdin.write(frame(1, "initialize"));
    await until(() => loop.frames().length === 1, "the initialize answer");
    // Nothing else was asked: the callback waits for a `tools/list`.
    await settle();
    expect(loop.calls).toHaveLength(0);

    loop.stdin.write(frame(2, "tools/list"));
    await until(() => loop.calls.length === 1, "the callback");
    // The tools/list answer frame was written before the callback ran.
    expect(loop.calls[0]!.length).toBe(2);
    expect(parsed(loop.calls[0]!).map((f) => f.id)).toEqual([1, 2]);
    const tools = (JSON.parse(loop.calls[0]![1]!) as { result: { tools: unknown[] } }).result.tools;
    expect(tools.length).toBeGreaterThan(0);

    loop.stdin.write(frame(3, "tools/list"));
    await until(() => loop.frames().length === 3, "the second tools/list answer");
    await settle();
    expect(loop.calls).toHaveLength(1);

    expect(await loop.end()).toBe(0);
    expect(loop.calls).toHaveLength(1);
  });

  test("runs after an error frame answering tools/list", async () => {
    const loop = start({ server: new FailingList({ vault: tempVault() }) });
    loop.stdin.write(frame(7, "tools/list"));
    await until(() => loop.calls.length === 1, "the callback after the error frame");
    const [last] = parsed(loop.calls[0]!).slice(-1);
    expect(last?.id).toBe(7);
    expect(last?.error).toBeDefined();
    expect(await loop.end()).toBe(0);
  });

  test("does not run for a tools/list dispatch that wrote no frame", async () => {
    // A notification has no id, so a failed one is answered with nothing.
    const loop = start({ server: new FailingList({ vault: tempVault() }) });
    loop.stdin.write(frame(undefined, "tools/list"));
    await settle();
    await settle();
    expect(loop.calls).toHaveLength(0);
    expect(loop.frames()).toHaveLength(0);
    // The first `tools/list` that is answered still runs it.
    loop.stdin.write(frame(1, "tools/list"));
    await until(() => loop.calls.length === 1, "the callback after the answered tools/list");
    expect(await loop.end()).toBe(0);
  });

  test("a throwing callback does not stop later requests from being answered", async () => {
    const vault = tempVault();
    bootstrapBrain(vault);
    const loop = start({
      afterFirstToolsList: () => {
        throw new Error("callback failed");
      },
    });
    loop.stdin.write(frame(1, "initialize"));
    await until(() => loop.frames().length === 1, "the initialize answer");
    loop.stdin.write(frame(2, "tools/list"));
    await until(() => loop.calls.length === 1, "the callback");
    loop.stdin.write(frame(3, "ping"));
    await until(() => loop.frames().length === 3, "the answer after the throwing callback");
    expect(parsed(loop.frames()).map((f) => f.id)).toEqual([1, 2, 3]);
    expect(await loop.end()).toBe(0);
  });
});
