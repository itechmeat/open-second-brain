/**
 * The shared mode of the MCP test area (`scripts/test-mcp-modes.ts`).
 *
 * The same test files run twice from one table: once as a process of its
 * own per session (the default), once the way the shared MCP process runs
 * them (`O2B_TEST_MCP_MODE=shared`, installed by the preload that row adds,
 * `tests/helpers/shared-mode-preload.ts`). In the
 * shared mode:
 *
 * 1. `process.env` and `process.cwd()` are routed by connection, exactly as
 *    in the shared process (`installConnectionScopedProcess`);
 * 2. every `MCPServer.handleRequest` a test makes outside a connection runs
 *    inside one (one id for the test process, as one session is one process
 *    in the process mode), with the environment and folder copied from the
 *    test's at that request, so a handler that lost the scope across an
 *    await answers differently from the process mode and the test says so;
 * 3. a real `o2b mcp` a test starts through the launcher goes through the
 *    forwarder and a shared process, when the forwarder is built
 *    (`native/forward/build.sh`): the switch is on, the socket folder is a
 *    root of this run, and every shared process started under it is drained
 *    after the last file and its folder removed.
 */

import { afterAll } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  connectionFrom,
  currentConnection,
  installConnectionScopedProcess,
  runInConnection,
} from "../../src/core/runtime/connection-context.ts";
import { MCPServer } from "../../src/mcp/server.ts";

/** The variable that selects the mode. */
export const TEST_MCP_MODE_ENV = "O2B_TEST_MCP_MODE";

/** Ask one shared process to drain; resolves when its socket closes. */
function drainSocket(path: string): Promise<void> {
  return new Promise((done) => {
    const socket = connect(path);
    const timer = setTimeout(() => {
      socket.destroy();
      done();
    }, 5000);
    socket.on("connect", () => socket.write(`${JSON.stringify({ o2b_control: "drain" })}\n`));
    socket.on("data", () => {});
    socket.on("error", () => {
      clearTimeout(timer);
      done();
    });
    socket.on("close", () => {
      clearTimeout(timer);
      done();
    });
  });
}

export function installSharedTestMode(
  attributeTo: (roots: string[]) => void,
  parent: string = tmpdir(),
): void {
  installConnectionScopedProcess();
  const original = MCPServer.prototype.handleRequest;
  // One connection id for the whole test process: a test of the process
  // mode stands for one session in one process, and may build a new server
  // per call of that session, so state kept per connection (the board's
  // session folders) maps to what it was per process. Isolation between
  // connections is the subject of `tests/mcp/shared/`. The environment and
  // folder are copied at each request, since a test may change them between
  // requests.
  const id = `test-${process.pid}`;
  MCPServer.prototype.handleRequest = function handleInConnection(
    this: MCPServer,
    ...args: Parameters<typeof original>
  ) {
    if (currentConnection() !== null) return original.apply(this, args);
    const connection = connectionFrom(id, { ...process.env }, process.cwd());
    return runInConnection(connection, () => original.apply(this, args));
  } as typeof original;

  const runtimeRoot = mkdtempSync(join(parent, "o2b-test-shared-"));
  chmodSync(runtimeRoot, 0o700);
  attributeTo([runtimeRoot]);
  process.env["XDG_RUNTIME_DIR"] = runtimeRoot;
  process.env["OPEN_SECOND_BRAIN_SHARED_SERVER"] = "on";
  // A shared process a test started idles out quickly instead of living to
  // the end of the run.
  process.env["OPEN_SECOND_BRAIN_MCP_SHARED_IDLE_EXIT_S"] = "2";
  afterAll(async () => {
    const dir = join(runtimeRoot, "open-second-brain");
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((name) => name.endsWith(".sock"));
    } catch {
      names = [];
    }
    await Promise.all(names.map((name) => drainSocket(join(dir, name))));
    rmSync(runtimeRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
}
