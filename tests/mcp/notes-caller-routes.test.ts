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
import { traceCliRoute, traceMcpResource, traceMcpRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HASH = "a".repeat(64);
const DONE = { isError: false, code: null } as const;
const SESSION_TARGET = "Brain/notes/route-pin.md";
/** The entry of the store the page at {@link SESSION_TARGET} is. */
const SESSION_TARGET_ENTRY = `"entry":"route-pin"`;
const SUBMITTED = "---\ntitle: Route pin\ntype: note\n---\n\n# Route pin\n\nBody.\n";

/** One traced call; `readsRules` says whether the operation needs the rules handle at all. */
interface Route {
  readonly label: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly answer: { readonly isError: boolean; readonly code: string | null };
  readonly readsRules: boolean;
  /** A write-session submit: its session is opened first and named in the call. */
  readonly opensSession?: boolean;
  /** Texts the call leaves in the store: a tool may answer a failed write as a partial success. */
  readonly writes?: ReadonlyArray<string>;
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  // The server loads four files more for the handshake every session begins with: the bodies
  // of the instructions, those for Claude Code, and the two that look for the dream digest
  // line in what is new of the log.
  {
    label: "brain_trigger list",
    name: "brain_trigger",
    args: { operation: "list" },
    answer: DONE,
    readsRules: false,
    pin: 1030,
    base: 1684,
  },
  {
    label: "brain_trigger history",
    name: "brain_trigger",
    args: { operation: "history" },
    answer: DONE,
    readsRules: false,
    pin: 1030,
    base: 1684,
  },
  {
    // An id the queue does not hold: the transition reads the queue and is refused.
    label: "brain_trigger dismiss",
    name: "brain_trigger",
    args: { operation: "dismiss", id: "trg-absent" },
    answer: { isError: true, code: "trigger_transition_refused" },
    readsRules: false,
    pin: 1030,
    base: 1684,
  },
  {
    label: "brain_trigger scan",
    name: "brain_trigger",
    args: { operation: "scan" },
    answer: DONE,
    readsRules: true,
    pin: 1293,
    base: 1684,
  },
  {
    label: "brain_hygiene archive_get",
    name: "brain_hygiene",
    args: { mode: "archive_get", hash: HASH },
    answer: DONE,
    readsRules: false,
    pin: 1031,
    base: 1684,
  },
  {
    label: "brain_hygiene scan",
    name: "brain_hygiene",
    args: { mode: "scan" },
    answer: DONE,
    readsRules: true,
    pin: 1123,
    base: 1684,
  },
  {
    label: "brain_hygiene refresh",
    name: "brain_hygiene",
    args: { mode: "refresh", dry_run: true },
    answer: DONE,
    readsRules: true,
    pin: 1049,
    base: 1684,
  },
  {
    label: "brain_hygiene apply",
    name: "brain_hygiene",
    args: { mode: "apply", ids: ["absent"], dry_run: true },
    answer: DONE,
    readsRules: true,
    pin: 1068,
    base: 1684,
  },
  {
    label: "brain_scaffold_stub list",
    name: "brain_scaffold_stub",
    args: { action: "list" },
    answer: DONE,
    readsRules: false,
    pin: 1065,
    base: 1660,
  },
  {
    label: "brain_scaffold_stub write",
    name: "brain_scaffold_stub",
    args: { action: "write", target: "Ghost", apply: true },
    answer: DONE,
    readsRules: true,
    pin: 1055,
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
    pin: 1048,
    base: 1684,
  },
  {
    label: "brain_file_context",
    name: "brain_file_context",
    args: { file_path: "source.md" },
    answer: DONE,
    readsRules: true,
    pin: 1194,
    base: 1677,
  },
  {
    // A submit that validates the artifact and commits it, to the session opened below.
    label: "brain_write_session submit",
    name: "brain_write_session",
    args: { op: "submit", text: SUBMITTED },
    answer: DONE,
    opensSession: true,
    writes: [SESSION_TARGET_ENTRY, "# Route pin"],
    readsRules: false,
    pin: 1039,
    base: 1656,
  },
  {
    label: "brain_distill_source",
    name: "brain_distill_source",
    args: { source_path: "source.md", claims: [{ text: "The sky is blue." }] },
    answer: DONE,
    readsRules: false,
    pin: 1033,
    base: 1618,
  },
  {
    label: "brain_brief today",
    name: "brain_brief",
    args: { view: "today" },
    answer: DONE,
    readsRules: true,
    pin: 1051,
    base: 1629,
  },
  {
    label: "brain_brief digest",
    name: "brain_brief",
    args: { view: "digest" },
    answer: DONE,
    readsRules: true,
    pin: 1060,
    base: 1626,
  },
  {
    label: "brain_brief operator",
    name: "brain_brief",
    args: { view: "operator" },
    answer: DONE,
    readsRules: true,
    pin: 1335,
    base: 1628,
  },
  {
    label: "brain_doctor",
    name: "brain_doctor",
    args: {},
    answer: DONE,
    readsRules: true,
    pin: 1300,
    base: 1628,
  },
  {
    label: "brain_health",
    name: "brain_health",
    args: {},
    answer: DONE,
    readsRules: true,
    pin: 1294,
    base: 1612,
  },
  {
    label: "brain_status",
    name: "brain_status",
    args: {},
    answer: DONE,
    readsRules: true,
    pin: 1353,
    base: 1612,
  },
  {
    label: "brain_intake_entities",
    name: "brain_intake_entities",
    args: {
      agent: AGENT,
      source: "source.md",
      entities: [{ category: "concept", name: "Route Pin" }],
    },
    answer: DONE,
    readsRules: false,
    pin: 1035,
    base: 1597,
  },
  {
    label: "brain_create_note",
    name: "brain_create_note",
    args: { path: "Notes/new.md", content: "see [[pref-none]]" },
    answer: DONE,
    readsRules: true,
    pin: 1176,
    base: 1613,
  },
  {
    label: "brain_lifecycle correct",
    name: "brain_lifecycle",
    args: { action: "correct", target: "source.md", value: "x" },
    answer: DONE,
    readsRules: true,
    pin: 1051,
    base: 1634,
  },
  {
    label: "brain_session_checkpoint",
    name: "brain_session_checkpoint",
    args: {
      session_id: "route-pin",
      request: "Pin the route.",
      diary: "The route is pinned.",
      signals: [{ topic: "route-pin", signal: "positive", principle: "Pin every route" }],
    },
    answer: DONE,
    writes: ["The route is pinned.", "Pin every route"],
    readsRules: false,
    pin: 1052,
    base: 1593,
  },
  {
    // An id the fixture does not hold: the tool loads its reader and refuses the id by name.
    label: "brain_idea_lineage",
    name: "brain_idea_lineage",
    args: { id: "pref-route-pin" },
    answer: { isError: true, code: "invalid_params" },
    readsRules: false,
    pin: 1030,
    base: 1585,
  },
  {
    label: "brain_note_history",
    name: "brain_note_history",
    args: { path: "source.md" },
    answer: DONE,
    readsRules: false,
    pin: 1033,
    base: 1585,
  },
  {
    label: "brain_read_note",
    name: "brain_read_note",
    args: { path: "source.md", line_start: 1, line_count: 1 },
    answer: DONE,
    readsRules: true,
    pin: 1046,
    base: 1585,
  },
];

/** The folder of the rules; the server holds the opener itself, so a door that is opened shows by its files. */
const RULES = "src/core/rules/";
/** A tool that reads nothing: what its trace holds, the server holds before any handler runs. */
const IDLE_TOOL = "second_brain_capabilities";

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
      const session = route.opensSession === true ? openedSession(f, harness.vault, env) : {};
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
      if (route.writes !== undefined) {
        const shards = [...new Bun.Glob("**/*.jsonl").scanSync({ cwd: f.storeRoot })];
        const text = shards.map((rel) => readFileSync(join(f.storeRoot, rel), "utf8")).join("\n");
        for (const written of route.writes) expect(text).toContain(written);
      }
      const idle = new Set(
        traceMcpRoute(f.vault, f.configPath, IDLE_TOOL, {}, env, ROUTE_NOW_ISO).files,
      );
      const opened = trace.files.filter((file) => file.startsWith(RULES) && !idle.has(file));
      expect([route.label, opened.length > 0]).toEqual([route.label, route.readsRules]);
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(trace.files.length).toBeLessThanOrEqual(route.base);
    });
  }
});

/** One traced resource read: whether it opens the notes door, and its figures. */
interface ResourceRead {
  readonly uri: string;
  readonly opens: boolean;
  readonly pin: number;
  readonly base: number;
}

const RESOURCES: ReadonlyArray<ResourceRead> = [
  { uri: "o2b://preferences/active", opens: false, pin: 1034, base: 1626 },
  { uri: "o2b://lessons", opens: false, pin: 1034, base: 1626 },
  { uri: "o2b://digest/latest", opens: true, pin: 1055, base: 1626 },
  { uri: "o2b://status", opens: false, pin: 1034, base: 1626 },
  { uri: "o2b://preference/pref-route-pin", opens: false, pin: 1035, base: 1626 },
  { uri: "o2b://rule-topic/route-pin", opens: false, pin: 1035, base: 1626 },
  { uri: "o2b://topic/route-pin", opens: false, pin: 1035, base: 1626 },
  { uri: "o2b://log/2026-06-01", opens: false, pin: 1034, base: 1626 },
  { uri: "o2b://backlinks/pref-route-pin", opens: false, pin: 1038, base: 1626 },
];

const NOTES_OPENER = "src/core/brain/notes/open.ts";

const ROUTE_PREFERENCE = `---
kind: brain-preference
id: pref-route-pin
created_at: 2026-01-01T00:00:00Z
tags: [brain, brain/preference]
topic: route-pin
_status: confirmed
principle: Pin the load of every route
_evidenced_by: []
_confidence: low
_applied_count: 0
_violated_count: 0
_last_evidence_at: null
unconfirmed_until: 2026-01-08T00:00:00Z
pinned: false
---
`;

describe("the resource reads", () => {
  for (const read of RESOURCES) {
    test(`${read.uri} loads within its figure`, () => {
      const f = copyFixture(template);
      fresh.push(f);
      const preferences = join(f.vault, "Brain", "preferences");
      mkdirSync(preferences, { recursive: true });
      writeFileSync(join(preferences, "pref-route-pin.md"), ROUTE_PREFERENCE);
      const logs = join(f.vault, "Brain", "log");
      mkdirSync(logs, { recursive: true });
      writeFileSync(join(logs, "2026-06-01.md"), "# Log\n");
      const env = { ...(process.env as Record<string, string>), ...envFor(f) };
      const trace = traceMcpResource(f.vault, f.configPath, read.uri, env, ROUTE_NOW_ISO);
      console.log(`${read.uri} loads ${trace.files.length} src files (before ${read.base})`);
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toEqual({ ...DONE, text: expect.any(String) });
      expect(trace.files.includes(NOTES_OPENER)).toBe(read.opens);
      expect(trace.files.length).toBeLessThanOrEqual(read.pin);
      expect(read.pin).toBeLessThanOrEqual(read.base);
    });
  }
});
