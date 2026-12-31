/**
 * The tools that reach the portability module, through its door: each tool
 * gives in process the result of the same door call on the same harness
 * vault, and its traced load in a fresh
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

import { openPortability } from "../../src/core/brain/portability/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { testPortabilityPolicy } from "../helpers/portability-policy.ts";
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

const portability = await openPortability().groups("pointer", "profiles", "sources");

const DOOR = "src/core/brain/portability/index.ts";
const OPENER = "src/core/brain/portability/open.ts";

interface Route {
  readonly label: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  /** What the structured answer holds, from the door call of the same operation. */
  readonly door: (at: {
    readonly vault: string;
    readonly configPath: string;
  }) => Record<string, unknown>;
  /** Whether the route opens the portability door. */
  readonly opens: boolean;
  /** The files the route loads in a fresh process on this head, and on the base. */
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  // The server loads four files more for the handshake every session begins with: the bodies
  // of the instructions, those for Claude Code, and the two that look for the dream digest
  // line in what is new of the log.
  {
    label: "brain_sources",
    name: "brain_sources",
    args: {},
    door: ({ vault }) => {
      const report = portability.aggregateSources(vault, testPortabilityPolicy);
      expect(report.total_active).toBe(1);
      return { ...report };
    },
    opens: true,
    pin: 1032,
    base: 1618,
  },
  {
    label: "brain_switch_vault",
    name: "brain_switch_vault",
    args: { name: "work" },
    door: ({ configPath }) => {
      const { active, profiles } = portability.listProfiles(configPath);
      expect(active).toBe("work");
      return { active, profiles };
    },
    opens: true,
    pin: 1032,
    base: 1618,
  },
  {
    label: "second_brain_wiring projects",
    name: "second_brain_wiring",
    args: { view: "projects" },
    // The tool hides both paths of a link behind references; the rest is the door's.
    door: ({ configPath }) => {
      const links = portability.linkedProjectsStatus(configPath);
      expect(links.map((link) => link.pointer)).toEqual(["missing"]);
      return {
        projects: links.map((link) => ({
          project_ref: expect.any(String),
          vault_ref: expect.any(String),
          pointer: link.pointer,
          vault_exists: link.vaultExists,
        })),
        total: links.length,
        returned: links.length,
        truncated: false,
      };
    },
    opens: true,
    pin: 1033,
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
  // One project is linked, and its folder holds no pointer file.
  portability.registerLinkedProject(harness.configPath, join(f.root, "project"), harness.vault);
  return { f, harness };
}

describe("the tool routes of the portability door", () => {
  for (const route of ROUTES) {
    test(`${route.label} gives the result of its door call`, async () => {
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
        const at = { vault: harness.vault, configPath: harness.configPath };
        expect(JSON.parse(outcome.text)).toMatchObject(route.door(at));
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
