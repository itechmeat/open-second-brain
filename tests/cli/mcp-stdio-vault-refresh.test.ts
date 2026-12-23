/**
 * `o2b mcp` on stdio and the background vault refresh (the managed-file
 * upgrade, the store migration, the index heal): the refresh starts from
 * the first `tools/list` answer or from a 10 s timer. A full-scope client
 * that sends `initialize` and closes stdin within those 10 s (a probe, a
 * health check) never reached either trigger, and the base behaviour,
 * which started the refresh at every server start, was lost for it. The
 * server now starts the refresh on a normal end of input and waits for
 * its hand-off (the detached workers it spawns) before it exits.
 *
 * The fixture is the real CLI in a child process with a throwaway HOME
 * and config (no product code reaches the operator's config), a vault
 * whose managed files are behind (the self-heal suite's way), and the
 * spawn-recording preload: the upgrade worker is recorded, never run.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../src/core/install/init.ts";
import { brainManualPath } from "../../src/core/brain/paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv, IS_WINDOWS } from "../helpers/platform.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REPO_ROOT = join(import.meta.dir, "../..");
const CLI = join(REPO_ROOT, "src/cli/main.ts");
/** The runtime running this suite, so the child never picks another Bun from PATH. */
const BUN = process.execPath;
/** Every worker the child starts is recorded, never run. */
const PRELOAD_SPAWNS = join(REPO_ROOT, "tests/hooks/fixtures/record-spawns-preload.ts");

/** The refresh is refused for an operation its caller left out. */
const PRELOAD_REFUSED = join(REPO_ROOT, "tests/hooks/fixtures/refused-refresh-preload.ts");

const temps: string[] = [];

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

/** An initialised vault whose managed files are behind, with a config naming it. */
function staleVault(): { vault: string; env: Record<string, string> } {
  const root = mkdtempSync(join(tmpdir(), "o2b-mcp-stdio-refresh-"));
  temps.push(root);
  const vault = join(root, "vault");
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  const configPath = join(root, "config.yaml");
  for (const dir of [vault, home, tmp]) mkdirSync(dir, { recursive: true });
  writeFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
  // The manual differs from the shipped one: the refresh hands the upgrade
  // to a detached `o2b brain upgrade --self-heal` worker.
  writeFileSync(brainManualPath(vault), "stale operator copy\n");
  return {
    vault,
    env: {
      PATH: process.env["PATH"] ?? "",
      // Without it a Windows child cannot initialise Winsock.
      ...(process.env["SYSTEMROOT"] ? { SYSTEMROOT: process.env["SYSTEMROOT"] } : {}),
      ...homeEnv(home),
      OPEN_SECOND_BRAIN_CONFIG: configPath,
      TMPDIR: tmp,
      TMP: tmp,
      TEMP: tmp,
    },
  };
}

/** The worker argvs the child started, one per recorded line. */
function recordedSpawns(log: string): ReadonlyArray<ReadonlyArray<string>> {
  return existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as string[])
    : [];
}

describe("o2b mcp on stdio: the vault refresh of a server that ends before either trigger", () => {
  // Each child start takes about a second here; a cold Windows runner
  // with the CLI's module graph to load takes several.
  test(
    "initialize, then end of input within 10 s and no tools/list: the upgrade worker is still started",
    async () => {
      const { vault, env } = staleVault();
      const spawns = join(vault, "..", "spawns.log");
      const proc = Bun.spawn([BUN, "--preload", PRELOAD_SPAWNS, CLI, "mcp", "--vault", vault], {
        cwd: REPO_ROOT,
        env: { ...env, RECORD_SPAWNS_TO: spawns },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      const stderrText = new Response(proc.stderr).text();
      const stdoutText = new Response(proc.stdout).text();
      proc.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "probe", version: "0" },
          },
        })}\n`,
      );
      await proc.stdin.end();
      const [stdout, stderr, code] = await Promise.all([stdoutText, stderrText, proc.exited]);

      // The server came up, answered, and ended by the end of its input.
      expect(stderr).toContain("listening on stdio");
      expect(stdout.trim().split("\n")).toHaveLength(1);
      expect(JSON.parse(stdout.trim())).toMatchObject({ id: 1, result: expect.any(Object) });
      expect(code).toBe(0);
      // No elapsed-time assertion: a slow start of the command line may
      // take longer than the fallback timer's ten seconds, and the timer
      // only starts once the server serves. The end of input cancels it,
      // so a worker recorded below was started by the end of input.

      // The refresh ran before the process exited: the hand-off to the
      // self-heal upgrade worker was made.
      const workers = recordedSpawns(spawns);
      expect(
        workers.filter((argv) => argv.includes("upgrade") && argv.includes("--self-heal")),
      ).toHaveLength(1);
      expect(workers.flat().join(" ")).toContain(vault);
    },
    IS_WINDOWS ? 60_000 : 30_000,
  );

  test(
    "a refresh refused for a missing operation: the server answers and names the member",
    async () => {
      const { vault, env } = staleVault();
      const proc = Bun.spawn([BUN, "--preload", PRELOAD_REFUSED, CLI, "mcp", "--vault", vault], {
        cwd: REPO_ROOT,
        env,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      const answers = Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      proc.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "probe", version: "0" },
          },
        })}\n`,
      );
      await proc.stdin.end();
      const [stdout, stderr, code] = await answers;
      expect(JSON.parse(stdout.trim())).toMatchObject({ id: 1, result: expect.any(Object) });
      expect(stderr).toContain("vault refresh: ");
      expect(stderr).toContain("resolveVaultScope");
      expect(code).toBe(0);
    },
    IS_WINDOWS ? 60_000 : 30_000,
  );
});
