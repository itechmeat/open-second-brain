/**
 * `o2b install` CLI verb — subprocess-level tests.
 *
 * The adapter modules each have direct unit tests; here we verify
 * the verb wiring: detect-only printout, plan-only mode, --apply,
 * --check, --json, exit codes.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  spyOn,
  test,
} from "bun:test";
import {
  mkdtempSync,
  rmSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { pathWithLauncher } from "../helpers/launcher-path.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";
import {
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { runCli as baseRunCli, type RunCliOptions, type RunResult } from "../helpers/run-cli.ts";
import { standInServer } from "../helpers/stand-in-server.ts";
import { INSTALL_EXIT, exitCodeForVerify, triedNow } from "../../src/cli/install/install.ts";
import { renderVerifyJson } from "../../src/cli/install/render.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { toolProfilePrice } from "../../src/core/text/index.ts";
import type { InstallEnv, VerifyResult } from "../../src/core/install/types.ts";

// The install/uninstall adapters resolve the target home directory from the
// environment at module-load time, so they need a fresh child process per call
// to honor this test's per-case temp HOME (the in-process fast path shares one
// already-loaded module graph). Force the subprocess path for every call here.
function runCli(args: ReadonlyArray<string>, opts: RunCliOptions = {}): Promise<RunResult> {
  return baseRunCli(args, { ...opts, subprocess: true });
}

// Every case here therefore pays a cold process start, which does not fit
// bun's 5 s default on a machine doing other work.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let vault: string;
let home: string;
let configPath: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-install-verb-v-"));
  home = mkdtempSync(join(tmpdir(), "o2b-install-verb-h-"));
  configPath = join(home, "config.yaml");
  writeFileSync(configPath, `vault: "${vault}"\nagent_name: "claude-vps"\ntimezone: "UTC"\n`);
});
afterEach(() => {
  for (const p of [vault, home]) {
    try {
      rmSync(p, { recursive: true, force: true });
    } catch {}
  }
});

function envBase(extra: Record<string, string> = {}) {
  return {
    HOME: home,
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    VAULT_DIR: vault,
    VAULT_AGENT_NAME: "claude-vps",
    VAULT_TIMEZONE: "UTC",
    PATH: pathWithLauncher(),
    ...extra,
  };
}

describe("o2b install — detect mode", () => {
  test("no args prints the table with no file writes", async () => {
    const r = await runCli(["install"], { env: envBase() });
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("detected runtimes");
    // No file should have been written
    expect(existsSync(join(home, ".cursor", "mcp.json"))).toBe(false);
  });

  test("--json emits machine-readable payload", async () => {
    const r = await runCli(["install", "--json"], { env: envBase() });
    expect(r.returncode).toBe(0);
    const parsed = JSON.parse(r.stdout);
    expect(parsed.schema_version).toBe(1);
    expect(Array.isArray(parsed.targets)).toBe(true);
    expect(parsed.targets.length).toBeGreaterThan(0);
  });
});

describe("o2b install --target X (plan-only)", () => {
  test("prints plan without touching the file system", async () => {
    const r = await runCli(["install", "--target", "cursor"], { env: envBase() });
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("plan");
    expect(r.stdout).toContain("json-merge");
    expect(existsSync(join(home, ".cursor", "mcp.json"))).toBe(false);
  });

  test("--target unknown exits 2", async () => {
    const r = await runCli(["install", "--target", "nope"], { env: envBase() });
    expect(r.returncode).toBe(2);
    expect(r.stderr).toContain("unknown --target");
  });
});

describe("o2b install --target X --apply", () => {
  test.skipIf(process.stdin.isTTY)(
    "the interactive y/N prompt rides stderr, not stdout (upgrade/protect/doctor convention)",
    async () => {
      // Reach the interactive branch: fake a TTY on the test process's
      // stdin for one in-process run. The run's own stdin is NOT a TTY
      // (this test is skipped when it is), so it sits at EOF:
      // readSingleLine answers "" at once, the run cancels, and the
      // adapter never applies - nothing touches any real HOME.
      //
      // This is the suite's ONE prompt-consuming test: readSingleLine
      // answers off the shared process stdin, whose EOF fires once per
      // bun test process, so every other interactive-ladder assertion
      // rides here rather than in a second TTY-faked test.
      const stdin = process.stdin as unknown as { isTTY?: boolean };
      const saved = stdin.isTTY;
      Object.defineProperty(stdin, "isTTY", { value: true, configurable: true });
      try {
        const r = await baseRunCli(["install", "--target", "gemini-cli", "--apply"], {
          env: envBase(),
        });
        // A declined prompt wrote nothing: the consent refusal's exit, as
        // for a headless run without --yes.
        expect(r.returncode).toBe(6);
        expect(r.stdout).toContain("install cancelled");
        expect(r.stdout).not.toContain("Proceed? [y/N]");
        expect(r.stderr).toContain("Proceed? [y/N]");
        // M15: the consent-time plan renders beside the prompt on
        // stderr - stdout is the payload stream, and a plan prefixed
        // there corrupted e.g. `generic --out -` - and its header no
        // longer says dry-run while asking for apply consent.
        expect(r.stdout).not.toContain("dry-run");
        expect(r.stdout).not.toContain("— plan");
        expect(r.stderr).toContain("— plan");
        expect(r.stderr).toContain("nothing written until you confirm");
        expect(r.stderr).not.toContain("dry-run");
        expect(existsSync(join(home, ".gemini", "settings.json"))).toBe(false);
      } finally {
        Object.defineProperty(stdin, "isTTY", { value: saved, configurable: true });
      }
    },
    5000,
  );

  test("writes the cursor config file", async () => {
    const r = await runCli(["install", "--target", "cursor", "--apply", "--yes"], {
      env: envBase(),
    });
    expect(r.returncode).toBe(0);
    const cfgPath = join(home, ".cursor", "mcp.json");
    expect(existsSync(cfgPath)).toBe(true);
    const parsed = JSON.parse(readFileSync(cfgPath, "utf8"));
    expect(parsed.mcpServers["open-second-brain"]).toBeDefined();
    expect(parsed.mcpServers["open-second-brain-writer"]).toBeDefined();
  });

  test("an apply that registers the profile `working` says what it costs, in text and in JSON", async () => {
    const price = toolProfilePrice("working")!;
    // The programs of the hosts are left out, but for one that lies beside Bun. Without
    // `codex` its adapter names the file it wrote itself.
    const env = envBase({ PATH: dirname(process.execPath) });
    const codexFile = join(home, ".codex", "config.toml");
    const wroteItself = `codex: wrote the MCP servers to ${codexFile} (file-fallback mode)\n`;
    const apply = async (target: string, ...more: string[]) => {
      const args = ["install", "--target", target, "--apply", "--yes", ...more];
      const run = await runCli(args, { env });
      const said = target === "codex" ? run.stderr.replace(wroteItself, "") : run.stderr;
      expect([said, run.returncode]).toEqual(["", 0]);
      return run.stdout;
    };
    expect(await apply("cursor")).not.toContain(price);
    expect(JSON.parse(await apply("kiro", "--json"))).not.toHaveProperty("note");
    writeFileSync(configPath, `${readFileSync(configPath, "utf8")}mcp_tool_profile: "working"\n`);
    expect(await apply("cursor")).toContain(price);
    for (const target of ["kiro", "opencode", "codex", "grok"]) {
      expect([target, JSON.parse(await apply(target, "--json")).note]).toEqual([target, price]);
    }
    // A dry run leaves the file as it was, so it tells no price of the profile there.
    writeFileSync(
      configPath,
      readFileSync(configPath, "utf8").replace(/^mcp_tool_profile.*$/mu, ""),
    );
    expect(JSON.parse(await apply("kiro", "--dry-run", "--json"))).not.toHaveProperty("note");
  });

  test("user hand-edit + re-apply without --force exits 4", async () => {
    await runCli(["install", "--target", "cursor", "--apply", "--yes"], { env: envBase() });
    const cfgPath = join(home, ".cursor", "mcp.json");
    const before = JSON.parse(readFileSync(cfgPath, "utf8"));
    before.mcpServers["open-second-brain"] = { command: "TAMPERED", args: [] };
    writeFileSync(cfgPath, JSON.stringify(before, null, 2) + "\n");
    // bump mtime well into the future
    const future = new Date(Date.now() + 3600 * 1000);
    utimesSync(cfgPath, future, future);

    const r = await runCli(["install", "--target", "cursor", "--apply", "--yes"], {
      env: envBase(),
    });
    expect(r.returncode).toBe(4);
    expect(r.stderr).toContain("hand-edited");
  });

  test(
    "--apply in --json/non-TTY without --yes exits non-zero, names --yes, " +
      "and leaves ~/.gemini/settings.json byte-identical",
    async () => {
      const cfgPath = join(home, ".gemini", "settings.json");
      // A pre-existing file with operator content must survive untouched.
      const original = '{\n  "theme": "dark"\n}\n';
      mkdirSync(dirname(cfgPath), { recursive: true });
      writeFileSync(cfgPath, original);

      // Both non-interactive shapes refuse: an explicit --json call and a
      // bare call whose stdin is not a TTY (subprocess spawns never get one).
      // M4: the --json refusal is a JSON envelope on stdout carrying the
      // reserved `headless-refused` verdict, not bare stderr prose.
      const jsonRun = await runCli(["install", "--target", "gemini-cli", "--apply", "--json"], {
        env: envBase(),
      });
      expect(jsonRun.returncode).toBe(INSTALL_EXIT.consentRefused);
      const envelope = JSON.parse(jsonRun.stdout) as Record<string, unknown>;
      expect(envelope["consent"]).toBe("headless-refused");
      expect(envelope["written"]).toBe(false);
      expect(String(envelope["error"])).toContain("--yes");
      expect(readFileSync(cfgPath, "utf8")).toBe(original);

      const ttylessRun = await runCli(["install", "--target", "gemini-cli", "--apply"], {
        env: envBase(),
      });
      expect(ttylessRun.returncode).toBe(INSTALL_EXIT.consentRefused);
      expect(ttylessRun.stderr).toContain("--yes");
      // Nothing was written: the operator's file is byte-identical.
      expect(readFileSync(cfgPath, "utf8")).toBe(original);
    },
  );

  test("--apply --yes writes and the apply JSON carries the consent verdict", async () => {
    const r = await runCli(["install", "--target", "gemini-cli", "--apply", "--yes", "--json"], {
      env: envBase(),
    });
    expect(r.returncode).toBe(0);
    expect(existsSync(join(home, ".gemini", "settings.json"))).toBe(true);
    const payload = JSON.parse(r.stdout) as Record<string, unknown>;
    // M3: the verdict is derived from what happened (a --yes consent),
    // in the one vocabulary every guarded lane records.
    expect(payload["consent"]).toBe("yes-flag");
  });

  test("--plan prints a unified diff of the settings file", async () => {
    const cfgPath = join(home, ".gemini", "settings.json");
    mkdirSync(dirname(cfgPath), { recursive: true });
    writeFileSync(cfgPath, '{\n  "theme": "dark"\n}\n');
    const r = await runCli(["install", "--target", "gemini-cli"], { env: envBase() });
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("---");
    expect(r.stdout).toContain("+++");
    expect(r.stdout).toContain("+ ");
    // The operator's own key survives in the merged preview.
    expect(r.stdout).toContain("theme");
  });

  test("a consent refusal keeps its own exit code, distinct from usage and drift", () => {
    expect(INSTALL_EXIT.consentRefused).toBe(6);
    const codes = Object.values(INSTALL_EXIT);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe("o2b install --target generic", () => {
  test("--out <path> writes the JSON payload to that path", async () => {
    const outPath = join(home, "snippet.json");
    const r = await runCli(
      ["install", "--target", "generic", "--apply", "--yes", "--out", outPath],
      {
        env: envBase(),
      },
    );
    expect(r.returncode).toBe(0);
    expect(existsSync(outPath)).toBe(true);
    const parsed = JSON.parse(readFileSync(outPath, "utf8"));
    expect(parsed.mcpServers["open-second-brain"]).toBeDefined();
  });

  test("--out - with --yes writes the snippet first on stdout, no plan header (M15)", async () => {
    // Non-TTY with --yes: no prompt, so the run needs no interactive
    // stdin - and the payload pin holds without one. The apply consent
    // was given, so nothing may prefix the snippet on stdout (the
    // plain-text receipt after it is the apply close's own channel).
    const r = await runCli(["install", "--target", "generic", "--apply", "--yes", "--out", "-"], {
      env: envBase(),
    });
    expect(r.returncode).toBe(0);
    expect(r.stdout.startsWith("{")).toBe(true);
    expect(r.stdout).not.toContain("dry-run");
    expect(r.stdout).not.toContain("— plan");
    expect(r.stdout).toContain('"open-second-brain"');
  });

  test("--format yaml emits YAML to stdout", async () => {
    const r = await runCli(
      ["install", "--target", "generic", "--apply", "--yes", "--out", "-", "--format", "yaml"],
      { env: envBase() },
    );
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("mcpServers:");
  });
});

describe("o2b install --check", () => {
  test("with no installs, exits 0 with 'not-installed' rows", async () => {
    const r = await runCli(["install", "--check"], { env: envBase() });
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("not-installed");
  });

  test("after install --apply, reports ok and exits 0", async () => {
    await runCli(["install", "--target", "cursor", "--apply", "--yes"], { env: envBase() });
    const r = await runCli(["install", "--check", "--target", "cursor"], { env: envBase() });
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("ok");
    // The `ok` is a configuration comparison, and says so: nothing here
    // spoke MCP to Cursor.
    expect(r.stdout).toContain("no MCP handshake attempted");
  });

  test("--check without configured vault exits 2 with vault-not-configured", async () => {
    // Pass an empty/unwritable config + no VAULT_DIR — every adapter would
    // otherwise silently report not-installed against a bogus path.
    const r = await runCli(["install", "--check"], { env: { VAULT_DIR: "" } });
    expect(r.returncode).toBe(2);
    expect(r.stderr).toContain("vault not configured");
  });

  test("after partial-key drift, exits 3", async () => {
    await runCli(["install", "--target", "cursor", "--apply", "--yes"], { env: envBase() });
    const cfgPath = join(home, ".cursor", "mcp.json");
    const parsed = JSON.parse(readFileSync(cfgPath, "utf8"));
    delete parsed.mcpServers["open-second-brain-writer"];
    writeFileSync(cfgPath, JSON.stringify(parsed, null, 2) + "\n");
    const r = await runCli(["install", "--check", "--target", "cursor"], { env: envBase() });
    expect(r.returncode).toBe(3);
    expect(r.stdout).toContain("drift");
  });

  test("after canonical payload drift, exits 3", async () => {
    await runCli(["install", "--target", "cursor", "--apply", "--yes"], { env: envBase() });
    const cfgPath = join(home, ".cursor", "mcp.json");
    const parsed = JSON.parse(readFileSync(cfgPath, "utf8"));
    parsed.mcpServers["open-second-brain"].command = "TAMPERED";
    writeFileSync(cfgPath, JSON.stringify(parsed, null, 2) + "\n");
    const r = await runCli(["install", "--check", "--target", "cursor"], { env: envBase() });
    expect(r.returncode).toBe(3);
    expect(r.stdout).toContain("canonical payload");
  });
});

function row(status: VerifyResult["status"], target = "unit"): VerifyResult {
  return { target, status, details: [`${target}: ${status}`], fix_hint: null };
}

describe("o2b install --check tries the registered connection", () => {
  const install = (target: string) =>
    runCli(["install", "--target", target, "--apply", "--yes"], { env: envBase() });
  const check = async (target: string, env: Record<string, string> = {}) => {
    const r = await runCli(["install", "--check", "--target", target, "--json"], {
      env: envBase(env),
    });
    const { connections } = JSON.parse(r.stdout) as {
      connections: ReadonlyArray<{ entry: string; status: string; detail: string }>;
    };
    return { code: r.returncode, connections };
  };
  /** Change our full entry in the file of a host. */
  const edit = (file: string, change: (entry: Record<string, unknown>) => void): void => {
    const config = JSON.parse(readFileSync(file, "utf8"));
    change(config.mcpServers["open-second-brain"]);
    writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
  };

  test("a server that lacks a tool ends with the code for unreachable", async () => {
    await install("cursor");
    const PATH = [
      standInServer(join(home, "bin"), { pages: [["brain_note"]] }),
      pathWithLauncher(),
    ].join(delimiter);
    const { code, connections } = await check("cursor", { PATH });
    expect(code).toBe(INSTALL_EXIT.mcpUnreachable);
    expect(connections[0]).toMatchObject({ entry: "open-second-brain", status: "failed" });
    expect(connections[0]!.detail).toContain("brain_context");
  });

  test("the JSON tells each outcome in the words of the documents", () => {
    const statuses = ["passed", "failed", "silent", "not-found", "not-checked"] as const;
    const connections = statuses.map((status) => ({
      target: "cursor",
      entry: "open-second-brain",
      status,
      detail: status,
    }));
    const said = JSON.parse(renderVerifyJson([], null, connections)) as {
      connections: Array<{ status: string }>;
    };
    expect(said.connections.map(({ status }) => status)).toEqual([
      "passed",
      "failed",
      "failed",
      "failed",
      "not checked",
    ]);
  });

  test("a check that breaks off is a failed connection of its entry or of each host, and drift still decides", async () => {
    await install("cursor");
    const env = { vault, home } as InstallEnv;
    const tried = await triedNow(env, ["cursor"], async () => {
      throw new Error("no list");
    });
    const failed = { target: "cursor", status: "failed", detail: "the check broke off: no list" };
    expect(tried).toEqual([
      { ...failed, entry: "open-second-brain" },
      { ...failed, entry: "open-second-brain-writer" },
    ] as typeof tried);
    // A record nobody can read ends the look at every host.
    const { manifestPath } = await openInstall().environment();
    const record = manifestPath(vault);
    const before = readFileSync(record, "utf8");
    writeFileSync(record, "{");
    expect(await triedNow(env, ["cursor", "kiro"], async () => [])).toMatchObject([
      { target: "cursor", entry: null, status: "failed" },
      { target: "kiro", entry: null, status: "failed" },
    ]);
    writeFileSync(record, before);
    const cursor = { target: "cursor", details: [], fix_hint: null };
    expect(exitCodeForVerify([{ ...cursor, status: "ok" }], tried)).toBe(
      INSTALL_EXIT.mcpUnreachable,
    );
    expect(exitCodeForVerify([{ ...cursor, status: "drift" }], tried)).toBe(INSTALL_EXIT.drift);
    const missing = triedNow(env, ["cursor"], async () => {
      throw new MissingOperationError("nothing was handed over");
    });
    await expect(missing).rejects.toBeInstanceOf(MissingOperationError);
  });

  test("an entry the host has switched off is told as not checked, and is no failure", async () => {
    await install("kiro");
    edit(join(home, ".kiro", "settings.json"), (entry) => {
      entry["disabled"] = true;
    });
    const { code, connections } = await check("kiro");
    expect(code).toBe(INSTALL_EXIT.ok);
    expect(connections.map(({ status }) => status)).toEqual(["not checked", "passed"]);
    const human = await runCli(["install", "--check", "--target", "kiro"], { env: envBase() });
    expect(human.stdout).toContain("connection kiro open-second-brain: not checked - ");
  });

  test("the tools are those of the profile the entry's own environment names", async () => {
    await install("cursor");
    edit(join(home, ".cursor", "mcp.json"), (entry) => {
      const args = entry["args"] as string[];
      args.splice(args.indexOf("--tool-profile"), 2);
      entry["env"] = {
        ...(entry["env"] as object),
        OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE: "minimal",
      };
    });
    // The caller names another profile, which the entry's one replaces.
    const { code, connections } = await check("cursor", {
      OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE: "full",
    });
    expect(code).toBe(INSTALL_EXIT.drift);
    expect(connections.map(({ status }) => status)).toEqual(["passed", "passed"]);
  });
});

describe("o2b install --check exit codes distinguish the verify states", () => {
  test("a runtime proved unreachable does not exit 0", () => {
    const code = exitCodeForVerify([row("mcp-unreachable")]);
    expect(code).toBe(INSTALL_EXIT.mcpUnreachable);
    expect(code).not.toBe(INSTALL_EXIT.ok);
  });

  test("unreachable and not-installed are different codes", () => {
    expect(exitCodeForVerify([row("not-installed")])).toBe(INSTALL_EXIT.ok);
    expect(exitCodeForVerify([row("mcp-unreachable")])).not.toBe(
      exitCodeForVerify([row("not-installed")]),
    );
  });

  test("ok alone is success, and drift keeps its historical code", () => {
    expect(exitCodeForVerify([row("ok")])).toBe(INSTALL_EXIT.ok);
    expect(exitCodeForVerify([row("drift")])).toBe(INSTALL_EXIT.drift);
    expect(INSTALL_EXIT.drift).toBe(3);
  });

  test("drift outranks unreachable: the config must be right before liveness means anything", () => {
    expect(exitCodeForVerify([row("mcp-unreachable", "a"), row("drift", "b")])).toBe(
      INSTALL_EXIT.drift,
    );
  });

  test("every exit code is distinct", () => {
    const codes = Object.values(INSTALL_EXIT);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

test("a step that fails after the instruction file changed leaves its copy named", async () => {
  writeFileSync(join(vault, "AGENTS.md"), "# Mes règles\n");
  // The last look of an install at the registered hosts, after every write. In this
  // process, so opencode is the host: the environment alone says where its files are.
  const { defaultRegistry } = await openInstall().adapters();
  const targets = spyOn(defaultRegistry, "targets").mockImplementation(() => {
    throw new Error("the hosts cannot be listed");
  });
  try {
    const args = ["install", "--target", "opencode", "--apply", "--yes", "--config", configPath];
    const env = envBase({ XDG_CONFIG_HOME: join(home, "xdg") });
    const { returncode, stderr } = await baseRunCli(args, { env });
    expect(returncode).toBe(INSTALL_EXIT.runtimeError);
    expect(stderr).toContain("error: the hosts cannot be listed");
    const copies = readdirSync(vault).filter((name) => name.startsWith("AGENTS.md.bak."));
    expect(copies).toHaveLength(1);
    expect(stderr).toContain(`copy of the file as it was: ${join(vault, copies[0]!)}\n`);
  } finally {
    targets.mockRestore();
  }
});

describe("o2b uninstall --target X", () => {
  test("dry-run prints what would be removed but does nothing", async () => {
    await runCli(["install", "--target", "cursor", "--apply", "--yes"], { env: envBase() });
    const r = await runCli(["uninstall", "--target", "cursor"], { env: envBase() });
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("dry-run");
    // file still has O2B keys
    const parsed = JSON.parse(readFileSync(join(home, ".cursor", "mcp.json"), "utf8"));
    expect(parsed.mcpServers["open-second-brain"]).toBeDefined();
  });

  test("--apply removes O2B keys", async () => {
    await runCli(["install", "--target", "cursor", "--apply", "--yes"], { env: envBase() });
    const r = await runCli(["uninstall", "--target", "cursor", "--apply"], { env: envBase() });
    expect(r.returncode).toBe(0);
    const parsed = JSON.parse(readFileSync(join(home, ".cursor", "mcp.json"), "utf8"));
    expect(parsed.mcpServers["open-second-brain"]).toBeUndefined();
    expect(parsed.mcpServers["open-second-brain-writer"]).toBeUndefined();
  });

  test("--target unknown exits 2", async () => {
    const r = await runCli(["uninstall", "--target", "nope", "--apply"], { env: envBase() });
    expect(r.returncode).toBe(2);
  });
});

/**
 * The traced load of the routes that serve the hosts of this machine. Each
 * limit is the figure measured before the host modules took their doors, as
 * `openspec/changes/host-group-doors/evidence.md` records it, or a lower one
 * measured since, and is never raised: a route may load fewer files and not
 * one more.
 */
describe("a host route loads at most the files it loaded before the doors", () => {
  // The fixture config is group-readable; the permission check runs on POSIX only.
  const DOCTOR_EXIT_CODE = IS_WINDOWS ? 0 : 1;
  const ROUTES: ReadonlyArray<{ args: string[]; exitCode: number; limit: number }> = [
    { args: ["--version"], exitCode: 0, limit: 9 },
    { args: ["doctor"], exitCode: DOCTOR_EXIT_CODE, limit: 232 },
    { args: ["doctor", "--readiness"], exitCode: DOCTOR_EXIT_CODE, limit: 472 },
    { args: ["install"], exitCode: 0, limit: 424 },
    { args: ["install", "--check"], exitCode: 0, limit: 424 },
    { args: ["install", "--target", "cursor"], exitCode: 0, limit: 424 },
    { args: ["install", "--target", "cursor", "--apply", "--yes"], exitCode: 0, limit: 449 },
    { args: ["uninstall", "--target", "cursor"], exitCode: 2, limit: 425 },
    { args: ["setup", "--target", "grok", "--timezone", "UTC"], exitCode: 0, limit: 432 },
    { args: ["update"], exitCode: 0, limit: 650 },
    { args: ["init"], exitCode: 0, limit: 503 },
    { args: ["onboarding"], exitCode: 0, limit: 436 },
    { args: ["status"], exitCode: 0, limit: 452 },
    { args: ["aider", "--help"], exitCode: 0, limit: 269 },
    { args: ["brain", "settings", "list"], exitCode: 0, limit: 327 },
    { args: ["brain", "pulse", "--json"], exitCode: 0, limit: 372 },
    { args: ["brain", "note-history", "absent.md"], exitCode: 0, limit: 281 },
  ];
  /** The pulse page server and what only a running page needs. */
  const PAGE_SERVER_FILES = [
    "web-app.ts",
    "web-page.ts",
    "web-port.ts",
    "web-seen-body.ts",
    "web-server.ts",
    "web-write-gate.ts",
  ].map((name) => `src/core/pages/pulse/${name}`);
  let fixture: Fixture;
  beforeAll(() => {
    fixture = makeFixture("o2b-host-loads-");
  });
  afterAll(() => fixture.cleanup());

  for (const { args, exitCode, limit } of ROUTES) {
    test(`o2b ${args.join(" ")}: at most ${limit} files`, () => {
      const copy = copyFixture(fixture);
      try {
        const trace = traceCliRoute(args, envFor(copy), copy.root, ROUTE_NOW_ISO);
        expect([args, trace.exitCode]).toEqual([args, exitCode]);
        // The limit bounds a route that ran, not one that loaded nothing.
        expect(trace.files).toContain("src/cli/main.ts");
        expect(trace.files.length).toBeLessThanOrEqual(limit);
        // The port of the page is a number to write into a unit, not a server to load.
        if (["install", "uninstall", "setup", "update"].includes(args[0]!)) {
          expect(trace.files.filter((file) => PAGE_SERVER_FILES.includes(file))).toEqual([]);
        }
      } finally {
        copy.cleanup();
      }
    });
  }
});
