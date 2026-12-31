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
/** The folder of the claims; the server holds the opener itself, so a group that is opened shows by its files. */
const CLAIMS = "src/core/claims/";
/** A tool that reads nothing: what its trace holds, the server holds before any handler runs. */
const IDLE_TOOL = "second_brain_capabilities";
/** The file of the group `deadEnds`, which no operation on the ledger reads. */
const DEAD_ENDS = "src/core/claims/dead-ends.ts";
const ANSWERED = { isError: false, code: null };

/** The traced figure of each tool, and its figure when the door loaded the whole module. */
const TOOLS: ReadonlyArray<{
  readonly name: string;
  readonly args: Record<string, unknown>;
  /** False when the operation reads no member of the handle and opens none. */
  readonly opens?: false;
  /** A file of a group the operation does not read. */
  readonly without?: string;
  readonly pin: number;
  readonly base: number;
}> = [
  // The server loads four files more for the handshake every session begins with: the bodies
  // of the instructions, those for Claude Code, and the two that look for the dream digest
  // line in what is new of the log.
  { name: "brain_claims", args: { operation: "current" }, pin: 1030, base: 1678 },
  { name: "brain_entity", args: { view: "list" }, pin: 1031, base: 1678 },
  { name: "brain_truth", args: { operation: "events" }, pin: 1045, base: 1679 },
  {
    name: "brain_truth",
    args: {
      operation: "ingest",
      entity: "Route pin",
      aspect: "state",
      value: "on",
      source: "alpha.md",
    },
    without: DEAD_ENDS,
    pin: 1029,
    base: 1678,
  },
  { name: "brain_truth", args: { operation: "slots" }, without: DEAD_ENDS, pin: 1036, base: 1678 },
  {
    name: "brain_truth",
    args: { operation: "slots", entity: "Route pin" },
    without: DEAD_ENDS,
    pin: 1036,
    base: 1678,
  },
  {
    name: "brain_truth",
    args: { operation: "conflicts" },
    without: DEAD_ENDS,
    pin: 1036,
    base: 1678,
  },
  {
    name: "brain_truth",
    args: { operation: "aggregate" },
    without: DEAD_ENDS,
    pin: 1036,
    base: 1678,
  },
  {
    name: "brain_truth",
    args: { operation: "collisions" },
    without: DEAD_ENDS,
    pin: 1036,
    base: 1678,
  },
  {
    name: "brain_truth",
    args: {
      operation: "state",
      claims: [{ subject: "Route pin", relation: "depends_on", object: "alpha" }],
      text: "Route pin uses alpha.",
      source: "alpha.md",
    },
    without: DEAD_ENDS,
    pin: 1036,
    base: 1678,
  },
  { name: "brain_dead_ends", args: { operation: "list" }, pin: 1030, base: 1678 },
  { name: "brain_tension", args: { action: "list" }, pin: 1030, base: 1678 },
  {
    name: "brain_labels",
    args: { operation: "show", path: "alpha.md" },
    opens: false,
    pin: 1029,
    base: 1678,
  },
  { name: "brain_design_note", args: { topic: "Route pin" }, pin: 1038, base: 1679 },
  { name: "schema_inspect", args: { view: "stats" }, pin: 1038, base: 1678 },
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
  for (const { name, args, opens = true, without, pin, base } of TOOLS) {
    const label = `${name} ${JSON.stringify(args)}`;
    test(`${label} loads within its pinned figure`, () => {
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
      console.log(`${label} loads ${trace.files.length} src files (before ${base})`);
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toEqual(ANSWERED);
      expect(trace.files).toContain(OPENER);
      if (!opens) {
        const idle = new Set(
          traceMcpRoute(harness.vault, harness.configPath, IDLE_TOOL, {}, env, ROUTE_NOW_ISO).files,
        );
        expect(trace.files.filter((file) => file.startsWith(CLAIMS) && !idle.has(file))).toEqual(
          [],
        );
      }
      if (without !== undefined) expect(trace.files).not.toContain(without);
      expect(pin).toBeLessThan(base);
      expect(trace.files.length).toBeLessThanOrEqual(pin);
    });
  }
});
