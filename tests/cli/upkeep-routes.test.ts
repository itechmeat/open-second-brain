/**
 * The traced load of the narrow upkeep commands: each stays within its
 * measured figure, and a report loads neither the hygiene scan nor the
 * tasks of the lane.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { rmSync } from "node:fs";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  ROUTE_NOW_ISO,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceCliUnowned } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let fixture: Fixture;
beforeAll(() => {
  fixture = makeFixture("o2b-upkeep-cli-");
});
afterAll(() => {
  if (fixture !== undefined) rmSync(fixture.root, { recursive: true, force: true });
});

for (const { args, runs, pin } of [
  { args: ["storage"], runs: "storage/report.ts", pin: 319 },
  { args: ["watchdog"], runs: "watchdog.ts", pin: 319 },
  { args: ["maintenance", "status"], runs: "maintenance/lane.ts", pin: 320 },
]) {
  test(`brain ${args.join(" ")} loads within its figure and neither scan nor lane tasks`, () => {
    const trace = traceCliUnowned(
      ["brain", ...args, "--json", "--vault", fixture.vault],
      envFor(fixture),
      fixture.root,
      ROUTE_NOW_ISO,
    );
    expect([trace.exitCode, trace.stderr]).toEqual([0, ""]);
    expect(
      trace.files.filter((file) =>
        /^src\/core\/upkeep\/(hygiene\/scan|maintenance\/lane-tasks)\.ts$/.test(file),
      ),
    ).toEqual([]);
    expect(trace.files).toContain(`src/core/upkeep/${runs}`);
    console.log(`brain ${args.join(" ")} loads ${trace.files.length} src files`);
    expect(trace.files.length).toBeLessThanOrEqual(pin);
  });
}
