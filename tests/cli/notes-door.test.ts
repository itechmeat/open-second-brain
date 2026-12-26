/**
 * The commands the notes module owns, through its door: each command runs
 * in process against a fresh copy of one fixture and reaches its notes
 * operation, and its traced load in a fresh process stays within its pinned
 * figure and the figure of the base, before its handler took the door. The
 * commands of other modules that take a notes operation at their demand
 * point are pinned beside them, `brain note` first: it is the lightest note
 * write of the command line. The write session, panel, pending and marker
 * routes with staged data are pinned in `notes-routes.test.ts`.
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

import { main } from "../../src/cli/main.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runInProcess } from "../helpers/in-process-cli.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";
import {
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { buildRouteIndex } from "../helpers/search-route-fixture.ts";
import { startedReindexRuns } from "../helpers/self-heal-children.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DOOR = "src/core/brain/notes/index.ts";
const OPENER = "src/core/brain/notes/open.ts";
const SOURCE = "# A\n\nbody [[Ghost]]\n";

interface Route {
  readonly label: string;
  readonly args: ReadonlyArray<string>;
  /** What the JSON answer holds when the command reached its notes operation. */
  readonly answer: Record<string, unknown>;
  /**
   * The command reads the search index. A first search builds a missing one
   * in a detached process and answers once the file is there, while that
   * process still ends, in the folder of the command: Windows refuses to
   * remove a folder a process works in. So the index is built before.
   */
  readonly searches?: true;
  /** Whether the route opens the notes door. */
  readonly opens: boolean;
  /** The files the route loads in a fresh process on this head, and on the base. */
  readonly pin: number;
  readonly base: number;
}

const ROUTES: ReadonlyArray<Route> = [
  {
    label: "note",
    args: ["brain", "note", "route pin note", "--json"],
    answer: { ok: true, logged_at: "2026-11-15T12:00:00Z" },
    opens: true,
    pin: 324,
    base: 457,
  },
  {
    label: "writes list",
    args: ["brain", "writes", "list", "--json"],
    answer: { ok: true, writes: [], count: 0 },
    opens: true,
    pin: 357,
    base: 401,
  },
  {
    label: "writes destinations",
    args: ["brain", "writes", "destinations", "--json"],
    answer: { ok: true, destinations: [], total_matched: 0 },
    opens: true,
    pin: 357,
    base: 401,
  },
  {
    label: "writes revert",
    args: ["brain", "writes", "revert", "--agent", "nobody", "--json"],
    answer: { ok: true, selector: { agent: "nobody" }, entries: [] },
    opens: true,
    pin: 357,
    base: 401,
  },
  {
    label: "writes prune-images",
    args: ["brain", "writes", "prune-images", "--dry-run", "--json"],
    answer: { ok: true, removed: [], dry_run: true },
    opens: true,
    pin: 357,
    base: 401,
  },
  {
    label: "session list",
    args: ["brain", "session", "list", "--json"],
    answer: { ok: true, sessions: [] },
    opens: true,
    pin: 364,
    base: 409,
  },
  {
    label: "session open",
    args: ["brain", "session", "open", "--target", "Brain/notes/route-pin.md", "--json"],
    answer: { ok: true },
    opens: true,
    pin: 364,
    base: 409,
  },
  {
    label: "panel personas",
    args: ["brain", "panel", "personas", "--json"],
    answer: { ok: true, source: "default" },
    opens: true,
    pin: 364,
    base: 409,
  },
  {
    label: "pending list",
    args: ["brain", "pending", "list", "--json"],
    answer: { ok: true, pending: [], total: 0 },
    opens: true,
    pin: 378,
    base: 425,
  },
  {
    label: "note-lifecycle plan",
    args: ["brain", "note-lifecycle", "rename", "Notes/a.md", "Notes/b.md", "--json"],
    answer: { ok: true, action: "rename", from: "Notes/a.md", to: "Notes/b.md", applied: false },
    opens: true,
    pin: 494,
    base: 695,
  },
  {
    // The scan of the index reads no notes operation, so the listing opens no door.
    label: "scaffold-stub list",
    args: ["brain", "scaffold-stub", "list", "--json"],
    answer: { ok: true, state: "index_missing", targets: [] },
    opens: false,
    pin: 379,
    base: 650,
  },
  {
    label: "scaffold-stub write",
    args: ["brain", "scaffold-stub", "write", "Ghost", "--json"],
    answer: { ok: true, target: "Ghost", path: "Ghost.md", applied: false },
    opens: true,
    pin: 389,
    base: 447,
  },
  {
    label: "scan-inline",
    args: ["brain", "scan-inline", "--path", "Notes", "--json"],
    answer: { ok: true, scanned: 1, found: 0 },
    opens: true,
    pin: 428,
    base: 482,
  },
  {
    label: "apply-markers",
    args: ["brain", "apply-markers", "--path", "Notes", "--json"],
    answer: { ok: true, apply: false, applied: 0 },
    opens: true,
    pin: 377,
    base: 429,
  },
  {
    label: "tension detect, of the claims module",
    args: ["brain", "tension", "detect", "--json"],
    answer: { ok: true, created: 0, updated: 0 },
    opens: true,
    pin: 388,
    base: 438,
  },
  {
    // An unrelated request of the same handler file takes no notes operation.
    label: "tension list, of the claims module",
    args: ["brain", "tension", "list", "--json"],
    answer: { ok: true, tensions: [] },
    opens: false,
    pin: 310,
    base: 363,
  },
  {
    label: "import-session --propose-backlog, of the sessions module",
    args: ["brain", "import-session", "--propose-backlog", "--json"],
    answer: { ok: true, undistilled: 0, proposals: [] },
    opens: true,
    pin: 435,
    base: 491,
  },
  {
    label: "search without a hit, of the search module",
    args: ["search", "zzzqqq", "--json"],
    answer: { results: [], total: 0 },
    searches: true,
    opens: true,
    pin: 601,
    base: 894,
  },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-notes-door-cli-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

function newFixture(): Fixture {
  const f = copyFixture(template);
  fresh.push(f);
  mkdirSync(join(f.vault, "Notes"), { recursive: true });
  writeFileSync(join(f.vault, "Notes", "a.md"), SOURCE, "utf8");
  return f;
}

describe("the command routes of the notes door", () => {
  for (const route of ROUTES) {
    test(`brain route ${route.label} answers from its notes operation`, async () => {
      const f = newFixture();
      const saved = new Map(Object.entries(process.env));
      try {
        Object.assign(process.env, envFor(f));
        if (route.searches === true) buildRouteIndex(f.vault, f.configPath, envFor(f), f.root);
        const result = await runInProcess(main, [...route.args], {
          env: { ...(process.env as Record<string, string>) },
          cwd: f.root,
        });
        expect([route.label, result.returncode]).toEqual([route.label, 0]);
        expect(JSON.parse(result.stdout)).toMatchObject(route.answer);
        // No background build works in the folder this test removes.
        expect(startedReindexRuns(f.vault)).toEqual([]);
      } finally {
        for (const key of Object.keys(process.env)) {
          if (!saved.has(key)) delete process.env[key];
        }
        for (const [key, value] of saved) if (value !== undefined) process.env[key] = value;
      }
      // Every route here reads, plans or logs: the user's note keeps its bytes.
      expect(readFileSync(join(f.vault, "Notes", "a.md"), "utf8")).toBe(SOURCE);
    });

    test(`brain route ${route.label} loads within its pinned figure and the base`, () => {
      const f = newFixture();
      const trace = traceCliRoute(route.args, envFor(f), f.root, ROUTE_NOW_ISO);
      console.log(`${route.label} loads ${trace.files.length} src files (before ${route.base})`);
      expect(trace.exitCode).toBe(0);
      expect(startedReindexRuns(f.vault)).toEqual([]);
      expect([trace.files.includes(DOOR), trace.files.includes(OPENER)]).toEqual([
        route.opens,
        route.opens,
      ]);
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin).toBeLessThanOrEqual(route.base);
    });
  }

  test("brain note loads the topic operations only for a note that names a topic", () => {
    const loadsTopicWriter = (extra: ReadonlyArray<string>): boolean => {
      const f = newFixture();
      const args = ["brain", "note", "route pin note", ...extra, "--json"];
      const trace = traceCliRoute(args, envFor(f), f.root, ROUTE_NOW_ISO);
      return trace.files.includes("src/core/topics/note-topic.ts");
    };
    expect(loadsTopicWriter([])).toBe(false);
    expect(loadsTopicWriter(["--topic", "Route pin"])).toBe(true);
  });
});
