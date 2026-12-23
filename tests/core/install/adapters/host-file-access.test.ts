/**
 * A host's configuration file belongs to the host and can hold keys of
 * other servers. Installing into a host, installing again over a change
 * and uninstalling keep the file's mode, write through a symbolic link
 * without replacing it, and create a file that did not exist private. No
 * temporary file beside it is open to others on the way.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Writable } from "node:stream";

import { registerAllAdapters } from "../../../../src/core/install/adapters/all.ts";
import { resetCodexRunner, setCodexRunner } from "../../../../src/core/install/adapters/codex.ts";
import {
  resetCopilotRunner,
  setCopilotRunner,
} from "../../../../src/core/install/adapters/copilot-cli.ts";
import { GROK_HOOKS_FILENAME } from "../../../../src/core/install/grok-asset.ts";
import { buildPayload } from "../../../../src/core/install/payload.ts";
import type { ApplyOpts, InstallEnv } from "../../../../src/core/install/types.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../../helpers/platform.ts";
import { loadInstallBlockSafe } from "../../../helpers/install-settings.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const KEY = "invented-key-of-another-server";
const JSON_SERVERS = `${JSON.stringify({ mcpServers: { other: { command: "x", env: { K: KEY } } } })}\n`;

/** Each host whose configuration an adapter edits in place, with what it holds already. */
const HOSTS: ReadonlyArray<readonly [target: string, path: string, body: string]> = [
  ["cursor", ".cursor/mcp.json", JSON_SERVERS],
  ["gemini-cli", ".gemini/settings.json", JSON_SERVERS],
  ["kiro", ".kiro/settings.json", JSON_SERVERS],
  ["opencode", ".config/opencode/opencode.json", `{"provider":{"apiKey":"${KEY}"}}\n`],
  // Comments send the same adapter through its other writer.
  ["opencode", ".config/opencode/opencode.jsonc", `{ // kept\n"provider":{"apiKey":"${KEY}"}}\n`],
  ["grok", ".grok/config.toml", `[other]\napi_key = "${KEY}"\n`],
  ["codex", ".codex/config.toml", `[other]\napi_key = "${KEY}"\n`],
  ["copilot-cli", ".config/github-copilot/mcp.json", JSON_SERVERS],
  ["aider", ".aider.conf.yml", `openai-api-key: ${KEY}\n`],
];

let root: string;
let env: InstallEnv;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "o2b-host-file-")));
  for (const dir of ["vault", "home", "elsewhere"]) mkdirSync(join(root, dir));
  env = {
    vault: join(root, "vault"),
    home: join(root, "home"),
    cwd: join(root, "home"),
    env: { VAULT_AGENT_NAME: "a", VAULT_TIMEZONE: "UTC" },
    now: new Date("2026-05-20T12:00:00.000Z"),
    loadInstallBlockSafe,
  };
  // Hosts with a command line tool of their own: absent, so the adapter
  // edits the file and no program of this machine is started.
  const absent = {
    available: () => false,
    run: () => ({ exitCode: 127, stdout: "", stderr: "absent" }),
    list: () => ({ exitCode: 127, stdout: "", stderr: "absent" }),
  };
  setCodexRunner(absent as never);
  setCopilotRunner(absent as never);
});

afterEach(() => {
  resetCodexRunner();
  resetCopilotRunner();
  rmSync(root, { recursive: true, force: true });
});

function opts(): ApplyOpts {
  const sink = new Writable({ write: (_chunk, _encoding, done) => done() });
  return { dryRun: false, force: true, stdout: sink, stderr: sink };
}

function adapterOf(target: string) {
  const adapter = registerAllAdapters()
    .list()
    .find((a) => a.target === target);
  if (adapter === undefined) throw new Error(`no adapter ${target}`);
  return adapter;
}

function install(target: string): void {
  const adapter = adapterOf(target);
  const payload = buildPayload({ vault: env.vault, agent_name: "a", timezone: "UTC" });
  adapter.apply(adapter.plan(payload, env), payload, env, opts());
}

const uninstall = (target: string) => adapterOf(target).uninstall(env, opts());
const modeOf = (path: string) => statSync(path).mode & 0o777;

/** The widest mode any temporary file beside `file` had when it was renamed or opened during `run`. */
function widestTemporaryMode(file: string, run: () => void): number {
  let widest = 0;
  let seen = 0;
  const mine = (path: unknown): path is string =>
    typeof path === "string" &&
    dirname(path) === dirname(file) &&
    basename(path).startsWith(`.${basename(file)}.`);
  const open = fs.openSync;
  const opened = spyOn(fs, "openSync").mockImplementation(((path, flags, mode) => {
    const fd = open(path, flags, mode);
    if (mine(path)) {
      seen += 1;
      widest |= fs.fstatSync(fd).mode & 0o777;
    }
    return fd;
  }) as typeof fs.openSync);
  const rename = fs.renameSync;
  const renamed = spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (mine(from)) widest |= statSync(from).mode & 0o777;
    rename(from, to);
  });
  try {
    run();
  } finally {
    opened.mockRestore();
    renamed.mockRestore();
  }
  expect(seen).toBeGreaterThan(0);
  return widest;
}

describe.skipIf(IS_WINDOWS)("the configuration file of a host", () => {
  for (const [target, rel, body] of HOSTS) {
    describe(`${target} ${basename(rel)}`, () => {
      test("keeps a private mode through install and uninstall, temporary files included", () => {
        const file = join(env.home, rel);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
        chmodSync(file, 0o600);

        expect(widestTemporaryMode(file, () => install(target))).toBe(0o600);
        expect(readFileSync(file, "utf8")).not.toBe(body);
        expect(readFileSync(file, "utf8")).toContain(KEY);
        expect(modeOf(file)).toBe(0o600);

        expect(widestTemporaryMode(file, () => uninstall(target))).toBe(0o600);
        expect(readFileSync(file, "utf8")).toContain(KEY);
        expect(modeOf(file)).toBe(0o600);
      });

      test("stays a symbolic link, and the file it names is the one written", () => {
        const file = join(env.home, rel);
        const real = join(root, "elsewhere", "kept");
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(real, body);
        chmodSync(real, 0o600);
        symlinkSync(real, file);

        install(target);
        expect(lstatSync(file).isSymbolicLink()).toBe(true);
        expect(readFileSync(real, "utf8")).not.toBe(body);
        expect(modeOf(real)).toBe(0o600);

        uninstall(target);
        expect(lstatSync(file).isSymbolicLink()).toBe(true);
        expect(readFileSync(real, "utf8")).toContain(KEY);
        expect(modeOf(real)).toBe(0o600);
      });

      // The adapter names the file it creates; the commented form is never created.
      test.skipIf(rel.endsWith(".jsonc"))("is created private when it did not exist", () => {
        install(target);
        expect(modeOf(join(env.home, rel))).toBe(0o600);
      });

      test.skipIf(CHMOD_CANNOT_DENY)("is refused, not emptied, when it cannot be read", () => {
        const file = join(env.home, rel);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
        chmodSync(file, 0o000);
        expect(() => install(target)).toThrow();
        chmodSync(file, 0o600);
        expect(readFileSync(file, "utf8")).toBe(body);
      });

      test.skipIf(CHMOD_CANNOT_DENY)("stays installed when it cannot be read", () => {
        const file = join(env.home, rel);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
        install(target);
        const installed = readFileSync(file, "utf8");
        chmodSync(file, 0o000);
        expect(() => uninstall(target)).toThrow();
        chmodSync(file, 0o600);
        expect(readFileSync(file, "utf8")).toBe(installed);
        // The manifest still knows the install, so the next uninstall works.
        uninstall(target);
        expect(readFileSync(file, "utf8")).not.toBe(installed);
      });

      test.skipIf(IS_WINDOWS)("stays installed while the folder its link names is away", () => {
        const file = join(env.home, rel);
        const folder = join(root, "elsewhere");
        const real = join(folder, basename(rel));
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(real, body);
        symlinkSync(real, file);
        install(target);
        const installed = readFileSync(real, "utf8");
        renameSync(folder, join(root, "away"));
        expect(() => uninstall(target)).toThrow();
        renameSync(join(root, "away"), folder);
        expect(readFileSync(real, "utf8")).toBe(installed);
        uninstall(target);
        expect(readFileSync(real, "utf8")).not.toBe(installed);
      });
    });
  }

  test("the hooks file of grok is the product's own: a link there is replaced, not followed", () => {
    const hooks = join(env.home, ".grok", "hooks", GROK_HOOKS_FILENAME);
    const real = join(root, "elsewhere", "hooks.json");
    mkdirSync(dirname(hooks), { recursive: true });
    writeFileSync(real, "{}");
    symlinkSync(real, hooks);
    install("grok");
    expect(lstatSync(hooks).isSymbolicLink()).toBe(false);
    expect(readFileSync(real, "utf8")).toBe("{}");
  });

  test.skipIf(IS_WINDOWS)(
    "an opencode.json link to a removed file does not hide the .jsonc",
    () => {
      const dir = join(env.home, ".config/opencode");
      const file = join(dir, "opencode.jsonc");
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, "{ // kept\n}\n");
      install("opencode");
      symlinkSync(join(root, "elsewhere", "removed.json"), join(dir, "opencode.json"));
      uninstall("opencode");
      expect(readFileSync(file, "utf8")).not.toContain("open-second-brain");
    },
  );

  test.skipIf(IS_WINDOWS)(
    "an opencode.jsonc link to a file not written yet is written through",
    () => {
      const dir = join(env.home, ".config/opencode");
      const real = join(root, "elsewhere", "opencode.jsonc");
      mkdirSync(dir, { recursive: true });
      symlinkSync(real, join(dir, "opencode.jsonc"));
      install("opencode");
      expect(readFileSync(real, "utf8")).toContain("open-second-brain");
      expect(lstatSync(join(dir, "opencode.jsonc")).isSymbolicLink()).toBe(true);
      expect(fs.existsSync(join(dir, "opencode.json"))).toBe(false);
    },
  );

  test("the configuration opencode no longer reads keeps its mode when our keys leave it", () => {
    const file = join(env.home, ".config/opencode/mcp.json");
    mkdirSync(dirname(file), { recursive: true });
    const ours = { command: "o2b", args: ["mcp"] };
    writeFileSync(
      file,
      JSON.stringify({ mcpServers: { "open-second-brain": ours, other: { env: { K: KEY } } } }),
    );
    chmodSync(file, 0o600);
    install("opencode");
    expect(readFileSync(file, "utf8")).not.toContain("open-second-brain");
    expect(readFileSync(file, "utf8")).toContain(KEY);
    expect(modeOf(file)).toBe(0o600);
  });
});
