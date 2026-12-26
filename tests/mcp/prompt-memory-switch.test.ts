/**
 * The handshake of a server whose prompt memory is deferred (change
 * session-start-context, design D6): it carries no instructions, the tools
 * are the same, and nothing counts as shown.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { renderLogDayHeader, renderLogEntryBlock } from "../../src/core/brain/log.ts";
import type { RequestIdentity } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { readTokenNote } from "../../src/mcp/token-access.ts";
import { TOOL_ERROR_CODE } from "../../src/mcp/tool-error-codes.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

const SWITCH = "OPEN_SECOND_BRAIN_PROMPT_MEMORY";
const ANNOUNCEMENT = "A dream digest is available";

const saved = process.env[SWITCH];
let env: StoreEnv | null = null;
afterEach(() => {
  if (saved === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = saved;
  env?.cleanup();
  env = null;
});

/** A vault whose last dream run has a digest nobody was told of. */
function digestVault(): StoreEnv {
  env = makeStoreEnv("o2b-mcp-prompt-memory-", { dualWrite: false });
  const runs = join(env.vault, "Brain", "log", "dream-runs");
  mkdirSync(runs, { recursive: true });
  const run = "dream-2026-11-28-100000";
  writeFileSync(
    join(env.vault, "Brain", "log", "2026-11-28.md"),
    `${renderLogDayHeader("2026-11-28")}\n${renderLogEntryBlock({
      timestamp: "2026-11-28T10:00:00Z",
      eventType: "dream",
      body: { run_id: run, new_unconfirmed: ["[[pref-rule-a|Keep changes small]]"] },
    })}`,
  );
  writeFileSync(join(runs, `${run}.jsonl`), '{"phase":"started"}\n{"phase":"finalized"}\n');
  return env;
}

/** What a fresh server answers to the handshake and to `tools/list`, with the switch at `value`. */
async function handshake(
  e: StoreEnv,
  value: string | undefined,
  identity?: RequestIdentity,
): Promise<{ readonly initialize: Record<string, unknown>; readonly tools: string }> {
  if (value === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = value;
  const server = new MCPServer({ vault: e.vault, configPath: e.configPath });
  const ask = async (id: number, method: string, params: object): Promise<unknown> =>
    (
      (await server.handleRequest({ jsonrpc: "2.0", id, method, params }, identity)) as {
        result: unknown;
      }
    ).result;
  const initialize = (await ask(1, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "prompt-memory-test", version: "0" },
  })) as Record<string, unknown>;
  return { initialize, tools: JSON.stringify(await ask(2, "tools/list", {})) };
}

describe("a server whose prompt memory is deferred", () => {
  test("answers the handshake without instructions and lists the same tools; the digest waits for an ordinary one", async () => {
    const e = digestVault();
    const deferred = await handshake(e, "DEFERRED");
    expect("instructions" in deferred.initialize).toBe(false);
    const plain = await handshake(e, undefined);
    expect(plain.initialize["instructions"]).toContain(ANNOUNCEMENT);
    expect(deferred.tools).toBe(plain.tools);
    const { instructions, ...rest } = plain.initialize;
    expect(instructions).toBeDefined();
    expect(deferred.initialize).toEqual(rest);
  });

  test("a token that may only read is told so by an ordinary server alone", async () => {
    const e = digestVault();
    const reader: RequestIdentity = { agent: "ada", via: "token", readOnly: true };
    const deferred = await handshake(e, "deferred", reader);
    expect("instructions" in deferred.initialize).toBe(false);
    const plain = await handshake(e, undefined, reader);
    expect(plain.initialize["instructions"]).toStartWith(
      readTokenNote(TOOL_ERROR_CODE.tokenReadOnly),
    );
  });

  test("any other value is as no value", async () => {
    const e = digestVault();
    expect(await handshake(e, "on")).toEqual(await handshake(e, undefined));
  });
});
