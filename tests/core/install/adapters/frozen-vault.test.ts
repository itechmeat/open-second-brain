/**
 * Every install adapter refuses a guarded vault before its first write to
 * the host: the manifest write is guarded, and an adapter that wrote the
 * host configuration first would leave a host entry the manifest does not
 * record (install) or a manifest entry for a host entry already gone
 * (uninstall). The guard runs first, so a refused call leaves the host
 * home exactly as it found it.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { Writable } from "node:stream";

import { freezeVault, unfreezeVault } from "../../../../src/core/brain/policy/freeze.ts";
import { VaultFrozenError } from "../../../../src/core/brain/freeze-marker.ts";
import { registerAllAdapters } from "../../../../src/core/install/adapters/all.ts";
import { manifestPath } from "../../../../src/core/install/manifest.ts";
import { buildPayload } from "../../../../src/core/install/payload.ts";
import type { ApplyOpts, InstallEnv } from "../../../../src/core/install/types.ts";
import { loadInstallBlockSafe } from "../../../helpers/install-settings.ts";

let vault: string;
let home: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-frozen-install-v-"));
  home = mkdtempSync(join(tmpdir(), "o2b-frozen-install-h-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  freezeVault(vault, { agent: "@test", deviceProvider: () => "dev-a", reason: "hold" });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

function installEnv(): InstallEnv {
  return {
    vault,
    home,
    cwd: home,
    env: { VAULT_AGENT_NAME: "claude-vps", VAULT_TIMEZONE: "UTC" },
    now: new Date("2026-05-20T12:00:00.000Z"),
    loadInstallBlockSafe,
  };
}

function applyOpts(): ApplyOpts {
  const sink = new Writable({
    write(_chunk, _enc, cb) {
      cb();
    },
  });
  return { dryRun: false, force: false, stdout: sink, stderr: sink };
}

/**
 * Adapters whose apply may start the host's own command line tool when it
 * is on the path; a test seeds no host entry through them.
 */
const CLI_BACKED: ReadonlySet<string> = new Set(["codex", "copilot-cli"]);

/** Every file under `root` with its bytes, by path relative to `root`. */
function treeOf(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out[relative(root, path)] = readFileSync(path, "utf8");
  }
  return out;
}

describe("every install adapter refuses a frozen vault before its first host write", () => {
  const adapters = registerAllAdapters().list();

  test("the table is not vacuous: the registry holds the adapters it walks", () => {
    expect(adapters.length).toBeGreaterThan(9);
  });

  for (const adapter of adapters) {
    test(`${adapter.target}: apply writes nothing under the host home`, () => {
      const payload = buildPayload({ vault, agent_name: "claude-vps", timezone: "UTC" });
      expect(() =>
        adapter.apply(adapter.plan(payload, installEnv()), payload, installEnv(), applyOpts()),
      ).toThrow(VaultFrozenError);
      expect(readdirSync(home)).toEqual([]);
      expect(existsSync(manifestPath(vault))).toBe(false);
    });

    test(`${adapter.target}: uninstall leaves the host home and the manifest as they were`, () => {
      // A host entry to remove: an uninstall that edited the host before
      // its guard would change this tree. An adapter whose apply may start
      // the host's own CLI is not seeded, so its row checks an empty home.
      if (!CLI_BACKED.has(adapter.target)) {
        unfreezeVault(vault, { agent: "@test" });
        const payload = buildPayload({ vault, agent_name: "claude-vps", timezone: "UTC" });
        adapter.apply(adapter.plan(payload, installEnv()), payload, installEnv(), applyOpts());
        freezeVault(vault, { agent: "@test", deviceProvider: () => "dev-a", reason: "hold" });
      }
      const home0 = treeOf(home);
      const manifest0 = existsSync(manifestPath(vault))
        ? readFileSync(manifestPath(vault), "utf8")
        : null;
      expect(() => adapter.uninstall(installEnv(), applyOpts())).toThrow(VaultFrozenError);
      expect(treeOf(home)).toEqual(home0);
      expect(
        existsSync(manifestPath(vault)) ? readFileSync(manifestPath(vault), "utf8") : null,
      ).toBe(manifest0);
    });
  }
});
