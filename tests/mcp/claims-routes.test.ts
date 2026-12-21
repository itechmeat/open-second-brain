/**
 * The traced load of the tools the claims module owns. Each handler opens
 * the claims handle at its demand point and loads the groups whose members
 * it reads. Every figure is measured in a fresh process against a fresh
 * copy of the rules output fixture and pinned.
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

const OPENER = "src/core/claims/open.ts";
const ANSWERED = { isError: false, code: null };

/** The traced figure of each tool, and its figure when the door loaded the whole module. */
const TOOLS: ReadonlyArray<{
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly pin: number;
  readonly base: number;
}> = [
  { name: "brain_claims", args: { operation: "current" }, pin: 1663, base: 1683 },
  { name: "brain_entity", args: { view: "list" }, pin: 1663, base: 1683 },
  { name: "brain_truth", args: { operation: "events" }, pin: 1673, base: 1684 },
  { name: "brain_dead_ends", args: { operation: "list" }, pin: 1663, base: 1683 },
  { name: "brain_tension", args: { action: "list" }, pin: 1663, base: 1683 },
  { name: "brain_labels", args: { operation: "show", path: "alpha.md" }, pin: 1664, base: 1683 },
  { name: "brain_design_note", args: { topic: "Route pin" }, pin: 1669, base: 1684 },
  { name: "schema_inspect", args: { view: "stats" }, pin: 1665, base: 1683 },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-claims-mcp-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

describe("the tools of the claims module", () => {
  for (const { name, args, pin, base } of TOOLS) {
    test(`${name} loads within its pinned figure`, () => {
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
      writeFileSync(join(harness.vault, "alpha.md"), "# Alpha\n\nBody.\n", "utf8");
      const env = {
        ...(process.env as Record<string, string>),
        ...envFor(f),
        OPEN_SECOND_BRAIN_CONFIG: harness.configPath,
      };
      const trace = traceMcpRoute(
        harness.vault,
        harness.configPath,
        name,
        args,
        env,
        ROUTE_NOW_ISO,
      );
      console.log(`${name} loads ${trace.files.length} src files (before ${base})`);
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toEqual(ANSWERED);
      expect(trace.files).toContain(OPENER);
      expect(trace.files.length).toBeLessThanOrEqual(pin);
    });
  }
});
