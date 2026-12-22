/**
 * The commands the portability module owns, through its door: each command
 * runs in process against a fresh copy of one fixture and answers from its
 * portability operation, and its traced load in a fresh process stays
 * within its pinned figure. A figure includes the eager closure of each
 * light door the command loads at its demand point, two files each for the
 * portability door and the rules door, an accepted load of the owned,
 * non-hot routes: no route loads more than two files beyond the base.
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

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 3);

const DOOR = "src/core/brain/portability/index.ts";
const OPENER = "src/core/brain/portability/open.ts";

/** The most an owned route may load beyond its base figure: the closure of one light door. */
const DOOR_FLOOR = 2;

/** Run a command in process, as the setup of a route, and return its output. */
type Run = (args: ReadonlyArray<string>) => Promise<string>;

interface Route {
  readonly label: string;
  /** The arguments, after the files or the pack the command reads are in place. */
  readonly args: (f: Fixture, run: Run) => ReadonlyArray<string> | Promise<ReadonlyArray<string>>;
  /** What the output holds when the command reached its portability operation. */
  readonly answer: string;
  /** Whether the route opens the portability door. */
  readonly opens: boolean;
  /** The files the route loads in a fresh process on this head, and on the base. */
  readonly pin: number;
  readonly base: number;
}

const under = (f: Fixture, name: string): string => join(f.root, name);

/** Export the fixture's tagged page as a knowledge pack and return its folder. */
async function packOf(f: Fixture, run: Run): Promise<string> {
  const dir = under(f, "pack");
  await run([
    "brain",
    "knowledge-pack",
    "export",
    "--name",
    "demo",
    "--select",
    "tag:demo",
    "--out",
    dir,
  ]);
  return dir;
}

const ROUTES: ReadonlyArray<Route> = [
  {
    label: "export json",
    args: () => ["brain", "export", "--format", "json"],
    answer: '"schema":1',
    opens: true,
    pin: 360,
    base: 367,
  },
  {
    label: "export llms-txt",
    args: () => ["brain", "export", "--format", "llms-txt"],
    answer: "# ",
    opens: true,
    pin: 360,
    base: 367,
  },
  {
    label: "bank-export",
    args: () => ["brain", "bank-export"],
    answer: '"vault_basename"',
    opens: true,
    pin: 374,
    base: 410,
  },
  {
    label: "bank-import",
    args: async (f, run) => {
      writeFileSync(under(f, "bank.json"), await run(["brain", "bank-export"]), "utf8");
      return ["brain", "bank-import", under(f, "bank.json")];
    },
    answer: "preferences",
    opens: true,
    pin: 443,
    base: 448,
  },
  {
    label: "graph-export",
    args: () => ["brain", "graph-export"],
    answer: '"Notes/alpha.md"',
    opens: true,
    pin: 324,
    base: 327,
  },
  {
    label: "graph-import",
    args: (f) => {
      const graph = { version: "1", nodes: [{ path: "Notes/new.md", title: "New" }] };
      writeFileSync(under(f, "graph.json"), JSON.stringify(graph), "utf8");
      return ["brain", "graph-import", under(f, "graph.json"), "--json"];
    },
    answer: '"Notes/new.md"',
    opens: true,
    pin: 376,
    base: 406,
  },
  {
    label: "okf-export",
    args: (f) => ["brain", "okf-export", "--out", under(f, "okf")],
    answer: "wrote OKF bundle",
    opens: true,
    pin: 342,
    base: 342,
  },
  {
    label: "okf-import",
    args: async (f, run) => {
      await run(["brain", "okf-export", "--out", under(f, "okf")]);
      return ["brain", "okf-import", under(f, "okf")];
    },
    answer: "page(s) in review mode",
    opens: true,
    pin: 342,
    base: 342,
  },
  {
    label: "knowledge-pack list",
    args: () => ["brain", "knowledge-pack", "list", "--json"],
    answer: '"packs": []',
    opens: true,
    pin: 415,
    base: 488,
  },
  {
    label: "knowledge-pack export",
    args: (f) => [
      ...["brain", "knowledge-pack", "export", "--name", "demo", "--select", "tag:demo"],
      ...["--out", under(f, "pack"), "--json"],
    ],
    answer: '"pages": 1',
    opens: true,
    pin: 431,
    base: 488,
  },
  {
    label: "knowledge-pack preview",
    args: async (f, run) => ["brain", "knowledge-pack", "preview", await packOf(f, run)],
    answer: "integrity: verified",
    opens: true,
    pin: 431,
    base: 488,
  },
  {
    label: "knowledge-pack install",
    args: async (f, run) => ["brain", "knowledge-pack", "install", await packOf(f, run)],
    answer: "pages: 1 staged for review",
    opens: true,
    pin: 490,
    base: 513,
  },
  {
    label: "knowledge-pack uninstall",
    args: async (f, run) => {
      await run(["brain", "knowledge-pack", "install", await packOf(f, run)]);
      return ["brain", "knowledge-pack", "uninstall", "demo", "--confirm"];
    },
    answer: "1 entry removed",
    opens: true,
    pin: 474,
    base: 488,
  },
  {
    label: "project list",
    args: () => ["brain", "project", "list", "--json"],
    answer: '"projects": []',
    opens: true,
    pin: 320,
    base: 319,
  },
  {
    label: "source list",
    args: () => ["brain", "source", "list", "--json"],
    answer: '"sources": []',
    opens: true,
    pin: 320,
    base: 320,
  },
  {
    label: "sources",
    args: () => ["brain", "sources", "--json"],
    answer: '"total_active"',
    opens: true,
    pin: 349,
    base: 347,
  },
  {
    label: "explorer",
    args: (f) => ["brain", "explorer", "--export", under(f, "explorer.html")],
    answer: "explorer.html",
    opens: true,
    pin: 1111,
    base: 1111,
  },
  {
    // The codec is an operation of the text door, so the command opens no portability door.
    label: "codec",
    args: (f) => {
      writeFileSync(under(f, "codec.txt"), "a\n\n\n\n\nb\n", "utf8");
      return ["brain", "codec", "--compress", "--in", under(f, "codec.txt")];
    },
    answer: "n5",
    opens: false,
    pin: 318,
    base: 320,
  },
  {
    label: "vault profile list",
    args: () => ["vault", "profile", "list", "--json"],
    answer: '"profiles": []',
    opens: true,
    pin: 325,
    base: 327,
  },
  {
    // The vault map is read through the rules door, by a command of the vault family.
    label: "vault map",
    args: () => ["vault", "map", "--json"],
    answer: '"inbox": "inbox"',
    opens: false,
    pin: 375,
    base: 409,
  },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-portability-door-cli-template-");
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
  writeFileSync(
    join(f.vault, "Notes", "alpha.md"),
    "---\ntitle: Alpha\ntags: [demo]\n---\n# Alpha\n\nbody\n",
    "utf8",
  );
  return f;
}

/** The commands of `f` in process; one that fails names itself. */
const runnerOf =
  (f: Fixture): Run =>
  async (args) => {
    const saved = new Map(Object.entries(process.env));
    try {
      Object.assign(process.env, envFor(f));
      const result = await runInProcess(main, [...args], {
        env: { ...(process.env as Record<string, string>) },
        cwd: f.root,
      });
      expect([args.join(" "), result.returncode, result.stderr]).toEqual([
        args.join(" "),
        0,
        expect.any(String),
      ]);
      return result.stdout;
    } finally {
      for (const key of Object.keys(process.env)) if (!saved.has(key)) delete process.env[key];
      for (const [key, value] of saved) if (value !== undefined) process.env[key] = value;
    }
  };

describe("the command routes of the portability door", () => {
  for (const route of ROUTES) {
    test(`${route.label} answers from its portability operation`, async () => {
      const f = newFixture();
      const run = runnerOf(f);
      expect(await run(await route.args(f, run))).toContain(route.answer);
    });

    test(`${route.label} loads within its pinned figure`, async () => {
      const f = newFixture();
      const args = await route.args(f, runnerOf(f));
      const trace = traceCliRoute(args, envFor(f), f.root, ROUTE_NOW_ISO);
      console.log(`${route.label} loads ${trace.files.length} src files (before ${route.base})`);
      expect(trace.exitCode).toBe(0);
      expect([trace.files.includes(DOOR), trace.files.includes(OPENER)]).toEqual([
        route.opens,
        route.opens,
      ]);
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin - route.base).toBeLessThanOrEqual(DOOR_FLOOR);
    });
  }
});
