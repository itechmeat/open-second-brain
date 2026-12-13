/**
 * One child process with a deadline: its output and exit code, or `null`
 * for the code when it was killed at the deadline. The deadline is kept by
 * an explicit kill, so a child that never yields still ends.
 */
export interface Finished {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

export async function runWithin(
  command: ReadonlyArray<string>,
  options: { readonly cwd: string; readonly env?: Readonly<Record<string, string>> },
  timeoutMs: number,
): Promise<Finished> {
  const proc = Bun.spawn([...command], {
    cwd: options.cwd,
    ...(options.env === undefined ? {} : { env: { ...options.env } }),
    stdout: "pipe",
    stderr: "pipe",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill("SIGKILL");
  }, timeoutMs);
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return {
      exitCode: timedOut || proc.signalCode !== null ? null : code,
      timedOut,
      stdout,
      stderr,
    };
  } finally {
    clearTimeout(timer);
  }
}
