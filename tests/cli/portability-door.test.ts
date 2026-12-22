/**
 * The commands the portability module owns, through its door: each command
 * runs in process against a fresh copy of one fixture and gives the result
 * of the same door call, made on the same copy when the operation only
 * reads and on a twin copy when it writes, and its traced load in a fresh process stays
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
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

import { main } from "../../src/cli/main.ts";
import { openPortability, type OkfBundle } from "../../src/core/brain/portability/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { defaultConfigSnapshotGate } from "../../src/core/snapshots/snapshot-gate.ts";
import { compress } from "../../src/core/text/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runInProcess } from "../helpers/in-process-cli.ts";
import { testPortabilityPolicy as policy } from "../helpers/portability-policy.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";
import {
  AGENT,
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 3);

const portability = await openPortability().groups(
  "bank",
  "bankImport",
  "graph",
  "knowledgePack",
  "okf",
  "pointer",
  "preferences",
  "profiles",
  "recallSources",
  "sources",
);

const DOOR = "src/core/brain/portability/index.ts";
const OPENER = "src/core/brain/portability/open.ts";

/** The most an owned route may load beyond its base figure: the closure of one light door. */
const DOOR_FLOOR = 2;

/** Run a command in process, as the setup of a route, and return its output. */
interface Run {
  (args: ReadonlyArray<string>): Promise<string>;
  /** The same run with its error output beside its output. */
  full(args: ReadonlyArray<string>): Promise<{ stdout: string; stderr: string }>;
}

interface Route {
  readonly label: string;
  /** The arguments, after the files or the pack the command reads are in place. */
  readonly args: (f: Fixture, run: Run) => ReadonlyArray<string> | Promise<ReadonlyArray<string>>;
  /** Runs the command and compares what it gives with the door call of the same operation. */
  readonly equalsDoor: (c: Comparison) => Promise<void>;
  /** Whether the route opens the portability door. */
  readonly opens: boolean;
  /** The files the route loads in a fresh process on this head, and on the base. */
  readonly pin: number;
  readonly base: number;
}

/** What a comparison works with: the copy the command runs on, and a twin for a door call that writes. */
interface Comparison {
  readonly f: Fixture;
  readonly run: Run;
  readonly twin: Fixture;
  /** Runs a door call under the environment of `f`, or of the fixture named. */
  readonly inEnv: <T>(call: () => T | Promise<T>, of?: Fixture) => Promise<T>;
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

/** A value as a JSON output carries it. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** What a command prints for `value`: its fields beside the `ok` every JSON answer carries. */
const okAnswer = (value: object): Record<string, unknown> => ({
  ok: true,
  ...(plain(value) as Record<string, unknown>),
});

/** Every file under `dir`, by its path from there. */
function filesOf(dir: string): Record<string, string> {
  const names = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) =>
    statSync(join(dir, name)).isFile(),
  );
  return Object.fromEntries(
    names.map((name) => [name.replaceAll("\\", "/"), readFileSync(join(dir, name), "utf8")]),
  );
}

/** The pages of a fixture an import writes: its notes and its review lane. */
const notesOf = (f: Fixture): ReadonlyArray<Record<string, string>> =>
  ["Notes", "OKF Review"].map((folder) =>
    existsSync(join(f.vault, folder)) ? filesOf(join(f.vault, folder)) : {},
  );

const okfBundleOf = (f: Fixture) =>
  portability.buildOkfBundleFromPages(
    f.vault,
    portability.collectOkfPages(f.vault),
    portability.buildLog(f.vault),
  );

const bundleFiles = (bundle: OkfBundle): Record<string, string> =>
  Object.fromEntries(bundle.files.map((file) => [file.path, file.contents]));

const installOn = (f: Fixture, dir: string) =>
  portability.installKnowledgePack(
    f.vault,
    portability.readKnowledgePack(dir),
    { policy, platformDirsEnv: processDirsEnv(), agent: AGENT },
    f.configPath,
  );

const ROUTES: ReadonlyArray<Route> = [
  {
    label: "export json",
    equalsDoor: async ({ f, run, inEnv }) => {
      const door = await inEnv(() => portability.exportPreferencesJson(f.vault, policy));
      expect(door.preferences.length).toBeGreaterThan(0);
      expect(JSON.parse(await run(["brain", "export", "--format", "json"]))).toEqual(plain(door));
    },
    args: () => ["brain", "export", "--format", "json"],
    opens: true,
    pin: 348,
    base: 367,
  },
  {
    label: "export llms-txt",
    equalsDoor: async ({ f, run, inEnv }) => {
      const door = await inEnv(() => portability.exportPreferencesLlmsTxtDetailed(f.vault, policy));
      expect(await run(["brain", "export", "--format", "llms-txt"])).toBe(door.text);
    },
    args: () => ["brain", "export", "--format", "llms-txt"],
    opens: true,
    pin: 348,
    base: 367,
  },
  {
    label: "bank-export",
    equalsDoor: async ({ f, run, inEnv }) => {
      const door = await inEnv(() => portability.exportBankBundleDetailed(f.vault, { policy }));
      expect(JSON.parse(await run(["brain", "bank-export"]))).toEqual(plain(door.bundle));
    },
    args: () => ["brain", "bank-export"],
    opens: true,
    pin: 362,
    base: 410,
  },
  {
    label: "bank-import",
    equalsDoor: async ({ f, twin, run, inEnv }) => {
      const bundle = await inEnv(
        () => portability.exportBankBundleDetailed(f.vault, { policy }).bundle,
      );
      const carried = plain({
        ...bundle,
        graph: { ...bundle.graph, nodes: [{ path: "Notes/new.md", title: "New" }] },
      }) as typeof bundle;
      writeFileSync(under(f, "bank.json"), JSON.stringify(carried), "utf8");
      const stdout = await run(["brain", "bank-import", under(f, "bank.json"), "--json"]);
      const door = await inEnv(
        () =>
          portability.importBankBundle(
            twin.vault,
            carried,
            { policy, platformDirsEnv: processDirsEnv(), mode: "skip", agent: AGENT },
            twin.configPath,
          ),
        twin,
      );
      expect(door.graph.created).toEqual(["Notes/new.md"]);
      expect(JSON.parse(stdout)).toEqual(plain(door));
      expect(notesOf(f)).toEqual(notesOf(twin));
    },
    args: async (f, run) => {
      writeFileSync(under(f, "bank.json"), await run(["brain", "bank-export"]), "utf8");
      return ["brain", "bank-import", under(f, "bank.json")];
    },
    opens: true,
    pin: 429,
    base: 448,
  },
  {
    label: "graph-export",
    equalsDoor: async ({ f, run, inEnv }) => {
      const door = await inEnv(() => portability.exportVaultGraph(f.vault));
      expect(door.nodes.length).toBeGreaterThan(0);
      expect(JSON.parse(await run(["brain", "graph-export"]))).toEqual(plain(door));
    },
    args: () => ["brain", "graph-export"],
    opens: true,
    pin: 314,
    base: 327,
  },
  {
    label: "graph-import",
    equalsDoor: async ({ f, twin, run, inEnv }) => {
      const graph = { version: "1", nodes: [{ path: "Notes/new.md", title: "New" }] };
      writeFileSync(under(f, "graph.json"), JSON.stringify(graph), "utf8");
      const stdout = await run(["brain", "graph-import", under(f, "graph.json"), "--json"]);
      const door = await inEnv(
        () =>
          portability.importVaultGraph(twin.vault, graph, {
            policy,
            platformDirsEnv: processDirsEnv(),
            configPath: twin.configPath,
            mode: "skip",
          }),
        twin,
      );
      expect(door.created).toEqual(["Notes/new.md"]);
      expect(JSON.parse(stdout)).toEqual(plain(door));
      expect(notesOf(f)).toEqual(notesOf(twin));
    },
    args: (f) => {
      const graph = { version: "1", nodes: [{ path: "Notes/new.md", title: "New" }] };
      writeFileSync(under(f, "graph.json"), JSON.stringify(graph), "utf8");
      return ["brain", "graph-import", under(f, "graph.json"), "--json"];
    },
    opens: true,
    pin: 366,
    base: 406,
  },
  {
    label: "okf-export",
    equalsDoor: async ({ f, run, inEnv }) => {
      const stdout = await run(["brain", "okf-export", "--out", under(f, "okf")]);
      const door = await inEnv(() => okfBundleOf(f));
      expect(filesOf(under(f, "okf"))).toEqual(bundleFiles(door));
      expect(stdout).toBe(
        `wrote OKF bundle to ${under(f, "okf")} (${door.manifest.pages.length} page(s), ` +
          `${door.manifest.log_days} log day(s))\n`,
      );
    },
    args: (f) => ["brain", "okf-export", "--out", under(f, "okf")],
    opens: true,
    pin: 330,
    base: 342,
  },
  {
    label: "okf-import",
    equalsDoor: async ({ f, twin, run, inEnv }) => {
      const dir = under(f, "okf");
      await inEnv(() => portability.writeOkfBundle(dir, okfBundleOf(f), {}));
      const stdout = await run(["brain", "okf-import", dir]);
      const door = await inEnv(
        () =>
          portability.importOkfBundle(twin.vault, portability.readOkfBundle(dir), {
            policy,
            platformDirsEnv: processDirsEnv(),
            configPath: twin.configPath,
          }),
        twin,
      );
      expect(door.written.length).toBeGreaterThan(0);
      expect(stdout).toBe(
        `imported ${door.written.length} page(s) in ${door.mode} mode; ` +
          `${door.skipped.length} skipped, ${door.errors.length} error(s)\n`,
      );
      expect(notesOf(f)).toEqual(notesOf(twin));
    },
    args: async (f, run) => {
      await run(["brain", "okf-export", "--out", under(f, "okf")]);
      return ["brain", "okf-import", under(f, "okf")];
    },
    opens: true,
    pin: 330,
    base: 342,
  },
  {
    label: "knowledge-pack list",
    equalsDoor: async ({ f, run, inEnv }) => {
      await run(["brain", "knowledge-pack", "install", await packOf(f, run)]);
      const door = await inEnv(() => portability.listInstalledKnowledgePacks(f.vault, policy));
      expect(door.map((pack) => pack.name)).toEqual(["demo"]);
      const stdout = await run(["brain", "knowledge-pack", "list", "--json"]);
      expect(JSON.parse(stdout)).toEqual({ ok: true, packs: plain(door) });
    },
    args: () => ["brain", "knowledge-pack", "list", "--json"],
    opens: true,
    pin: 399,
    base: 488,
  },
  {
    label: "knowledge-pack export",
    equalsDoor: async ({ f, run, inEnv }) => {
      const dir = under(f, "pack");
      const args = ["brain", "knowledge-pack", "export", "--name", "demo", "--select", "tag:demo"];
      const answer = JSON.parse(await run([...args, "--out", dir, "--json"]));
      const { selected, sealed } = await inEnv(() => {
        const chosen = portability.selectKnowledgePack(f.vault, ["tag:demo"], { policy });
        const input = { ...chosen, name: "demo", version: "1" };
        return { selected: chosen, sealed: portability.sealKnowledgePack(input) };
      });
      expect(filesOf(dir)).toEqual(
        Object.fromEntries(sealed.files.map((file) => [file.path, file.contents])),
      );
      expect(answer).toEqual({
        ok: true,
        out: dir,
        name: "demo",
        version: "1",
        digest: sealed.manifest.integrity.digest,
        preferences: selected.preferences.length,
        pages: selected.okfManifest.pages.length,
        blocked: selected.blocked,
        warnings: selected.warnings,
        redacted: false,
      });
    },
    args: (f) => [
      ...["brain", "knowledge-pack", "export", "--name", "demo", "--select", "tag:demo"],
      ...["--out", under(f, "pack"), "--json"],
    ],
    opens: true,
    pin: 414,
    base: 488,
  },
  {
    label: "knowledge-pack preview",
    equalsDoor: async ({ f, run, inEnv }) => {
      const dir = await packOf(f, run);
      const door = await inEnv(() =>
        portability.previewKnowledgePack(f.vault, portability.readKnowledgePack(dir), policy),
      );
      const stdout = await run(["brain", "knowledge-pack", "preview", dir, "--json"]);
      expect(JSON.parse(stdout)).toEqual(okAnswer(door));
    },
    args: async (f, run) => ["brain", "knowledge-pack", "preview", await packOf(f, run)],
    opens: true,
    pin: 414,
    base: 488,
  },
  {
    label: "knowledge-pack install",
    equalsDoor: async ({ f, twin, run, inEnv }) => {
      const dir = await packOf(f, run);
      const stdout = await run(["brain", "knowledge-pack", "install", dir, "--json"]);
      const door = await inEnv(() => installOn(twin, dir), twin);
      expect(door.pages.written.length).toBe(1);
      expect(JSON.parse(stdout)).toEqual(okAnswer(door));
      expect(notesOf(f)).toEqual(notesOf(twin));
    },
    args: async (f, run) => ["brain", "knowledge-pack", "install", await packOf(f, run)],
    opens: true,
    pin: 473,
    base: 513,
  },
  {
    label: "knowledge-pack uninstall",
    equalsDoor: async ({ f, twin, run, inEnv }) => {
      const dir = await packOf(f, run);
      await inEnv(() => installOn(f, dir));
      await inEnv(() => installOn(twin, dir), twin);
      const args = ["brain", "knowledge-pack", "uninstall", "demo", "--confirm", "--json"];
      const answer = JSON.parse(await run(args));
      const door = await inEnv(
        () =>
          portability.uninstallKnowledgePack(twin.vault, "demo", defaultConfigSnapshotGate(), {
            policy,
            platformDirsEnv: processDirsEnv(),
            configPath: twin.configPath,
            confirm: true,
            agent: AGENT,
          }),
        twin,
      );
      expect(door.deleted.length).toBe(1);
      // The archive lies in the state directory of each copy; its name is the same.
      const { snapshotPath, ...rest } = answer;
      const { snapshotPath: twinPath, ...same } = okAnswer(door);
      expect(rest).toEqual(same);
      expect(basename(snapshotPath)).toBe(basename(twinPath as string));
      expect(notesOf(f)).toEqual(notesOf(twin));
    },
    args: async (f, run) => {
      await run(["brain", "knowledge-pack", "install", await packOf(f, run)]);
      return ["brain", "knowledge-pack", "uninstall", "demo", "--confirm"];
    },
    opens: true,
    pin: 461,
    base: 488,
  },
  {
    label: "project list",
    equalsDoor: async ({ f, run, inEnv }) => {
      const project = under(f, "project");
      mkdirSync(project, { recursive: true });
      await run(["brain", "project", "link", project]);
      const door = await inEnv(() => portability.listLinkedProjects(f.configPath));
      expect(door.map((link) => link.path)).toEqual([project]);
      expect(JSON.parse(await run(["brain", "project", "list", "--json"]))).toEqual({
        ok: true,
        projects: door.map(({ path, vault }) => ({ path, vault })),
      });
    },
    args: () => ["brain", "project", "list", "--json"],
    opens: true,
    pin: 310,
    base: 319,
  },
  {
    label: "project status",
    equalsDoor: async ({ f, run, inEnv }) => {
      const project = under(f, "project");
      mkdirSync(project, { recursive: true });
      await run(["brain", "project", "link", project]);
      const door = await inEnv(() => portability.linkedProjectsStatus(f.configPath));
      expect(door.map((link) => [link.path, link.pointer])).toEqual([[project, "ok"]]);
      const answer = JSON.parse(await run(["brain", "project", "status", project, "--json"]));
      expect(answer.projects).toEqual(
        door.map(({ path, vault, pointer, vaultExists }) => ({
          path,
          vault,
          pointer,
          vault_exists: vaultExists,
        })),
      );
      expect([answer.resolution, answer.resolved_vault]).toEqual(["pointer", f.vault]);
    },
    args: () => ["brain", "project", "status", "--json"],
    opens: true,
    pin: 310,
    base: 319,
  },
  {
    label: "source list",
    equalsDoor: async ({ f, twin, run, inEnv }) => {
      await run(["brain", "source", "add", twin.vault, "--alias", "other"]);
      const door = await inEnv(() => portability.listRecallSources(f.configPath, f.vault));
      expect(door.map((source) => source.alias)).toEqual(["other"]);
      expect(JSON.parse(await run(["brain", "source", "list", "--json"]))).toEqual({
        ok: true,
        sources: door.map(({ alias, vault, broken }) => ({ alias, vault, broken })),
      });
    },
    args: () => ["brain", "source", "list", "--json"],
    opens: true,
    pin: 310,
    base: 320,
  },
  {
    label: "sources",
    equalsDoor: async ({ f, run, inEnv }) => {
      const door = await inEnv(() => portability.aggregateSources(f.vault, policy));
      expect(door.sources.length).toBeGreaterThan(0);
      expect(JSON.parse(await run(["brain", "sources", "--json"]))).toEqual(plain(door));
    },
    args: () => ["brain", "sources", "--json"],
    opens: true,
    pin: 337,
    base: 347,
  },
  {
    label: "explorer",
    equalsDoor: async ({ f, run, inEnv }) => {
      // The document comes from the synchronous builder; the command takes the
      // notice of the reserved rules from the door.
      const { omitted } = await inEnv(() => portability.exportPreferencesJson(f.vault, policy));
      expect(omitted?.length).toBeGreaterThan(0);
      const args = ["brain", "explorer", "--export", under(f, "explorer.html")];
      expect((await run.full(args)).stderr).toContain(portability.preferenceDenialNotice(omitted!));
    },
    args: (f) => ["brain", "explorer", "--export", under(f, "explorer.html")],
    opens: true,
    pin: 1018,
    base: 1111,
  },
  {
    // The codec is an operation of the text door, so the command opens no portability door.
    label: "codec",
    equalsDoor: async ({ f, run }) => {
      const text = "a\n\n\n\n\nb\n";
      writeFileSync(under(f, "codec.txt"), text, "utf8");
      const stdout = await run(["brain", "codec", "--compress", "--in", under(f, "codec.txt")]);
      expect(stdout.trimEnd()).toBe(compress(text).trimEnd());
    },
    args: (f) => {
      writeFileSync(under(f, "codec.txt"), "a\n\n\n\n\nb\n", "utf8");
      return ["brain", "codec", "--compress", "--in", under(f, "codec.txt")];
    },
    opens: false,
    pin: 308,
    base: 320,
  },
  {
    label: "vault profile list",
    equalsDoor: async ({ f, run, inEnv }) => {
      await run(["vault", "profile", "create", "work", f.vault]);
      const door = await inEnv(() => portability.listProfiles(f.configPath));
      expect(door.profiles.map((profile) => profile.name)).toEqual(["work"]);
      expect(JSON.parse(await run(["vault", "profile", "list", "--json"]))).toEqual(plain(door));
    },
    args: () => ["vault", "profile", "list", "--json"],
    opens: true,
    pin: 315,
    base: 327,
  },
  {
    // The vault map is read through the rules door, by a command of the vault family.
    label: "vault map",
    equalsDoor: async ({ f, run, inEnv }) => {
      const door = await inEnv(() =>
        policy.loadVaultMap(f.vault, processDirsEnv(), f.configPath, policy),
      );
      expect(JSON.parse(await run(["vault", "map", "--json"]))).toEqual(plain(door));
    },
    args: () => ["vault", "map", "--json"],
    opens: false,
    pin: 365,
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

/** Run `call` with the environment of `f`, and put the environment back. */
async function withEnv<T>(f: Fixture, call: () => T | Promise<T>): Promise<T> {
  const saved = new Map(Object.entries(process.env));
  try {
    Object.assign(process.env, envFor(f));
    return await call();
  } finally {
    for (const key of Object.keys(process.env)) if (!saved.has(key)) delete process.env[key];
    for (const [key, value] of saved) if (value !== undefined) process.env[key] = value;
  }
}

/** The commands of `f` in process; one that fails names itself. */
function runnerOf(f: Fixture): Run {
  const full: Run["full"] = (args) =>
    withEnv(f, async () => {
      const result = await runInProcess(main, [...args], {
        env: { ...(process.env as Record<string, string>) },
        cwd: f.root,
      });
      expect([args.join(" "), result.returncode, result.stderr]).toEqual([
        args.join(" "),
        0,
        expect.any(String),
      ]);
      return { stdout: result.stdout, stderr: result.stderr };
    });
  return Object.assign(async (args: ReadonlyArray<string>) => (await full(args)).stdout, { full });
}

describe("the command routes of the portability door", () => {
  for (const route of ROUTES) {
    test(`${route.label} gives the result of its door call`, async () => {
      const f = newFixture();
      await route.equalsDoor({
        f,
        twin: newFixture(),
        run: runnerOf(f),
        inEnv: (call, of = f) => withEnv(of, call),
      });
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
