/**
 * The traced load of every command that runs, reads or manages the daily
 * pass. Each takes the dream door where its operation runs, so the trace
 * holds the opener and only the groups of that operation. Each figure is
 * measured and pinned; `base` is the figure before the dream had a door.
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
  CONCISE_PREFERENCE_ID,
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(2 * CLI_SPAWN_BUDGET_MS);

const OPENER = "src/core/dream/open.ts";
/** The pass itself: a command that runs none does not load it. */
const PASS = "src/core/dream/dream.ts";

interface Route {
  readonly args: ReadonlyArray<string>;
  readonly exitCode: number;
  /** False for a command that takes no operation of the dream from its door. */
  readonly opens?: false;
  /** True for a command that runs a pass, or may run one. */
  readonly pass?: true;
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  { args: ["brain", "dream"], exitCode: 0, pass: true, pin: 821, base: 829 },
  { args: ["brain", "dream", "--dry-run"], exitCode: 0, pass: true, pin: 821, base: 829 },
  { args: ["brain", "dream", "--step", "scan"], exitCode: 0, pass: true, pin: 800, base: 829 },
  { args: ["brain", "dream", "list"], exitCode: 0, pass: true, pin: 820, base: 829 },
  { args: ["brain", "dream", "stage"], exitCode: 0, pass: true, pin: 820, base: 829 },
  // A flag the command does not know: refused before the pass is loaded.
  { args: ["brain", "dream", "--list-staged"], exitCode: 1, pin: 691, base: 809 },
  { args: ["dream", "run"], exitCode: 0, pass: true, pin: 812, base: 824 },
  { args: ["dream", "status"], exitCode: 0, pin: 714, base: 804 },
  { args: ["dream", "owner"], exitCode: 0, pin: 713, base: 804 },
  { args: ["dream", "owner", "--take"], exitCode: 2, pin: 681, base: 804 },
  { args: ["dream", "queue"], exitCode: 0, pin: 706, base: 804 },
  { args: ["dream", "agent"], exitCode: 2, pin: 681, base: 804 },
  {
    args: ["brain", "reject", CONCISE_PREFERENCE_ID, "--reason", "x"],
    exitCode: 1,
    pin: 393,
    base: 399,
  },
  { args: ["brain", "set-primary", "x"], exitCode: 0, pin: 372, base: 407 },
  { args: ["brain", "settings", "list"], exitCode: 0, opens: false, pin: 355, base: 360 },
  { args: ["brain", "summary"], exitCode: 0, pass: true, pin: 992, base: 1003 },
  { args: ["brain", "doctor"], exitCode: 0, pin: 989, base: 993 },
  { args: ["brain", "status"], exitCode: 0, pass: true, pin: 1028, base: 1038 },
  { args: ["brain", "maintenance", "status"], exitCode: 0, pin: 753, base: 860 },
  { args: ["brain", "note", "x"], exitCode: 0, opens: false, pin: 361, base: 409 },
  { args: ["brain", "health"], exitCode: 0, pin: 947, base: 958 },
  { args: ["store", "status"], exitCode: 2, pin: 521, base: 538 },
  {
    args: ["brain", "migrate-store", "--dry-run"],
    exitCode: 0,
    opens: false,
    pin: 722,
    base: 730,
  },
  { args: ["status"], exitCode: 0, opens: false, pin: 574, base: 576 },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-dream-cli-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

describe("the commands around the daily pass", () => {
  for (const route of ROUTES) {
    test(`${route.args.join(" ")} loads within its pinned figure`, () => {
      const f = copyFixture(template);
      fresh.push(f);
      const trace = traceCliRoute(
        [...route.args, "--vault", f.vault],
        envFor(f),
        f.root,
        ROUTE_NOW_ISO,
      );
      expect(trace.exitCode).toBe(route.exitCode);
      expect(trace.files.includes(OPENER)).toBe(route.opens ?? true);
      expect(trace.files.includes(PASS)).toBe(route.pass ?? false);
      console.log(
        `${route.args.join(" ")} loads ${trace.files.length} src files (before ${route.base})`,
      );
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin).toBeLessThanOrEqual(route.base);
    });
  }
});
