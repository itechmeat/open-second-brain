/**
 * One server process for sessions of two projects (change
 * lighter-faster-context, design D14): the note a session pins, reads and
 * clears is that of the project it was opened in, whatever the other
 * session does in between.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../src/cli/dispatch.ts";
import { SHARED_CODE_ROOT } from "../../src/cli/mcp-shared.ts";
import { loadSharedListener } from "../../src/core/serving/index.ts";
import { SERVER_VERSION } from "../../src/mcp/protocol.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";
import { makeLaneEnv, type LaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { repository } from "../helpers/pinned-note.ts";
import { helloFor, openShared, TEST_SURROUNDINGS } from "../helpers/shared-client.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let lane: LaneEnv;
beforeEach(() => {
  lane = makeLaneEnv("store", "o2b-pin-shared-");
});
afterEach(() => lane.cleanup());

test("two sessions of one server keep a note each", async () => {
  const { parent, configPath } = lane.env;
  const folder = join(parent, "run");
  mkdirSync(folder);
  chmodSync(folder, 0o700);
  const socket = join(folder, "s.sock");
  const { startSharedServer } = await loadSharedListener();
  const handle = await startSharedServer({
    assembly: MCP_ASSEMBLY,
    socketPath: socket,
    configPath,
    root: SHARED_CODE_ROOT,
    version: SERVER_VERSION,
    idleExitMs: 60_000,
    log: () => {},
    ownEnv: { ...process.env },
    surroundings: TEST_SURROUNDINGS,
    resolveLaunch: resolveMcpLaunch,
  });
  const open: Array<{ close(): Promise<void> }> = [];
  const connect = async (name: string) => {
    const connected = await openShared(
      socket,
      helloFor({
        root: SHARED_CODE_ROOT,
        version: SERVER_VERSION,
        argv: ["--config", configPath],
        cwd: repository(join(parent, "work", name)),
        env: { ...process.env },
      }),
    );
    open.push(connected);
    return async (tool: string, args: Record<string, unknown> = {}): Promise<string> =>
      JSON.stringify(await connected.request("tools/call", { name: tool, arguments: args }));
  };
  try {
    const [alpha, beta] = [await connect("alpha"), await connect("beta")];
    const pin = (content: string) => ({ operation: "write", content });
    await Promise.all([
      alpha("brain_pinned_context", pin("marigold")),
      beta("brain_pinned_context", pin("snowdrop")),
    ]);
    const seen = () =>
      Promise.all(
        [alpha, beta].flatMap((ask) => [ask("brain_pinned_context"), ask("brain_context")]),
      );
    const [alphaRead, alphaContext, betaRead, betaContext] = await seen();
    for (const text of [alphaRead, alphaContext]) {
      expect(text).toContain("marigold");
      expect(text).not.toContain("snowdrop");
    }
    for (const text of [betaRead, betaContext]) {
      expect(text).toContain("snowdrop");
      expect(text).not.toContain("marigold");
    }
    await beta("brain_pinned_context", { operation: "clear" });
    const [stillThere, , cleared, without] = await seen();
    expect(stillThere).toContain("marigold");
    expect(`${cleared}${without}`).not.toMatch(/marigold|snowdrop/u);
  } finally {
    await Promise.all(open.map((connected) => connected.close()));
    await handle.drain();
  }
});
