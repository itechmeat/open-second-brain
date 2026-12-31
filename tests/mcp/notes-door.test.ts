/**
 * The tools the notes module owns, through its door: each tool answers in
 * process from a harness vault that reaches its notes operation, and its
 * traced load in a fresh process stays within its pinned figure and the
 * figure of the base, before its handler took the door. `brain_note` is the
 * lightest note write of the server. The tools of other modules that hand
 * operations to the notes files are pinned in `notes-caller-routes.test.ts`.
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
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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

const DOOR = "src/core/brain/notes/index.ts";
const OPENER = "src/core/brain/notes/open.ts";
const SOURCE = "# A\n\nbody [[Ghost]]\n";

interface Route {
  readonly label: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  /** What the structured answer holds when the tool reached its notes operation. */
  readonly answer: Record<string, unknown>;
  /** Whether the route opens the notes door. */
  readonly opens: boolean;
  /** The note the call leaves in the vault, by its path and its text. */
  readonly note?: readonly [string, string];
  /** The files the route loads in a fresh process on this head, and on the base. */
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  // The server loads four files more for the handshake every session begins with: the bodies
  // of the instructions, those for Claude Code, and the two that look for the dream digest
  // line in what is new of the log.
  {
    label: "brain_note",
    name: "brain_note",
    args: { text: "route pin note" },
    answer: { agent: AGENT },
    opens: true,
    pin: 1032,
    base: 1655,
  },
  {
    label: "brain_writes list",
    name: "brain_writes",
    args: {},
    answer: { action: "list", total_matched: 0, writes: [] },
    opens: true,
    pin: 1036,
    base: 1655,
  },
  {
    label: "brain_writes plan_revert",
    name: "brain_writes",
    args: { action: "plan_revert", agent: "nobody" },
    answer: { action: "plan_revert", entries: [] },
    opens: true,
    pin: 1036,
    base: 1655,
  },
  {
    label: "brain_write_destinations",
    name: "brain_write_destinations",
    args: {},
    answer: { total_matched: 0, destinations: [] },
    opens: true,
    pin: 1036,
    base: 1655,
  },
  {
    label: "brain_create_note",
    name: "brain_create_note",
    args: { path: "Notes/z.md", content: "fresh body" },
    answer: { created: true, outcome: "created", path: "Notes/z.md" },
    opens: true,
    note: ["Notes/z.md", "fresh body"],
    pin: 1176,
    base: 1665,
  },
  {
    label: "brain_update_note",
    name: "brain_update_note",
    args: { path: "Notes/a.md", content: "new body" },
    answer: { updated: true, path: "Notes/a.md" },
    opens: true,
    note: ["Notes/a.md", "new body"],
    pin: 1183,
    base: 1665,
  },
  {
    label: "brain_append_note",
    name: "brain_append_note",
    args: { path: "Notes/a.md", content: "one more line" },
    answer: { appended: true, path: "Notes/a.md" },
    opens: true,
    note: ["Notes/a.md", "one more line"],
    pin: 1183,
    base: 1665,
  },
  {
    label: "brain_write_batch",
    name: "brain_write_batch",
    args: {
      operations: [{ op: "create_note", path: "Notes/y.md", content: "batch body" }],
    },
    answer: { applied: 1 },
    opens: true,
    note: ["Notes/y.md", "batch body"],
    pin: 1071,
    base: 1665,
  },
  {
    label: "brain_write_session open",
    name: "brain_write_session",
    args: { op: "open", target: "Brain/notes/x.md" },
    answer: { status: "needs-llm-step", target_path: "Brain/notes/x.md" },
    opens: true,
    pin: 1039,
    base: 1655,
  },
  {
    label: "brain_write_session list",
    name: "brain_write_session",
    args: { op: "list" },
    answer: { total: 0, sessions: [] },
    opens: true,
    pin: 1039,
    base: 1655,
  },
  {
    label: "brain_note_lifecycle plan",
    name: "brain_note_lifecycle",
    args: { action: "rename", path: "Notes/a.md", to: "Notes/b.md" },
    answer: { action: "rename", from: "Notes/a.md", to: "Notes/b.md", applied: false },
    opens: true,
    note: ["Notes/a.md", "body [[Ghost]]"],
    pin: 1081,
    base: 1658,
  },
  {
    // The scan of the index reads no notes operation, so the listing opens no door.
    label: "brain_scaffold_stub list",
    name: "brain_scaffold_stub",
    args: { action: "list" },
    answer: { state: "index_missing", targets: [] },
    opens: false,
    pin: 1065,
    base: 1655,
  },
  {
    label: "brain_scaffold_stub write",
    name: "brain_scaffold_stub",
    args: { action: "write", target: "Ghost" },
    answer: { action: "write", target: "Ghost", path: "Ghost.md", applied: false },
    opens: true,
    pin: 1055,
    base: 1666,
  },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-notes-door-mcp-template-");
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
  mkdirSync(join(harness.vault, "Notes"), { recursive: true });
  writeFileSync(join(harness.vault, "Notes", "a.md"), SOURCE, "utf8");
  return { f, harness };
}

describe("the tool routes of the notes door", () => {
  for (const route of ROUTES) {
    test(`${route.label} answers from its notes operation`, async () => {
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
      if (route.note === undefined) return;
      const path = join(harness.vault, ...route.note[0].split("/"));
      expect([route.label, existsSync(path)]).toEqual([route.label, true]);
      expect(readFileSync(path, "utf8")).toContain(route.note[1]);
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
