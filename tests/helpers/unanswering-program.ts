/**
 * Test helper: programs that do not answer, first on `PATH`, for a test of
 * how long a caller waits for one in a process that bounds its synchronous
 * waits (`src/core/lock-wait-allowance.ts`).
 *
 * POSIX only: they are `sh` scripts. A program that Windows finds on `PATH`
 * by its bare name is a `.cmd` shim, whose sleeping child outlives the kill
 * of its shell.
 */
import { chmodSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

import { boundThread } from "./shared-thread.ts";

/** The allowance {@link heldByUnanswering} arms. */
export const HELD_STRETCH_MS = 600;
/** That allowance and a margin, far under the limit of any program asked. */
export const HELD_AT_MOST_MS = 3_000;

export interface HeldCall<T> {
  readonly answer: T;
  /** How long the call held the thread. */
  readonly heldMs: number;
}

/**
 * Run `call` in a process that bounds its synchronous waits, with a program
 * `name` in `dir` that sleeps nine seconds and is first on `PATH`.
 */
export function heldByUnanswering<T>(
  dir: string,
  name: string,
  call: (program: string) => T,
): HeldCall<T> {
  const program = join(dir, name);
  writeFileSync(program, "#!/bin/sh\nexec sleep 9\n");
  chmodSync(program, 0o755);
  const saved = process.env["PATH"];
  process.env["PATH"] = `${dir}${delimiter}${saved ?? ""}`;
  const unbound = boundThread(HELD_STRETCH_MS);
  const from = performance.now();
  try {
    const answer = call(program);
    return { answer, heldMs: performance.now() - from };
  } finally {
    unbound();
    if (saved === undefined) delete process.env["PATH"];
    else process.env["PATH"] = saved;
  }
}
