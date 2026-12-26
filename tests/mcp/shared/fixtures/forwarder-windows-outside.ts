/**
 * A machine may keep every program of a build in a job object that lets none
 * out, as the build machines of GitHub do. A shared process started there would
 * end with the build, so the forwarder rightly starts none, and no test could
 * see two sessions share. This finds such a job, and runs a test file outside of
 * it: the management service of Windows starts a program for the user who asks,
 * and what it starts is in no job of the one who asked.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Set in the run that the service started. */
const OUTSIDE = "O2B_TEST_OUTSIDE_THE_JOB";

export interface Order {
  readonly cmd: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string | undefined>;
  readonly log: string;
  readonly done: string;
}

export interface MachineJob {
  readonly inside: boolean;
  readonly limits: number;
}

/** The job in which the machine keeps what is started here. */
export function machineJob(): MachineJob {
  const asked = Bun.spawnSync({
    cmd: [process.execPath, join(import.meta.dir, "forwarder-windows-machine-job.ts")],
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
    windowsHide: true,
  });
  if (asked.exitCode !== 0) throw new Error(asked.stderr.toString());
  return JSON.parse(asked.stdout.toString()) as MachineJob;
}

/** Whether this is the run outside of the job. */
export const isOutside = (): boolean => process.env[OUTSIDE] === "1";

/** `words` as one command line; none of them holds a quote or ends in a backslash. */
const commandLine = (words: readonly string[]): string =>
  words.map((word) => `"${word}"`).join(" ");

const START = [
  "$ErrorActionPreference = 'Stop'",
  "$words = @{ CommandLine = $env:O2B_TEST_LINE; CurrentDirectory = $env:O2B_TEST_FOLDER }",
  "$made = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments $words",
  'if ($made.ReturnValue -ne 0) { throw "the service answered $($made.ReturnValue)" }',
  "$made.ProcessId",
].join("; ");

/**
 * Run the test file `file` outside of the job, with its order and output in
 * `folder`. The answer is the exit code and all it wrote; an end without an exit
 * code, or none within `ms`, is an error that shows what it wrote until then.
 */
export async function testOutside(
  file: string,
  folder: string,
  ms: number,
): Promise<{ readonly code: string; readonly output: string }> {
  const order: Order = {
    cmd: [process.execPath, "test", "--isolate", "--timeout", "30000", file],
    cwd: process.cwd(),
    env: { ...process.env, [OUTSIDE]: "1" },
    log: join(folder, "output.txt"),
    done: join(folder, "exit-code.txt"),
  };
  const orderFile = join(folder, "order.json");
  writeFileSync(orderFile, JSON.stringify(order));
  writeFileSync(order.log, "");
  const runner = join(import.meta.dir, "forwarder-windows-ordered-run.ts");
  // PowerShell 7 above this process names its own modules here, which the PowerShell of the system
  // cannot load; without the variable it finds its own.
  const inherited = Object.entries(process.env).filter(
    ([name]) => name.toLowerCase() !== "psmodulepath",
  );
  const asked = Bun.spawnSync({
    cmd: ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", START],
    env: {
      ...Object.fromEntries(inherited),
      O2B_TEST_LINE: commandLine([process.execPath, runner, orderFile]),
      O2B_TEST_FOLDER: order.cwd,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const pid = Number(asked.stdout.toString().trim());
  if (asked.exitCode !== 0 || !Number.isInteger(pid) || pid <= 0) {
    throw new Error(`nothing was started outside of the job: ${asked.stderr.toString()}`);
  }
  const output = (): string => readFileSync(order.log, "utf8");
  const end = Date.now() + ms;
  while (!existsSync(order.done)) {
    if (Date.now() > end) {
      Bun.spawnSync({
        cmd: ["taskkill.exe", "/pid", String(pid), "/t", "/f"],
        stdio: ["ignore", "ignore", "ignore"],
      });
      throw new Error(`the run outside of the job did not end within ${ms} ms:\n${output()}`);
    }
    // oxlint-disable-next-line no-await-in-loop -- polling another process
    await Bun.sleep(100);
  }
  return { code: readFileSync(order.done, "utf8"), output: output() };
}
