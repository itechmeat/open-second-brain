/**
 * The commands that change a file of a host name the copy of it as it was
 * before, in the text a person reads and in the JSON a program does.
 */
import { beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { bootstrapReceiptPath } from "../../src/cli/bootstrap/receipt.ts";
import { tokenStorePath } from "../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../src/core/runtime/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { pathWithLauncher } from "../helpers/launcher-path.ts";
import { CHMOD_CANNOT_DENY, homeEnv } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

// Every case starts the command line several times.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const mkTemp = tempDirs();
let home = "";
let vault = "";
let env: Record<string, string> = {};

/** The settings of this machine; the entries of a host change with the time zone. */
function configure(timezone: string): void {
  const facts = { vault, agent_name: "claude-dev-agent", timezone };
  const lines = Object.entries(facts).map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`);
  writeFileSync(env["OPEN_SECOND_BRAIN_CONFIG"]!, lines.join(""));
}

beforeEach(() => {
  home = mkTemp("o2b-host-copies-");
  vault = join(home, "mine");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(home, "config"));
  mkdirSync(join(home, ".cursor"));
  env = {
    ...homeEnv(home),
    OPEN_SECOND_BRAIN_CONFIG: join(home, "config", "config.yaml"),
    XDG_DATA_HOME: join(home, "data"),
    XDG_CONFIG_HOME: join(home, "xdg"),
    XDG_STATE_HOME: join(home, "state"),
    VAULT_DIR: "",
    // The setup starts the servers it registered.
    PATH: pathWithLauncher(),
  };
  configure("UTC");
  writeFileSync(cursorFile(), '{ "theme": "dark" }\n');
  writeFileSync(join(vault, "AGENTS.md"), "# Rules of the user\n");
});

const cursorFile = () => join(home, ".cursor", "mcp.json");
const opencodeFolder = () => join(home, "xdg", "opencode");
const run = (...args: string[]) => runCli(args, { env, cwd: home, subprocess: true });
const copiesIn = (folder: string) =>
  (existsSync(folder) ? readdirSync(folder) : [])
    .filter((name) => name.includes(".bak."))
    .map((name) => join(folder, name));

/** The copies a command made, by what stands in the folders before and after it. */
async function made(command: () => ReturnType<typeof run>) {
  const all = () => [join(home, ".cursor"), opencodeFolder(), vault].flatMap(copiesIn);
  const before = all();
  const { stdout, stderr, returncode } = await command();
  const copies = all().filter((path) => !before.includes(path));
  return { stdout, stderr, returncode, copies };
}

const TARGET = ["--target", "cursor"];
const INSTALL = ["install", ...TARGET, "--apply", "--yes"];
const UNINSTALL = ["uninstall", ...TARGET, "--apply"];

test("the text of an install, an update and an uninstall names each copy", async () => {
  const written = readFileSync(cursorFile(), "utf8");
  const installed = await made(() => run(...INSTALL));
  expect(installed.copies).toHaveLength(2);
  expect(readFileSync(installed.copies[0]!, "utf8")).toBe(written);
  configure("Europe/Paris");
  const updated = await made(() => run("update", ...TARGET));
  expect(updated.copies).toHaveLength(1);
  const removed = await made(() => run(...UNINSTALL));
  expect(removed.copies).toHaveLength(2);
  for (const { stdout, copies } of [installed, updated, removed]) {
    for (const copy of copies) expect(stdout).toContain(`copy of the file as it was: ${copy}\n`);
  }
});

test("the JSON of an install, an update and an uninstall lists each copy", async () => {
  interface Answer {
    copies: string[];
    instruction_block: { backup_path: string };
    targets: Array<{ copies: string[] }>;
  }
  const answer = async (...args: string[]) => {
    const { stdout, copies } = await made(() => run(...args, "--json"));
    const said = JSON.parse(stdout) as Answer & { stdout?: string };
    // The answer of an uninstall is the text of a common envelope.
    return { said: said.stdout ? (JSON.parse(said.stdout) as Answer) : said, copies };
  };
  for (const args of [INSTALL, UNINSTALL]) {
    const { said, copies } = await answer(...args);
    expect([...said.copies, said.instruction_block.backup_path]).toEqual(copies);
    expect(copies).toHaveLength(2);
  }
  await run(...INSTALL);
  configure("Europe/Paris");
  const { said, copies } = await answer("update", ...TARGET);
  expect(said.targets[0]!.copies).toEqual(copies);
  expect(copies).toHaveLength(1);
});

test("a run that fails after it changed the file of the host names the copy beside its error", async () => {
  await run(...INSTALL);
  const rules = join(vault, "AGENTS.md");
  const broken = `${readFileSync(rules, "utf8")}${readFileSync(rules, "utf8")}`;
  writeFileSync(rules, broken);
  const { stderr, copies } = await made(() => run(...UNINSTALL));
  expect(stderr).toContain("error: ");
  expect(copies).toHaveLength(1);
  expect(stderr).toContain(`copy of the file as it was: ${copies[0]}\n`);
});

// The copy of a linked file goes beside the file the link names, here into a folder that takes none.
test.skipIf(CHMOD_CANNOT_DENY)(
  "an uninstall whose later file fails names the copy it already made",
  async () => {
    const target = ["--target", "opencode"];
    await run("install", ...target, "--apply", "--yes");
    const locked = join(home, "locked");
    mkdirSync(locked);
    writeFileSync(join(locked, "mcp.json"), '{ "mcpServers": { "open-second-brain": {} } }\n');
    symlinkSync(join(locked, "mcp.json"), join(opencodeFolder(), "mcp.json"));
    chmodSync(locked, 0o500);
    try {
      const { stderr, copies } = await made(() => run("uninstall", ...target, "--apply"));
      expect(stderr).toContain(`error: no copy of ${join(locked, "mcp.json")}`);
      expect(copies).toHaveLength(1);
      expect(stderr).toContain(`copy of the file as it was: ${copies[0]}\n`);
    } finally {
      chmodSync(locked, 0o700);
    }
  },
);

test("a bootstrap of the host and its removal name each copy", async () => {
  mkdirSync(opencodeFolder(), { recursive: true });
  writeFileSync(join(opencodeFolder(), "opencode.json"), '{ "theme": "dark" }\n');
  const added = await made(() => run("bootstrap", "--target", "opencode", "--agent", "reviewer"));
  const removed = await made(() => run("bootstrap", "--remove", "opencode"));
  for (const { stdout, copies } of [added, removed]) {
    expect(copies).toHaveLength(1);
    expect(stdout).toContain(`copy of the file as it was: ${copies[0]}\n`);
  }
});

test("a bootstrap that fails after it changed the file of the host names the copy", async () => {
  mkdirSync(opencodeFolder(), { recursive: true });
  writeFileSync(join(opencodeFolder(), "opencode.json"), '{ "theme": "dark" }\n');
  const receipt = bootstrapReceiptPath(vault);
  mkdirSync(dirname(receipt), { recursive: true });
  writeFileSync(receipt, "no receipt\n");
  const agent = ["--agent", "reviewer", "--token"];
  const added = await made(() => run("bootstrap", "--target", "opencode", ...agent));
  // The token is in the store already, and no later run shows it.
  expect(added.stdout).toContain("shown exactly once");
  rmSync(receipt);
  configure("Europe/Paris");
  await run("bootstrap", "--target", "opencode", "--agent", "reviewer");
  // The removal takes the token away last, and cannot read where it is kept.
  const store = tokenStorePath(vault, restrictToOwner);
  expect(existsSync(store)).toBe(true);
  writeFileSync(store, "no store\n");
  const removed = await made(() => run("bootstrap", "--remove", "opencode"));
  for (const { stderr, copies, returncode } of [added, removed]) {
    expect(returncode).not.toBe(0);
    expect(copies).toHaveLength(1);
    expect(stderr).toContain(`copy of the file as it was: ${copies[0]}\n`);
  }
});

test("a setup that connects the host names the copy of its file", async () => {
  const setup = ["setup", ...TARGET, "--apply", "--yes"];
  const { stdout, returncode, copies } = await made(() => run(...setup, "--json"));
  expect(returncode).toBe(0);
  expect(copies).toHaveLength(1);
  expect(JSON.parse(stdout)).toMatchObject({ copies });
  configure("Europe/Paris");
  const again = await made(() => run(...setup));
  expect(again.returncode).toBe(0);
  expect(again.stdout).toContain(`copy of the file as it was: ${again.copies[0]}\n`);
});
