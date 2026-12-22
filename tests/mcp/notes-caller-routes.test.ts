/**
 * The traced load of the tools of other modules that hand rules, policy or
 * claims operations to the notes files, and of the notes tools beside them.
 * Each operation is traced in a fresh process: an operation that reads none
 * of those values opens no door for them, and none loads more than it did
 * before its handler took them from the caller.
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
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { traceCliRoute, traceMcpRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HASH = "a".repeat(64);
const DONE = { isError: false, code: null } as const;
const SESSION_TARGET = "Brain/notes/route-pin.md";
const SUBMITTED = "---\ntitle: Route pin\ntype: note\n---\n\n# Route pin\n\nBody.\n";

/** One traced call; `readsRules` says whether the operation needs the rules handle at all. */
interface Route {
  readonly label: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly answer: { readonly isError: boolean; readonly code: string | null };
  readonly readsRules: boolean;
  /** The page a write-session submit commits: its session is opened first and named in the call. */
  readonly commits?: string;
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  {
    label: "brain_trigger list",
    name: "brain_trigger",
    args: { operation: "list" },
    answer: DONE,
    readsRules: false,
    pin: 1653,
    base: 1684,
  },
  {
    label: "brain_trigger history",
    name: "brain_trigger",
    args: { operation: "history" },
    answer: DONE,
    readsRules: false,
    pin: 1653,
    base: 1684,
  },
  {
    // An id the queue does not hold: the transition reads the queue and is refused.
    label: "brain_trigger dismiss",
    name: "brain_trigger",
    args: { operation: "dismiss", id: "trg-absent" },
    answer: { isError: true, code: "trigger_transition_refused" },
    readsRules: false,
    pin: 1653,
    base: 1684,
  },
  {
    label: "brain_trigger scan",
    name: "brain_trigger",
    args: { operation: "scan" },
    answer: DONE,
    readsRules: true,
    pin: 1663,
    base: 1684,
  },
  {
    label: "brain_hygiene archive_get",
    name: "brain_hygiene",
    args: { mode: "archive_get", hash: HASH },
    answer: DONE,
    readsRules: false,
    pin: 1653,
    base: 1684,
  },
  {
    label: "brain_hygiene scan",
    name: "brain_hygiene",
    args: { mode: "scan" },
    answer: DONE,
    readsRules: false,
    pin: 1653,
    base: 1684,
  },
  {
    label: "brain_hygiene refresh",
    name: "brain_hygiene",
    args: { mode: "refresh", dry_run: true },
    answer: DONE,
    readsRules: false,
    pin: 1661,
    base: 1684,
  },
  {
    label: "brain_hygiene apply",
    name: "brain_hygiene",
    args: { mode: "apply", ids: ["absent"], dry_run: true },
    answer: DONE,
    readsRules: true,
    pin: 1663,
    base: 1684,
  },
  {
    label: "brain_scaffold_stub list",
    name: "brain_scaffold_stub",
    args: { action: "list" },
    answer: DONE,
    readsRules: false,
    pin: 1653,
    base: 1660,
  },
  {
    label: "brain_scaffold_stub write",
    name: "brain_scaffold_stub",
    args: { action: "write", target: "Ghost", apply: true },
    answer: DONE,
    readsRules: true,
    pin: 1664,
    base: 1684,
  },
  {
    label: "brain_ingest_source",
    name: "brain_ingest_source",
    args: {
      agent: AGENT,
      source_path: "source.md",
      summary: "What the source says.",
      entities: [{ category: "concept", name: "Route Pin" }],
    },
    answer: DONE,
    readsRules: false,
    pin: 1661,
    base: 1684,
  },
  {
    label: "brain_file_context",
    name: "brain_file_context",
    args: { file_path: "source.md" },
    answer: DONE,
    readsRules: true,
    pin: 1673,
    base: 1677,
  },
  {
    // A submit that validates the artifact and commits it, to the session opened below.
    label: "brain_write_session submit",
    name: "brain_write_session",
    args: { op: "submit", text: SUBMITTED },
    answer: DONE,
    commits: SESSION_TARGET,
    readsRules: false,
    pin: 1656,
    base: 1656,
  },
];

const RULES_HANDLE = "src/core/rules/open.ts";

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-notes-caller-mcp-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

/** A session opened for {@link SESSION_TARGET} in the environment of the traced call. */
function openedSession(
  f: Fixture,
  vault: string,
  env: Record<string, string>,
): { readonly session_id: string } {
  const opened = traceCliRoute(
    ["brain", "session", "open", "--target", SESSION_TARGET, "--json", "--vault", vault],
    env,
    f.root,
    ROUTE_NOW_ISO,
  );
  expect(opened.exitCode).toBe(0);
  const { session_id } = JSON.parse(opened.stdout) as { readonly session_id: string };
  return { session_id };
}

describe("the tools that hand operations to the notes files", () => {
  for (const route of ROUTES) {
    test(`${route.label} loads within its figure`, () => {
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
      writeFileSync(join(harness.vault, "source.md"), "# Source\n\nsee [[Ghost]]\n");
      const env = {
        ...(process.env as Record<string, string>),
        ...envFor(f),
        OPEN_SECOND_BRAIN_CONFIG: harness.configPath,
      };
      const session = route.commits === undefined ? {} : openedSession(f, harness.vault, env);
      const trace = traceMcpRoute(
        harness.vault,
        harness.configPath,
        route.name,
        { ...route.args, ...session },
        env,
        ROUTE_NOW_ISO,
      );
      console.log(`${route.label} loads ${trace.files.length} src files (before ${route.base})`);
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toEqual(route.answer);
      if (route.commits !== undefined) {
        expect(readFileSync(join(harness.vault, route.commits), "utf8")).toContain("# Route pin");
      }
      expect(trace.files.includes(RULES_HANDLE)).toBe(route.readsRules);
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(trace.files.length).toBeLessThanOrEqual(route.base);
    });
  }
});
