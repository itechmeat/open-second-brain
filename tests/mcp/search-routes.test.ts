/**
 * The traced load of the search tools, whose handlers open the search door
 * at their demand point beside the doors whose operations they pass on.
 * Every figure is measured and pinned; `base` is the figure before search
 * took its operations through ports.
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
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import {
  AGENT,
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceMcpRoute } from "../helpers/route-load-trace.ts";
import { NO_FRESHEN, buildRouteIndex, writeSearchInputs } from "../helpers/search-route-fixture.ts";

setDefaultTimeout(2 * CLI_SPAWN_BUDGET_MS);

const TOOLS: ReadonlyArray<{
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly answer: { readonly isError: boolean; readonly code: string | null };
  readonly pin: number;
  readonly base: number;
}> = [
  // The server loads four files more for the handshake every session begins with: the bodies
  // of the instructions, those for Claude Code, and the two that look for the dream digest
  // line in what is new of the log.
  {
    name: "brain_search",
    args: { query: "beta" },
    answer: { isError: false, code: null },
    pin: 1166,
    base: 1582,
  },
  {
    name: "brain_search_expand",
    args: { chunk_id: 1 },
    answer: { isError: false, code: null },
    pin: 1113,
    base: 1582,
  },
  {
    name: "brain_search_fields",
    args: { list: "properties" },
    answer: { isError: false, code: null },
    pin: 1098,
    base: 1582,
  },
  {
    name: "brain_recall_gate",
    args: { prompt: "beta" },
    answer: { isError: false, code: null },
    pin: 1044,
    base: 1582,
  },
  {
    name: "brain_recall_feedback",
    args: { query: "beta", result_path: "beta.md", verdict: "up" },
    answer: { isError: false, code: null },
    pin: 1154,
    base: 1582,
  },
  {
    name: "brain_tune",
    args: { operation: "status" },
    answer: { isError: false, code: null },
    pin: 1156,
    base: 1582,
  },
  {
    name: "brain_benchmark",
    args: {
      operation: "run",
      dataset: { queries: [{ id: "q1", query: "beta", expected: ["beta.md"] }] },
    },
    answer: { isError: false, code: null },
    pin: 1159,
    base: 1582,
  },
  {
    name: "brain_recall_telemetry",
    args: { operation: "summary" },
    answer: { isError: false, code: null },
    pin: 1031,
    base: 1582,
  },
  {
    name: "brain_changes",
    args: {},
    answer: { isError: false, code: null },
    pin: 1080,
    base: 1582,
  },
  {
    name: "brain_file_context",
    args: { file_path: "alpha.md" },
    answer: { isError: false, code: null },
    pin: 1171,
    base: 1588,
  },
  {
    name: "brain_agent_query",
    args: { agents: ["capture-agent"] },
    answer: { isError: false, code: null },
    pin: 1030,
    base: 1582,
  },
  {
    name: "second_brain_status",
    args: {},
    answer: { isError: false, code: null },
    pin: 1114,
    base: 1582,
  },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-search-mcp-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

describe("the tools of the search module", () => {
  for (const tool of TOOLS) {
    test(`${tool.name} loads within its figure`, () => {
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
      writeSearchInputs(f.root, harness.vault);
      const env = {
        ...(process.env as Record<string, string>),
        ...envFor(f),
        OPEN_SECOND_BRAIN_CONFIG: harness.configPath,
        ...NO_FRESHEN,
      };
      buildRouteIndex(harness.vault, harness.configPath, env, f.root);
      const trace = traceMcpRoute(
        harness.vault,
        harness.configPath,
        tool.name,
        tool.args,
        env,
        ROUTE_NOW_ISO,
      );
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toEqual(tool.answer);
      console.log(`${tool.name} loads ${trace.files.length} src files (before ${tool.base})`);
      expect(trace.files.length).toBeLessThanOrEqual(tool.pin);
      expect(tool.pin).toBeLessThanOrEqual(tool.base);
    });
  }
});
