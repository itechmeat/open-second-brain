/**
 * The traced load of the link graph tools whose handlers take another
 * module's door at their demand point. `brain_bridges accept` opens the
 * claims door and the policy scope group at execution, because the
 * accept really uses them: its figure is accepted and pinned here.
 * `brain_moc_audit` opens the policy settings group, already in the
 * server's static closure, and `brain_bridges list` shares the handler
 * file without a demand point: both are pinned at or below their figure
 * before the demand point existed.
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

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const TOOLS: ReadonlyArray<{
  readonly label: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly answer: { readonly isError: boolean; readonly code: string | null };
  readonly pin: number;
  readonly base: number;
}> = [
  {
    label: "brain_bridges accept",
    name: "brain_bridges",
    args: { operation: "accept", source: "alpha.md", target: "beta.md" },
    answer: { isError: false, code: null },
    pin: 1658,
    base: 1671,
  },
  {
    label: "brain_bridges list",
    name: "brain_bridges",
    args: { operation: "list" },
    answer: { isError: false, code: null },
    pin: 1655,
    base: 1671,
  },
  {
    // A hub the audit does not find: the settings group is opened before the audit runs.
    label: "brain_moc_audit",
    name: "brain_moc_audit",
    args: { id: "hub" },
    answer: { isError: true, code: "invalid_params" },
    pin: 1655,
    base: 1671,
  },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-link-graph-mcp-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

describe("the link graph tools with a door at their demand point", () => {
  for (const tool of TOOLS) {
    test(`${tool.label} loads within its figure`, () => {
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
      writeFileSync(join(harness.vault, "alpha.md"), "# Alpha\n\nBody about beta.\n");
      writeFileSync(join(harness.vault, "beta.md"), "# Beta\n\nBody.\n");
      writeFileSync(
        join(harness.vault, "hub.md"),
        "# Hub\n\n[[alpha]] [[beta]] [[gamma]] [[delta]] [[eps]]\n",
      );
      const env = {
        ...(process.env as Record<string, string>),
        ...envFor(f),
        OPEN_SECOND_BRAIN_CONFIG: harness.configPath,
      };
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
      console.log(`${tool.label} loads ${trace.files.length} src files (before ${tool.base})`);
      expect(trace.files.length).toBeLessThanOrEqual(tool.pin);
    });
  }
});
