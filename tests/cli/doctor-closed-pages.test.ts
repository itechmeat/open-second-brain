/**
 * `o2b brain doctor` names the notes that are closed because their visibility
 * cannot be read, and those with an informal mark, before and after the brain
 * moves to the store: the notes stay files of the vault through the move, and
 * nothing else tells an owner which they are.
 */

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";

/** As the command prints them, and `docs/updating.md` names the first. */
const VISIBILITY_UNCLEAR_CODE = "visibility-unclear";
const PRIVACY_MARKER_UNSTAMPED_CODE = "privacy-marker-unstamped";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 3);

let root: string;
let vault: string;
let env: Record<string, string>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-doctor-closed-"));
  vault = join(root, "vault");
  const configPath = join(root, "config.yaml");
  mkdirSync(join(vault, "notes"), { recursive: true });
  writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\nagent_name: tester\n`);
  env = {
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    VAULT_DIR: vault,
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_DATA_HOME: join(root, "data"),
    LOCALAPPDATA: join(root, "state"),
    [STORE_ROOT_ENV]: join(root, "store"),
    O2B_DEVICE_ID: "dev-a",
  };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const o2b = async (...args: string[]): Promise<string> => {
  const done = await runCli(args, { env });
  if (done.returncode !== 0 && args[1] !== "doctor") {
    throw new Error(`o2b ${args.join(" ")}: ${done.stdout}${done.stderr}`);
  }
  return done.stdout;
};

test("the closed notes are named at each stage of the move to the store", async () => {
  await o2b("brain", "init");
  const note = (name: string, head: string): void =>
    writeFileSync(join(vault, "notes", name), `---\n${head}\n---\n\nText.\n`);
  note("quoted.md", '"visibility": private');
  note("marked.md", "access: private");
  note("plain.md", "title: Plain");
  const named = async (stage: string): Promise<void> => {
    const report = JSON.parse(await o2b("brain", "doctor", "--json")) as {
      warnings: ReadonlyArray<{ code: string; message: string }>;
    };
    const of = (code: string): string =>
      report.warnings
        .filter((each) => each.code === code)
        .map((each) => each.message)
        .join("\n");
    expect(of(VISIBILITY_UNCLEAR_CODE), stage).toContain("notes/quoted.md");
    expect(of(PRIVACY_MARKER_UNSTAMPED_CODE), stage).toContain("notes/marked.md");
    for (const code of [VISIBILITY_UNCLEAR_CODE, PRIVACY_MARKER_UNSTAMPED_CODE]) {
      expect(of(code), stage).not.toContain("plain.md");
    }
  };
  await named("in files");
  await o2b("store", "init");
  await o2b("brain", "migrate-store");
  await named("with the archived tree");
  await o2b("brain", "migrate-store", "--remove-legacy", "--force");
  expect(existsSync(join(vault, "Brain", "preferences"))).toBe(false);
  await named("in the store alone");
});
