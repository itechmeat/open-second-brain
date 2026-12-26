/**
 * The start of the shared MCP process (`runSharedProcess`,
 * `src/cli/mcp-shared.ts`) up to the point where it would serve: what it
 * keeps of the shell that started it, and how it ends on a machine it cannot
 * serve on. No session joins here (`tests/mcp/shared/` does that).
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  runSharedProcess,
  SHARED_NOT_SERVED_EXIT,
  type McpAssemblyOps,
} from "../../src/cli/mcp-shared.ts";
import {
  clearOriginChannel,
  ORIGIN_CHANNEL,
  originChannelStamp,
  setOriginChannel,
} from "../../src/core/origin-channel.ts";
import { SHARED_SESSION_ONLY_ENV } from "../../src/core/runtime/index.ts";
import { pathsBeside } from "../../src/core/serving/index.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
let before: NodeJS.ProcessEnv = {};
beforeEach(() => {
  before = { ...process.env };
  for (const name of SHARED_SESSION_ONLY_ENV) process.env[name] = `of the session: ${name}`;
});
afterEach(() => {
  for (const name of SHARED_SESSION_ONLY_ENV) {
    if (before[name] === undefined) delete process.env[name];
    else process.env[name] = before[name];
  }
  clearOriginChannel();
});

/** The session's variables this process still has. */
const kept = (): string[] =>
  SHARED_SESSION_ONLY_ENV.filter((name) => process.env[name] === `of the session: ${name}`);

/** Start on `folder/s.sock`, with an assembly of its own, and say how it ended. */
async function start(folder: string, loadMcpAssembly: McpAssemblyOps["loadMcpAssembly"]) {
  const said: string[] = [];
  const code = await runSharedProcess(
    {
      paths: pathsBeside(join(folder, "s.sock")),
      configPath: join(folder, "config.yaml"),
      watch: "off",
      takeOver: false,
      log: (line) => said.push(line),
    },
    { loadMcpAssembly, resolveMcpLaunch: async () => 1 },
  );
  return { code, said };
}

test("a process that is to serve every session keeps nothing of the one whose shell started it", async () => {
  const atLoad: string[][] = [];
  const run = start(join(mkTemp("o2b-start-"), "run"), async () => {
    atLoad.push(kept());
    throw new Error("far enough");
  });
  await expect(run).rejects.toThrow("far enough");
  expect(atLoad).toEqual([[]]);
});

test("an address that cannot be made ends the start as not served, with the caller's environment whole", async () => {
  setOriginChannel(ORIGIN_CHANNEL.cli);
  const folder = join(mkTemp("o2b-start-"), "run");
  // A folder that holds something lies where the address belongs.
  mkdirSync(join(folder, "s.sock", "something"), { recursive: true, mode: 0o700 });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const { code, said } = await start(folder, async () => MCP_ASSEMBLY);
  expect(code).toBe(SHARED_NOT_SERVED_EXIT);
  expect(said.at(-1)).toMatch(/^server: no session can reach .*s\.sock: .+; not serving$/);
  expect(kept()).toEqual([...SHARED_SESSION_ONLY_ENV]);
  expect(originChannelStamp()).toBe(ORIGIN_CHANNEL.cli);
  // Neither the socket under its first name nor a half-published file of Windows is left.
  expect(readdirSync(folder).filter((name) => /\.(?:new|tmp)$/.test(name))).toEqual([]);
  // The lock is free again for whoever tries next.
  expect((await start(folder, async () => MCP_ASSEMBLY)).code).toBe(SHARED_NOT_SERVED_EXIT);
});

test("a fault that is no matter of the machine is not read as one", async () => {
  const fault = Object.assign(new Error("no such file"), { code: "ENOENT", syscall: "open" });
  const run = start(join(mkTemp("o2b-start-"), "run"), () => Promise.reject(fault));
  await expect(run).rejects.toBe(fault);
});
