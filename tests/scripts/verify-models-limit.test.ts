/**
 * A check that runs into its limit: it is stopped with every process it
 * started, the server that holds its output included, and the run goes on
 * to the next check, names the stopped one and fails.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { formatReport } from "../../scripts/verify-models.ts";
import { runBounded } from "../../scripts/verification/bounded-process.ts";
import {
  APALACHE_VERSION,
  runVerification,
  type CheckerCall,
} from "../../scripts/verification/runner.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);

const mkTemp = tempDirs();
const WRAPPED_RUN = join(import.meta.dir, "fixtures", "wrapped-run.ts");
const STUBBORN = join(import.meta.dir, "fixtures", "stubborn-checker.ts");
/** Long enough for the stand-in to start its server. */
const LIMIT_MS = 3_000;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Whether `pid` ends soon; a killed process stays visible until it is reaped. */
async function gone(pid: number): Promise<boolean> {
  for (let look = 0; look < 100 && alive(pid); look += 1) await Bun.sleep(50);
  return !alive(pid);
}

const serverOf = (pidFile: string) => Number(readFileSync(pidFile, "utf8"));

const env = Object.fromEntries(
  Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
);

const stubborn = (pidFile: string, cwd: string, timeoutMs: number, mode = "stays") =>
  runBounded(process.execPath, [STUBBORN, pidFile, mode], { cwd, env, timeoutMs });

/** A root with one protocol `a`: an invariant, its control and its witness. */
function rootWithOneProtocol(): string {
  const root = mkTemp("o2b-verify-limit-run-");
  const dir = join(root, "verification", "a");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "model.qnt"), "module m {}\n");
  writeFileSync(join(dir, "controls.qnt"), "module bad {}\n");
  const model = { file: "model.qnt", main: "m", maxSteps: 4 };
  const checks = [
    { ...model, id: "inv", kind: "invariant", name: "safe" },
    {
      ...model,
      id: "ctl",
      kind: "control",
      file: "controls.qnt",
      main: "bad",
      name: "safe",
      guards: "inv",
    },
    { ...model, id: "wit", kind: "witness", name: "neverHeld", guards: "inv" },
  ];
  writeFileSync(join(dir, "checks.json"), JSON.stringify({ checks }));
  return root;
}

describe("a check over its limit", () => {
  test("is stopped with its whole process tree and keeps what it printed", async () => {
    const dir = mkTemp("o2b-verify-limit-");
    const pidFile = join(dir, "server.pid");
    const result = await stubborn(pidFile, dir, LIMIT_MS);
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout).toBe("checker started\n");
    expect(await gone(serverOf(pidFile))).toBe(true);
  });

  test("fails the run by name, after the checks behind it have run", async () => {
    const root = rootWithOneProtocol();
    const pidFile = join(root, "server.pid");
    const checker = (call: CheckerCall) => {
      if (call.main === "m" && call.name === "safe") {
        return stubborn(pidFile, call.cwd, call.timeoutMs);
      }
      writeFileSync(call.itfPath, '{"states":[{}]}');
      const stdout = `[violation] Found an issue (1ms).\n  ${call.name}\n`;
      return Promise.resolve({ exitCode: 1, stdout, stderr: "" });
    };
    const { exitCode, report } = await runVerification({
      root,
      only: null,
      selfTest: false,
      checker,
      env,
      quintVersion: "stand-in",
      timeoutMs: LIMIT_MS,
    });
    expect(exitCode).toBe(1);
    expect(report.apalacheVersion).toBe(APALACHE_VERSION);
    expect(report.checks.map((c) => [c.id, c.actual, c.stoppedAtMs])).toEqual([
      ["inv", "INCONCLUSIVE", LIMIT_MS],
      ["ctl", "FAIL", null],
      ["wit", "FAIL", null],
    ]);
    const named = `a/inv: expected PASS, got INCONCLUSIVE (stopped at its limit of ${LIMIT_MS} ms)`;
    expect(report.mismatches).toEqual([named]);
    expect(formatReport(report, exitCode)).toContain(named);
    expect(await gone(serverOf(pidFile))).toBe(true);
  });
});

describe("a check that ends by itself", () => {
  test.skipIf(process.platform === "win32")(
    "leaves no server behind and is not held by its output",
    async () => {
      const dir = mkTemp("o2b-verify-exit-");
      const pidFile = join(dir, "server.pid");
      const result = await stubborn(pidFile, dir, 50_000, "exits");
      expect([result.exitCode, result.timedOut]).toEqual([0, false]);
      expect(await gone(serverOf(pidFile))).toBe(true);
    },
  );

  test("a program that cannot start is neither a success nor a limit", async () => {
    const dir = mkTemp("o2b-verify-start-");
    const missing = join(dir, "no-such-program");
    expect(existsSync(missing)).toBe(false);
    const result = await runBounded(missing, [], { cwd: dir, env, timeoutMs: 50_000 });
    expect(result.timedOut).toBe(false);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).not.toBe("");
  });
});

describe.skipIf(process.platform === "win32")(
  "what the checker leaves in its temporary folder",
  () => {
    /** Start a run whose checker leaves a folder behind, and wait for that folder. */
    async function started(mode: "fails" | "stays") {
      const temp = mkTemp("o2b-verify-left-");
      const marker = join(mkTemp("o2b-verify-marker-"), "folder");
      const run = Bun.spawn([process.execPath, WRAPPED_RUN, rootWithOneProtocol(), marker, mode], {
        env: { ...env, TMPDIR: temp },
        stdio: ["ignore", "ignore", "pipe"],
      });
      for (let look = 0; look < 400 && !existsSync(marker); look += 1) await Bun.sleep(50);
      const [left, ...pids] = readFileSync(marker, "utf8").trim().split("\n");
      return { run, temp, left: left!, pids: pids.map(Number) };
    }

    test("is gone after a run whose checks fail", async () => {
      const { run, temp, left } = await started("fails");
      expect(await run.exited).toBe(1);
      expect(left).toStartWith(temp);
      expect(readdirSync(temp)).toEqual([]);
    });

    test("is gone after a run that is stopped, with every process of the check", async () => {
      const { run, temp, pids } = await started("stays");
      expect(pids.map(alive)).toEqual([true, true]);
      run.kill("SIGTERM");
      expect(await run.exited).toBe(143);
      expect(readdirSync(temp)).toEqual([]);
      expect(await Promise.all(pids.map(gone))).toEqual([true, true]);
    });

    test.skipIf(CHMOD_CANNOT_DENY)("is named by a stopped run that cannot remove it", async () => {
      const { run, temp } = await started("stays");
      chmodSync(temp, 0o500);
      try {
        run.kill("SIGTERM");
        expect(await run.exited).toBe(143);
        const [scratch] = readdirSync(temp);
        expect(await new Response(run.stderr).text()).toContain(
          `verify-models: ${join(temp, scratch!)} could not be removed: `,
        );
      } finally {
        chmodSync(temp, 0o700);
      }
    });
  },
);
