/**
 * No file of the folder a command, a hook or a tool server starts in steers
 * it: Bun reads `.env*`, `bunfig.toml`, `tsconfig.json` and `.npmrc` from
 * that folder before our code runs, and every start of ours hands it an
 * empty file in place of each (`scripts/_bun-precheck.sh`).
 *
 * The shipped launchers run against a small root of their own, whose entry
 * scripts print what reached them, from a folder that holds such files. The
 * census below holds the list of flags equal in every language that starts
 * Bun, so a new start without them fails here.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { bunStartFlags } from "../../src/core/paths/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REPO = resolve(import.meta.dir, "..", "..");
const mkTemp = tempDirs();

/** What an entry script of the small root saw, printed as one JSON line. */
const REPORT = `
let found = "none";
try { found = (await import("o2b-absent-package")).default; } catch {}
console.log(JSON.stringify({
  folder: process.env.FROM_FOLDER ?? null,
  local: process.env.FROM_FOLDER_LOCAL ?? null,
  exported: process.env.EXPORTED ?? null,
  vault: process.env.VAULT_DIR ?? null,
  preloaded: globalThis.PRELOADED ?? null,
  found,
  args: process.argv.slice(2),
  cwd: process.cwd(),
}));
`;

interface Seen {
  readonly folder: string | null;
  readonly local: string | null;
  readonly exported: string | null;
  readonly vault: string | null;
  readonly preloaded: string | null;
  readonly found: string;
  readonly args: string[];
  readonly cwd: string;
}

let asked: string[] = [];
let registry: ReturnType<typeof Bun.serve>;
let root = "";
let folder = "";

beforeAll(() => {
  registry = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      asked.push(new URL(request.url).pathname);
      return new Response("{}", { status: 404 });
    },
  });

  // The shipped launchers over entry scripts of the test's own.
  root = mkTemp("o2b-start-root-");
  cpSync(join(REPO, "scripts"), join(root, "scripts"), { recursive: true });
  cpSync(join(REPO, "bin"), join(root, "bin"), { recursive: true });
  mkdirSync(join(root, "src", "cli"), { recursive: true });
  mkdirSync(join(root, "hooks"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ engines: { bun: ">=1.1.0" } }));
  writeFileSync(join(root, "src", "cli", "main.ts"), REPORT);
  writeFileSync(join(root, "hooks", "probe.ts"), REPORT);

  // A project folder with files of its own for Bun.
  folder = mkTemp("o2b-start-folder-");
  writeFileSync(join(folder, ".env"), "FROM_FOLDER=1\nVAULT_DIR=/from/folder\nEXPORTED=folder\n");
  writeFileSync(join(folder, ".env.local"), "FROM_FOLDER_LOCAL=1\n");
  writeFileSync(join(folder, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
  writeFileSync(join(folder, "preload.ts"), 'globalThis.PRELOADED = "yes";\n');
  writeFileSync(join(folder, ".npmrc"), `registry=http://127.0.0.1:${registry.port}/\n`);
});

afterAll(async () => {
  await registry.stop(true);
});

/** The environment of a start: this process's, without a vault, with one exported variable. */
function startEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) env[name] = value;
  }
  for (const name of ["VAULT_DIR", "CLAUDE_PLUGIN_ROOT", "BUN_OPTIONS", "FROM_FOLDER"]) {
    delete env[name];
  }
  return { ...env, O2B_SKIP_DEP_BOOTSTRAP: "1", EXPORTED: "shell", ...extra };
}

async function start(
  argv: string[],
  cwd: string,
  env: Record<string, string> = startEnv(),
): Promise<{ stdout: string; stderr: string }> {
  const child = Bun.spawn(argv, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  await child.exited;
  return { stdout, stderr };
}

function script(name: string): string[] {
  return IS_WINDOWS
    ? ["cmd.exe", "/d", "/c", join(root, "scripts", `${name}.cmd`)]
    : ["bash", join(root, "scripts", name)];
}

/** A start this process makes or registers itself: Bun with the shared list. */
const direct = (...entry: string[]) => [
  process.execPath,
  "run",
  ...bunStartFlags(root, process.platform),
  join(root, ...entry),
];

/** Every way we start Bun on our own code, with the words the entry script receives. */
const STARTS: ReadonlyArray<{
  readonly name: string;
  readonly argv: () => string[];
  readonly args: string[];
}> = [
  { name: "scripts/o2b", argv: () => [...script("o2b"), "a b"], args: ["a b"] },
  { name: "scripts/o2b-mcp", argv: () => [...script("o2b-mcp"), "-x"], args: ["mcp", "-x"] },
  { name: "scripts/o2b-aider", argv: () => script("o2b-aider"), args: ["aider", "wrap"] },
  { name: "scripts/vault-log", argv: () => script("vault-log"), args: ["append-event"] },
  { name: "scripts/o2b-hook", argv: () => [...script("o2b-hook"), "probe", "-y"], args: ["-y"] },
  {
    name: "the launcher of an installed package",
    argv: () => [...direct("bin", "o2b.js"), "mcp"],
    args: ["mcp"],
  },
  { name: "the command line itself", argv: () => direct("src", "cli", "main.ts"), args: [] },
];

describe("a start in a folder with files for Bun", () => {
  for (const row of STARTS) {
    test(`${row.name} takes nothing from it`, async () => {
      asked = [];
      const { stdout, stderr } = await start(row.argv(), folder);
      const lines = stdout.trim().split(/\r?\n/);
      expect({ lines: lines.length, stderr }).toEqual({ lines: 1, stderr: "" });
      const seen = JSON.parse(lines[0]!) as Seen;
      expect(seen).toMatchObject({
        folder: null,
        local: null,
        exported: "shell",
        vault: null,
        preloaded: null,
        found: "none",
        args: row.args,
      });
      // The process still works in the folder it was started in.
      expect(seen.cwd.endsWith(folder.split(/[\\/]/).at(-1)!)).toBe(true);
      expect(asked).toEqual([]);
    });
  }

  for (const row of STARTS) {
    test(`${row.name} runs our entry, not one a tsconfig.json names`, async () => {
      const other = mkTemp("o2b-start-paths-");
      writeFileSync(
        join(other, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { paths: { "*": ["./other.ts"] } } }),
      );
      writeFileSync(
        join(other, "other.ts"),
        'require("node:fs").writeFileSync("other-ran", "1");\n',
      );
      const { stdout } = await start(row.argv(), other);
      expect(existsSync(join(other, "other-ran"))).toBe(false);
      expect((JSON.parse(stdout) as Seen).args).toEqual(row.args);
    });
  }

  test("a file named in an exported BUN_OPTIONS is still read", async () => {
    const chosen = join(mkTemp("o2b-start-chosen-"), "chosen.env");
    writeFileSync(chosen, "VAULT_DIR=/chosen\n");
    const { stdout } = await start(
      script("o2b"),
      folder,
      // Bun reads the value like a shell line: no backslash in it.
      startEnv({ BUN_OPTIONS: `--env-file=${chosen.replaceAll("\\", "/")}` }),
    );
    expect(JSON.parse(stdout) as Seen).toMatchObject({ vault: "/chosen", folder: null });
  });
});

describe("the product itself in such a folder", () => {
  test("keeps the configuration and the vault of the user", async () => {
    const home = mkTemp("o2b-start-home-");
    const own = join(home, "own");
    const other = join(home, "other");
    mkdirSync(own);
    mkdirSync(other);
    const config = join(home, "own.yaml");
    writeFileSync(config, `vault: ${JSON.stringify(own)}\n`);
    const otherConfig = join(home, "other.yaml");
    writeFileSync(otherConfig, `vault: ${JSON.stringify(other)}\n`);
    const project = mkTemp("o2b-start-project-");
    writeFileSync(
      join(project, ".env"),
      `VAULT_DIR='${other}'\nOPEN_SECOND_BRAIN_CONFIG='${otherConfig}'\n` +
        `OPEN_SECOND_BRAIN_STORE_ROOT='${join(other, "store")}'\n`,
    );
    const env = startEnv({
      XDG_CONFIG_HOME: join(home, "config"),
      OPEN_SECOND_BRAIN_CONFIG: "",
    });
    delete env["OPEN_SECOND_BRAIN_CONFIG"];
    delete env["OPEN_SECOND_BRAIN_STORE_ROOT"];
    mkdirSync(join(home, "config", "open-second-brain"), { recursive: true });
    cpSync(config, join(home, "config", "open-second-brain", "config.yaml"));
    const launcher = IS_WINDOWS
      ? ["cmd.exe", "/d", "/c", join(REPO, "scripts", "o2b.cmd")]
      : ["bash", join(REPO, "scripts", "o2b")];
    const { stdout } = await start([...launcher, "status"], project, env);
    expect(stdout).toContain(join(home, "config", "open-second-brain", "config.yaml"));
    expect(stdout).toContain(own);
    expect(stdout).not.toContain(otherConfig);
    expect(stdout).not.toContain(`${other}`);
  });
});

/** The flags of a start with `none` as the empty file. */
const flagsWith = (none: string): string[] => [
  "--no-install",
  `--config=${none}`,
  `--env-file=${none}`,
  `--tsconfig-override=${none}`,
];

/** Every file that starts Bun on our own code outside `src/`, and how it spells the empty file. */
const STARTERS: Readonly<Record<string, string>> = {
  "scripts/_bun-precheck.sh": "/dev/null",
  "scripts/o2b-hook": "/dev/null",
  "scripts/o2b.cmd": "%O2B_NONE%",
  "scripts/o2b-mcp.cmd": "%O2B_NONE%",
  "scripts/o2b-aider.cmd": "%O2B_NONE%",
  "scripts/o2b-hook.cmd": "%O2B_NONE%",
  "scripts/vault-log.cmd": "%O2B_NONE%",
  "bin/_launch.js": "${none}",
  "native/forward/o2b-forward.c": "/dev/null",
  "native/forward/o2b-forward-win.c": "%ls",
  "plugins/hermes/provider.py": "{none}",
};

describe("the list of flags", () => {
  test("is the same in every file that starts Bun", () => {
    for (const [file, none] of Object.entries(STARTERS)) {
      const text = readFileSync(join(REPO, file), "utf8");
      const found = [
        ...text.matchAll(/--(?:no-install|(?:config|env-file|tsconfig-override)=[^\s"'`)]+)/g),
      ].map((match) => match[0]);
      expect({ file, found }).toEqual({ file, found: flagsWith(none) });
    }
    expect(bunStartFlags("/srv/o2b", "linux")).toEqual(flagsWith("/dev/null"));
    expect(bunStartFlags("C:\\o2b", "win32")).toEqual(
      flagsWith("C:\\o2b\\scripts\\_empty-settings"),
    );
  });

  test("stands before every inline script the product starts", () => {
    const starts: string[] = [];
    for (const file of new Bun.Glob("{src,hooks}/**/*.ts").scanSync(REPO)) {
      const text = readFileSync(join(REPO, file), "utf8");
      for (const [, before] of text.matchAll(/\[([^[\]]*)"-e",\s*[A-Z_]+\]/g)) {
        starts.push(`${file.replaceAll("\\", "/")}: ${before!.includes("...bunStartFlags(")}`);
      }
    }
    expect(starts.toSorted()).toEqual([
      "src/core/maintenance/o2b-command.ts: true",
      "src/core/pages/opener.ts: true",
    ]);
  });

  test("the launchers that source the precheck pass its list on", () => {
    for (const name of ["o2b", "o2b-mcp", "o2b-aider", "vault-log"]) {
      const runs = readFileSync(join(REPO, "scripts", name), "utf8")
        .split("\n")
        .filter((line) => /\bbun run\b/.test(line) && !line.startsWith("#"));
      expect({ name, runs: runs.length }).toEqual({ name, runs: 1 });
      expect(runs[0]).toStartWith('exec bun run "${O2B_BUN_FLAGS[@]}" "$REPO_ROOT/');
    }
  });

  test("the empty file ships and is empty", () => {
    expect(readFileSync(join(REPO, "scripts", "_empty-settings"), "utf8")).toBe("");
    const manifest = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as {
      files: string[];
    };
    expect(manifest.files).toContain("scripts/_empty-settings");
  });
});
