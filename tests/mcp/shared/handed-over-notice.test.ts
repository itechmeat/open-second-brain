/**
 * A session the shared MCP process of an older version still serves after
 * `o2b update` handed it over: the process stays reachable for control
 * requests on a socket of its own name (never for a new session), its
 * status names each connection's session stamp, and the session start
 * tells that session once that a restart runs the installed version
 * (`src/core/serving/shared/handed-over.ts`). Another session, a process that did
 * not hand over and a process of the installed version say nothing.
 */

import { sharedPaths } from "../../../src/core/serving/index.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../../src/cli/dispatch.ts";
import { SHARED_CODE_ROOT } from "../../../src/cli/mcp-shared.ts";
import { sessionStamp } from "../../../src/core/text/index.ts";
import { SERVER_VERSION } from "../../../src/mcp/protocol.ts";
import {
  handedOverProcesses,
  sharedOutdatedSessionNotice,
} from "../../../src/core/serving/shared/handed-over.ts";
import {
  startSharedServer,
  type SharedServerHandle,
} from "../../../src/core/serving/shared/server.ts";
import { sessionStartSharedOutdatedLine } from "../../../hooks/lib/outdated-session.ts";
import {
  helloFor,
  openShared,
  type SharedTestClient,
  TEST_SURROUNDINGS,
} from "../../helpers/shared-client.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { MCP_ASSEMBLY } from "../../../src/mcp/server.ts";

const mkTemp = tempDirs();
const posix = process.platform !== "win32";
const OLD = "0.0.1";
const servers: SharedServerHandle[] = [];
const clients: SharedTestClient[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  // oxlint-disable-next-line no-await-in-loop -- each in turn
  for (const s of servers.splice(0)) await s.drain();
});

/**
 * A socket folder of the test's own, and the environment that names it. The
 * names are short: a socket path has room for 103 bytes.
 */
function setup(): { dir: string; config: string; env: Record<string, string | undefined> } {
  const base = mkTemp("ho-");
  // The runtime folder itself: a socket name with a process id is close to
  // the longest a socket may have.
  const run = base;
  const dir = join(run, "open-second-brain");
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o700);
  return {
    dir,
    config: process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
    env: { ...process.env, XDG_RUNTIME_DIR: run },
  };
}

/** A shared process of `version` on the key a launcher of that version derives. */
async function startAt(
  s: ReturnType<typeof setup>,
  version: string,
): Promise<{ handle: SharedServerHandle; socket: string }> {
  const { socket } = sharedPaths({
    root: SHARED_CODE_ROOT,
    version,
    argv: [],
    cwd: "/",
    env: s.env,
  });
  const handle = await startSharedServer({
    assembly: MCP_ASSEMBLY,
    socketPath: socket,
    configPath: s.config,
    root: SHARED_CODE_ROOT,
    version,
    idleExitMs: 60_000,
    log: () => {},
    ownEnv: { ...process.env },
    surroundings: TEST_SURROUNDINGS,
    resolveLaunch: resolveMcpLaunch,
  });
  servers.push(handle);
  return { handle, socket };
}

async function sessionOn(
  socket: string,
  version: string,
  env: Record<string, string | undefined>,
): Promise<SharedTestClient> {
  const client = await openShared(
    socket,
    helloFor({ root: SHARED_CODE_ROOT, version, argv: [], cwd: mkTemp("o2b-cwd-"), env }),
  );
  clients.push(client);
  return client;
}

function notice(env: Record<string, string | undefined>, hostSessionId: string | null) {
  return sharedOutdatedSessionNotice({
    env,
    hostSessionId,
    root: SHARED_CODE_ROOT,
    installed: SERVER_VERSION,
  });
}

describe.skipIf(!posix)("a session served by a shared process that handed over", () => {
  test("is told once at its session start that a restart runs the installed version", async () => {
    const s = setup();
    const { handle, socket } = await startAt(s, OLD);
    const mine = await sessionOn(socket, OLD, { ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-mine" });
    await sessionOn(socket, OLD, { ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-other" });
    expect(mine.reply["o2b_welcome"]).toBe(1);

    // Before the hand-over: the process serves its version; nothing to say.
    expect(await notice({ ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-mine" }, null)).toBeNull();

    const answer = await handle.handOver();
    expect(answer.connections).toBe(2);
    // The socket of its key is gone, so no new session reaches it.
    expect(existsSync(socket)).toBe(false);
    const listed = await handedOverProcesses(s.dir);
    expect(listed.length).toBe(1);
    expect(listed[0]?.status.version).toBe(OLD);
    expect(listed[0]?.status.connections.map((c) => c.session).toSorted()).toEqual(
      [
        sessionStamp({ env: { OPEN_SECOND_BRAIN_SESSION_ID: "s-mine" }, hostSessionId: null }),
        sessionStamp({ env: { OPEN_SECOND_BRAIN_SESSION_ID: "s-other" }, hostSessionId: null }),
      ].toSorted(),
    );
    // A new session is refused there and runs elsewhere.
    await expect(
      openShared(
        listed[0]!.socket,
        helloFor({ root: SHARED_CODE_ROOT, version: OLD, argv: [], cwd: "/", env: s.env }),
      ).then((c) => c.reply["o2b_refused"]),
    ).resolves.toBe("draining");

    const line = await notice({ ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-mine" }, null);
    expect(line).toContain(`Open Second Brain ${SERVER_VERSION} is installed`);
    expect(line).toContain(`still runs ${OLD}`);
    expect(line).toContain(`restart the session to run ${SERVER_VERSION}`);
    // Once: the next start of the same session says nothing.
    expect(await notice({ ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-mine" }, null)).toBeNull();
    // The host's own session id names the session when the variable is not set.
    expect(
      await notice({ ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: undefined }, "s-other"),
    ).toContain(`still runs ${OLD}`);
    // A session the process does not serve hears nothing.
    expect(await notice({ ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-new" }, null)).toBeNull();
    // No session id at all: nothing to match, nothing said.
    expect(await notice({ ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: undefined }, null)).toBeNull();
  });

  test("the session start hook gives the line from its payload's session id, once", async () => {
    const s = setup();
    const { handle, socket } = await startAt(s, OLD);
    await sessionOn(socket, OLD, { ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-hook" });
    await handle.handOver();
    const env = { ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: undefined };
    const line = await sessionStartSharedOutdatedLine({ session_id: "s-hook" }, env);
    expect(line).toContain(`still runs ${OLD}`);
    expect(await sessionStartSharedOutdatedLine({ session_id: "s-hook" }, env)).toBeNull();
  });

  test("the handed-over socket goes with the process's last session", async () => {
    const s = setup();
    const { handle, socket } = await startAt(s, OLD);
    const only = await sessionOn(socket, OLD, { ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-1" });
    await handle.handOver();
    expect((await handedOverProcesses(s.dir)).length).toBe(1);
    await only.close();
    clients.splice(clients.indexOf(only), 1);
    expect(await handle.done).toBe("handed-over");
    expect(readdirSync(s.dir).filter((n) => n.endsWith(".sock"))).toEqual([]);
    expect(await handedOverProcesses(s.dir)).toEqual([]);
  });

  test("a process of the installed version that handed over tells nothing", async () => {
    const s = setup();
    const { handle, socket } = await startAt(s, SERVER_VERSION);
    await sessionOn(socket, SERVER_VERSION, { ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-1" });
    await handle.handOver();
    expect(await notice({ ...s.env, OPEN_SECOND_BRAIN_SESSION_ID: "s-1" }, null)).toBeNull();
  });

  test("no socket folder: nothing is read and nothing said", async () => {
    const base = mkTemp("o2b-handed-over-none-");
    expect(
      await notice(
        { XDG_RUNTIME_DIR: join(base, "absent"), OPEN_SECOND_BRAIN_SESSION_ID: "s" },
        null,
      ),
    ).toBeNull();
  });
});
