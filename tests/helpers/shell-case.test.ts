/**
 * The shell-case runner (`tests/helpers/shell-case.ts`): a case marked
 * string-only, or one that would feed itself or never end, is refused
 * before any process starts; a run that hangs is killed with its whole
 * process group within its timeout; a background child that outlives its
 * shell is killed when the shell exits; and a run a test did not await is
 * named and ended by the guard the preload runs after every test.
 *
 * Every pid this file waits on or kills is one this file started: the
 * shell the runner spawned, or the child that shell wrote into a pid file
 * of this file's own scratch folder.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  endShellCaseLeftovers,
  refusalReason,
  runShellCase,
  ShellCaseRefused,
  startedShellCaseCount,
  stringOnly,
} from "./shell-case.ts";
import { tempDirs } from "./temp-dir.ts";

const mkTemp = tempDirs();
const POSIX = process.platform !== "win32";

/** True while a process with this pid exists (a zombie included). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Resolve once `pid` is gone; false at the deadline. */
async function gone(pid: number, deadlineMs: number): Promise<boolean> {
  const until = Date.now() + deadlineMs;
  while (alive(pid)) {
    if (Date.now() >= until) return false;
    await Bun.sleep(10);
  }
  return true;
}

/** The pid the case wrote into `file`, once it is there. */
async function pidFrom(file: string, deadlineMs = 5_000): Promise<number> {
  const until = Date.now() + deadlineMs;
  for (;;) {
    if (existsSync(file)) {
      const text = readFileSync(file, "utf8").trim();
      if (text !== "") return Number(text);
    }
    if (Date.now() >= until) throw new Error(`no pid in ${file}`);
    await Bun.sleep(10);
  }
}

/** End a pid this file started if a red run left it alive. */
function endOwn(pid: number | undefined): void {
  if (pid !== undefined && Number.isInteger(pid) && pid > 0 && alive(pid)) {
    process.kill(pid, "SIGKILL");
  }
}

describe("runShellCase: cases that must never run for real", () => {
  test("a case marked string-only is refused before anything starts", async () => {
    const dir = mkTemp("o2b-shell-case-");
    const before = startedShellCaseCount();
    const marked = stringOnly("touch ran", "classified as a string only");
    await expect(runShellCase(marked, { cwd: dir })).rejects.toBeInstanceOf(ShellCaseRefused);
    expect(existsSync(join(dir, "ran"))).toBe(false);
    expect(startedShellCaseCount()).toBe(before);
  });

  // Each command creates a marker and exits before its dangerous part, so
  // a runner that failed to refuse it leaves the marker and nothing else.
  test.each([
    ["writes its own stdin with tee", "touch ran; exit 0; tee /dev/stdin <<'EOF'\nx\nEOF"],
    ["writes its own stdin with cat", "touch ran; exit 0; cat > /dev/stdin <<'EOF'\nx\nEOF"],
    [
      "writes its own stdin by descriptor",
      "touch ran; exit 0; tee /proc/self/fd/0 <<'EOF'\nx\nEOF",
    ],
    ["runs yes", "touch ran; exit 0; yes"],
    ["loops while true", "touch ran; exit 0; while true; do :; done"],
    ["loops while :", "touch ran; exit 0; while :; do :; done"],
    ["reads an endless device", "touch ran; exit 0; cat /dev/zero"],
    ["waits on a terminal", "touch ran; exit 0; read x < /dev/tty"],
    ["opens a network socket", "touch ran; exit 0; exec 3<>/dev/tcp/127.0.0.1/9"],
    ["defines the fork loop", "touch ran; exit 0; :(){ :|:& };:"],
    ["follows a file", "touch ran; exit 0; tail -f /dev/null"],
  ])("a command that %s is refused unmarked", async (_shape, command) => {
    const dir = mkTemp("o2b-shell-case-");
    const before = startedShellCaseCount();
    expect(refusalReason(command)).toBeString();
    await expect(runShellCase(command, { cwd: dir })).rejects.toBeInstanceOf(ShellCaseRefused);
    expect(existsSync(join(dir, "ran"))).toBe(false);
    expect(startedShellCaseCount()).toBe(before);
  });
});

describe.skipIf(!POSIX)("runShellCase: a run never outlives its test", () => {
  test("a bounded command runs and reports its output", async () => {
    const dir = mkTemp("o2b-shell-case-");
    expect(refusalReason("printf '%s' \"$0\"")).toBeUndefined();
    const run = await runShellCase("printf '%s' \"$0\"", { cwd: dir, args: ["it's"] });
    expect(run).toMatchObject({ status: 0, stdout: "it's", timedOut: false, strays: false });
  });

  test("a hanging child is killed with its whole group within the timeout", async () => {
    const dir = mkTemp("o2b-shell-case-");
    const pidFile = join(dir, "child.pid");
    let child: number | undefined;
    try {
      const started = Date.now();
      // The shell ignores TERM and waits on a background child: only a
      // kill of the whole group ends both.
      const run = await runShellCase(`trap '' TERM; sleep 30 & echo $! > child.pid; wait`, {
        cwd: dir,
        timeoutMs: 300,
      });
      child = await pidFrom(pidFile);
      expect(run.timedOut).toBe(true);
      expect(Date.now() - started).toBeLessThan(300 + 3_000);
      expect(await gone(run.pid, 3_000)).toBe(true);
      expect(await gone(child, 3_000)).toBe(true);
    } finally {
      endOwn(child);
    }
  });

  test("a background child that outlives its shell is killed when the shell exits", async () => {
    const dir = mkTemp("o2b-shell-case-");
    const pidFile = join(dir, "child.pid");
    let child: number | undefined;
    try {
      const run = await runShellCase("sleep 30 & echo $! > child.pid", { cwd: dir });
      child = await pidFrom(pidFile);
      expect(run).toMatchObject({ status: 0, timedOut: false, strays: true });
      expect(await gone(child, 3_000)).toBe(true);
    } finally {
      endOwn(child);
    }
  });

  test("the guard names and ends a run the test did not await", async () => {
    const dir = mkTemp("o2b-shell-case-");
    const pidFile = join(dir, "shell.pid");
    let shell: number | undefined;
    try {
      const pending = runShellCase("echo $$ > shell.pid; sleep 30", {
        cwd: dir,
        timeoutMs: 10_000,
      });
      shell = await pidFrom(pidFile);
      const left = endShellCaseLeftovers();
      expect(left).toHaveLength(1);
      expect(left[0]).toContain(String(shell));
      const run = await pending;
      expect(run.pid).toBe(shell);
      expect(run.timedOut).toBe(false);
      expect(await gone(shell, 3_000)).toBe(true);
      expect(endShellCaseLeftovers()).toEqual([]);
    } finally {
      endOwn(shell);
    }
  });
});
