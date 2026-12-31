/**
 * The tools and the resource that take topic operations from the door of
 * the topics, each traced in a fresh process: its answer and the files it
 * loads, which are no more than before the module had a door.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import {
  AGENT,
  copyFixture,
  envFor,
  makeFixture,
  ROUTE_NOW_ISO,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceMcpResource, traceMcpRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ABSENT = "01M8RDA8H0TPMX8Y19Z54X8NT0";
const DONE = { isError: false, code: null } as const;

interface Route {
  readonly label: string;
  /** The arguments of a tool; absent for a resource, whose uri is the label. */
  readonly args?: Record<string, unknown>;
  readonly answer: { readonly isError: boolean; readonly code: string | null };
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  // The server loads four files more for the handshake every session begins with: the bodies
  // of the instructions, those for Claude Code, and the two that look for the dream digest
  // line in what is new of the log.
  { label: "brain_topic", args: { action: "list" }, answer: DONE, pin: 1040, base: 1449 },
  { label: "brain_topic", args: { action: "review" }, answer: DONE, pin: 1045, base: 1450 },
  {
    label: "brain_topic",
    args: { action: "show", topic: ABSENT },
    answer: { isError: true, code: "topic_invalid" },
    pin: 1047,
    base: 1449,
  },
  {
    label: "brain_note",
    args: { text: "x", topic: "route-pin" },
    answer: { isError: true, code: "invalid_params" },
    pin: 1042,
    base: 1449,
  },
  { label: "brain_brief", args: { view: "digest" }, answer: DONE, pin: 1060, base: 1464 },
  { label: "brain_dream", args: { dry_run: true }, answer: DONE, pin: 1159, base: 1496 },
  { label: `o2b://topic/${ABSENT}`, answer: DONE, pin: 1053, base: 1458 },
  { label: "o2b://digest/latest", answer: DONE, pin: 1055, base: 1465 },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  template = makeFixture("o2b-topics-mcp-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

describe("the tools over topics", () => {
  for (const route of ROUTES) {
    const name = `${route.label} ${JSON.stringify(route.args ?? {})}`;
    test(`${name} loads within its figure`, () => {
      const f = copyFixture(template);
      fresh.push(f);
      const { vault, configPath } = mcpHarness(
        (prefix) => {
          const dir = join(f.root, prefix);
          mkdirSync(dir, { recursive: true });
          return dir;
        },
        { brain: false, config: `agent_name: ${AGENT}\n` },
      );
      const env = {
        ...(process.env as Record<string, string>),
        ...envFor(f),
        OPEN_SECOND_BRAIN_CONFIG: configPath,
      };
      const trace =
        route.args === undefined
          ? traceMcpResource(vault, configPath, route.label, env, ROUTE_NOW_ISO)
          : traceMcpRoute(vault, configPath, route.label, route.args, env, ROUTE_NOW_ISO);
      console.log(`${name} loads ${trace.files.length} src files (before ${route.base})`);
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toMatchObject(route.answer);
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin).toBeLessThanOrEqual(route.base);
    });
  }
});
