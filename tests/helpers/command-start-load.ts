/**
 * The cases of the command start load: each command runs traced on a copy
 * of the rules-output fixture and stays at or below what it loaded in
 * release 2.6.4, or within its pin when the table names why it is above.
 */
import { afterAll, beforeAll, expect, setSystemTime, test } from "bun:test";
import { rmSync } from "node:fs";
import { basename } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "./cli-timeout.ts";
import { lingerGuardEnv } from "./hook-linger.ts";
import { IS_WINDOWS, homeEnv } from "./platform.ts";
import { PROCESS_MARK_ENV, markedProcessesEnded } from "./process-mark.ts";
import type { CommandLoad } from "./released-start-load.ts";
import { traceCliRoute } from "./route-load-trace.ts";
import {
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "./rules-output-fixture.ts";

export function commandStartLoadCases(commands: ReadonlyArray<CommandLoad>): void {
  let template: Fixture;
  beforeAll(() => {
    setSystemTime(new Date(ROUTE_NOW_ISO));
    template = makeFixture("o2b-command-load-");
  });
  afterAll(() => {
    setSystemTime();
    if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
  });

  for (const { args, released, pin, above, exitCode = 0, windowsExitCode } of commands) {
    const expectedExitCode =
      IS_WINDOWS && windowsExitCode !== undefined ? windowsExitCode : exitCode;
    const label = args.join(" ");
    test(`${label} loads no more than in release 2.6.4, or its pin with a reason`, async () => {
      const startedAt = performance.now();
      const f = copyFixture(template);
      try {
        const mark = basename(f.root);
        const env = {
          ...homeEnv(f.root),
          ...envFor(f),
          HOME: f.root,
          ...lingerGuardEnv(),
          [PROCESS_MARK_ENV]: mark,
        };
        const trace = traceCliRoute(args, env, f.root, ROUTE_NOW_ISO);
        expect(trace.exitCode).toBe(expectedExitCode);
        // A search that finds no index starts a detached background rebuild
        // whose tail can finish just after the command that spawned it. Wait
        // for the mark to clear within the test's budget instead of sampling
        // one instant: a process that never ends still fails the test, named.
        const remainingMs = CLI_SPAWN_BUDGET_MS - (performance.now() - startedAt) - 1_000;
        await markedProcessesEnded(mark, Math.max(0, remainingMs));
        console.log(`${label} loads ${trace.files.length} src files`);
        // The tracer saw more than the entry it was given: a blind tracer
        // would pass every upper bound.
        expect(trace.files).toContain("src/cli/version.ts");
        if (above === undefined) {
          expect(pin).toBeUndefined();
          expect(trace.files.length).toBeLessThanOrEqual(released);
          return;
        }
        expect(pin).toBeGreaterThan(released);
        // A reason that is no longer needed fails too.
        expect(trace.files.length).toBeGreaterThan(released);
        expect(trace.files.length).toBeLessThanOrEqual(pin ?? released);
        expect(trace.files).toContain(above.through);
      } finally {
        rmSync(f.root, { recursive: true, force: true });
      }
    });
  }
}
