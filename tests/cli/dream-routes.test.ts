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
  /** False for a command that takes no `--vault`: its brain is the one of the environment. */
  readonly vault?: false;
  /** False for a command that takes no operation of the dream from its door. */
  readonly opens?: false;
  /** True for a command that runs a pass, or may run one. */
  readonly pass?: true;
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  { args: ["brain", "dream"], exitCode: 0, pass: true, pin: 799, base: 829 },
  { args: ["brain", "dream", "--dry-run"], exitCode: 0, pass: true, pin: 799, base: 829 },
  { args: ["brain", "dream", "--step", "scan"], exitCode: 0, pass: true, pin: 700, base: 829 },
  { args: ["brain", "dream", "list"], exitCode: 0, pass: true, pin: 721, base: 829 },
  { args: ["brain", "dream", "stage"], exitCode: 0, pass: true, pin: 721, base: 829 },
  // A flag the command does not know: refused before the pass is loaded.
  { args: ["brain", "dream", "--list-staged"], exitCode: 1, pin: 525, base: 809 },
  { args: ["dream", "run"], exitCode: 0, pass: true, pin: 790, base: 824 },
  { args: ["dream", "status"], exitCode: 0, pin: 558, base: 804 },
  { args: ["dream", "owner"], exitCode: 0, pin: 557, base: 804 },
  { args: ["dream", "owner", "--here", "--agent", "route-pin"], exitCode: 0, pin: 536, base: 795 },
  { args: ["dream", "queue"], exitCode: 0, pin: 550, base: 804 },
  { args: ["dream", "agent"], exitCode: 0, vault: false, pin: 526, base: 795 },
  {
    args: ["brain", "reject", "--id", CONCISE_PREFERENCE_ID, "--reason", "x"],
    exitCode: 0,
    pin: 444,
    base: 452,
  },
  { args: ["brain", "set-primary", "x"], exitCode: 0, pin: 357, base: 407 },
  { args: ["brain", "settings", "list"], exitCode: 0, opens: false, pin: 340, base: 360 },
  { args: ["brain", "summary"], exitCode: 0, pass: true, pin: 972, base: 1003 },
  { args: ["brain", "doctor"], exitCode: 0, pin: 969, base: 993 },
  { args: ["brain", "status"], exitCode: 0, pass: true, pin: 1008, base: 1038 },
  { args: ["brain", "maintenance", "status"], exitCode: 0, opens: false, pin: 502, base: 860 },
  { args: ["brain", "note", "x"], exitCode: 0, opens: false, pin: 340, base: 409 },
  { args: ["brain", "health"], exitCode: 0, pin: 927, base: 958 },
  // The store exists already: refused after the group of a creation is loaded.
  { args: ["store", "init"], exitCode: 1, vault: false, pin: 518, base: 529 },
  {
    args: ["brain", "migrate-store", "--dry-run"],
    exitCode: 0,
    opens: false,
    pin: 611,
    base: 730,
  },
  { args: ["status"], exitCode: 0, opens: false, pin: 558, base: 576 },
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
        [...route.args, ...(route.vault === false ? [] : ["--vault", f.vault])],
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
