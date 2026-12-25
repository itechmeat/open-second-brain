/**
 * The limits of a token on the command line: `mint` and `limit` take an
 * access and an end, `rotate` keeps them, `list` shows them, and none is set
 * while `mcp_tokens_required` is off.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  limitAgentToken,
  listAgentTokens,
  mintAgentToken,
  tokenStorePath,
} from "../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../src/core/runtime/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const NAME = "mcp_token_ada";
const END = "2099-06-01T12:00:00Z";
const HOUR = 3_600_000;

let root = "";
let vault = "";
let config = "";
let path = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-mcp-token-limits-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  config = join(root, "config.yaml");
  path = tokenStorePath(vault, restrictToOwner);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const requireTokens = (on: boolean): void =>
  writeFileSync(config, `mcp_tokens_required: "${String(on)}"\n`);
const token = (...args: string[]) =>
  runCli(["mcp", "token", ...args, "--vault", vault, "--config", config], {
    env: { OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED: "" },
  });
const record = (name = NAME) =>
  listAgentTokens(vault, config, restrictToOwner).find((t) => t.name === name)!;
const map = (): string => (existsSync(path) ? readFileSync(path, "utf8") : "");
/** A token minted beside the command line, whatever the setting says. */
const planted = (limits?: Parameters<typeof mintAgentToken>[5], name = NAME) =>
  mintAgentToken(vault, name, name.slice("mcp_token_".length), config, restrictToOwner, limits);

describe("o2b mcp token mint with limits", () => {
  test("stores the access and the end and names both", async () => {
    requireTokens(true);
    const r = await token("mint", "--agent", "ada", "--access", "read", "--expires", END);
    expect([r.returncode, r.stderr]).toEqual([0, ""]);
    expect([record().access, record().expires_at]).toEqual(["read", END]);
    expect(r.stdout).toContain(`limits: access read, ends ${END}`);
  });

  test("counts days and hours from now", async () => {
    requireTokens(true);
    for (const [value, hours, name] of [
      ["7d", 7 * 24, "ada"],
      ["12h", 12, "bob"],
    ] as const) {
      const before = Math.floor(Date.now() / 1000) * 1000;
      const r = await token("mint", "--agent", name, "--expires", value);
      expect([value, r.returncode, r.stderr]).toEqual([value, 0, ""]);
      const end = Date.parse(record(`mcp_token_${name}`).expires_at!);
      expect(end).toBeGreaterThanOrEqual(before + hours * HOUR);
      expect(end).toBeLessThanOrEqual(Date.now() + hours * HOUR);
    }
  });

  test("refuses by name what is no access and no end in the future, and mints nothing", async () => {
    requireTokens(true);
    for (const [flag, value, says] of [
      ["--access", "admin", '"admin"'],
      ["--access", "Read", '"Read"'],
      ["--access", "", "was given without a value"],
      ["--expires", "soon", '"soon"'],
      ["--expires", "2099-06-01", '"2099-06-01"'],
      ["--expires", "2099-06-01T12:00:00", '"2099-06-01T12:00:00"'],
      ["--expires", "2099-02-30T12:00:00Z", '"2099-02-30T12:00:00Z"'],
      ["--expires", "2020-01-01T00:00:00Z", "is not in the future"],
      ["--expires", "0d", "is not in the future"],
      ["--expires", "99999999999d", '"99999999999d"'],
      ["--expires", "-1d", '"-1d"'],
    ] as const) {
      const r = await token("mint", "--agent", "ada", `${flag}=${value}`);
      expect([flag, value, r.returncode]).toEqual([flag, value, 2]);
      expect(r.stderr).toContain(flag);
      expect(r.stderr).toContain(says);
      expect(r.stdout).toBe("");
    }
    expect(map()).toBe("");
  });

  test("without a limit writes the map every release reads, with the output of before", async () => {
    for (const on of [true, false]) {
      requireTokens(on);
      const r = await token("mint", "--agent", on ? "ada" : "bob");
      expect(r.returncode).toBe(0);
      expect(r.stdout).not.toContain("limits");
    }
    const none = await token("mint", "--agent", "cy", "--access", "write", "--expires", "never");
    expect(none.returncode).toBe(0);
    expect(JSON.parse(map()).version).toBe(1);
  });
});

describe("a limit while mcp_tokens_required is off", () => {
  test("is refused by a mint, which names the setting and leaves no map", async () => {
    requireTokens(false);
    const r = await token("mint", "--agent", "ada", "--access", "read");
    expect(r.returncode).toBe(2);
    expect(r.stderr).toContain("mcp_tokens_required");
    expect(r.stderr).toContain("only at its start");
    expect(map()).toBe("");
    // The one fact that differs: the setting.
    requireTokens(true);
    expect((await token("mint", "--agent", "ada", "--access", "read")).returncode).toBe(0);
  });

  test("is refused by limit, which changes nothing; taking every limit away is allowed", async () => {
    planted({ access: "read", expiresAt: END });
    const before = map();
    for (const change of [
      ["--access", "read"],
      ["--expires", "7d"],
      // The end would stay.
      ["--access", "write"],
      // The access would stay.
      ["--expires", "never"],
    ]) {
      const r = await token("limit", "--name", NAME, ...change);
      expect([change, r.returncode]).toEqual([change, 2]);
      expect(r.stderr).toContain("mcp_tokens_required");
      expect(map()).toBe(before);
    }
    const r = await token("limit", "--name", NAME, "--access", "write", "--expires", "never");
    expect([r.returncode, r.stderr]).toEqual([0, ""]);
    expect(JSON.parse(map()).version).toBe(1);
    expect([record().access, record().expires_at]).toEqual([undefined, undefined]);
  });

  test("the environment twin of the setting counts, as it does for the server", async () => {
    const r = await runCli(
      [
        "mcp",
        "token",
        "mint",
        "--agent",
        "ada",
        "--access",
        "read",
        "--vault",
        vault,
        "--config",
        config,
      ],
      { env: { OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED: "true" } },
    );
    expect([r.returncode, r.stderr]).toEqual([0, ""]);
  });
});

describe("o2b mcp token limit", () => {
  test("changes the named token alone, one member at a time", async () => {
    requireTokens(true);
    planted();
    planted(undefined, "mcp_token_bob");
    const bob = JSON.stringify(record("mcp_token_bob"));
    const first = await token("limit", "--name", NAME, "--access", "read");
    expect([first.returncode, first.stderr]).toEqual([0, ""]);
    expect(first.stdout).toContain("access read, no end");
    const second = await token("limit", "--name", NAME, "--expires", END);
    expect(second.returncode).toBe(0);
    expect([record().access, record().expires_at]).toEqual(["read", END]);
    const third = await token("limit", "--name", NAME, "--access", "write");
    expect(third.returncode).toBe(0);
    expect([record().access, record().expires_at]).toEqual([undefined, END]);
    expect(JSON.stringify(record("mcp_token_bob"))).toBe(bob);
  });

  test("needs a name and a limit; an unknown or revoked token is a runtime error", async () => {
    requireTokens(true);
    planted();
    const noName = await token("limit", "--access", "read");
    expect([noName.returncode, noName.stderr.includes("--name")]).toEqual([2, true]);
    const nothing = await token("limit", "--name", NAME);
    expect(nothing.returncode).toBe(2);
    expect(nothing.stderr).toContain("--access");
    expect(nothing.stderr).toContain("--expires");
    const unknown = await token("limit", "--name", "mcp_token_nobody", "--access", "read");
    expect([unknown.returncode, unknown.stderr.includes("unknown token")]).toEqual([1, true]);
    await token("revoke", "--name", NAME);
    const revoked = await token("limit", "--name", NAME, "--access", "read");
    expect([revoked.returncode, revoked.stderr.includes("revoked")]).toEqual([1, true]);
  });
});

describe("the limits in the other verbs", () => {
  test("rotate of an ended token says that neither material works and how to give it a new end", async () => {
    requireTokens(true);
    planted({ expiresAt: "2020-01-01T00:00:00Z" });
    const r = await token("rotate", "--name", NAME);
    expect(r.returncode).toBe(0);
    expect(r.stdout).not.toContain("keeps authenticating");
    expect(r.stdout).toContain("ended 2020-01-01T00:00:00Z");
    expect(r.stdout).toEndWith(
      `next: o2b mcp token limit --name ${NAME} --expires <value> --as-owner\n`,
    );
    // The command writes the map of the vault and configuration it is given.
    expect(r.stdout).toContain("with the --vault and --config of this command");
    expect(r.stdout).toContain("the previous material then works only within 10 minutes");
  });

  test("a new limit says that a server started before the setting was on needs a restart", async () => {
    requireTokens(true);
    planted();
    const limited = await token("limit", "--name", NAME, "--access", "read");
    expect(limited.stdout).toContain("from the next request");
    expect(limited.stdout).toContain("started before mcp_tokens_required was on");
    expect(limited.stdout).toContain("restart");
    const freed = await token("limit", "--name", NAME, "--access", "write");
    expect(freed.stdout).not.toContain("restart");
  });

  test("rotate keeps both and says so", async () => {
    requireTokens(true);
    planted({ access: "read", expiresAt: END });
    const r = await token("rotate", "--name", NAME);
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain(`limits: access read, ends ${END}`);
    expect([record().access, record().expires_at]).toEqual(["read", END]);
  });

  test("list shows both beside a limited token alone, and what a value nobody defined means", async () => {
    requireTokens(true);
    planted({ access: "read", expiresAt: END });
    planted(undefined, "mcp_token_bob");
    planted(undefined, "mcp_token_cy");
    const stored = JSON.parse(map());
    Object.assign(stored.tokens["mcp_token_cy"], { access: "admin", expires_at: "someday" });
    writeFileSync(path, JSON.stringify(stored));
    const lines = (await token("list")).stdout.split("\n");
    const under = (name: string) => lines[lines.findIndex((line) => line.includes(name)) + 1];
    expect(under(NAME)).toBe(`    limits: access read, ends ${END}`);
    expect(under("mcp_token_bob")).toContain("mcp_token_cy");
    expect(under("mcp_token_cy")).toBe(
      '    limits: access read (the stored "admin" is not known), ' +
        'ended (the stored end "someday" is no instant)',
    );
    expect(lines.join("\n")).not.toContain("mcp_tokens_required");
  });

  test("list says a token has ended, and that a limit binds nobody while the setting is off", async () => {
    planted();
    limitAgentToken(vault, NAME, { expiresAt: "2020-01-01T00:00:00Z" }, config, restrictToOwner);
    planted({ access: "read" }, "mcp_token_bob");
    planted(undefined, "mcp_token_cy");
    const { stdout } = await token("list");
    expect(stdout).toContain("limits: access write, ended 2020-01-01T00:00:00Z");
    const notes = stdout.split("\n").filter((line) => line.includes("mcp_tokens_required"));
    expect(notes).toHaveLength(2);
    requireTokens(true);
    expect((await token("list")).stdout).not.toContain("mcp_tokens_required");
  });

  test("list beside no limit is the output of before, whatever the setting", async () => {
    planted();
    const off = await token("list");
    requireTokens(true);
    expect((await token("list")).stdout).toBe(off.stdout);
    expect(off.stdout).not.toContain("limits");
  });

  test("list of a map that cannot be read says so in one line", async () => {
    planted();
    writeFileSync(path, "{ not a map");
    const r = await token("list");
    expect([r.returncode, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toMatch(/^error: [^\n]*mcp-tokens\.json[^\n]*\n$/);
  });
});
