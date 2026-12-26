/**
 * `o2b brain secret confirm`: a stored secret starts a command on a machine
 * once it was set or confirmed there, and the refusal names the call.
 * Another machine here is another state folder over the same vault.
 */
import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, parse } from "node:path";

import { OWNER_STATEMENT_FLAG } from "../../src/core/store/constants.ts";
import { platformWord } from "../../src/core/shell-quote.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { runCli } from "../helpers/run-cli.ts";
import { codePointsMatching } from "../helpers/unicode-samples.ts";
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
    // A letter that shows nothing, which is no control or format character.
    const blank = codePointsMatching(/(?=\p{L})\p{Default_Ignorable_Code_Point}/u, 1)[0]!;
    stored.secrets.api.allow = [`tool *${escape}[2K\r`, `x${override}y *`, `z${blank} *`];
    writeFileSync(file, JSON.stringify(stored));
    for (const args of [["list"], ["confirm", "api"]]) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const { returncode, stdout } = await on("two", [...args, "--vault", vault]);
      expect(returncode).toBe(0);
      const written = `\\u{${blank.codePointAt(0)!.toString(16)}}`;
      expect(stdout).toContain(`tool *\\u{1b}[2K\\u{d}, x\\u{202e}y *, z${written} *`);
      expect(stdout).not.toContain(blank);
      expect(stdout).not.toContain(escape);
      expect(stdout).not.toContain(override);
    }
  });

  test("an open list with blanks around it is warned of too", async () => {
    await set("one");
    const file = join(vault, ".open-second-brain", "secrets", "secrets.json");
    const stored = JSON.parse(readFileSync(file, "utf8"));
    stored.secrets.api.allow = [" * "];
    writeFileSync(file, JSON.stringify(stored));
    const confirm = await on("two", ["confirm", "api", "--vault", vault]);
    expect(confirm.returncode).toBe(0);
    expect(confirm.stderr).toContain("every command is allowed");
  });

  test("an entry without a variable or a list is listed beside the others", async () => {
    await set("one");
    const file = join(vault, ".open-second-brain", "secrets", "secrets.json");
    const stored = JSON.parse(readFileSync(file, "utf8"));
    const { api } = stored.secrets;
    const bent = {
      a: { env_var: undefined },
      b: { allow: undefined },
      c: { allow: "*" },
      d: { allow: { toString: "x" } },
      e: { allow: [{ toString: null }] },
    };
    for (const [name, change] of Object.entries(bent)) stored.secrets[name] = { ...api, ...change };
    stored.secrets.f = null;
    writeFileSync(file, JSON.stringify(stored));
    const listed = await on("one", ["list", "--vault", vault]);
    expect(listed.returncode).toBe(0);
    const lines = listed.stdout.trimEnd().split("\n").slice(1);
    expect(lines.map((line) => line.trim()[0])).toEqual(["a", "a", ..."bcdef"]);
    expect(lines.map((line) => line.endsWith("confirmed here: yes"))).toEqual(
      lines.map((line) => line.includes("  api  ")),
    );
  });

  test("a wrapped store: the refusal comes before the passphrase is asked for", async () => {
    await set("one");
    await on("one", ["unlock", "--vault", vault], "a passphrase\n");
    const wrong = ["run", "api", "--passphrase-from-env", "NO_SUCH_PASS", "--vault", vault];
    for (const args of [["run", "api", "--vault", vault], wrong]) {
      // oxlint-disable-next-line no-await-in-loop -- one store
      const refused = await on("two", [...args, "--", ...command()], "not the passphrase\n");
      expect(refused.returncode).toBe(2);
      expect(refused.stderr).toContain("o2b brain secret confirm api");
      expect(refused.stderr).not.toContain("passphrase");
    }
    expect((await on("two", ["confirm", "api", "--vault", vault])).returncode).toBe(0);
    const ran = await on(
      "two",
      ["run", "api", "--vault", vault, "--", ...command()],
      "a passphrase\n",
    );
    expect([ran.returncode, existsSync(mark)]).toEqual([0, true]);
  });

  test("a refusal answers --json as one", async () => {
    await set("one");
    const refused = await on("two", ["run", "api", "--vault", vault, "--json", "--", ...command()]);
    expect([refused.returncode, refused.stderr]).toEqual([2, ""]);
    expect(JSON.parse(refused.stdout)).toEqual({
      ok: false,
      message: expect.stringContaining("o2b brain secret confirm api"),
    });
  });

  test("a state folder inside the vault: set says that no command can be started", async () => {
    const stored = await set(join("vault", "state"));
    expect(stored.returncode).toBe(0);
    expect(stored.stdout).toContain("secret stored: api");
    expect(stored.stderr).toContain("no command can be started with api");
    expect(stored.stderr).toContain("inside the vault");
    expect((await run(join("vault", "state"))).returncode).toBe(2);
    expect((await set("one")).stderr).not.toContain("no command can be started");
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

/**
 * A machine whose configuration names a vault that is no scratch one, so
 * nothing but the owner's statement shows the owner. The vault a call works
 * on is another one, given with `--vault`, and lies in the test's folder.
 */
describe("where nothing shows the owner", () => {
  const PASSPHRASE = fakeCredential("cli-confirm", "-pass-", "91");
  const FAR_VAULT = join(parse(import.meta.dir).root, "no-such-open-second-brain-vault");

  const at = (args: ReadonlyArray<string>, more: Record<string, string> = {}) => {
    const state = join(root, "far");
    const config = join(root, "far.yaml");
    writeFileSync(config, `vault: ${FAR_VAULT}\nagent_name: tester\n`);
    const env = {
      XDG_STATE_HOME: state,
      LOCALAPPDATA: state,
      OPEN_SECOND_BRAIN_CONFIG: config,
      OPEN_SECOND_BRAIN_STORE_ROOT: join(root, "far-store"),
      SECRET_PASS: PASSPHRASE,
      // The mark of an agent's call, so that the terminal of whoever runs the tests counts for nothing.
      CODEX_CI: "1",
      OPEN_SECOND_BRAIN_SESSION_ROLE: "",
      ...more,
    };
    return runCli(["brain", "secret", ...args], { env });
  };
  const bundleFile = (): string => join(root, "bundle.json");
  const WITH_PASS = ["--passphrase-from-env", "SECRET_PASS"];
  const importAt = (args: ReadonlyArray<string>, more: Record<string, string> = {}) =>
    at(["import", bundleFile(), "--replace", ...WITH_PASS, "--vault", vault, ...args], more);
  const runAt = () => at(["run", "api", "--vault", vault, "--", ...command()]);

  test("an export and an import start nothing without the owner's statement", async () => {
    await set("one");
    expect((await runAt()).returncode).toBe(2);
    const out = await at(["export", "--out", bundleFile(), ...WITH_PASS, "--vault", vault]);
    expect(out.returncode).toBe(0);

    const imported = await importAt([]);
    expect(imported.returncode).toBe(0);
    expect(imported.stdout).toContain("1 entries (1 replaced)");
    expect(imported.stdout).toContain(
      "not confirmed on this machine: api  env: API  allow: bun -e *",
    );
    expect(imported.stderr).toContain("starts no command here");
    expect(imported.stderr).toContain(
      `o2b brain secret confirm <name> --vault ${platformWord(vault)}`,
    );
    expect(imported.stdout + imported.stderr).not.toContain(OWNER_STATEMENT_FLAG);
    expect((await runAt()).returncode).toBe(2);
    expect(existsSync(mark)).toBe(false);

    // A child session states nothing for the owner.
    const child = await importAt([OWNER_STATEMENT_FLAG], {
      OPEN_SECOND_BRAIN_SESSION_ROLE: "child",
    });
    expect(child.stdout).toContain("not confirmed on this machine: api");

    const owners = await importAt([OWNER_STATEMENT_FLAG]);
    expect(owners.returncode).toBe(0);
    expect(owners.stdout).toContain("  confirmed on this machine: api  env: API  allow: bun -e *");
    expect(owners.stdout + owners.stderr).not.toContain("not confirmed");
    expect((await runAt()).returncode).toBe(0);
    expect(existsSync(mark)).toBe(true);
  });

  test("--json says which entries are confirmed", async () => {
    await set("one");
    await at(["export", "--out", bundleFile(), ...WITH_PASS, "--vault", vault]);
    expect(JSON.parse((await importAt(["--json"])).stdout)).toEqual({
      ok: true,
      imported: ["api"],
      replaced: ["api"],
      confirmed: [],
      unconfirmed: [{ name: "api", env_var: "API", allow: ["bun -e *"] }],
      refused: [],
    });
    expect(JSON.parse((await importAt(["--json", OWNER_STATEMENT_FLAG])).stdout)).toMatchObject({
      confirmed: [{ name: "api", env_var: "API", allow: ["bun -e *"] }],
      unconfirmed: [],
    });
  });

  test("the statement is no flag of the operations that are nobody's own", async () => {
    const refused = await at(["list", "--vault", vault, OWNER_STATEMENT_FLAG]);
    expect(refused.returncode).toBe(2);
    expect(refused.stderr).toContain(`unknown flag ${OWNER_STATEMENT_FLAG}`);
  });

  test("a bundle of an earlier version stores the credentials, names the refused one and exits 1", async () => {
    const names: ReadonlyArray<readonly [string, string]> = [
      ["openai", "OPENAI_API_KEY"],
      ["mail", "MAIL_PASSWORD"],
      ["git", "GIT_TOKEN"],
      ["preload", "PRELOAD"],
    ];
    for (const [name, envVar] of names) {
      // oxlint-disable-next-line no-await-in-loop -- one store
      await on("one", ["set", name, "--env-var", envVar, "--vault", vault], `${VALUE}\n`);
    }
    const file = join(vault, ".open-second-brain", "secrets", "secrets.json");
    const stored = JSON.parse(readFileSync(file, "utf8"));
    stored.secrets.preload.env_var = "LD_PRELOAD";
    writeFileSync(file, JSON.stringify(stored));
    await at(["export", "--out", bundleFile(), ...WITH_PASS, "--vault", vault]);
    const kept = readFileSync(bundleFile(), "utf8");

    vault = join(root, "new-vault");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const imported = await importAt([OWNER_STATEMENT_FLAG]);
    expect(imported.returncode).toBe(1);
    expect(imported.stdout).toContain("3 entries");
    expect(imported.stderr).toContain("LD_PRELOAD");
    expect(imported.stderr).toContain(
      `o2b brain secret set preload --env-var <OTHER> --vault ${platformWord(vault)}`,
    );
    expect(imported.stderr).toContain("given again");
    expect(readFileSync(bundleFile(), "utf8")).toBe(kept);
    const listed = JSON.parse((await at(["list", "--vault", vault, "--json"])).stdout);
    expect(listed.secrets.map((secret: { name: string }) => secret.name)).toEqual([
      "git",
      "mail",
      "openai",
    ]);
    const again = JSON.parse((await importAt(["--json"])).stdout);
    expect(again).toMatchObject({ ok: false, refused: ["preload"] });
  });

  test("the named calls carry the vault only where it is not the configured one", async () => {
    await set("one");
    const flag = ` --vault ${platformWord(vault)}`;
    const other = await runAt();
    expect(other.stderr).toContain(`\`o2b brain secret list${flag}\``);
    expect(other.stderr).toContain(`\`o2b brain secret confirm api${flag}\``);

    const config = join(root, "near.yaml");
    writeFileSync(config, `vault: ${JSON.stringify(vault)}\nagent_name: tester\n`);
    const near = { OPEN_SECOND_BRAIN_CONFIG: config };
    const own = await at(["run", "api", "--", ...command()], near);
    expect(own.returncode).toBe(2);
    expect(own.stderr).toContain("`o2b brain secret list`");
    expect(own.stderr).toContain("`o2b brain secret confirm api`");
    // A variable names the vault for this session only.
    const session = await at(["run", "api", "--", ...command()], { VAULT_DIR: vault });
    expect(session.stderr).toContain(`\`o2b brain secret confirm api${flag}\``);
  });
});
