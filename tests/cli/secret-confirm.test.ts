/**
 * `o2b brain secret confirm`: a stored secret starts a command on a machine
 * once it was set, imported or confirmed there, and the refusal names the
 * call. Another machine here is another state folder over the same vault.
 */
import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fakeCredential } from "../helpers/fake-credentials.ts";
import { runCli } from "../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const VALUE = fakeCredential("cli-confirm", "-value-", "3311");
const RECORD = "confirmed-secrets.json";

let root: string;
let vault: string;
let mark: string;

beforeEach(() => {
  root = mkTemp("o2b-cli-confirm-");
  vault = join(root, "vault");
  mark = join(root, "started");
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

/** The command line on the machine whose state folder is `machine`. */
const on = (machine: string, args: ReadonlyArray<string>, stdin = "") => {
  const state = join(root, machine);
  return runCli(["brain", "secret", ...args], {
    stdin,
    env: { XDG_STATE_HOME: state, LOCALAPPDATA: state },
  });
};

const command = (): string[] => [
  "bun",
  "-e",
  `require("node:fs").writeFileSync(${JSON.stringify(mark)}, "x")`,
];
const run = (machine: string) => on(machine, ["run", "api", "--vault", vault, "--", ...command()]);
const set = (machine: string, ...more: string[]) =>
  on(machine, ["set", "api", "--allow", "bun -e *", ...more, "--vault", vault], `${VALUE}\n`);

const recordsIn = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((rel) => rel.endsWith(RECORD))
    : [];

describe("o2b brain secret confirm", () => {
  test("a secret set on one machine runs on another after one call", async () => {
    expect((await set("one")).returncode).toBe(0);
    expect((await run("one")).returncode).toBe(0);
    expect(existsSync(mark)).toBe(true);

    writeFileSync(mark, "");
    const refused = await run("two");
    expect(refused.returncode).toBe(2);
    expect(refused.stderr).toContain("o2b brain secret confirm api");
    expect(refused.stdout).toBe("");
    expect(recordsIn(join(root, "two"))).toEqual([]);

    const listed = await on("two", ["list", "--vault", vault, "--json"]);
    expect(JSON.parse(listed.stdout).secrets[0]).toMatchObject({ name: "api", confirmed: false });
    const text = await on("two", ["list", "--vault", vault]);
    expect(text.stdout).toContain("confirmed here: no");

    const confirm = await on("two", ["confirm", "api", "--vault", vault]);
    expect(confirm.returncode).toBe(0);
    expect(confirm.stdout).toContain("API");
    expect(confirm.stdout).toContain("bun -e *");
    expect(confirm.stdout + confirm.stderr).not.toContain(VALUE);
    expect(recordsIn(join(root, "two"))).toHaveLength(1);
    expect(recordsIn(vault)).toEqual([]);

    expect((await run("two")).returncode).toBe(0);
    const after = await on("two", ["list", "--vault", vault]);
    expect(after.stdout).toContain("confirmed here: yes");
  });

  test("the open list is confirmed with a warning, and --json answers the entry", async () => {
    await on("one", ["set", "api", "--allow", "*", "--vault", vault], `${VALUE}\n`);
    const confirm = await on("two", ["confirm", "api", "--vault", vault, "--json"]);
    expect(confirm.returncode).toBe(0);
    expect(JSON.parse(confirm.stdout)).toMatchObject({
      name: "api",
      env_var: "API",
      allow: ["*"],
      confirmed: true,
    });
    expect(confirm.stderr).toContain("every command is allowed");
  });

  test("list and confirm show what is stored, with characters that move or hide text written out", async () => {
    await set("one");
    const file = join(vault, ".open-second-brain", "secrets", "secrets.json");
    const stored = JSON.parse(readFileSync(file, "utf8"));
    const [escape, override] = [String.fromCodePoint(0x1b), String.fromCodePoint(0x202e)];
    stored.secrets.api.allow = [`tool *${escape}[2K\r`, `x${override}y *`];
    writeFileSync(file, JSON.stringify(stored));
    for (const args of [["list"], ["confirm", "api"]]) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const { returncode, stdout } = await on("two", [...args, "--vault", vault]);
      expect(returncode).toBe(0);
      expect(stdout).toContain("tool *\\u{1b}[2K\\u{d}, x\\u{202e}y *");
      expect(stdout).not.toContain(escape);
      expect(stdout).not.toContain(override);
    }
  });

  test("a name is required, and an unknown one is refused", async () => {
    const none = await on("one", ["confirm", "--vault", vault]);
    expect(none.returncode).toBe(2);
    expect(none.stderr).toContain("confirm <name>");
    const unknown = await on("one", ["confirm", "ghost", "--vault", vault]);
    expect(unknown.returncode).toBe(1);
    expect(unknown.stderr).toContain('unknown secret "ghost"');
  });

  test("a steering variable is refused by set, and nothing is stored", async () => {
    const refused = await set("one", "--env-var", "NODE_OPTIONS");
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain("NODE_OPTIONS");
    const listed = await on("one", ["list", "--vault", vault, "--json"]);
    expect(JSON.parse(listed.stdout).secrets).toEqual([]);
  });
});
