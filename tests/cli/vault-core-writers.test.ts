/**
 * What the commands and the tool answer when a file they would change lies in
 * a folder of version control or keys: the file stays as it was, and the
 * answer names it with the reason.
 */

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { processDirsEnv, restrictToOwner } from "../../src/core/runtime/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { searchOperations } from "../helpers/search-ports.ts";

const { bootstrapBrain } = await openInstall().brain();
const { resolveSearchConfig } = await openSearch().config();
const { indexVault } = await openSearch().index();

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REFUSED = "lies in a version control or key folder: no file is changed there";
const PREF = "Brain/preferences/pref-spaces.md";

let root: string;
let vault: string;
let configPath: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-core-cli-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, ".ssh"), { recursive: true });
  configPath = join(root, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\nagent_name: tester\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const cli = (...argv: string[]) =>
  runCli([...argv, "--vault", vault], { env: { OPEN_SECOND_BRAIN_CONFIG: configPath } });

test("forget-source keeps an original in a key folder and names it", async () => {
  const key = join(vault, ".ssh", "keys.md");
  writeFileSync(key, "# Keys\n");
  mkdirSync(join(vault, "Brain", "sources"), { recursive: true });
  const derived = join(vault, "Brain", "sources", "keys.md");
  writeFileSync(
    derived,
    "---\nkind: brain-source\nid: src-k\nsource_path: .ssh/keys.md\n---\n\nText.\n",
  );
  const forget = ["brain", "forget-source", ".ssh/keys.md", "--include-originals"];

  const preview = await cli(...forget);
  expect(preview.returncode).toBe(0);
  expect(preview.stdout).toContain(`.ssh/keys.md ${REFUSED}`);

  const done = await cli(...forget, "--confirm", "--json");
  expect(done.returncode).toBe(0);
  const answer = JSON.parse(done.stdout) as Record<string, unknown>;
  expect(answer["originals"]).toEqual([]);
  expect(answer["kept_originals"]).toEqual([
    { path: ".ssh/keys.md", reason: `.ssh/keys.md ${REFUSED}` },
  ]);
  expect(answer["deleted"]).toEqual(["Brain/sources/keys.md"]);
  expect(existsSync(derived)).toBe(false);
  expect(readFileSync(key, "utf8")).toBe("# Keys\n");
});

test("brain_delete_by_source keeps such an original and names it", async () => {
  const key = join(vault, ".ssh", "keys.md");
  writeFileSync(key, "# Keys\n");
  const server = new MCPServer({ vault, configPath }, { reach: TRANSPORT_REACH.local });
  const answer = JSON.stringify(
    await server.callTool("brain_delete_by_source", {
      source_file: ".ssh/keys.md",
      include_originals: true,
      confirm: true,
    }),
  );
  expect(answer).toContain("kept_originals");
  expect(answer).toContain(REFUSED);
  expect(readFileSync(key, "utf8")).toBe("# Keys\n");
});

test("tiers restore refuses a page behind a link into a key folder, in both forms", async () => {
  const page = (id: string, text: string): string =>
    `---\nkind: brain-preference\nid: ${id}\ncreated_at: 2026-05-01T00:00:00Z\ntopic: style\n---\n\n${text}`;
  const folder = join(vault, "Brain", "preferences");
  mkdirSync(folder, { recursive: true });
  const config = resolveSearchConfig({
    searchOperations,
    configPath,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault,
  });
  writeFileSync(join(vault, PREF), page("pref-spaces", "Use spaces.\n"));
  await indexVault(config);
  writeFileSync(join(vault, PREF), page("pref-tabs", "Use spaces everywhere.\n"));
  await indexVault(config);

  // The index holds the drift; the folder is replaced by a link afterwards.
  const kept = join(vault, ".ssh", "pref-spaces.md");
  const text = readFileSync(join(vault, PREF), "utf8");
  rmSync(folder, { recursive: true });
  writeFileSync(kept, text);
  symlinkSync(join(vault, ".ssh"), folder, "junction");

  const refusal = `tiers restore: ${PREF} was left as it is: ${PREF} ${REFUSED}`;
  for (const flags of [[], ["--apply"]]) {
    const refused = await cli("brain", "tiers", "restore", PREF, ...flags);
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain(refusal);
  }
  const server = new MCPServer({ vault, configPath }, { reach: TRANSPORT_REACH.local });
  let thrown = "";
  try {
    await server.callTool("brain_tiers", { operation: "restore", path: PREF, apply: true });
  } catch (err) {
    thrown = (err as Error).message;
  }
  expect(thrown).toContain(refusal);
  expect(readFileSync(kept, "utf8")).toBe(text);
});

test.skipIf(IS_WINDOWS)(
  "index refuses an index page that is a link into a key folder",
  async () => {
    const target = join(vault, ".ssh", "idx.md");
    writeFileSync(target, "kept\n");
    symlinkSync(target, join(vault, "Brain", "_INDEX.md"));
    const refused = await cli("index");
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain(`failed to write index: Brain/_INDEX.md ${REFUSED}`);
    expect(readFileSync(target, "utf8")).toBe("kept\n");
  },
);

test("a sweep of the claims names what it left with the real reason", async () => {
  const truth = join(vault, "Brain", "truth");
  mkdirSync(truth, { recursive: true });
  symlinkSync(join(truth, "loop"), join(truth, "state.json"));
  symlinkSync(join(truth, "state.json"), join(truth, "loop"));
  const reason = "Brain/truth/state.json cannot be resolved on disk (ELOOP)";
  const text = await cli("brain", "truth", "sweep");
  expect(text.returncode).toBe(0);
  expect(text.stdout).toContain(reason);
  expect(text.stdout).not.toContain("key folder");
  const json = await cli("brain", "truth", "sweep", "--json");
  expect(JSON.parse(json.stdout)).toMatchObject({
    refused: [{ path: "Brain/truth/state.json", reason }],
  });
});
