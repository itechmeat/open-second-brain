import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import { freezeVault, unfreezeVault } from "../../../../src/core/brain/policy/freeze.ts";
import { VaultFrozenError } from "../../../../src/core/store/freeze-gate.ts";
import { aiderAdapter } from "../../../../src/core/install/adapters/aider.ts";
import { buildPayload } from "../../../../src/core/install/payload.ts";
import { manifestPath, readManifest } from "../../../../src/core/install/manifest.ts";
import { InstallError } from "../../../../src/core/install/types.ts";
import { CoreFolderError } from "../../../../src/core/path-safety.ts";
import { hasManagedBlock, extractManagedBlock } from "../../../../src/core/paths/index.ts";

let vault: string;
let home: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-aider-v-"));
  home = mkdtempSync(join(tmpdir(), "o2b-aider-h-"));
});
afterEach(() => {
  for (const p of [vault, home]) {
    try {
      rmSync(p, { recursive: true, force: true });
    } catch {}
  }
});

function env(now = new Date("2026-05-20T12:00:00.000Z"), envVars: Record<string, string> = {}) {
  return { vault, home, cwd: home, env: envVars, now };
}

function applyOpts(overrides: Record<string, unknown> = {}) {
  const sink = new Writable({
    write(_c, _e, cb) {
      cb();
    },
  });
  return {
    dryRun: false,
    force: false,
    stdout: sink as unknown as NodeJS.WriteStream,
    stderr: sink as unknown as NodeJS.WriteStream,
    ...overrides,
  };
}

function aiderConfPath() {
  return join(home, ".aider.conf.yml");
}

const payload = buildPayload({ vault: "/v", agent_name: "claude-vps", timezone: "UTC" });

describe("aider adapter", () => {
  test("detect on clean home returns not-installed at default path", () => {
    const r = aiderAdapter.detect(env());
    expect(r.status).toBe("not-installed");
    expect(r.configPath).toBe(aiderConfPath());
  });

  test("with no vault, plan and apply refuse instead of using a relative sidecar path", () => {
    const noVault = { ...env(), vault: "" };
    for (const run of [
      () => aiderAdapter.plan(payload, noVault),
      () => aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, noVault, applyOpts()),
    ]) {
      let err: unknown;
      try {
        run();
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(InstallError);
      expect((err as InstallError).kind).toBe("config-missing");
      expect((err as InstallError).hint).toContain("--vault");
    }
    expect(existsSync(aiderConfPath())).toBe(false);
  });

  test("apply creates ~/.aider.conf.yml with managed block + sidecar context file", () => {
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    expect(existsSync(aiderConfPath())).toBe(true);
    const conf = readFileSync(aiderConfPath(), "utf8");
    expect(hasManagedBlock(conf)).toBe(true);
    const body = extractManagedBlock(conf);
    expect(body).toContain("read:");
    const sidecarPath = join(vault, ".open-second-brain", "aider-context.md");
    expect(existsSync(sidecarPath)).toBe(true);
    const sidecar = readFileSync(sidecarPath, "utf8");
    expect(sidecar).toContain("@claude-vps");
    expect(sidecar).toContain(vault);
    expect(readManifest(vault).installs.aider).toBeDefined();
  });

  test("a folder of ours that leads into the version control folder gets no context file", () => {
    const git = join(vault, ".git");
    mkdirSync(git);
    symlinkSync(git, join(vault, ".open-second-brain"), "junction");
    const plan = aiderAdapter.plan(payload, env());
    for (const dryRun of [true, false]) {
      expect(() => aiderAdapter.apply(plan, payload, env(), applyOpts({ dryRun }))).toThrow(
        CoreFolderError,
      );
    }
    expect(readdirSync(git)).toEqual([]);
    expect(existsSync(aiderConfPath())).toBe(false);
    expect(readManifest(vault).installs.aider).toBeUndefined();
    // Nor is a file of that name taken from there.
    writeFileSync(join(git, "aider-context.md"), "mine\n");
    const { removed_paths, skipped } = aiderAdapter.uninstall(env(), {
      ...applyOpts(),
      fromSnippet: true,
    });
    expect(removed_paths).toEqual([]);
    expect(skipped.map(([, why]) => why)).toContainEqual(
      expect.stringContaining("version control"),
    );
    expect(readdirSync(git)).toEqual(["aider-context.md"]);
  });

  test("re-apply is idempotent (managed-block + sidecar bytes unchanged)", () => {
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    const conf1 = readFileSync(aiderConfPath(), "utf8");
    const sidecarPath = join(vault, ".open-second-brain", "aider-context.md");
    const side1 = readFileSync(sidecarPath, "utf8");
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    expect(readFileSync(aiderConfPath(), "utf8")).toBe(conf1);
    expect(readFileSync(sidecarPath, "utf8")).toBe(side1);
  });

  test("preserves user-authored config above and below the managed block", () => {
    const userConf = "# user config\nmodel: gpt-4o-mini\nedit-format: diff\n";
    writeFileSync(aiderConfPath(), userConf);
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    const conf = readFileSync(aiderConfPath(), "utf8");
    expect(conf.startsWith("# user config\nmodel: gpt-4o-mini\nedit-format: diff\n")).toBe(true);
    expect(hasManagedBlock(conf)).toBe(true);
  });

  test("uninstall removes managed block + sidecar file, drops manifest entry", () => {
    const userConf = "model: gpt-4o-mini\n";
    writeFileSync(aiderConfPath(), userConf);
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    aiderAdapter.uninstall(env(), applyOpts());

    const conf = readFileSync(aiderConfPath(), "utf8");
    expect(hasManagedBlock(conf)).toBe(false);
    expect(conf).toContain("model: gpt-4o-mini");
    expect(existsSync(join(vault, ".open-second-brain", "aider-context.md"))).toBe(false);
    expect(readManifest(vault).installs.aider).toBeUndefined();
  });

  test("uninstall without manifest entry throws manifest-missing", () => {
    writeFileSync(aiderConfPath(), "# top\n");
    try {
      aiderAdapter.uninstall(env(), applyOpts());
      expect.unreachable("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(InstallError);
      expect((err as InstallError).kind).toBe("manifest-missing");
    }
  });

  test("verify reports ok after install", () => {
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    expect(aiderAdapter.verify(env()).status).toBe("ok");
  });

  test("verify reports drift when sidecar context file removed", () => {
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    rmSync(join(vault, ".open-second-brain", "aider-context.md"), { force: true });
    expect(aiderAdapter.verify(env()).status).toBe("drift");
  });

  test("hand-edited block + mtime newer → apply refuses without --force", () => {
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    // Tamper with managed block
    const conf = readFileSync(aiderConfPath(), "utf8");
    const tampered = conf.replace(/aider-context\.md/g, "TAMPERED");
    writeFileSync(aiderConfPath(), tampered);
    const future = new Date("2026-05-20T13:00:00.000Z");
    utimesSync(aiderConfPath(), future, future);

    try {
      aiderAdapter.apply(
        aiderAdapter.plan(payload, env(new Date("2026-05-20T13:05:00.000Z"))),
        payload,
        env(new Date("2026-05-20T13:05:00.000Z")),
        applyOpts(),
      );
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(InstallError);
      expect((err as InstallError).kind).toBe("user-modified-block");
    }
  });

  test("AIDER_CONFIG env var overrides config path", () => {
    const custom = mkdtempSync(join(tmpdir(), "o2b-aider-custom-"));
    const customConf = join(custom, "my-aider.yml");
    const e = env(new Date(), { AIDER_CONFIG: customConf });
    aiderAdapter.apply(aiderAdapter.plan(payload, e), payload, e, applyOpts());
    expect(existsSync(customConf)).toBe(true);
    try {
      rmSync(custom, { recursive: true, force: true });
    } catch {}
  });

  test("apply refuses a frozen vault before writing the sidecar, then writes it when healthy", () => {
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const sidecarPath = join(vault, ".open-second-brain", "aider-context.md");
    freezeVault(vault, { agent: "@test", deviceProvider: () => "dev-a", reason: "hold" });
    expect(() =>
      aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts()),
    ).toThrow(VaultFrozenError);
    expect(existsSync(sidecarPath)).toBe(false);
    expect(existsSync(aiderConfPath())).toBe(false);
    expect(existsSync(manifestPath(vault))).toBe(false);
    unfreezeVault(vault, { agent: "@test" });
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    expect(existsSync(sidecarPath)).toBe(true);
    expect(readFileSync(sidecarPath, "utf8")).toContain("@claude-vps");
    expect(existsSync(aiderConfPath())).toBe(true);
    expect(readManifest(vault).installs.aider).toBeDefined();
  });

  test("uninstall refuses a frozen vault before removing the sidecar, then removes it when healthy", () => {
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const sidecarPath = join(vault, ".open-second-brain", "aider-context.md");
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    const sidecarBytes = readFileSync(sidecarPath, "utf8");
    const confBytes = readFileSync(aiderConfPath(), "utf8");
    freezeVault(vault, { agent: "@test", deviceProvider: () => "dev-a", reason: "hold" });
    expect(() => aiderAdapter.uninstall(env(), applyOpts())).toThrow(VaultFrozenError);
    expect(readFileSync(sidecarPath, "utf8")).toBe(sidecarBytes);
    expect(readFileSync(aiderConfPath(), "utf8")).toBe(confBytes);
    expect(readManifest(vault).installs.aider).toBeDefined();
    unfreezeVault(vault, { agent: "@test" });
    aiderAdapter.uninstall(env(), applyOpts());
    expect(existsSync(sidecarPath)).toBe(false);
    expect(hasManagedBlock(readFileSync(aiderConfPath(), "utf8"))).toBe(false);
    expect(readManifest(vault).installs.aider).toBeUndefined();
  });

  test("a dry run previews a frozen vault and changes nothing", () => {
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const sidecarPath = join(vault, ".open-second-brain", "aider-context.md");
    aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
    const before = [
      readFileSync(sidecarPath, "utf8"),
      readFileSync(aiderConfPath(), "utf8"),
      readFileSync(manifestPath(vault), "utf8"),
    ];
    freezeVault(vault, { agent: "@test", deviceProvider: () => "dev-a", reason: "hold" });
    expect(() =>
      aiderAdapter.apply(
        aiderAdapter.plan(payload, env()),
        payload,
        env(),
        applyOpts({ dryRun: true }),
      ),
    ).not.toThrow();
    expect(() => aiderAdapter.uninstall(env(), applyOpts({ dryRun: true }))).not.toThrow();
    expect([
      readFileSync(sidecarPath, "utf8"),
      readFileSync(aiderConfPath(), "utf8"),
      readFileSync(manifestPath(vault), "utf8"),
    ]).toEqual(before);
  });

  // The first is YAML that Aider loads and the built-in parser refuses.
  const unjudged = {
    "a flow list at the first column": "alias: [\nfast:small,\nslow:large\n]\n",
    "an unclosed string": 'model: "small\n',
  };
  for (const [name, original] of Object.entries(unjudged)) {
    test(`${name}: install keeps the text and uninstall gives it back`, () => {
      writeFileSync(aiderConfPath(), original);
      aiderAdapter.apply(aiderAdapter.plan(payload, env()), payload, env(), applyOpts());
      const conf = readFileSync(aiderConfPath(), "utf8");
      expect(conf.startsWith(original)).toBe(true);
      expect(hasManagedBlock(conf)).toBe(true);
      aiderAdapter.uninstall(env(), applyOpts());
      expect(readFileSync(aiderConfPath(), "utf8")).toBe(original);
    });
  }
});
