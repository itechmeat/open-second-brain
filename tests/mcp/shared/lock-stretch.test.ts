/**
 * One thread answers every session of the shared MCP process, so a lock
 * another process keeps may hold it only for the allowance of one stretch
 * (`lock-wait-allowance.ts`): writes of several sessions that all meet the
 * held lock are refused one after the other, and between them the event loop
 * turns, so a ping of another session is answered after one wait, not after
 * all of them.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../../src/cli/dispatch.ts";
import { SHARED_CODE_ROOT } from "../../../src/cli/mcp-shared.ts";
import {
  lockWaitAllowanceLeft,
  SYNCHRONOUS_STRETCH_MS,
} from "../../../src/core/lock-wait-allowance.ts";
import { loadSharedListener } from "../../../src/core/serving/index.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { SERVER_VERSION } from "../../../src/mcp/protocol.ts";
import { MCP_ASSEMBLY, type MCPServer } from "../../../src/mcp/server.ts";
import { helloFor, openShared, TEST_SURROUNDINGS } from "../../helpers/shared-client.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const { startSharedServer } = await loadSharedListener();
const mkTemp = tempDirs();
const STRETCH_MS = 500;
const ended: Array<() => Promise<unknown> | void> = [];
afterEach(async () => {
  for (const end of ended.splice(0).toReversed()) {
    // oxlint-disable-next-line no-await-in-loop -- in order: the clients, the server, the lock
    await end();
  }
});

/** A server whose writes take the lock `target` the way the stores do. */
function lockingServer(target: string): MCPServer {
  return {
    vault: null,
    reach: "local",
    classifiesWrite: (request: Record<string, unknown>) => request["method"] === "test/locked",
    handleRequest: (request: Record<string, unknown>) => {
      const answer = (result: unknown) =>
        Promise.resolve({ jsonrpc: "2.0", id: request["id"], result });
      if (request["method"] !== "test/locked") return answer({});
      try {
        acquireDirLock(target, {
          staleMs: STORE_LOCK_STALE_MS,
          budgetMs: 5_000,
          label: "store lock",
          remedy: "-",
        })();
        return answer({ refused: null });
      } catch (error) {
        return answer({ refused: (error as Error).message });
      }
    },
  } as unknown as MCPServer;
}

describe("a lock another process keeps", () => {
  test("holds a call of another session for one stretch, not for every write that meets it", async () => {
    const dir = join(mkTemp("o2b-lock-stretch-"), "run");
    mkdirSync(dir);
    chmodSync(dir, 0o700);
    const target = join(dir, "held");
    ended.push(
      acquireDirLock(target, {
        staleMs: STORE_LOCK_STALE_MS,
        budgetMs: 0,
        label: "store lock",
        remedy: "-",
      }),
    );
    const socketPath = join(dir, "s.sock");
    const server = await startSharedServer({
      assembly: MCP_ASSEMBLY,
      socketPath,
      configPath: process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      idleExitMs: 60_000,
      log: () => {},
      ownEnv: { ...process.env },
      surroundings: TEST_SURROUNDINGS,
      resolveLaunch: resolveMcpLaunch,
      makeServer: () => lockingServer(target),
      stretchMs: STRETCH_MS,
    });
    ended.push(() => server.drain());
    const clients = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        openShared(
          socketPath,
          helloFor({
            root: SHARED_CODE_ROOT,
            version: SERVER_VERSION,
            cwd: dir,
            env: { ...process.env },
          }),
        ),
      ),
    );
    ended.push(() => Promise.all(clients.map((client) => client.close())));

    const asked = performance.now();
    const writes = clients.slice(1).map((client) => client.request("test/locked"));
    const waits: number[] = [];
    const pings = (async () => {
      let done = false;
      void Promise.all(writes).then(() => {
        done = true;
      });
      while (!done) {
        const from = performance.now();
        // oxlint-disable-next-line no-await-in-loop -- one ping after the other
        await clients[0]!.request("ping");
        waits.push(performance.now() - from);
      }
    })();
    const refusals = await Promise.all(writes);
    await pings;
    // Every write waited its own allowance, so the four took longer than three.
    expect(performance.now() - asked).toBeGreaterThan(3 * STRETCH_MS);
    for (const frame of refusals) {
      expect((frame["result"] as { refused: string }).refused).toContain(
        `serves several sessions and waits at most ${STRETCH_MS} ms at a time`,
      );
    }
    // This client runs on the server's own thread, so its ping may leave only
    // after one wait and be answered after the next: two of the four, never more.
    expect(Math.max(...waits)).toBeLessThan(2.5 * STRETCH_MS);
  });

  test("the allowance is the shared process's own, and ends with it", async () => {
    const dir = join(mkTemp("o2b-lock-stretch-"), "run");
    mkdirSync(dir);
    chmodSync(dir, 0o700);
    const server = await startSharedServer({
      assembly: MCP_ASSEMBLY,
      socketPath: join(dir, "s.sock"),
      configPath: process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      idleExitMs: 60_000,
      log: () => {},
      ownEnv: { ...process.env },
      surroundings: TEST_SURROUNDINGS,
      resolveLaunch: resolveMcpLaunch,
    });
    expect(lockWaitAllowanceLeft()).toBe(SYNCHRONOUS_STRETCH_MS);
    await server.drain();
    await server.done;
    expect(lockWaitAllowanceLeft()).toBeNull();
  });
});
