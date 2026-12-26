/**
 * The Codex CLI adapter, on both of the paths it can take.
 *
 * Codex is the second subprocess-primary target after `copilot-cli`, and
 * it differs from that precedent in one way this file is built around:
 * `codex mcp add` PERSISTS into the same `~/.codex/config.toml` the
 * fallback writes. So the file is evidence in both modes - but only in
 * the fallback mode did this build write the bytes, and the fake host
 * below deliberately serialises its tables in a different (still valid)
 * layout to prove `verify` does not demand our formatting from a
 * registration the host itself made.
 *
 * Three properties every case here exists to hold:
 *
 *   - **The subprocess is told which home to install into.** The runner
 *     seam takes the resolved Codex home as its first argument, because
 *     an adapter that installs into `InstallEnv.home` while its
 *     subprocess writes the ambient `~/.codex` would mutate the
 *     operator's real machine from a test.
 *   - **Unrelated TOML survives.** A `~/.codex/config.toml` carries
 *     `[plugins."..."]` and `[marketplaces....]` tables this build has no
 *     business touching; the fallback path is asserted byte-for-byte
 *     against them.
 *   - **A probe that could not run is named, never assumed.** Both skip
 *     branches (binary absent, binary refuses) are driven.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import {
  codexAdapter,
  resetCodexRunner,
  setCodexRunner,
  type CodexRunner,
} from "../../../../src/core/install/adapters/codex.ts";
import {
  resetHostProbeRunner,
  setHostProbeRunner,
} from "../../../../src/core/install/host-probe.ts";
import { O2B_KEY_FULL, O2B_KEY_WRITER } from "../../../../src/core/install/json-merge.ts";
import { readManifest, recordEntry } from "../../../../src/core/install/manifest.ts";
import { buildPayload, launcherCommand } from "../../../../src/core/install/payload.ts";
import type { InstallEnv, McpPayload } from "../../../../src/core/install/types.ts";
import { loadInstallBlockSafe } from "../../../helpers/install-settings.ts";
import * as hosts from "../fixtures/host-files.ts";
import { describeSeat } from "../fixtures/seat-law.ts";
import { codexCommandLine } from "../fixtures/seat-programs.ts";

let vault: string;
let home: string;
let stderrBuf: string[];

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-codex-v-"));
  home = mkdtempSync(join(tmpdir(), "o2b-codex-h-"));
  stderrBuf = [];
  setCodexRunner(absentCodex());
});

afterEach(() => {
  resetCodexRunner();
  resetHostProbeRunner();
  for (const dir of [vault, home]) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // temp cleanup is best-effort
    }
  }
});

function env(overrides: Record<string, string> = {}): InstallEnv {
  return {
    vault,
    home,
    cwd: home,
    env: { VAULT_AGENT_NAME: "claude-vps", VAULT_TIMEZONE: "UTC", ...overrides },
    now: new Date("2026-08-16T12:00:00.000Z"),
    loadInstallBlockSafe,
  };
}

function applyOpts() {
  const stdout = new Writable({
    write(_chunk, _enc, cb) {
      cb();
    },
  });
  const stderr = new Writable({
    write(chunk, _enc, cb) {
      stderrBuf.push(chunk.toString());
      cb();
    },
  });
  return {
    dryRun: false,
    force: false,
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stderr as unknown as NodeJS.WriteStream,
  };
}

function payload(): McpPayload {
  return buildPayload({ vault, agent_name: "claude-vps", timezone: "UTC" });
}

function configPath(base: string = join(home, ".codex")): string {
  return join(base, "config.toml");
}

function install(installEnv: InstallEnv = env()): void {
  const p = payload();
  codexAdapter.apply(codexAdapter.plan(p, installEnv), p, installEnv, applyOpts());
}

/** `tables` with their arguments in the layout the Codex CLI gives them. */
function inCodexLayout(tables: string): string {
  return tables.replace(/^args = \[(.*)\]$/gm, (_, list: string) => {
    const args = JSON.parse(`[${list}]`) as string[];
    return `args = [\n${args.map((arg) => `    '${arg}',\n`).join("")}]`;
  });
}

/** Unrelated tables a real `~/.codex/config.toml` carries. */
const FOREIGN_TOML = [
  'model = "gpt-5-codex"',
  "",
  '[plugins."open-second-brain@open-second-brain"]',
  "enabled = true",
  "",
  "[marketplaces.builtin]",
  'url = "https://example.invalid/marketplace"',
  "",
  "[mcp_servers.some-other-tool]",
  'command = "other"',
  'args = ["serve"]',
  "",
].join("\n");

// ---------- Fakes ----------

interface FakeHost {
  readonly runner: CodexRunner;
  readonly calls: ReadonlyArray<ReadonlyArray<string>>;
  readonly homes: ReadonlyArray<string>;
  registered(): ReadonlyArray<string>;
}

/**
 * A `codex` binary that behaves like the real one: `mcp add` appends a
 * `[mcp_servers.<name>]` table to `$CODEX_HOME/config.toml` in ITS OWN
 * layout (multi-line `args`), `mcp remove` deletes it.
 */
function fakeCodex(opts: { available?: boolean; addExitCode?: number } = {}): FakeHost {
  const calls: string[][] = [];
  const homes: string[] = [];
  const names = new Set<string>();
  const write = (codexHome: string) => {
    const tables = [...names].map((name) =>
      [`[mcp_servers.${name}]`, `command = "o2b"`, "args = [", `  "mcp",`, "]", ""].join("\n"),
    );
    mkdirSync(codexHome, { recursive: true });
    const existing = existsSync(configPath(codexHome))
      ? readFileSync(configPath(codexHome), "utf8")
      : "";
    // Drop whole `[mcp_servers.<o2b>]` sections, header through body, so
    // a re-add does not stack a second copy of the table.
    const kept: string[] = [];
    let skipping = false;
    for (const line of existing.split("\n")) {
      if (line.startsWith("[")) skipping = line.startsWith("[mcp_servers.open-second-brain");
      if (skipping || line.trim().length === 0) continue;
      kept.push(line);
    }
    const keep = kept.join("\n");
    writeFileSync(
      configPath(codexHome),
      (keep.length > 0 ? keep + "\n\n" : "") + tables.join("\n"),
    );
  };
  return {
    calls,
    homes,
    registered: () => [...names],
    runner: {
      available: () => opts.available ?? true,
      run(codexHome, args) {
        calls.push([...args]);
        homes.push(codexHome);
        const [verb, action, name] = args;
        if (verb !== "mcp" || typeof name !== "string") {
          return { exitCode: 1, stdout: "", stderr: `unknown command: ${args.join(" ")}` };
        }
        if (action === "add") {
          if (opts.addExitCode !== undefined && opts.addExitCode !== 0) {
            return { exitCode: opts.addExitCode, stdout: "", stderr: "codex refused the add" };
          }
          names.add(name);
          write(codexHome);
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (action === "remove") {
          const had = names.delete(name);
          write(codexHome);
          return had
            ? { exitCode: 0, stdout: "", stderr: "" }
            : { exitCode: 1, stdout: "", stderr: `no such server: ${name}` };
        }
        return { exitCode: 1, stdout: "", stderr: `unknown action: ${String(action)}` };
      },
    },
  };
}

/** A runner whose binary does not exist; running it is a test failure. */
function absentCodex(): CodexRunner {
  return {
    available: () => false,
    run: () => {
      throw new Error("the adapter must not spawn codex when it reported the binary absent");
    },
  };
}

/** The host answering the declared probe with `registered`, one per line. */
function stageProbe(registered: ReadonlyArray<string>): void {
  setHostProbeRunner({
    available: () => true,
    run: () => ({ exitCode: 0, stdout: `Name\n${registered.join("\n")}\n`, stderr: "" }),
  });
}

// ---------- The subprocess path ----------

describe("codex adapter — the CLI is present", () => {
  test("apply registers both servers through `codex mcp add`, command after the separator", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    const adds = host.calls.filter((c) => c[1] === "add");
    expect(adds.map((c) => c[2]).toSorted()).toEqual([O2B_KEY_FULL, O2B_KEY_WRITER].toSorted());
    const full = adds.find((c) => c[2] === O2B_KEY_FULL)!;
    const launcher = launcherCommand();
    expect(full.slice(full.indexOf("--") + 1)).toEqual([
      launcher.command,
      ...launcher.prefix,
      "mcp",
      "--vault",
      vault,
      "--host-target",
      "codex",
    ]);
    expect(readManifest(vault).installs["codex"]!.operation).toBe("subprocess");
  });

  test("the subprocess is told the Codex home this env installs into", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    expect([...new Set(host.homes)]).toEqual([join(home, ".codex")]);
  });

  test("CODEX_HOME relocates both the config file and the subprocess home", () => {
    const elsewhere = join(home, "codex-elsewhere");
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install(env({ CODEX_HOME: elsewhere }));
    expect([...new Set(host.homes)]).toEqual([elsewhere]);
    expect(codexAdapter.detect(env({ CODEX_HOME: elsewhere })).configPath).toBe(
      configPath(elsewhere),
    );
  });

  test("the registration carries codex's own host-qualified agent name", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    const add = host.calls.find((c) => c[1] === "add" && c[2] === O2B_KEY_FULL)!;
    expect(add).toContain("VAULT_AGENT_NAME=codex-claude-vps");
    const hostQualified = fakeCodex();
    setCodexRunner(hostQualified.runner);
    const p = buildPayload({ vault, agent_name: "claude-vps-agent", timezone: "UTC" });
    const e = env({ VAULT_AGENT_NAME: "claude-vps-agent" });
    codexAdapter.apply(codexAdapter.plan(p, e), p, e, applyOpts());
    expect(hostQualified.calls.find((c) => c[1] === "add")!).toContain(
      "VAULT_AGENT_NAME=codex-vps-agent",
    );
  });

  test("apply is idempotent: a second run leaves the same two servers registered", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    const first = readFileSync(configPath(), "utf8");
    install();
    expect(readFileSync(configPath(), "utf8")).toBe(first);
    expect(host.registered().toSorted()).toEqual([O2B_KEY_FULL, O2B_KEY_WRITER].toSorted());
  });

  describe("the file it changes", () => {
    const copies = () =>
      readdirSync(join(home, ".codex"))
        .filter((name) => name.startsWith("config.toml.bak."))
        .map((name) => join(home, ".codex", name));
    const apply = () => {
      const p = payload();
      return codexAdapter.apply(codexAdapter.plan(p, env()), p, env(), applyOpts());
    };

    test("is kept as it was before the first command, for the install and for the uninstall", () => {
      mkdirSync(join(home, ".codex"));
      writeFileSync(configPath(), FOREIGN_TOML);
      const host = fakeCodex();
      const before: string[] = [];
      setCodexRunner({
        ...host.runner,
        run: (codexHome, args) => {
          before.push(readFileSync(copies().at(-1)!, "utf8"));
          return host.runner.run(codexHome, args);
        },
      });
      const { copies: kept } = apply();
      expect(kept).toEqual(copies());
      expect(new Set(before)).toEqual(new Set([FOREIGN_TOML]));
      const installed = readFileSync(configPath(), "utf8");
      const removed = codexAdapter.uninstall(env(), applyOpts()).copies!;
      expect(readFileSync(removed[0]!, "utf8")).toBe(installed);
    });

    test("has no copy when the commands leave it equal", () => {
      mkdirSync(join(home, ".codex"));
      writeFileSync(configPath(), FOREIGN_TOML);
      const silent = () => ({ exitCode: 0, stdout: "", stderr: "" });
      setCodexRunner({ available: () => true, run: silent });
      expect(apply().copies).toBeUndefined();
      expect(copies()).toEqual([]);
    });

    test("is not touched by a command while the servers in it are current", () => {
      install();
      const host = fakeCodex();
      setCodexRunner(host.runner);
      const before = readFileSync(configPath(), "utf8");
      expect(apply().steps_executed).toBe(0);
      expect(host.calls).toEqual([]);
      expect(readFileSync(configPath(), "utf8")).toBe(before);
    });
  });

  test("a dry run registers nothing and records no manifest entry", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    const p = payload();
    codexAdapter.apply(codexAdapter.plan(p, env()), p, env(), { ...applyOpts(), dryRun: true });
    expect(host.calls).toEqual([]);
    expect(readManifest(vault).installs["codex"]).toBeUndefined();
  });

  test("a failing `codex mcp add` falls back to the TOML merge and names the failure", () => {
    const host = fakeCodex({ addExitCode: 7 });
    setCodexRunner(host.runner);
    install();
    expect(stderrBuf.join("")).toContain("codex mcp add failed");
    expect(readFileSync(configPath(), "utf8")).toContain(`[mcp_servers.${O2B_KEY_FULL}]`);
    expect(readManifest(vault).installs["codex"]!.operation).toBe("managed-block");
  });
});

// ---------- The TOML fallback path ----------

describe("codex adapter — the CLI is absent", () => {
  test("the fallback writes both server tables into config.toml", () => {
    setCodexRunner(absentCodex());
    install();
    const toml = readFileSync(configPath(), "utf8");
    expect(toml).toContain(`[mcp_servers.${O2B_KEY_FULL}]`);
    expect(toml).toContain(`[mcp_servers.${O2B_KEY_WRITER}]`);
    expect(toml).toContain(`"--host-target", "codex"`);
    expect(toml).toContain('VAULT_AGENT_NAME = "codex-claude-vps"');
    expect(readManifest(vault).installs["codex"]!.operation).toBe("managed-block");
    expect(stderrBuf.join("")).toContain("file-fallback");
  });

  test("every unrelated table survives byte-for-byte", () => {
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(configPath(), FOREIGN_TOML);
    setCodexRunner(absentCodex());
    install();
    const toml = readFileSync(configPath(), "utf8");
    for (const line of FOREIGN_TOML.split("\n").filter((l) => l.trim().length > 0)) {
      expect(toml).toContain(line);
    }
    expect(toml.indexOf('[plugins."open-second-brain@open-second-brain"]')).toBeLessThan(
      toml.indexOf(`[mcp_servers.${O2B_KEY_FULL}]`),
    );
  });

  test("a table changed by hand is kept until it is forced, and a new payload is not such a change", () => {
    setCodexRunner(absentCodex());
    install();
    const written = readFileSync(configPath(), "utf8");
    const other = buildPayload({ vault, agent_name: "claude-other", timezone: "UTC" });
    codexAdapter.apply(codexAdapter.plan(other, env()), other, env(), applyOpts());
    expect(readFileSync(configPath(), "utf8")).not.toBe(written);
    const edited = readFileSync(configPath(), "utf8").replace(
      /^args = .*$/m,
      (args) => `startup_timeout_sec = 60\n${args}`,
    );
    writeFileSync(configPath(), edited);
    expect(() => install()).toThrow("changed by hand");
    expect(readFileSync(configPath(), "utf8")).toBe(edited);
    const p = payload();
    codexAdapter.apply(codexAdapter.plan(p, env()), p, env(), { ...applyOpts(), force: true });
    expect(readFileSync(configPath(), "utf8")).toBe(written);
  });

  test("the variables of a server in a table of their own are an edit, and go with --force", () => {
    setCodexRunner(absentCodex());
    install();
    const written = readFileSync(configPath(), "utf8");
    const pairs = /^env = \{ (.*) \}$/m.exec(written)![1]!.replaceAll(", ", "\n");
    const table = `\n[mcp_servers.${O2B_KEY_FULL}.env]\n${pairs}`;
    const edited = written.replace(/^env = .*$/m, () => table);
    writeFileSync(configPath(), edited);
    expect(() => install()).toThrow("changed by hand");
    expect(readFileSync(configPath(), "utf8")).toBe(edited);
    const p = payload();
    codexAdapter.apply(codexAdapter.plan(p, env()), p, env(), { ...applyOpts(), force: true });
    expect(readFileSync(configPath(), "utf8")).toBe(written);
  });

  test("the other brain that has the host now is told apart, while it has a record", () => {
    setCodexRunner(absentCodex());
    mkdirSync(join(vault, "Brain"));
    install();
    expect(codexAdapter.otherBrain!(env())).toBeUndefined();
    const second = join(home, "second");
    mkdirSync(join(second, "Brain"), { recursive: true });
    const theirs = buildPayload({ vault: second, agent_name: "claude-vps", timezone: "UTC" });
    const at = { ...env(), vault: second };
    codexAdapter.apply(codexAdapter.plan(theirs, at), theirs, at, applyOpts());
    expect(codexAdapter.otherBrain!(env())).toMatchObject({
      vault: second,
      entry: { target: "codex" },
    });
    expect(codexAdapter.otherBrain!(at)).toBeUndefined();
    rmSync(join(second, ".open-second-brain", "install.lock.json"));
    expect(codexAdapter.otherBrain!(env())).toBeUndefined();
  });

  describe("while a second brain has the host", () => {
    let second = "";
    const at = () => ({ ...env(), vault: second });
    const installTheirs = () => {
      const p = buildPayload({ vault: second, agent_name: "claude-vps", timezone: "UTC" });
      codexAdapter.apply(codexAdapter.plan(p, at()), p, at(), applyOpts());
    };
    beforeEach(() => {
      setCodexRunner(absentCodex());
      // An apostrophe would end a literal string of TOML, a space would not.
      second = join(home, "the second");
      for (const brain of [vault, second]) mkdirSync(join(brain, "Brain"), { recursive: true });
    });

    test("it is told apart in the layout the Codex CLI gives the arguments", () => {
      install();
      installTheirs();
      const literal = inCodexLayout(readFileSync(configPath(), "utf8"));
      expect(literal).toContain(`'${second}'`);
      writeFileSync(configPath(), literal);
      expect(codexAdapter.otherBrain!(env())).toMatchObject({ vault: second });
    });

    test("a brain without a record keeps what the user changed", () => {
      installTheirs();
      const edited = readFileSync(configPath(), "utf8").replace(
        /^args = /m,
        "startup_timeout_sec = 60\nargs = ",
      );
      writeFileSync(configPath(), edited);
      expect(() => install()).toThrow("changed by hand");
      expect(readFileSync(configPath(), "utf8")).toBe(edited);
    });

    test("tables the Codex CLI wrote for it are no edit, whatever this brain recorded", () => {
      install();
      installTheirs();
      const { installs } = readManifest(second);
      const { written: _, ...entry } = installs["codex"]!;
      recordEntry(at(), { ...entry, operation: "subprocess" });
      writeFileSync(configPath(), inCodexLayout(readFileSync(configPath(), "utf8")));
      install();
      expect(codexAdapter.otherBrain!(env())).toBeUndefined();
      expect(codexAdapter.verify(env()).status).toBe("ok");
    });
  });

  describe.each(["v1.98.0", "v2.0.0", "v2.6.4"])(
    "tables %s wrote, with no hash kept",
    (version) => {
      const fixtures = join(import.meta.dir, "../../../fixtures/install/released");
      const old = readFileSync(join(fixtures, `${version}.codex.toml`), "utf8");

      /** The tables of that version, and what Codex wrote to its file long after the install. */
      function registered(tables: string): string {
        setCodexRunner(absentCodex());
        install();
        const { written: _, ...entry } = readManifest(vault).installs["codex"]!;
        recordEntry(env(), { ...entry, applied_at: "2026-01-01T00:00:00.000Z" });
        const text = `${tables}\n[projects."/srv/a"]\ntrust_level = "trusted"\n`;
        writeFileSync(configPath(), text);
        return text;
      }

      test("are written again", () => {
        registered(old);
        install();
        const text = readFileSync(configPath(), "utf8");
        expect(text).toContain('[projects."/srv/a"]\ntrust_level = "trusted"');
        expect(text).not.toContain("/srv/brain");
        expect(readManifest(vault).installs["codex"]!.written).toBeDefined();
      });

      test.each([
        ["a variable the user added", "env = { ", 'env = { HTTPS_PROXY = "http://proxy", '],
        ["a path of the user to the command", '"o2b"', '"/home/u/bin/o2b"'],
      ])("%s stays", (_name, from, to) => {
        const edited = registered(old.replace(from, to));
        expect(() => install()).toThrow("changed by hand");
        expect(readFileSync(configPath(), "utf8")).toBe(edited);
      });
    },
  );

  test("a second apply leaves the file byte-identical", () => {
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(configPath(), FOREIGN_TOML);
    setCodexRunner(absentCodex());
    install();
    const first = readFileSync(configPath(), "utf8");
    install();
    expect(readFileSync(configPath(), "utf8")).toBe(first);
  });

  test("a dry run on the fallback path writes nothing", () => {
    setCodexRunner(absentCodex());
    const p = payload();
    codexAdapter.apply(codexAdapter.plan(p, env()), p, env(), { ...applyOpts(), dryRun: true });
    expect(existsSync(configPath())).toBe(false);
  });
});

// ---------- detect and plan ----------

describe("codex adapter — detect and plan", () => {
  test("detect reports not-installed on a clean home and names the file it would write", () => {
    setCodexRunner(absentCodex());
    const result = codexAdapter.detect(env());
    expect(result.status).toBe("not-installed");
    expect(result.configPath).toBe(configPath());
  });

  test("detect reports drift when only one of the two tables is declared", () => {
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(configPath(), `[mcp_servers.${O2B_KEY_FULL}]\ncommand = "o2b"\nargs = []\n`);
    setCodexRunner(absentCodex());
    expect(codexAdapter.detect(env()).status).toBe("drift");
  });

  test("detect reports drift when the server of a read-only seat may write", () => {
    const reading: InstallEnv = { ...env(), seat: "read-only" };
    codexAdapter.apply(codexAdapter.plan(payload(), reading), payload(), reading, applyOpts());
    expect(codexAdapter.detect(env()).status).toBe("installed");
    const file = join(home, ".codex", "config.toml");
    writeFileSync(file, readFileSync(file, "utf8").replace('"--read-only", ', ""));
    const { status, notes } = codexAdapter.detect(env());
    expect(status).toBe("drift");
    expect(notes?.join()).toContain("--read-only");
  });

  test("detect reports installed once both tables are declared", () => {
    setCodexRunner(absentCodex());
    install();
    expect(codexAdapter.detect(env()).status).toBe("installed");
  });

  test("plan names the subprocess when the binary is present and the merge when it is not", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    expect(codexAdapter.plan(payload(), env()).steps.map((s) => s.kind)).toEqual(["subprocess"]);
    setCodexRunner(absentCodex());
    const fallback = codexAdapter.plan(payload(), env());
    expect(fallback.steps.map((s) => s.kind)).toEqual(["managed-block"]);
    expect(fallback.steps[0]!.path).toBe(configPath());
    expect(fallback.postNotes.join("\n")).toContain("codex");
  });
});

// ---------- verify ----------

describe("codex adapter — verify", () => {
  test("no manifest entry is not-installed, with the remedy", () => {
    const result = codexAdapter.verify(env());
    expect(result.status).toBe("not-installed");
    expect(result.fix_hint).toBe("o2b install --target codex --apply");
  });

  test("the host reports both servers: ok, naming the probe it ran", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    stageProbe([O2B_KEY_FULL, O2B_KEY_WRITER]);
    const result = codexAdapter.verify(env());
    expect(result.status).toBe("ok");
    expect(result.details.join("; ")).toContain("`codex mcp list` reports both O2B servers");
  });

  test("the fallback file matching the canonical payload verifies ok", () => {
    setCodexRunner(absentCodex());
    install();
    stageProbe([O2B_KEY_FULL, O2B_KEY_WRITER]);
    const result = codexAdapter.verify(env());
    expect(result.status).toBe("ok");
    expect(result.details.join("; ")).toContain(configPath());
  });

  test("an edited table on the fallback path is drift, and re-applying is the remedy", () => {
    setCodexRunner(absentCodex());
    install();
    stageProbe([O2B_KEY_FULL, O2B_KEY_WRITER]);
    writeFileSync(
      configPath(),
      readFileSync(configPath(), "utf8").replace(
        `command = "${launcherCommand().command}"`,
        'command = "TAMPERED"',
      ),
    );
    const result = codexAdapter.verify(env());
    expect(result.status).toBe("drift");
    expect(result.fix_hint).toBe("o2b install --target codex --apply");
  });

  test("the host's own formatting is not drift: a subprocess install verifies on presence", () => {
    // `codex mcp add` writes the table in codex's layout, not ours. A
    // byte comparison against our serializer would report drift on a
    // registration the host itself made and is serving correctly.
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    expect(readFileSync(configPath(), "utf8")).not.toContain("--host-target");
    stageProbe([O2B_KEY_FULL, O2B_KEY_WRITER]);
    expect(codexAdapter.verify(env()).status).toBe("ok");
  });

  test("the config declares both but the host reports neither: unreachable, not ok", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    stageProbe([]);
    const result = codexAdapter.verify(env());
    expect(result.status).toBe("mcp-unreachable");
    expect(result.details.join("; ")).toContain(O2B_KEY_FULL);
    expect(result.fix_hint ?? "").toContain("restart");
  });

  test("the host reports nothing and the config lost the tables: drift", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    writeFileSync(configPath(), FOREIGN_TOML);
    stageProbe([]);
    expect(codexAdapter.verify(env()).status).toBe("drift");
  });

  test("the binary is absent: the skip is named and the file still answers", () => {
    setCodexRunner(absentCodex());
    install();
    setHostProbeRunner({
      available: () => false,
      run: () => {
        throw new Error("the probe must not spawn a binary it reported absent");
      },
    });
    const result = codexAdapter.verify(env());
    expect(result.status).toBe("ok");
    expect(result.details.join("; ")).toContain("`codex` is not on PATH");
  });

  test("the binary refuses: the exit code and its first stderr line are named", () => {
    setCodexRunner(absentCodex());
    install();
    setHostProbeRunner({
      available: () => true,
      run: () => ({ exitCode: 4, stdout: "", stderr: "failed to load configuration\n" }),
    });
    const result = codexAdapter.verify(env());
    expect(result.details.join("; ")).toContain("exited 4: failed to load configuration");
  });
});

// ---------- uninstall ----------

describe("codex adapter — uninstall", () => {
  test("the CLI path removes both names and drops the manifest entry", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    codexAdapter.uninstall(env(), applyOpts());
    expect(host.registered()).toEqual([]);
    expect(
      host.calls.filter((c) => c[1] === "remove" && c[2] === O2B_KEY_WRITER).length,
    ).toBeGreaterThan(0);
    expect(readManifest(vault).installs["codex"]).toBeUndefined();
  });

  test("the fallback path removes only our tables", () => {
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(configPath(), FOREIGN_TOML);
    setCodexRunner(absentCodex());
    install();
    codexAdapter.uninstall(env(), applyOpts());
    const toml = readFileSync(configPath(), "utf8");
    expect(toml).not.toContain(`[mcp_servers.${O2B_KEY_FULL}]`);
    expect(toml).not.toContain(`[mcp_servers.${O2B_KEY_WRITER}]`);
    expect(toml).toContain("[mcp_servers.some-other-tool]");
    expect(toml).toContain('[plugins."open-second-brain@open-second-brain"]');
  });

  test("a subprocess install whose CLI is gone is still removed from the file", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    setCodexRunner(absentCodex());
    codexAdapter.uninstall(env(), applyOpts());
    expect(readFileSync(configPath(), "utf8")).not.toContain(`[mcp_servers.${O2B_KEY_FULL}]`);
  });

  test("a dry run removes nothing", () => {
    setCodexRunner(absentCodex());
    install();
    codexAdapter.uninstall(env(), { ...applyOpts(), dryRun: true });
    expect(readFileSync(configPath(), "utf8")).toContain(`[mcp_servers.${O2B_KEY_FULL}]`);
    expect(readManifest(vault).installs["codex"]).toBeDefined();
  });

  test("uninstalling what was never installed is refused by name, with the remedy", () => {
    setCodexRunner(absentCodex());
    let message = "";
    let hint = "";
    try {
      codexAdapter.uninstall(env(), applyOpts());
    } catch (e) {
      message = (e as Error).message;
      hint = (e as { hint?: string }).hint ?? "";
    }
    expect(message).toContain("codex");
    expect(hint).toContain("--force-from-snippet");
  });
});

// ---------- A commented-out table is the operator saying no ----------

describe("a commented-out table is not a declaration", () => {
  /** The file an operator produces by commenting both tables out. */
  function commentOutOurTables(): void {
    const path = configPath();
    const current = readFileSync(path, "utf8");
    writeFileSync(
      path,
      current
        .split("\n")
        .map((line) => (line.trim().length === 0 ? line : `# ${line}`))
        .join("\n"),
    );
  }

  test("detect reports not-installed, not installed", () => {
    // `toml.includes("[mcp_servers.open-second-brain]")` matches
    // `# [mcp_servers.open-second-brain]` just as readily, so commenting
    // both tables out - the ordinary way to turn a server off - left
    // `detect` reporting a registration Codex would never load.
    setCodexRunner(absentCodex());
    install();
    commentOutOurTables();
    expect(codexAdapter.detect(env()).status).toBe("not-installed");
  });

  test("verify reports drift and names both missing tables", () => {
    setCodexRunner(absentCodex());
    install();
    commentOutOurTables();
    setHostProbeRunner({
      available: () => false,
      run: () => ({ exitCode: 127, stdout: "", stderr: "" }),
    });
    const result = codexAdapter.verify(env());
    expect(result.status).toBe("drift");
    expect(result.details.join("; ")).toContain(O2B_KEY_FULL);
    expect(result.details.join("; ")).toContain(O2B_KEY_WRITER);
  });

  test("an indented but uncommented header still counts as declared", () => {
    // The anchor is a whole-line match with leading whitespace tolerated:
    // TOML permits an indented table header, and refusing one would be
    // the same misreading pointed the other way.
    setCodexRunner(absentCodex());
    install();
    const path = configPath();
    writeFileSync(path, readFileSync(path, "utf8").replaceAll("[mcp_servers.", "  [mcp_servers."));
    expect(codexAdapter.detect(env()).status).toBe("installed");
  });
});

// ---------- A failed removal keeps the manifest entry ----------

describe("uninstall does not forget an install it failed to remove", () => {
  test("a `codex mcp remove` that fails leaves the entry, so the retry works", () => {
    // Dropping the manifest entry after a failed removal makes the retry
    // impossible: the next `o2b uninstall` finds no entry, throws
    // `manifest-missing` and demands `--force-from-snippet` for a server
    // the host still has. grok already guarded this; codex did not.
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    expect(readManifest(vault).installs["codex"]).toBeDefined();

    setCodexRunner({
      available: () => true,
      run: () => ({ exitCode: 3, stdout: "", stderr: "codex refused the remove" }),
    });
    const result = codexAdapter.uninstall(env(), { ...applyOpts(), fromSnippet: false });
    expect(result.removed_keys).toEqual([]);
    expect(result.skipped.map(([name]) => name).toSorted()).toEqual(
      [O2B_KEY_FULL, O2B_KEY_WRITER].toSorted(),
    );
    expect(readManifest(vault).installs["codex"]).toBeDefined();

    // The retry, once the host is willing again.
    setCodexRunner(host.runner);
    const retry = codexAdapter.uninstall(env(), { ...applyOpts(), fromSnippet: false });
    expect(retry.removed_keys.toSorted()).toEqual([O2B_KEY_FULL, O2B_KEY_WRITER].toSorted());
    expect(readManifest(vault).installs["codex"]).toBeUndefined();
  });

  test("a writer the command fails to remove goes from the file of a read-only seat", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    setCodexRunner({
      ...host.runner,
      run: (path, args) =>
        args[1] === "remove"
          ? { exitCode: 3, stdout: "", stderr: "codex refused the remove" }
          : host.runner.run(path, args),
    });
    const reading: InstallEnv = { ...env(), seat: "read-only" };
    codexAdapter.apply(codexAdapter.plan(payload(), reading), payload(), reading, applyOpts());
    const text = readFileSync(join(home, ".codex", "config.toml"), "utf8");
    expect(text).toContain(`[mcp_servers.${O2B_KEY_FULL}]`);
    expect(text).not.toContain(O2B_KEY_WRITER);
  });

  test("names what the file has, whatever the record says and the command answers", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    const reading: InstallEnv = { ...env(), seat: "read-only" };
    codexAdapter.apply(codexAdapter.plan(payload(), reading), payload(), reading, applyOpts());
    const uninstall = (dryRun: boolean) =>
      codexAdapter.uninstall(env(), { ...applyOpts(), dryRun, fromSnippet: false }).removed_keys;
    expect(uninstall(true)).toEqual([O2B_KEY_FULL]);
    host.runner.run(join(home, ".codex"), ["mcp", "add", O2B_KEY_WRITER, "--", "o2b", "mcp"]);
    expect(uninstall(true).toSorted()).toEqual([O2B_KEY_FULL, O2B_KEY_WRITER].toSorted());
    host.runner.run(join(home, ".codex"), ["mcp", "remove", O2B_KEY_WRITER]);
    expect(uninstall(false)).toEqual([O2B_KEY_FULL]);
  });

  test("a removal that says it is done and is not leaves the entry", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    setCodexRunner({ ...host.runner, run: () => ({ exitCode: 0, stdout: "", stderr: "" }) });
    const result = codexAdapter.uninstall(env(), { ...applyOpts(), fromSnippet: false });
    expect(result.removed_keys).toEqual([]);
    expect(result.skipped).toHaveLength(2);
    expect(readManifest(vault).installs["codex"]).toBeDefined();
  });

  test("a clean removal still drops the entry", () => {
    const host = fakeCodex();
    setCodexRunner(host.runner);
    install();
    codexAdapter.uninstall(env(), { ...applyOpts(), fromSnippet: false });
    expect(readManifest(vault).installs["codex"]).toBeUndefined();
  });

  test("nothing left to remove is a completed uninstall, not a failure", () => {
    // A skip is not a failure. `no O2B tables declared` means the file
    // path found nothing to strip, and keeping the entry alive for that
    // would make the manifest unclearable.
    setCodexRunner(absentCodex());
    install();
    writeFileSync(configPath(), "");
    const result = codexAdapter.uninstall(env(), { ...applyOpts(), fromSnippet: false });
    expect(result.skipped.length).toBe(1);
    expect(readManifest(vault).installs["codex"]).toBeUndefined();
  });

  test("the file path reports the config it changed", () => {
    // grok names its hooks file; codex named nothing, so an uninstall that
    // rewrote `config.toml` left the operator no path to check.
    setCodexRunner(absentCodex());
    install();
    const result = codexAdapter.uninstall(env(), { ...applyOpts(), fromSnippet: false });
    expect(result.removed_paths).toEqual([configPath()]);
  });
});

describe("a registration its command line writes again", () => {
  let place: hosts.Place;
  beforeEach(() => {
    place = hosts.placeIn(home);
  });
  const at = (...parts: string[]) => join(place.home, ...parts);
  const envAt = (timezone: string) => hosts.envOf(place, timezone);
  const CODEX = () => at(".codex", "config.toml");
  /**
   * Lays our tables out as Codex does, and takes every table below them away
   * with them, as Codex does; `fails` answers for each `mcp add`.
   */
  function codex(fails: (name: string) => boolean = () => false): CodexRunner {
    const done = (exitCode: number) => ({ exitCode, stdout: "", stderr: "" });
    return {
      available: () => true,
      run: (_home, [, verb, name = "", ...rest]) => {
        const text = existsSync(CODEX()) ? hosts.read(CODEX()) : "";
        const tables = text.split(/^(?=\[)/m);
        const others = tables.filter(
          (table) => !new RegExp(`^\\[mcp_servers\\.${name}[.\\]]`).test(table),
        );
        if (verb === "remove") hosts.put(CODEX(), others.join(""));
        if (verb !== "add") return done(0);
        if (fails(name)) return done(1);
        const split = rest.indexOf("--");
        const [command, ...args] = rest.slice(split + 1);
        const env = rest
          .slice(0, split)
          .filter((word) => word !== "--env")
          .map((pair) => pair.replace(/=(.*)$/, (_all, value) => ` = ${JSON.stringify(value)}\n`));
        hosts.put(
          CODEX(),
          `${others.join("")}[mcp_servers.${name}]\ncommand = ${JSON.stringify(command)}\n` +
            `args = ${JSON.stringify(args)}\n\n[mcp_servers.${name}.env]\n${env.join("")}\n`,
        );
        return done(0);
      },
    };
  }
  const servers = () =>
    (Bun.TOML.parse(hosts.read(CODEX())) as { mcp_servers: Record<string, hosts.Entry> })
      .mcp_servers;
  const switchOff = () =>
    hosts.saveLater(
      CODEX(),
      hosts
        .read(CODEX())
        .replace(/^\[mcp_servers\.open-second-brain\]\n/m, "$&enabled = false # mine\n"),
    );

  test("the switch of a server is no edit, and stays where the tables are written again", () => {
    setCodexRunner(codex());
    hosts.install("codex", envAt(hosts.THEN));
    const text = switchOff();
    expect(hosts.update("codex", envAt(hosts.THEN)).status).toBe("up-to-date");
    expect(hosts.read(CODEX())).toBe(text);
    expect(hosts.update("codex", envAt(hosts.SINCE)).status).toBe("applied");
    expect([servers()[hosts.FULL]!["enabled"], servers()[hosts.WRITER]!["enabled"]]).toEqual([
      false,
      undefined,
    ]);
    expect(hosts.read(CODEX())).toContain(hosts.SINCE);
    expect(hosts.update("codex", envAt(hosts.SINCE)).status).toBe("up-to-date");
  });

  test("a table of the user below ours stays, with the comment above it", () => {
    setCodexRunner(codex());
    hosts.install("codex", envAt(hosts.THEN));
    const approval =
      '# ask me first\n[mcp_servers.open-second-brain.tools.brain_search]\napproval_mode = "prompt"\n';
    hosts.saveLater(CODEX(), `${hosts.read(CODEX())}\n${approval}`);
    expect(hosts.update("codex", envAt(hosts.SINCE)).status).toBe("applied");
    expect(servers()[hosts.FULL]).toMatchObject({
      env: { VAULT_TIMEZONE: hosts.SINCE },
      tools: { brain_search: { approval_mode: "prompt" } },
    });
    const text = hosts.read(CODEX());
    expect(text).toContain(approval);
    expect(hosts.update("codex", envAt(hosts.SINCE)).status).toBe("up-to-date");
    expect(hosts.read(CODEX())).toBe(text);
  });

  test("a comment in our table is an edit where the table is to be written again", () => {
    setCodexRunner(codex());
    hosts.install("codex", envAt(hosts.THEN));
    const text = hosts.saveLater(
      CODEX(),
      hosts.read(CODEX()).replace(/^command = .*$/m, "$& # see the notes of the team"),
    );
    expect(hosts.update("codex", envAt(hosts.THEN)).status).toBe("up-to-date");
    expect(hosts.update("codex", envAt(hosts.SINCE))).toMatchObject({
      kind: "user-modified-block",
    });
    expect(hosts.read(CODEX())).toBe(text);
    expect(hosts.update("codex", envAt(hosts.SINCE), true).status).toBe("applied");
  });

  test("a registration it half made is finished in the file, with the switch and both copies", () => {
    setCodexRunner(codex());
    hosts.install("codex", envAt(hosts.THEN));
    const before = switchOff();
    setCodexRunner(codex((name) => name === hosts.WRITER));
    const { status, copies } = hosts.update("codex", envAt(hosts.SINCE));
    expect(status).toBe("applied");
    expect(servers()[hosts.FULL]).toMatchObject({ enabled: false });
    expect(servers()[hosts.WRITER]).toBeDefined();
    expect(copies).toHaveLength(2);
    expect(hosts.read(copies![0]!)).toBe(before);
  });

  test("what another program wrote between its call and ours is left, and the copy is named", () => {
    setCodexRunner(codex());
    hosts.install("codex", envAt(hosts.THEN));
    const before = hosts.read(CODEX());
    const failing = codex(() => true);
    setCodexRunner({
      ...failing,
      run: (home, args) => {
        const result = failing.run(home, args);
        // No regular file any more, so the write into the file itself is refused.
        if (args[1] === "add") {
          rmSync(CODEX());
          mkdirSync(CODEX());
        }
        return result;
      },
    });
    const failed = hosts.update("codex", envAt(hosts.SINCE));
    expect(failed.status).toBe("error");
    expect(failed.copies!.map(hosts.read)).toEqual([before]);
  });
});

describeSeat(codexCommandLine(setCodexRunner, setHostProbeRunner));
