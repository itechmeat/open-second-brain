/**
 * `HOST_PAYLOAD_TARGETS` against the artifacts the ten adapters write.
 *
 * The set answers one question - "does this target's generated
 * registration carry the host dimensions" - and three surfaces read it:
 * `payloadForHost` (which refuses a non-member), `o2b update`'s payload
 * hash, and `--friction`'s tool-profile cell. A declaration read by three
 * surfaces and checked by none would be a fourth place for the routing to
 * drift from what is claimed about it, which is the shape of defect this
 * release exists to remove.
 *
 * So the check is BEHAVIOURAL, not a re-listing: every adapter is applied
 * for real into a temporary home, every file it leaves is read back, and
 * the set of targets whose artifact mentions `--host-target` is required
 * to equal the declared set. A target that stopped routing through
 * `payloadForHost`, or started, moves in the measurement rather than in a
 * literal somebody has to remember to edit.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import { registerAllAdapters } from "../../../src/core/install/adapters/all.ts";
import {
  resetCodexRunner,
  setCodexRunner,
  type CodexRunner,
} from "../../../src/core/install/adapters/codex.ts";
import {
  resetCopilotRunner,
  setCopilotRunner,
  type CopilotRunner,
} from "../../../src/core/install/adapters/copilot-cli.ts";
import {
  carriesHostDimensions,
  HOST_PAYLOAD_TARGETS,
  HOST_TARGET_FLAG,
  payloadAsWritten,
  payloadForHost,
  writtenToolProfile,
  ownCommand,
  ownEntries,
  readsOnly,
  READ_ONLY_FLAG,
  serversOf,
} from "../../../src/core/install/payload-host.ts";
import { buildPayload } from "../../../src/core/install/payload.ts";
import {
  INSTALL_TARGET_IDS,
  O2B_KEY_FULL,
  O2B_KEY_WRITER,
  type InstallTargetId,
} from "../../../src/core/paths/index.ts";
import type { ApplyOpts, InstallEnv } from "../../../src/core/install/types.ts";
import { loadInstallBlockSafe } from "../../helpers/install-settings.ts";
import { manifestOf, put } from "./fixtures/host-files.ts";

let vault: string;
let home: string;

/**
 * Both subprocess seams are pinned absent, so every adapter takes its FILE
 * path and leaves something on disk to read. Left on their defaults they
 * would spawn the operator's real host binaries against the operator's
 * real registrations - and the subprocess branches would then leave
 * nothing under `home` for the sweep below to find.
 */
const ABSENT_CODEX: CodexRunner = {
  available: () => false,
  run: () => ({ exitCode: 1, stdout: "", stderr: "codex is not on PATH" }),
};

const ABSENT_COPILOT: CopilotRunner = {
  available: () => false,
  run: () => ({ exitCode: 1, stdout: "", stderr: "copilot is not on PATH" }),
  list: () => ({ ok: false, names: [] }),
};

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-payload-host-v-"));
  home = mkdtempSync(join(tmpdir(), "o2b-payload-host-h-"));
  setCodexRunner(ABSENT_CODEX);
  setCopilotRunner(ABSENT_COPILOT);
});

afterEach(() => {
  resetCodexRunner();
  resetCopilotRunner();
  for (const dir of [vault, home]) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // temp cleanup is best-effort
    }
  }
});

function sink(): NodeJS.WriteStream {
  return new Writable({
    write(_chunk, _enc, cb) {
      cb();
    },
  }) as unknown as NodeJS.WriteStream;
}

function installEnv(): InstallEnv {
  return {
    vault,
    home,
    cwd: home,
    env: { VAULT_AGENT_NAME: "claude-vps", VAULT_TIMEZONE: "UTC" },
    now: new Date("2026-08-16T12:00:00.000Z"),
    loadInstallBlockSafe,
  };
}

/** Every regular file under `dir`, following no symlink. */
function filesUnder(dir: string): ReadonlyArray<string> {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      out.push(...filesUnder(path));
      continue;
    }
    if (statSync(path).isFile()) out.push(path);
  }
  return out;
}

/**
 * Apply `target` into the temporary home and return everything it wrote.
 *
 * `generic` prints rather than installing, so it is given an explicit
 * `--out` inside the same home; without one it writes to stdout and the
 * sweep would report it as carrying nothing for the wrong reason.
 */
function artifactsAfterApply(target: InstallTargetId): string {
  const adapter = registerAllAdapters().get(target)!;
  const env = installEnv();
  const payload = buildPayload({ vault, agent_name: "claude-vps", timezone: "UTC" });
  const opts: ApplyOpts = {
    dryRun: false,
    force: false,
    stdout: sink(),
    stderr: sink(),
    outPath: join(home, "generic-payload.json"),
    piSkillDir: join(home, "pi-skills"),
  };
  adapter.apply(adapter.plan(payload, env), payload, env, opts);
  return filesUnder(home)
    .map((file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return "";
      }
    })
    .join("\n");
}

describe("the declared set is the set that actually writes host dimensions", () => {
  test("the population is the whole registry, so neither direction can be empty", () => {
    expect(INSTALL_TARGET_IDS.length).toBe(registerAllAdapters().list().length);
    expect(HOST_PAYLOAD_TARGETS.size).toBeGreaterThan(0);
    expect(HOST_PAYLOAD_TARGETS.size).toBeLessThan(INSTALL_TARGET_IDS.length);
  });

  test("an applied artifact carries --host-target exactly when the set says so", () => {
    const measured: string[] = [];
    for (const target of INSTALL_TARGET_IDS) {
      if (artifactsAfterApply(target).includes(HOST_TARGET_FLAG)) measured.push(target);
      // Each target gets a clean home, so one adapter's artifact cannot be
      // credited to the next.
      rmSync(home, { recursive: true, force: true });
      home = mkdtempSync(join(tmpdir(), "o2b-payload-host-h-"));
    }
    expect(measured.toSorted()).toEqual([...HOST_PAYLOAD_TARGETS].toSorted());
  });

  test("a target outside the set is refused by name rather than silently transformed", () => {
    // The other direction of the same claim: an adapter that started
    // routing an undeclared target through here would fail loudly instead
    // of leaving the declaration quietly wrong.
    let message = "";
    try {
      payloadForHost(
        "generic",
        buildPayload({ vault, agent_name: "claude-vps", timezone: "UTC" }),
        installEnv(),
      );
    } catch (exc) {
      message = (exc as Error).message;
    }
    expect(message).toContain("generic");
    expect(message).toContain("HOST_PAYLOAD_TARGETS");
  });
});

describe("what update hashes is what gets written", () => {
  test("a member's hashed payload carries the dimensions", () => {
    const payload = buildPayload({ vault, agent_name: "claude-vps", timezone: "UTC" });
    const written = payloadAsWritten("cursor", payload, installEnv());
    expect(written.full.args).toContain(HOST_TARGET_FLAG);
    expect(written).toEqual(payloadForHost("cursor", payload, installEnv()));
  });

  test("a non-member's hashed payload is the canonical one, unchanged", () => {
    const payload = buildPayload({ vault, agent_name: "claude-vps", timezone: "UTC" });
    expect(payloadAsWritten("generic", payload, installEnv())).toEqual(payload);
  });
});

describe("the profile question distinguishes its two nulls", () => {
  test("a target that writes no command line answers null for the whole question", () => {
    for (const target of INSTALL_TARGET_IDS.filter((t) => !carriesHostDimensions(t))) {
      expect(`${target}: ${writtenToolProfile(target, installEnv())}`).toBe(`${target}: null`);
    }
  });

  test("a target with no declared profile answers a resolution whose value is null", () => {
    const resolved = writtenToolProfile("kiro", installEnv());
    expect(resolved).not.toBeNull();
    expect(resolved!.value).toBeNull();
    expect(resolved!.origin).toBe("default");
  });
});

describe("a command is ours by the program and what stands behind it", () => {
  const ARGS = ["run", "/opt/open-second-brain/bin/o2b.js", "mcp", "--vault", "/srv/brain"];
  test.each([
    ["/usr/local/bin/bun", true],
    ["C:\\Users\\u\\bun.exe", true],
    ["/home/u/bin/bun-with-proxy", false],
    ["/home/u/bin/bunny", false],
  ])("%s", (command, ours) => {
    expect(ownCommand(command, ARGS)).toBe(ours);
  });

  test.each([
    ["behind mcp", ["mcp", READ_ONLY_FLAG, "--vault", "/srv/brain"], true],
    ["at the end", ["mcp", "--vault", "/srv/brain", READ_ONLY_FLAG], true],
    ["before mcp", [READ_ONLY_FLAG, "mcp", "--vault", "/srv/brain"], false],
    ["beside a flag of the user", ["mcp", READ_ONLY_FLAG, "--verbose"], false],
  ])("the flag of a seat that only reads, %s", (_name, args, ours) => {
    expect(ownCommand("o2b", args)).toBe(ours);
  });
});

describe("the seat of a program", () => {
  const OF_VAULT = () => ["--vault", vault];
  const payload = (origin?: InstallEnv["origin"], platform = "linux") =>
    buildPayload({ vault, agent_name: "claude-vps", timezone: "UTC", origin }, platform);
  const record = (read_only?: true): void => {
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const kiro = {
      target: "kiro",
      applied_at: "2026-08-16T12:00:00.000Z",
      operation: "json-merge",
      config_path: join(home, ".kiro", "settings.json"),
      ...(read_only && { read_only }),
    };
    put(manifestOf(vault), JSON.stringify({ schema_version: 1, installs: { kiro } }));
  };
  const written = (over: Partial<InstallEnv> = {}, ...registered: string[][]) =>
    payloadForHost("kiro", payload(), { ...installEnv(), ...over }, () =>
      registered.map((args) => ({ command: "o2b", args })),
    );

  test("a writing one holds the two entries of before", () => {
    const { full, writer } = written();
    expect(full.args).toEqual(["mcp", ...OF_VAULT(), HOST_TARGET_FLAG, "kiro"]);
    expect(writer!.args).toEqual(["mcp", "--writer-only", ...OF_VAULT(), HOST_TARGET_FLAG, "kiro"]);
    expect(serversOf({ full, writer })).toEqual([
      [O2B_KEY_FULL, full],
      [O2B_KEY_WRITER, writer!],
    ]);
  });

  test("a reading one holds one entry, which names the flag", () => {
    const narrow = written({ seat: "read-only" });
    expect(narrow.writer).toBeNull();
    expect(narrow.full).toEqual({
      ...payload().full,
      args: ["mcp", READ_ONLY_FLAG, ...OF_VAULT(), HOST_TARGET_FLAG, "kiro"],
    });
    expect(serversOf(narrow)).toEqual([[O2B_KEY_FULL, narrow.full]]);
  });

  test.each([
    ["cmd of Windows", undefined, "win32", ["/d", "/c", "o2b"]],
    [
      "Bun on the installed package",
      { kind: "registry", root: "/opt/open-second-brain", version: "2.7.0" } as const,
      "linux",
      null,
    ],
  ])("the flag stands behind mcp in a command of %s", (_name, origin, platform, head) => {
    const canonical = payload(origin, platform);
    const env: InstallEnv = { ...installEnv(), seat: "read-only" };
    const { args } = payloadForHost("kiro", canonical, env).full;
    const at = args.indexOf("mcp");
    expect(args[at + 1]).toBe(READ_ONLY_FLAG);
    expect(args.filter((arg) => arg === READ_ONLY_FLAG)).toHaveLength(1);
    expect(args.slice(0, at)).toEqual(head ?? canonical.full.args.slice(0, at));
  });

  test("the record tells it to a run that names none, and a named one wins", () => {
    record(true);
    expect(written().writer).toBeNull();
    expect(written({ seat: "writing" }).writer).not.toBeNull();
    record();
    expect(written().writer).not.toBeNull();
    expect(written({ seat: "read-only" }).writer).toBeNull();
  });

  test("an entry of ours in the file tells it where the record does not", () => {
    const reading = ["mcp", READ_ONLY_FLAG, "--vault", "/srv/another"];
    expect(written({}, reading).writer).toBeNull();
    record();
    expect(written({}, reading).writer).toBeNull();
    expect(written({ seat: "writing" }, reading).writer).not.toBeNull();
    // Another program with such a flag, and an entry of ours without it, tell nothing.
    expect(written({}, ["serve", READ_ONLY_FLAG], ["mcp"]).writer).not.toBeNull();
    // Nor does the flag as the value of another one.
    expect(written({}, ["mcp", "--vault", READ_ONLY_FLAG]).writer).not.toBeNull();
  });

  test("readsOnly gives the answer the payload follows", () => {
    expect(readsOnly("kiro", installEnv())).toBe(false);
    record(true);
    expect(readsOnly("kiro", installEnv())).toBe(true);
    expect(readsOnly("cursor", installEnv())).toBe(false);
    expect(readsOnly("kiro", { ...installEnv(), seat: "writing" })).toBe(false);
  });

  test("the hash of an update is over the entries of the seat, without host dimensions too", () => {
    const env: InstallEnv = { ...installEnv(), seat: "read-only" };
    expect(payloadAsWritten("kiro", payload(), env)).toEqual(
      payloadForHost("kiro", payload(), env),
    );
    const { full, writer } = payloadAsWritten("generic", payload(), env);
    expect(writer).toBeNull();
    expect(full.args).toEqual(["mcp", READ_ONLY_FLAG, ...OF_VAULT()]);
  });

  test("the entries of either seat are ours together, any other set is not", () => {
    const [writing, reading] = [written(), written({ seat: "read-only" })];
    const entries = (...of: ReadonlyArray<readonly [string, object | null]>) =>
      ownEntries(Object.fromEntries(of) as Parameters<typeof ownEntries>[0]);
    expect(entries(...serversOf(writing))).toBe(true);
    expect(entries(...serversOf(reading))).toBe(true);
    expect(entries()).toBe(false);
    expect(entries([O2B_KEY_FULL, writing.full])).toBe(false);
    expect(entries([O2B_KEY_WRITER, writing.writer])).toBe(false);
    expect(entries([O2B_KEY_FULL, reading.full], [O2B_KEY_WRITER, writing.writer])).toBe(false);
    const foreign = { ...writing.writer!, command: "/home/u/bin/with-proxy" };
    expect(entries([O2B_KEY_FULL, writing.full], [O2B_KEY_WRITER, foreign])).toBe(false);
  });
});
