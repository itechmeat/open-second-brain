import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import { genericAdapter } from "../../../../src/core/install/adapters/generic.ts";
import type { InstallEnv } from "../../../../src/core/install/types.ts";
import { buildPayload } from "../../../../src/core/install/payload.ts";
import { loadInstallBlockSafe } from "../../../helpers/install-settings.ts";
import { manifestOf } from "../fixtures/host-files.ts";

let vault: string;
let home: string;
let stdoutBuf: string[];
let stderrBuf: string[];
let stdout: Writable;
let stderr: Writable;
let env: InstallEnv;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-generic-v-"));
  home = mkdtempSync(join(tmpdir(), "o2b-generic-h-"));
  stdoutBuf = [];
  stderrBuf = [];
  stdout = new Writable({
    write(chunk, _enc, cb) {
      stdoutBuf.push(chunk.toString());
      cb();
    },
  });
  stderr = new Writable({
    write(chunk, _enc, cb) {
      stderrBuf.push(chunk.toString());
      cb();
    },
  });
  env = {
    vault,
    home,
    cwd: home,
    env: {},
    now: new Date("2026-05-20T12:00:00.000Z"),
    loadInstallBlockSafe,
  };
});

afterEach(() => {
  try {
    rmSync(vault, { recursive: true, force: true });
  } catch {}
  try {
    rmSync(home, { recursive: true, force: true });
  } catch {}
});

const payload = buildPayload({
  vault: "/home/u/vault",
  agent_name: "a",
  timezone: "UTC",
});

function applyOpts(extra: Partial<Parameters<typeof genericAdapter.apply>[3]> = {}) {
  return {
    dryRun: false,
    force: false,
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stderr as unknown as NodeJS.WriteStream,
    ...extra,
  };
}

describe("generic adapter", () => {
  test("detect always returns not-installed", () => {
    const r = genericAdapter.detect(env);
    expect(r.target).toBe("generic");
    expect(r.status).toBe("not-installed");
    expect(r.configPath).toBeNull();
  });

  test("plan returns a single print step", () => {
    const p = genericAdapter.plan(payload, env);
    expect(p.target).toBe("generic");
    expect(p.steps.length).toBe(1);
    expect(p.steps[0]!.kind).toBe("print");
  });

  test("apply (default) prints JSON to stdout", () => {
    const plan = genericAdapter.plan(payload, env);
    const result = genericAdapter.apply(plan, payload, env, applyOpts());
    const out = stdoutBuf.join("");
    const parsed = JSON.parse(out);
    expect(parsed.mcpServers["open-second-brain"]).toBeDefined();
    expect(parsed.mcpServers["open-second-brain-writer"]).toBeDefined();
    expect(result.manifest.operation).toBe("print");
    expect(result.manifest.config_path).toBeNull();
  });

  test("apply with --out <path> writes file", () => {
    const outPath = join(home, "out.json");
    const plan = genericAdapter.plan(payload, env);
    const result = genericAdapter.apply(plan, payload, env, applyOpts({ outPath }));
    expect(existsSync(outPath)).toBe(true);
    const raw = readFileSync(outPath, "utf8");
    expect(JSON.parse(raw).mcpServers["open-second-brain"]).toBeDefined();
    expect(result.manifest.config_path).toBe(outPath);
    // stdout should remain empty when file path provided
    expect(stdoutBuf.join("").length).toBe(0);
  });

  test("the other servers of a file named with --out stay, and its bytes are kept beside it", () => {
    const outPath = join(home, "servers.json");
    const before = '{ "mcpServers": { "team": { "command": "x" } }, "theme": "dark" }\n';
    writeFileSync(outPath, before);
    const write = () =>
      genericAdapter.apply(genericAdapter.plan(payload, env), payload, env, applyOpts({ outPath }));
    const { copies } = write();
    const { mcpServers, theme } = JSON.parse(readFileSync(outPath, "utf8"));
    expect([Object.keys(mcpServers), mcpServers.team, theme]).toEqual([
      ["team", "open-second-brain", "open-second-brain-writer"],
      { command: "x" },
      "dark",
    ]);
    expect(copies!.map((copy) => readFileSync(copy, "utf8"))).toEqual([before]);
    expect(write().copies).toBeUndefined();
  });

  test("a YAML file is written over while it holds our servers alone", () => {
    const outPath = join(home, "servers.yaml");
    const write = (vaultPath: string, over: { dryRun?: boolean; force?: boolean } = {}) => {
      const next = buildPayload({ vault: vaultPath, agent_name: "a", timezone: "UTC" });
      const opts = applyOpts({ outPath, format: "yaml", ...over });
      return genericAdapter.apply(genericAdapter.plan(next, env), next, env, opts);
    };
    write("/home/u/former");
    write("/home/u/vault");
    const ours = readFileSync(outPath, "utf8");
    expect(ours).not.toContain("former");
    const theirs = `${ours}  team:\n    command: x\n`;
    writeFileSync(outPath, theirs);
    for (const dryRun of [true, false]) {
      expect(() => write("/home/u/vault", { dryRun })).toThrow(outPath);
    }
    expect(readFileSync(outPath, "utf8")).toBe(theirs);
    const { copies } = write("/home/u/vault", { force: true });
    expect(readFileSync(outPath, "utf8")).toBe(ours);
    expect(copies!.map((copy) => readFileSync(copy, "utf8"))).toEqual([theirs]);
  });

  test.each([true, false])(
    "a folder named with --out is refused by name (dry run: %p)",
    (dryRun) => {
      const run = () =>
        genericAdapter.apply(
          genericAdapter.plan(payload, env),
          payload,
          env,
          applyOpts({ outPath: home, dryRun }),
        );
      expect(run).toThrow(`${home} is a folder`);
    },
  );

  const EDITS = [
    ["json", (text: string) => text.replace('"command":', '"disabled": true,\n      "command":')],
    ["json", (text: string) => text.replace(/"command": "[^"]*"/, '"command": "/mine"')],
    ["json", (text: string) => text.replaceAll("Europe/Paris", "Asia/Tokyo")],
    ["yaml", (text: string) => text.replaceAll("Europe/Paris", "Asia/Tokyo")],
    ["yaml", (text: string) => text.replace("    command:", "    disabled: true\n    command:")],
    ["yaml", (text: string) => text.replace(/ command: .*/, " command: /mine")],
    ["yaml", (text: string) => text.replace("    args:", "    # ask Ann\n    args:")],
  ] as const;
  test.each(EDITS)(
    "%s: an entry of ours the user changed stays until --force: %p",
    (format, edit) => {
      const outPath = join(home, "servers");
      const write = (timezone: string, over: { dryRun?: boolean; force?: boolean } = {}) => {
        const next = buildPayload({ vault: "/home/u/vault", agent_name: "a", timezone });
        const opts = applyOpts({ outPath, format, ...over });
        return genericAdapter.apply(genericAdapter.plan(next, env), next, env, opts);
      };
      write("UTC");
      // What an earlier run wrote is no edit.
      write("Europe/Paris");
      const ours = readFileSync(outPath, "utf8");
      const edited = edit(ours);
      expect(edited).not.toBe(ours);
      writeFileSync(outPath, edited);
      for (const dryRun of [true, false]) {
        expect(() => write("Europe/Paris", { dryRun })).toThrow(outPath);
      }
      expect(readFileSync(outPath, "utf8")).toBe(edited);
      const { copies } = write("Europe/Paris", { force: true });
      expect(readFileSync(outPath, "utf8")).toBe(ours);
      expect(copies!.map((copy) => readFileSync(copy, "utf8"))).toEqual([edited]);
    },
  );

  test("apply with --out - writes to stdout", () => {
    const plan = genericAdapter.plan(payload, env);
    genericAdapter.apply(plan, payload, env, applyOpts({ outPath: "-" }));
    expect(stdoutBuf.join("").length).toBeGreaterThan(0);
  });

  test("apply with format=yaml writes YAML", () => {
    const plan = genericAdapter.plan(payload, env);
    genericAdapter.apply(plan, payload, env, applyOpts({ format: "yaml" }));
    const out = stdoutBuf.join("");
    expect(out).toContain("mcpServers:");
    expect(out).toContain("open-second-brain:");
    expect(() => JSON.parse(out)).toThrow(); // not JSON
  });

  test("apply dryRun does not write the output file", () => {
    const outPath = join(home, "out.json");
    const plan = genericAdapter.plan(payload, env);
    genericAdapter.apply(plan, payload, env, applyOpts({ outPath, dryRun: true }));
    expect(existsSync(outPath)).toBe(false);
  });

  test("verify returns not-installed when no out_path recorded", () => {
    const r = genericAdapter.verify(env);
    expect(r.status).toBe("not-installed");
  });

  test("uninstall reports the path the operator must remove themselves", () => {
    const outPath = join(home, "out.json");
    const plan = genericAdapter.plan(payload, env);
    genericAdapter.apply(plan, payload, env, applyOpts({ outPath }));
    const result = genericAdapter.uninstall(env, applyOpts());
    expect(result.skipped.length).toBeGreaterThan(0);
    // generic must not delete the operator's file
    expect(existsSync(outPath)).toBe(true);
  });

  describe("a seat that only reads", () => {
    const FULL = "open-second-brain";
    const TEAM = { command: "x" };
    let outPath: string;
    beforeEach(() => {
      mkdirSync(join(vault, "Brain"));
      outPath = join(home, "servers.json");
      writeFileSync(outPath, JSON.stringify({ mcpServers: { team: TEAM } }));
    });
    const run = (
      seat?: InstallEnv["seat"],
      over: Parameters<typeof applyOpts>[0] = { outPath },
    ) => {
      const of = { ...env, seat };
      return genericAdapter.apply(genericAdapter.plan(payload, of), payload, of, applyOpts(over));
    };
    const servers = (path = outPath) => JSON.parse(readFileSync(path, "utf8")).mcpServers;
    const recorded = () => JSON.parse(readFileSync(manifestOf(vault), "utf8")).installs.generic;

    test("the file named with --out keeps one entry of ours, and later runs keep it", () => {
      run();
      expect(Object.keys(servers())).toEqual(["team", FULL, "open-second-brain-writer"]);
      run("read-only");
      expect(recorded().read_only).toBe(true);
      for (const seat of [undefined, "read-only", undefined] as const) {
        run(seat);
        expect(Object.keys(servers())).toEqual(["team", FULL]);
        // Windows starts the server through cmd, so its words stand ahead of ours.
        const args = servers()[FULL].args as string[];
        const at = args.indexOf("mcp");
        expect(at).toBeGreaterThanOrEqual(0);
        expect(args[at + 1]).toBe("--read-only");
      }
      expect(recorded().read_only).toBe(true);
      run("writing");
      expect(Object.keys(servers())).toEqual(["team", FULL, "open-second-brain-writer"]);
      expect(servers()[FULL].args).not.toContain("--read-only");
      expect(recorded().read_only).toBeUndefined();
    });

    test("a YAML file keeps one entry of ours, and later runs keep it", () => {
      outPath = join(home, "servers.yaml");
      const yaml = { outPath, format: "yaml" } as const;
      run(undefined, yaml);
      for (const seat of ["read-only", undefined] as const) {
        run(seat, yaml);
        const { mcpServers } = Bun.YAML.parse(readFileSync(outPath, "utf8")) as {
          mcpServers: Record<string, { args: string[] }>;
        };
        expect(Object.keys(mcpServers)).toEqual([FULL]);
        expect(mcpServers[FULL]!.args).toContain("--read-only");
      }
    });

    test("a file that has the one entry tells of the seat where no record does", () => {
      run("read-only");
      genericAdapter.uninstall(env, applyOpts());
      run();
      expect(Object.keys(servers())).toEqual(["team", FULL]);
      expect(recorded().read_only).toBe(true);
    });

    test("what is printed has the one entry, and is no choice of its own", () => {
      run("read-only", {});
      expect(Object.keys(JSON.parse(stdoutBuf.join("")).mcpServers)).toEqual([FULL]);
      expect(recorded().read_only).toBeUndefined();
    });

    test.skipIf(process.platform === "win32")("a device named with --out keeps no choice", () => {
      run("read-only", { outPath: "/dev/null" });
      expect(recorded()).toMatchObject({ config_path: null });
      expect(recorded().read_only).toBeUndefined();
      expect(recorded().owned_paths).toBeUndefined();
    });

    test("a print between two files does not lose the choice", () => {
      run("read-only");
      run(undefined, {});
      expect(Object.keys(JSON.parse(stdoutBuf.join("")).mcpServers)).toEqual([FULL]);
      const another = join(home, "another.json");
      run(undefined, { outPath: another });
      expect(Object.keys(servers(another))).toEqual([FULL]);
    });

    test("an entry of ours the user changed is kept, and the choice with it", () => {
      run();
      const edited = readFileSync(outPath, "utf8").replace("--writer-only", "--writer-only=1");
      writeFileSync(outPath, edited);
      expect(() => run("read-only")).toThrow(/hand-edited/);
      expect(readFileSync(outPath, "utf8")).toBe(edited);
      expect(recorded().read_only).toBeUndefined();
    });

    test("the plan names the seat", () => {
      const shown = (of: InstallEnv) => genericAdapter.plan(payload, of).steps[0]!.preview;
      expect(shown({ ...env, seat: "read-only" })).toContain("read-only seat");
      expect(shown(env)).not.toContain("read-only");
    });
  });
});
