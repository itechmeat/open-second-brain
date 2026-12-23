/**
 * The commands that take topic operations from the door of the topics, each
 * traced in a fresh process against a fresh copy of the rules output
 * fixture: its outcome, whether it opens the door, and the files it loads,
 * which are no more than before the module had a door. The commands around
 * the daily pass are held in `dream-routes.test.ts`.
 */
import {
  afterAll,
  afterEach,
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
  copyFixture,
  envFor,
  makeFixture,
  ROUTE_NOW_ISO,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(2 * CLI_SPAWN_BUDGET_MS);

const OPENER = "src/core/topics/open.ts";
/** The planning of a pass: no command of this table loads it. */
const PLANNING = "src/core/topics/planning.ts";
const ABSENT = "01M8RDA8H0TPMX8Y19Z54X8NT0";

interface Route {
  readonly args: ReadonlyArray<string>;
  readonly exitCode: number;
  /** False for a command that needs no topic operation. */
  readonly opens?: false;
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  { args: ["topic", "list"], exitCode: 0, pin: 330, base: 382 },
  { args: ["topic", "review"], exitCode: 0, pin: 349, base: 385 },
  { args: ["topic", "show", ABSENT], exitCode: 1, pin: 339, base: 382 },
  {
    args: ["topic", "create", "Route pin", "--scope", "personal"],
    exitCode: 0,
    pin: 330,
    base: 382,
  },
  { args: ["topic", "archive", ABSENT], exitCode: 1, pin: 330, base: 382 },
  { args: ["brain", "note", "x"], exitCode: 0, opens: false, pin: 333, base: 382 },
  { args: ["brain", "note", "x", "--topic", "route-pin"], exitCode: 2, pin: 349, base: 395 },
  { args: ["brain", "digest"], exitCode: 0, pin: 510, base: 540 },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-topics-cli-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

describe("the commands over topics", () => {
  for (const route of ROUTES) {
    test(`${route.args.join(" ")} loads within its pinned figure`, () => {
      const f = copyFixture(template);
      fresh.push(f);
      const named = route.args[0] === "topic" ? [] : ["--vault", f.vault];
      const trace = traceCliRoute([...route.args, ...named], envFor(f), f.root, ROUTE_NOW_ISO);
      console.log(
        `${route.args.join(" ")} loads ${trace.files.length} src files (before ${route.base})`,
      );
      expect(trace.exitCode).toBe(route.exitCode);
      expect(trace.files.includes(OPENER)).toBe(route.opens ?? true);
      expect(trace.files.includes(PLANNING)).toBe(false);
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin).toBeLessThanOrEqual(route.base);
    });
  }
});
