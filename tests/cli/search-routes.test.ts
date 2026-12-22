/**
 * The traced load of every command search owns. Each verb loads its own
 * file and takes the search door where its operation runs, so the trace
 * holds the opener and no other verb. Each figure is measured and pinned;
 * `base` is the figure before search took its operations through ports.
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
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";
import { NO_FRESHEN, buildRouteIndex, writeSearchInputs } from "../helpers/search-route-fixture.ts";

setDefaultTimeout(2 * CLI_SPAWN_BUDGET_MS);

const OPENER = "src/core/search/open.ts";
const FIXTURES = join(import.meta.dir, "..", "fixtures");
const VERBS = "src/cli/search/verbs/";

interface Route {
  readonly args: ReadonlyArray<string>;
  /** The file of the verb, for a verb of the search command. */
  readonly verb?: string;
  readonly exitCode: number;
  /** False for the rebuild, which writes the index itself. */
  readonly indexed?: false;
  /** True for a run whose clock stands at its launch instead of the fixed instant. */
  readonly atLaunch?: true;
  /** False for a command that reads no vault. */
  readonly takesVault?: false;
  /** False for a verb that reads no search operation. */
  readonly opens?: false;
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  {
    args: ["search", "query", "beta", "--json"],
    verb: "query.ts",
    exitCode: 0,
    pin: 563,
    base: 669,
  },
  { args: ["search", "beta", "--json"], verb: "query.ts", exitCode: 0, pin: 563, base: 669 },
  {
    args: ["search", "expand", "--chunk", "1", "--json"],
    verb: "expand.ts",
    exitCode: 0,
    pin: 443,
    base: 669,
  },
  { args: ["search", "index", "--json"], verb: "indexing.ts", exitCode: 0, pin: 481, base: 669 },
  {
    // A rebuild compares the age of its writer lock with the clock: under the
    // fixed instant of the other routes the lock can look stale while it is held.
    args: ["search", "reindex", "--json"],
    verb: "indexing.ts",
    exitCode: 0,
    indexed: false,
    atLaunch: true,
    pin: 485,
    base: 669,
  },
  { args: ["search", "status", "--json"], verb: "status.ts", exitCode: 0, pin: 452, base: 669 },
  {
    args: ["search", "check", "--no-probe", "--json"],
    verb: "check.ts",
    exitCode: 0,
    pin: 447,
    base: 669,
  },
  {
    args: ["search", "focus", "status", "--json"],
    verb: "focus.ts",
    exitCode: 0,
    pin: 318,
    base: 669,
  },
  {
    args: [
      "search",
      "feedback",
      "--query",
      "beta",
      "--result",
      "beta.md",
      "--verdict",
      "up",
      "--json",
    ],
    verb: "learned-weights.ts",
    exitCode: 0,
    pin: 534,
    base: 669,
  },
  {
    args: ["search", "weights", "--json"],
    verb: "learned-weights.ts",
    exitCode: 0,
    pin: 348,
    base: 669,
  },
  {
    args: ["search", "provider", "list", "--json"],
    verb: "provider-registry.ts",
    exitCode: 0,
    pin: 316,
    base: 669,
  },
  {
    args: ["search", "rerank-provider", "list", "--json"],
    verb: "provider-registry.ts",
    exitCode: 0,
    pin: 316,
    base: 669,
  },
  {
    args: ["search", "rerank-fit", "--json"],
    verb: "rerank-fit.ts",
    exitCode: 0,
    pin: 503,
    base: 669,
  },
  {
    args: ["search", "rerank-eval", "--dataset", "<inputs>/dataset.json", "--json"],
    verb: "rerank-eval.ts",
    exitCode: 0,
    pin: 595,
    base: 669,
  },
  { args: ["search", "plan", "beta", "--json"], verb: "plan.ts", exitCode: 0, pin: 412, base: 669 },
  { args: ["search", "restamp", "--json"], verb: "restamp.ts", exitCode: 1, pin: 316, base: 669 },
  {
    args: ["search", "set-aside", "bak", "--json"],
    verb: "set-aside.ts",
    exitCode: 2,
    pin: 332,
    base: 669,
  },
  {
    args: ["search", "schema", "check", "--json"],
    verb: "schema-export.ts",
    exitCode: 0,
    takesVault: false,
    pin: 255,
    base: 669,
  },
  {
    args: ["search", "vector-backfill", "--json"],
    verb: "vector-backfill.ts",
    exitCode: 0,
    pin: 464,
    base: 669,
  },
  {
    args: ["search", "event-anchor-backfill", "--json"],
    verb: "event-anchor-backfill.ts",
    exitCode: 0,
    pin: 393,
    base: 669,
  },
  { args: ["brain", "sgrep", "beta", "--json"], exitCode: 0, pin: 541, base: 608 },
  { args: ["brain", "file-context", "alpha.md", "--json"], exitCode: 0, pin: 570, base: 627 },
  { args: ["brain", "changes", "--json"], exitCode: 0, pin: 415, base: 610 },
  {
    args: ["brain", "benchmark", "run", "--dataset", "<inputs>/dataset.json", "--json"],
    exitCode: 0,
    pin: 549,
    base: 608,
  },
  {
    args: [
      "brain",
      "bench",
      "memory",
      "--fixture",
      "<fixtures>/bench/core-recall.json",
      "--runs-dir",
      "<inputs>/runs",
      "--json",
    ],
    exitCode: 0,
    takesVault: false,
    pin: 825,
    base: 857,
  },
  { args: ["brain", "tune", "status", "--json"], exitCode: 0, pin: 522, base: 619 },
  { args: ["brain", "activation", "status", "--json"], exitCode: 0, pin: 301, base: 317 },
  { args: ["brain", "recall-telemetry", "summary", "--json"], exitCode: 0, pin: 307, base: 361 },
];

/** The time of the machine, which the fixed test clock does not change. */
const realNowIso = (): string => new Date(performance.timeOrigin + performance.now()).toISOString();

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-search-cli-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

describe("the commands of the search module", () => {
  for (const route of ROUTES) {
    test(`${route.args.join(" ")} loads within its pinned figure`, () => {
      const f = copyFixture(template);
      fresh.push(f);
      writeSearchInputs(f.root, f.vault);
      const env = { ...envFor(f), ...NO_FRESHEN };
      // The index's folder is named after the vault's path, so each copy builds its own.
      if (route.indexed ?? true) buildRouteIndex(f.vault, f.configPath, env, f.root);
      const args = route.args.map((arg) =>
        arg.replace("<inputs>", join(f.root, "inputs")).replace("<fixtures>", FIXTURES),
      );
      const vault = (route.takesVault ?? true) ? ["--vault", f.vault] : [];
      const now = route.atLaunch === true ? realNowIso() : ROUTE_NOW_ISO;
      const trace = traceCliRoute([...args, ...vault], env, f.root, now);
      expect(trace.exitCode).toBe(route.exitCode);
      expect(trace.files.includes(OPENER)).toBe(route.opens ?? true);
      if (route.verb !== undefined) {
        expect(trace.files.filter((file) => file.startsWith(VERBS))).toEqual([
          `${VERBS}${route.verb}`,
        ]);
      }
      console.log(
        `${route.args.join(" ")} loads ${trace.files.length} src files (before ${route.base})`,
      );
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin).toBeLessThanOrEqual(route.base);
    });
  }
});
