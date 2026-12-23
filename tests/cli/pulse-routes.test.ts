/**
 * The traced load of the read commands of the board, whose handler opens
 * the pulse door for the groups the command uses (spec
 * `pulse-board-module` "No route loads more than before"). Each figure is
 * measured and pinned below the figure before the door. A command that
 * records the word of the owner loads its writer at its own call, so none
 * of the traced commands loads one.
 */
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  test,
} from "bun:test";
import { rmSync } from "node:fs";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const OPENER = "src/core/pulse/open.ts";
/** The change command: its loop, and the process operations the command line passes. */
const DISPATCHER = "src/core/pulse/trigger-run.ts";
const RUNNER = "src/core/runtime/pulse-command.ts";
/** The writers only an act of the owner needs. */
const WRITERS = [
  "src/core/brain/policy/settings-write.ts",
  "src/core/pulse/adopt.ts",
  "src/core/pulse/move.ts",
];

const ROUTES: ReadonlyArray<{
  readonly args: ReadonlyArray<string>;
  readonly exitCode: number;
  readonly dispatcher?: true;
  readonly pin: number;
  /** The figure before the door. */
  readonly base: number;
}> = [
  { args: ["list", "--json"], exitCode: 0, pin: 382, base: 471 },
  { args: ["show", "zz1"], exitCode: 1, pin: 382, base: 471 },
  { args: ["watch", "status", "--json"], exitCode: 0, pin: 382, base: 471 },
  { args: ["trigger", "run"], exitCode: 0, dispatcher: true, pin: 372, base: 471 },
  { args: ["trigger", "test"], exitCode: 1, dispatcher: true, pin: 372, base: 471 },
];

let template: Fixture;
beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-pulse-cli-template-");
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

describe("the traced load of the read commands of the board", () => {
  for (const route of ROUTES) {
    test(`o2b brain pulse ${route.args.join(" ")}`, () => {
      const f = copyFixture(template);
      try {
        const trace = traceCliRoute(
          ["brain", "pulse", ...route.args],
          envFor(f),
          f.root,
          ROUTE_NOW_ISO,
        );
        console.log(
          `pulse ${route.args.join(" ")} loads ${trace.files.length} src files, exit ${trace.exitCode}`,
        );
        expect(trace.exitCode).toBe(route.exitCode);
        const loaded = new Set(trace.files);
        expect(loaded.has(OPENER)).toBe(true);
        expect(loaded.has(DISPATCHER)).toBe(route.dispatcher === true);
        expect(loaded.has(RUNNER)).toBe(route.dispatcher === true);
        expect(WRITERS.filter((file) => loaded.has(file))).toEqual([]);
        expect(trace.files.length).toBeLessThanOrEqual(route.pin);
        expect(route.pin).toBeLessThanOrEqual(route.base);
      } finally {
        rmSync(f.root, { recursive: true, force: true });
      }
    });
  }
});
