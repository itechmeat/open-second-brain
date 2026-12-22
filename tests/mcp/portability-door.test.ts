/**
 * The tools that reach the portability module, through its door: each tool
 * answers in process from a harness vault, and its traced load in a fresh
 * process stays within its pinned figure and the figure of the base,
 * before its handler took the door.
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
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { traceMcpRoute } from "../helpers/route-load-trace.ts";
import {
  AGENT,
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DOOR = "src/core/brain/portability/index.ts";
const OPENER = "src/core/brain/portability/open.ts";

interface Route {
  readonly label: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  /** What the structured answer holds when the tool reached its portability operation. */
  readonly answer: Record<string, unknown>;
  /** Whether the route opens the portability door. */
  readonly opens: boolean;
  /** The files the route loads in a fresh process on this head, and on the base. */
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  {
    label: "brain_sources",
    name: "brain_sources",
    args: {},
    answer: { total_active: 1, total_processed: 0, total_archived: 0 },
    opens: true,
    pin: 1618,
    base: 1618,
  },
  {
    label: "brain_switch_vault",
    name: "brain_switch_vault",
    args: { name: "work" },
    answer: { active: "work" },
    opens: true,
    pin: 1615,
    base: 1618,
  },
  {
    label: "second_brain_wiring projects",
    name: "second_brain_wiring",
    args: { view: "projects" },
    answer: { projects: [] },
    opens: true,
    pin: 1615,
    base: 1618,
  },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-portability-door-mcp-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

function newHarness() {
  const f = copyFixture(template);
  fresh.push(f);
  const harness = mcpHarness(
    (prefix) => {
      const dir = join(f.root, prefix);
      mkdirSync(dir, { recursive: true });
      return dir;
    },
    { brain: false, config: `agent_name: ${AGENT}\n` },
  );
  // The registry beside the configuration names one profile, not yet active.
  const registry = { active: null, profiles: { work: { vault: harness.vault } } };
  writeFileSync(
    join(dirname(harness.configPath), "profiles.json"),
    JSON.stringify(registry),
    "utf8",
  );
  return { f, harness };
}

describe("the tool routes of the portability door", () => {
  for (const route of ROUTES) {
    test(`${route.label} answers from its portability operation`, async () => {
      const { f, harness } = newHarness();
      const saved = new Map(Object.entries(process.env));
      try {
        Object.assign(process.env, envFor({ ...f, configPath: harness.configPath }));
        const outcome = await harness.call(route.name, route.args);
        expect([route.label, outcome.isError, outcome.text]).toEqual([
          route.label,
          false,
          expect.any(String),
        ]);
        expect(JSON.parse(outcome.text)).toMatchObject(route.answer);
      } finally {
        for (const key of Object.keys(process.env)) {
          if (!saved.has(key)) delete process.env[key];
        }
        for (const [key, value] of saved) if (value !== undefined) process.env[key] = value;
      }
    });

    test(`${route.label} loads within its pinned figure and the base`, () => {
      const { f, harness } = newHarness();
      const trace = traceMcpRoute(
        harness.vault,
        harness.configPath,
        route.name,
        route.args,
        {
          ...(process.env as Record<string, string>),
          ...envFor(f),
          OPEN_SECOND_BRAIN_CONFIG: harness.configPath,
        },
        ROUTE_NOW_ISO,
      );
      console.log(`${route.label} loads ${trace.files.length} src files (before ${route.base})`);
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toEqual({ isError: false, code: null });
      expect([trace.files.includes(DOOR), trace.files.includes(OPENER)]).toEqual([
        route.opens,
        route.opens,
      ]);
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin).toBeLessThanOrEqual(route.base);
    });
  }
});
