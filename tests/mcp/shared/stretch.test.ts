/**
 * No external program holds the thread that answers every session of the
 * shared MCP process. One session calls a tool whose program does not
 * answer; a second session pings all the while.
 *
 * A place that awaits its program keeps the thread free: each ping is
 * answered within a second. A place that still waits synchronously does so
 * only within the allowance of one stretch (`lock-wait-allowance.ts`), set
 * lower here than in production so that the file stays short. The clients
 * run on the server's own thread, so a ping may leave after one stretch and
 * be answered after the next.
 *
 * POSIX only: the stand-ins are `sh` scripts first on `PATH`. A program that
 * Windows finds there is a `.cmd` shim, whose sleeping child outlives the
 * kill of its shell and would keep the folder of the test.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { Writable } from "node:stream";

import { resolveMcpLaunch } from "../../../src/cli/dispatch.ts";
import { SHARED_CODE_ROOT } from "../../../src/cli/mcp-shared.ts";
import { openClaims } from "../../../src/core/claims/index.ts";
import { resolveDeviceId } from "../../../src/core/config.ts";
import { openInstall, type InstallEnv } from "../../../src/core/install/index.ts";
import { loadSharedListener } from "../../../src/core/serving/index.ts";
import { SERVER_VERSION } from "../../../src/mcp/protocol.ts";
import { MCP_ASSEMBLY } from "../../../src/mcp/server.ts";
import { loadInstallBlockSafe } from "../../helpers/install-settings.ts";
import { card } from "../../core/board/fixtures/projection.ts";
import { resolverLine } from "../../helpers/resolver-command.ts";
import { helloFor, openShared, TEST_SURROUNDINGS } from "../../helpers/shared-client.ts";
import { makeTestStore } from "../../helpers/test-store.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const { startSharedServer } = await loadSharedListener();
const { appendClaimEvent } = await openClaims().ledger();
const { buildPayload, defaultRegistry } = await openInstall().adapters();
const mkTemp = tempDirs();

/** The allowance of one stretch in this file. */
const STRETCH_MS = 1_000;
/** A ping while a place awaits its program. */
const AWAITED_PING_MS = 1_000;
/** A ping while a place waits synchronously: two stretches and a margin. */
const SYNCHRONOUS_PING_MS = 2 * STRETCH_MS + 1_500;
/** The stand-in ends by itself after this many tenths of a second. */
const STAND_IN_TENTHS = 80;
/** Pings after the stand-in started before it is let go. */
const PINGS_MEANWHILE = 10;

const ended: Array<() => Promise<unknown> | void> = [];
afterEach(async () => {
  for (const end of ended.splice(0).toReversed()) {
    // oxlint-disable-next-line no-await-in-loop -- in order: the clients, then the server
    await end();
  }
});

interface Sandbox {
  readonly root: string;
  readonly vault: string;
  readonly bin: string;
  readonly repo: string;
  /** Written by the stand-in when it starts. */
  readonly started: string;
  /** Ends the stand-in when it exists. */
  readonly release: string;
}

function makeSandbox(): Sandbox {
  const root = mkTemp("o2b-stretch-");
  const at = (name: string) => join(root, name);
  for (const dir of [
    "run",
    "vault",
    "vault/Brain",
    "bin",
    "vault/.git",
    "repo",
    "repo/.git",
    "repo/.codegraph",
  ]) {
    mkdirSync(at(dir));
  }
  chmodSync(at("run"), 0o700);
  writeFileSync(at("repo/package.json"), "{}\n");
  writeFileSync(at("vault/Brain/_brain.yaml"), "schema_version: 1\n");
  writeFileSync(at("config.yaml"), `vault: ${at("vault")}\nagent_name: agent-a\n`);
  return {
    root,
    vault: at("vault"),
    bin: at("bin"),
    repo: at("repo"),
    started: at("started"),
    release: at("release"),
  };
}

/** A program that says it started and then does not answer until it is let go. */
function standIn(sandbox: Sandbox, name: string): string {
  const path = join(sandbox.bin, name);
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `: > '${sandbox.started}'`,
      "i=0",
      `while [ ! -e '${sandbox.release}' ] && [ $i -lt ${STAND_IN_TENTHS} ]; do sleep 0.1; i=$((i+1)); done`,
      "exit 1",
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return path;
}

interface Place {
  readonly name: string;
  readonly wait: "awaited" | "synchronous";
  readonly tool: string;
  readonly args: (sandbox: Sandbox) => Record<string, unknown>;
  /** Puts the program that does not answer in place. */
  readonly arrange: (sandbox: Sandbox) => void;
  readonly env?: (sandbox: Sandbox) => Readonly<Record<string, string>>;
}

const PLACES: ReadonlyArray<Place> = [
  {
    name: "the resolver command of a hygiene scan",
    wait: "awaited",
    tool: "brain_hygiene",
    args: () => ({ mode: "scan" }),
    arrange: (sandbox) => {
      const resolver = standIn(sandbox, "resolver");
      appendFileSync(join(sandbox.root, "config.yaml"), resolverLine(resolver));
      conflictingClaims(sandbox.vault);
    },
  },
  {
    name: "the code index asked by the health check",
    wait: "awaited",
    tool: "vault_health",
    args: ({ repo }) => ({ repo }),
    arrange: (sandbox) => void standIn(sandbox, "codegraph"),
  },
  {
    name: "the code index asked for its report",
    wait: "awaited",
    tool: "brain_codegraph_report",
    args: () => ({}),
    arrange: (sandbox) => void standIn(sandbox, "codegraph"),
  },
  {
    name: "git asked for the history of a note",
    wait: "awaited",
    tool: "brain_note_history",
    args: () => ({ path: "note.md" }),
    arrange: (sandbox) => void standIn(sandbox, "git"),
  },
  {
    name: "the desktop opener of a board page",
    wait: "synchronous",
    tool: "brain_board",
    args: ({ repo }) => ({ action: "open", board: "common", workspace: repo }),
    arrange: (sandbox) => {
      card(sandbox.vault, "A card to show");
      standIn(sandbox, "opener");
    },
    env: ({ bin }) => ({
      DISPLAY: ":0",
      OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND: JSON.stringify([join(bin, "opener"), "{target}"]),
    }),
  },
  {
    name: "an agent program asked for its registrations",
    wait: "synchronous",
    tool: "second_brain_wiring",
    args: () => ({ view: "hosts" }),
    arrange: (sandbox) => {
      registerInCodex(sandbox);
      standIn(sandbox, "codex");
    },
    env: ({ root }) => ({ HOME: root, CODEX_HOME: join(root, ".codex") }),
  },
];

/** The registration `o2b install` writes for Codex: only a registered program is asked. */
function registerInCodex({ root, vault }: Sandbox): void {
  const payload = buildPayload({ vault, agent_name: "agent-a", timezone: "UTC" });
  const sink = new Writable({ write: (_c, _e, cb) => cb() }) as unknown as NodeJS.WriteStream;
  const env: InstallEnv = {
    vault,
    home: root,
    cwd: root,
    env: { VAULT_AGENT_NAME: "agent-a", VAULT_TIMEZONE: "UTC" },
    now: new Date(),
    loadInstallBlockSafe,
  };
  // No `PATH`, so no program to ask: the adapter writes the file itself.
  const codex = defaultRegistry.get("codex")!;
  codex.apply(codex.plan(payload, env), payload, env, {
    dryRun: false,
    force: false,
    stdout: sink,
    stderr: sink,
  });
}

async function startServer(sandbox: Sandbox, env: Record<string, string | undefined>) {
  const socketPath = join(sandbox.root, "run", "s.sock");
  const server = await startSharedServer({
    assembly: MCP_ASSEMBLY,
    socketPath,
    configPath: join(sandbox.root, "config.yaml"),
    root: SHARED_CODE_ROOT,
    version: SERVER_VERSION,
    idleExitMs: 60_000,
    log: () => {},
    // The home folder is one of the things a session and the process must share.
    ownEnv: { ...process.env, HOME: env["HOME"] },
    surroundings: TEST_SURROUNDINGS,
    resolveLaunch: resolveMcpLaunch,
    stretchMs: STRETCH_MS,
  });
  ended.push(() => server.drain());
  const session = async () => {
    const client = await openShared(
      socketPath,
      helloFor({
        root: SHARED_CODE_ROOT,
        version: SERVER_VERSION,
        argv: ["--repo", sandbox.repo],
        cwd: sandbox.repo,
        env,
      }),
    );
    ended.push(() => client.close());
    expect(client.reply["o2b_refused"]).toBeUndefined();
    return client;
  };
  return { caller: await session(), other: await session() };
}

/** Two values of one fact that nobody has settled, for the resolver to judge. */
function conflictingClaims(vault: string): void {
  for (const [day, value] of [
    ["01", "Berlin"],
    ["05", "Lisbon"],
  ] as const) {
    appendClaimEvent(
      vault,
      {
        ts: `2026-06-${day}T10:00:00Z`,
        agent: `agent-${day}`,
        entity: "acme",
        aspect: "hq",
        value,
        source: `[[note-${day}]]`,
      },
      { resolveDeviceId },
    );
  }
}

describe.skipIf(process.platform === "win32")("a program that does not answer", () => {
  test.each(PLACES.map((place) => [place.name, place] as const))(
    "%s leaves another session its answers",
    async (_name, place) => {
      const store = makeTestStore("o2b-stretch-store-");
      ended.push(() => store.cleanup());
      const sandbox = makeSandbox();
      place.arrange(sandbox);
      const { caller, other } = await startServer(sandbox, {
        ...process.env,
        ...place.env?.(sandbox),
        OPEN_SECOND_BRAIN_CONFIG: join(sandbox.root, "config.yaml"),
        PATH: `${sandbox.bin}${delimiter}${process.env["PATH"] ?? ""}`,
      });

      let done = false;
      const call = caller
        .request("tools/call", { name: place.tool, arguments: place.args(sandbox) })
        .finally(() => {
          done = true;
        });
      // From one answer to the next: the thread may be held between two pings.
      let longest = 0;
      let answered = performance.now();
      const ping = async () => {
        await other.request("ping");
        longest = Math.max(longest, performance.now() - answered);
        answered = performance.now();
      };
      let meanwhile = 0;
      while (!done) {
        // oxlint-disable-next-line no-await-in-loop -- one ping after the other
        await ping();
        if (existsSync(sandbox.started)) meanwhile += 1;
        if (meanwhile === PINGS_MEANWHILE) writeFileSync(sandbox.release, "");
        // oxlint-disable-next-line no-await-in-loop -- a pause between two pings
        await Bun.sleep(20);
      }
      await ping();
      const answer = await call;

      // The place was reached, or the pings prove nothing.
      expect(existsSync(sandbox.started) ? "started" : JSON.stringify(answer).slice(0, 600)).toBe(
        "started",
      );
      expect(longest).toBeLessThan(
        place.wait === "awaited" ? AWAITED_PING_MS : SYNCHRONOUS_PING_MS,
      );
      if (place.wait === "awaited") expect(meanwhile).toBeGreaterThanOrEqual(PINGS_MEANWHILE);
    },
    60_000,
  );
});
