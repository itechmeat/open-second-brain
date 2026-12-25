import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brainConfigPath } from "../../../src/core/brain/paths.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { driftedRegistrations, runUpdate } from "../../../src/core/install/update.ts";
import { createRegistry, defaultRegistry } from "../../../src/core/install/registry.ts";
import { readManifest, recordEntry } from "../../../src/core/install/manifest.ts";
import type {
  InstallAdapter,
  InstallEnv,
  DetectResult,
  InstallPlan,
  ApplyResult,
  VerifyResult,
} from "../../../src/core/install/types.ts";
import { MissingOperationError, type InstallTargetId } from "../../../src/core/paths/index.ts";
import { loadInstallBlockSafe } from "../../helpers/install-settings.ts";

let vault: string;
let home: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-update-"));
  home = mkdtempSync(join(tmpdir(), "o2b-update-home-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(vault, ".open-second-brain"), { recursive: true });
});

afterEach(() => {
  try {
    rmSync(vault, { recursive: true, force: true });
  } catch {}
  try {
    rmSync(home, { recursive: true, force: true });
  } catch {}
});

function makeEnv(): InstallEnv {
  return { vault, home, cwd: process.cwd(), env: {}, now: new Date(), loadInstallBlockSafe };
}

function fakeAdapter(
  target: InstallTargetId,
  status: "installed" | "not-installed" = "installed",
  operation: "json-merge" | "subprocess" = "json-merge",
): InstallAdapter {
  return {
    target,
    label: target,
    // The seam is required on every adapter; a double that answers
    // `null` is a runtime with no session store, which is what a double is.
    sessionPaths(): null {
      return null;
    },
    detect(): DetectResult {
      return { target, status, configPath: `/tmp/${target}-config`, notes: [] };
    },
    plan(): InstallPlan {
      return {
        target,
        steps: [{ kind: operation, path: "/tmp/c.json", preview: "merge" }],
        postNotes: ["restart " + target],
      };
    },
    apply(): ApplyResult {
      return {
        target,
        steps_executed: 1,
        manifest: {
          target,
          applied_at: new Date().toISOString(),
          operation,
          config_path: "/tmp/c.json",
        },
      };
    },
    uninstall() {
      return { target, removed_keys: [], removed_paths: [], skipped: [] };
    },
    verify(): VerifyResult {
      return { target, status: "ok", details: [], fix_hint: null };
    },
  };
}

describe("runUpdate", () => {
  test("skips not-installed targets", () => {
    const reg = createRegistry();
    reg.register(fakeAdapter("cursor", "not-installed"));
    const result = runUpdate(reg, makeEnv(), { dryRun: false, force: false, target: null });
    expect(result.targets.length).toBe(1);
    expect(result.targets[0]!.status).toBe("skipped");
  });

  test("applies when no previous manifest exists", () => {
    const reg = createRegistry();
    reg.register(fakeAdapter("cursor"));
    const result = runUpdate(reg, makeEnv(), { dryRun: false, force: false, target: null });
    expect(result.targets[0]!.status).toBe("applied");
  });

  test("dry-run reports would-apply without applying", () => {
    const reg = createRegistry();
    reg.register(fakeAdapter("cursor"));
    const result = runUpdate(reg, makeEnv(), { dryRun: true, force: false, target: null });
    expect(result.targets[0]!.status).toBe("would-apply");
  });

  test("an operation the caller left out is no error of the host", () => {
    const reg = createRegistry();
    const apply = () => {
      throw new MissingOperationError("the caller left out `read`");
    };
    reg.register({ ...fakeAdapter("cursor"), apply });
    const run = () => runUpdate(reg, makeEnv(), { dryRun: false, force: false, target: null });
    expect(run).toThrow(MissingOperationError);
  });

  test("a host that cannot be looked at is an error of its own, and the others are updated", () => {
    const fail = (): never => {
      throw new Error("the settings of this host cannot be read");
    };
    const reg = createRegistry();
    reg.register({ ...fakeAdapter("cursor"), detect: fail });
    reg.register({ ...fakeAdapter("kiro"), otherBrain: fail });
    reg.register(fakeAdapter("grok"));
    const { targets } = runUpdate(reg, makeEnv(), { dryRun: false, force: false, target: null });
    const told = Object.fromEntries(targets.map(({ target, status }) => [target, status]));
    expect(told).toEqual({ cursor: "error", kiro: "error", grok: "applied" });
    for (const { status, error } of targets) {
      if (status === "error") expect(error).toContain("the settings of this host cannot be read");
    }
  });

  test("the copies are named when the update cannot be recorded", () => {
    const reg = createRegistry();
    const copies = [join(home, "mcp.json.bak.1")];
    const cursor = fakeAdapter("cursor");
    const apply: InstallAdapter["apply"] = (...given) => {
      // The host's file is changed, and from here on the record cannot be written.
      rmSync(join(vault, ".open-second-brain"), { recursive: true });
      writeFileSync(join(vault, ".open-second-brain"), "");
      return { ...cursor.apply(...given), copies };
    };
    reg.register({ ...cursor, apply });
    const { targets } = runUpdate(reg, makeEnv(), { dryRun: false, force: false, target: null });
    expect(targets[0]).toMatchObject({ status: "error", copies });
  });

  test("a host that is up to date stays so when its missing hash cannot be kept", () => {
    const reg = createRegistry();
    const cursor = fakeAdapter("cursor");
    let recorded = false;
    const apply: InstallAdapter["apply"] = (...given) => {
      const done = cursor.apply(...given);
      if (!recorded) return done;
      rmSync(join(vault, ".open-second-brain"), { recursive: true });
      writeFileSync(join(vault, ".open-second-brain"), "");
      return { ...done, manifest: { ...done.manifest, written: { "our entry": "0".repeat(64) } } };
    };
    reg.register({ ...cursor, apply });
    const again = () =>
      runUpdate(reg, makeEnv(), { dryRun: false, force: false, target: null }).targets[0]!;
    expect(again().status).toBe("applied");
    recorded = true;
    expect(again()).toMatchObject({ status: "up-to-date", reason: "payload unchanged" });
  });

  test("skips when payload hash is unchanged", () => {
    const reg = createRegistry();
    reg.register(fakeAdapter("cursor"));
    const env = makeEnv();

    const first = runUpdate(reg, env, { dryRun: false, force: false, target: null });
    expect(first.targets[0]!.status).toBe("applied");

    const second = runUpdate(reg, env, { dryRun: false, force: false, target: null });
    expect(second.targets[0]!.status).toBe("up-to-date");
    expect(second.targets[0]!.reason).toBe("payload unchanged");
  });

  test("--force bypasses hash-skip", () => {
    const reg = createRegistry();
    reg.register(fakeAdapter("cursor"));
    const env = makeEnv();

    const first = runUpdate(reg, env, { dryRun: false, force: false, target: null });
    expect(first.targets[0]!.status).toBe("applied");

    const forced = runUpdate(reg, env, { dryRun: false, force: true, target: null });
    expect(forced.targets[0]!.status).toBe("applied");
  });

  test("a changed tool profile is not 'payload unchanged'", () => {
    // The hash used to be taken over the CANONICAL payload - vault, agent
    // name, timezone - and the host dimensions (`--tool-profile`,
    // `--host-target`) are added afterwards, by `payloadForHost`, which
    // `runUpdate` never called. So an operator who changed
    // `install.tool_profile` in the committed `_brain.yaml` got
    // "up-to-date, payload unchanged" from `o2b update` while
    // `o2b install --check` reported drift on the same target, and a
    // 110-tool registration stayed under Cursor's 40-tool ceiling.
    const reg = createRegistry();
    reg.register(fakeAdapter("cursor"));
    const env = makeEnv();

    expect(
      runUpdate(reg, env, { dryRun: false, force: false, target: null }).targets[0]!.status,
    ).toBe("applied");
    expect(
      runUpdate(reg, env, { dryRun: false, force: false, target: null }).targets[0]!.status,
    ).toBe("up-to-date");

    atomicWriteFileSync(
      brainConfigPath(vault),
      'schema_version: 1\ninstall:\n  tool_profile: "minimal"\n',
    );
    const after = runUpdate(reg, env, { dryRun: false, force: false, target: null });
    expect(`${after.targets[0]!.status}: ${after.targets[0]!.reason ?? ""}`).toBe("applied: ");
  });

  test("an unreadable _brain.yaml is an error on that target, not a crash", () => {
    // The settings ladder REFUSES an unparsable vault config rather than
    // regenerating a default. `runUpdate` reports it per target, so the
    // other targets in the same run still get their status.
    const reg = createRegistry();
    reg.register(fakeAdapter("cursor"));
    atomicWriteFileSync(
      brainConfigPath(vault),
      "schema_version: 1\ninstall:\n  tool_profile: [x\n",
    );
    const result = runUpdate(reg, makeEnv(), { dryRun: false, force: false, target: null });
    expect(result.targets[0]!.status).toBe("error");
    expect(result.targets[0]!.error ?? "").toContain(brainConfigPath(vault));
  });

  test("payload_hash stored in install.lock.json after apply", () => {
    const reg = createRegistry();
    reg.register(fakeAdapter("cursor"));
    const env = makeEnv();

    runUpdate(reg, env, { dryRun: false, force: false, target: null });

    const manifest = readManifest(env.vault);
    const entry = manifest.installs["cursor"];
    expect(entry).toBeDefined();
    expect(entry!.payload_hash).toBeDefined();
    expect(entry!.payload_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("reapplies hashless registry entries even when presence verification succeeds", () => {
    const reg = createRegistry();
    reg.register(fakeAdapter("codex", "installed", "subprocess"));
    const env: InstallEnv = {
      ...makeEnv(),
      origin: {
        kind: "registry",
        root: join(home, "node_modules", "open-second-brain"),
        version: "2.0.1",
      },
    };
    recordEntry(env, {
      target: "codex",
      applied_at: "2026-05-20T12:00:00.000Z",
      operation: "subprocess",
      config_path: join(home, "cursor.json"),
    });

    const result = runUpdate(reg, env, { dryRun: false, force: false, target: null });

    expect(result.targets[0]!.status).toBe("applied");
    expect(readManifest(vault).installs.codex?.payload_hash).toBeDefined();
  });
});

describe("a registration an earlier version wrote", () => {
  beforeAll(async () => (await openInstall().adapters()).registerAllAdapters());

  const FLAGS = /--(?:no-install|(?:config|env-file|tsconfig-override)=[^\s"]+)/;
  const files = () => [
    join(home, ".grok", "config.toml"),
    join(home, ".grok", "hooks", "open-second-brain.json"),
  ];

  /** Grok registered by an update, then with the commands of a version without the flags. */
  function oldGrok(): { reg: ReturnType<typeof createRegistry>; env: InstallEnv } {
    mkdirSync(join(home, ".grok"), { recursive: true });
    const reg = createRegistry();
    reg.register(defaultRegistry.list().find((adapter) => adapter.target === "grok")!);
    const env = makeEnv();
    const options = { dryRun: false, force: false, target: null };
    writeFileSync(join(home, ".grok", "config.toml"), "[mcp_servers.open-second-brain]\n");
    expect(runUpdate(reg, env, { ...options, force: true }).targets[0]!.status).toBe("applied");
    for (const file of files()) {
      const text = readFileSync(file, "utf8");
      expect(text).toMatch(FLAGS);
      const old = text
        .replaceAll("deps-bootstrap.ts", "main.ts")
        .replace(/"--(?:no-install|(?:config|env-file|tsconfig-override)=[^"]+)",?\s*/g, "")
        .replace(/--(?:no-install|(?:config|env-file|tsconfig-override|preload)=[^\s"]+) /g, "");
      expect(old).not.toMatch(FLAGS);
      writeFileSync(file, old);
    }
    // Such a version kept no hash of what it wrote.
    recordEntry(env, { ...readManifest(vault).installs["grok"]!, written: undefined });
    return { reg, env };
  }

  test("is written again, though the payload is the same", () => {
    const { reg, env } = oldGrok();
    const again = () => runUpdate(reg, env, { dryRun: false, force: false, target: null });
    expect(again().targets[0]!.status).toBe("applied");
    for (const file of files()) expect(readFileSync(file, "utf8")).toMatch(FLAGS);
    expect(again().targets[0]!).toMatchObject({
      status: "up-to-date",
      reason: "payload unchanged",
    });
  });

  test("is named as drifted until it is written again", () => {
    const { reg, env } = oldGrok();
    expect(driftedRegistrations(reg, env).map((found) => found.target)).toEqual(["grok"]);
    runUpdate(reg, env, { dryRun: false, force: false, target: null });
    expect(driftedRegistrations(reg, env)).toEqual([]);
  });

  test("a host that is gone from the machine is not named", () => {
    const { reg, env } = oldGrok();
    rmSync(join(home, ".grok"), { recursive: true });
    expect(driftedRegistrations(reg, env)).toEqual([]);
  });
});
