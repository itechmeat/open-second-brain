/**
 * The secrets directory inside a Syncthing folder.
 *
 * The directory's `.gitignore` keeps the keyfile out of a git commit, but
 * Syncthing reads only the `.stignore` at its folder root. The doctor
 * warns when that file does not ignore the directory, and names the line
 * to add; it never edits `.stignore` itself.
 */

import { doctorRulePolicy as testRulePolicy } from "../../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runDoctor } from "../../../../src/core/brain/doctor/run.ts";
import { SECRETS_SYNC_EXPOSED_CODE } from "../../../../src/core/brain/doctor/secrets-sync-check.ts";
import { loadOrCreateKey } from "../../../../src/core/brain/secrets/crypto.ts";
import {
  attestationKeysSyncExposure,
  formatAttestationKeysSyncExposure,
  formatWrappedKeyfileExposure,
  secretsSyncExposure,
} from "../../../../src/core/brain/secrets/sync-exposure.ts";
import { generateAttestationKeypair } from "../../../../src/core/audit/attestation/signing.ts";
import { secretsDir } from "../../../../src/core/brain/secrets/store.ts";
import { fakeCredential } from "../../../helpers/fake-credentials.ts";
import { runCli } from "../../../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../../src/core/serving/diagnostic-host.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let vault: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-secrets-sync-"));
  vault = join(tmp, "vault");
  for (const d of ["preferences", "retired", "inbox", "processed", "log"]) {
    mkdirSync(join(vault, "Brain", d), { recursive: true });
  }
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function withSecrets(): void {
  loadOrCreateKey(join(secretsDir(vault, restrictToOwner), "keyfile"), restrictToOwner);
}

function syncthingFolder(root: string, stignore: string | null): void {
  mkdirSync(join(root, ".stfolder"), { recursive: true });
  if (stignore !== null) writeFileSync(join(root, ".stignore"), stignore);
}

async function exposureFindings(): Promise<ReadonlyArray<{ message: string; path?: string }>> {
  const report = await runDoctor(
    vault,
    {
      searchOperations,
      policy: testRulePolicy,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      configPath: defaultConfigPath(),
      env: process.env,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    },
    defaultConfigPath(),
  );
  return report.warnings.filter((i) => i.code === SECRETS_SYNC_EXPOSED_CODE);
}

describe("the secrets-sync-exposed doctor check", () => {
  test("says nothing when the vault is not in a Syncthing folder", async () => {
    withSecrets();
    expect(await exposureFindings()).toHaveLength(0);
  });

  test("says nothing when the vault has no secrets directory", async () => {
    syncthingFolder(vault, null);
    expect(await exposureFindings()).toHaveLength(0);
  });

  test("warns with the exact line when .stignore is missing, and does not create it", async () => {
    withSecrets();
    syncthingFolder(vault, null);
    const found = await exposureFindings();
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("/.open-second-brain/secrets");
    expect(found[0]!.path).toBe(join(vault, ".stignore"));
    expect(existsSync(join(vault, ".stignore"))).toBe(false);
  });

  test("warns when .stignore names other things only, and leaves it untouched", async () => {
    withSecrets();
    const content = "// my patterns\n*.tmp\n.obsidian/workspace.json\n";
    syncthingFolder(vault, content);
    expect(await exposureFindings()).toHaveLength(1);
    expect(readFileSync(join(vault, ".stignore"), "utf8")).toBe(content);
  });

  test.each([
    ["/.open-second-brain/secrets\n"],
    ["/.open-second-brain\n"],
    [".open-second-brain/\n"],
    ["(?d)/.open-second-brain/secrets\n"],
    ["(?i)/.OPEN-second-brain\n"],
    ["**/secrets\n"],
    ["/.open-second-brain/*\n"],
  ])("an ignore line covering the directory silences it: %j", async (stignore) => {
    withSecrets();
    syncthingFolder(vault, stignore);
    expect(await exposureFindings()).toHaveLength(0);
  });

  test("a negation that matches first keeps the directory synced", async () => {
    withSecrets();
    syncthingFolder(vault, "!/.open-second-brain\n/.open-second-brain\n");
    expect(await exposureFindings()).toHaveLength(1);
  });

  test("an #include'd file is read", async () => {
    withSecrets();
    writeFileSync(join(vault, ".stglobalignore"), "/.open-second-brain/secrets\n");
    syncthingFolder(vault, "#include .stglobalignore\n");
    expect(await exposureFindings()).toHaveLength(0);
  });

  test("a vault that is a subdirectory of the synced folder is anchored at the folder root", async () => {
    withSecrets();
    syncthingFolder(tmp, "/.open-second-brain/secrets\n");
    // Anchored at the WRONG level: the folder root is `tmp`, not the vault.
    const found = await exposureFindings();
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("/vault/.open-second-brain/secrets");

    writeFileSync(join(tmp, ".stignore"), "/vault/.open-second-brain/secrets\n");
    expect(await exposureFindings()).toHaveLength(0);
  });
});

describe("the attestation keys directory under the same sweep", () => {
  test("is quiet while no key exists", () => {
    syncthingFolder(tmp, null);
    expect(attestationKeysSyncExposure(vault)).toBeNull();
  });

  test("warns with the exact line once keygen creates the key, under the same doctor code", async () => {
    syncthingFolder(tmp, null);
    generateAttestationKeypair(vault, { protectToOwner: restrictToOwner });
    const exposure = attestationKeysSyncExposure(vault);
    expect(exposure).not.toBeNull();
    const message = formatAttestationKeysSyncExposure(exposure!);
    expect(message).toContain("attestation signing key");
    expect(message).toContain(exposure!.suggestedPattern);

    const findings = await exposureFindings();
    const keysRow = findings.find((f) => f.message.includes("attestation signing key"));
    expect(keysRow).toBeDefined();
    expect(keysRow!.message).toContain(".stignore");
  });

  test("is quiet once .stignore covers the keys directory", () => {
    syncthingFolder(tmp, "/vault/.open-second-brain/keys/attestation\n");
    generateAttestationKeypair(vault, { protectToOwner: restrictToOwner });
    expect(attestationKeysSyncExposure(vault)).toBeNull();
  });
});

test("secret set warns on stderr when a Syncthing folder would carry the keyfile", async () => {
  syncthingFolder(vault, null);
  const set = await runCli(["brain", "secret", "set", "api-key", "--vault", vault], {
    stdin: "sk-sync-12345\n",
  });
  expect(set.returncode).toBe(0);
  expect(set.stderr).toContain(".stignore");
  expect(set.stderr).toContain("/.open-second-brain/secrets");
  expect(existsSync(join(vault, ".stignore"))).toBe(false);

  writeFileSync(join(vault, ".stignore"), "/.open-second-brain/secrets\n");
  const again = await runCli(["brain", "secret", "set", "other", "--vault", vault], {
    stdin: "sk-sync-67890\n",
  });
  expect(again.returncode).toBe(0);
  expect(again.stderr).not.toContain(".stignore");
});

describe("wrapped-keyfile messaging (t_e6667a56)", () => {
  test("the wrapped message names the passphrase as the only protection left on a peer", () => {
    const message = formatWrappedKeyfileExposure({
      folderRoot: join(tmp, "sync"),
      stignorePath: join(tmp, "sync", ".stignore"),
      suggestedPattern: "/.open-second-brain/secrets",
    });
    expect(message).toContain("passphrase");
    expect(message).toContain(".stignore");
    expect(message).toContain("/.open-second-brain/secrets");
  });

  test("unlock warns when a Syncthing folder would carry the wrapped keyfile", async () => {
    syncthingFolder(vault, null);
    const set = await runCli(["brain", "secret", "set", "api-key", "--vault", vault], {
      stdin: "sk-sync-wrap-1\n",
    });
    expect(set.returncode).toBe(0);
    const passphrase = fakeCredential("wrap-pass", "-sync", "-42");
    const unlock = await runCli(["brain", "secret", "unlock", "--vault", vault], {
      stdin: `${passphrase}\n`,
    });
    expect(unlock.returncode).toBe(0);
    expect(unlock.stderr).toContain("passphrase-wrapped");
    expect(unlock.stderr).toContain(".stignore");
    expect(existsSync(join(vault, ".stignore"))).toBe(false);
    // And a peer holding the wrapped keyfile has the ciphertext only: the
    // passphrase itself appears nowhere on disk.
    const walk = (dir: string): string =>
      readdirSync(dir, { withFileTypes: true })
        .map((e) => {
          const abs = join(dir, e.name);
          return e.isDirectory() ? walk(abs) : readFileSync(abs, "utf8");
        })
        .join("");
    expect(walk(vault)).not.toContain(passphrase);
  });
});

describe("a vault reached through a symbolic link", () => {
  // Syncthing walks real directories. A vault opened as `<tmp>/linked`,
  // a link to `<tmp>/sync/notes/vault` inside a Syncthing folder, is
  // carried by that folder even though no `.stfolder` sits above the
  // spelled path.
  function linkedVault(): { linked: string; folder: string } {
    const folder = join(tmp, "sync");
    const real = join(folder, "notes", "vault");
    mkdirSync(join(real, "Brain"), { recursive: true });
    syncthingFolder(folder, null);
    const linked = join(tmp, "linked");
    symlinkSync(real, linked, "dir");
    loadOrCreateKey(join(secretsDir(linked, restrictToOwner), "keyfile"), restrictToOwner);
    return { linked, folder };
  }

  test("is reported against the folder its target sits in", () => {
    const { linked, folder } = linkedVault();
    const exposure = secretsSyncExposure(linked, restrictToOwner);
    expect(exposure).not.toBeNull();
    expect(exposure!.stignorePath).toBe(join(realpathOf(folder), ".stignore"));
    expect(exposure!.suggestedPattern).toBe("/notes/vault/.open-second-brain/secrets");
  });

  test("is quiet once that folder's .stignore covers the directory", () => {
    const { linked, folder } = linkedVault();
    const exposure = secretsSyncExposure(linked, restrictToOwner)!;
    writeFileSync(join(folder, ".stignore"), `${exposure.suggestedPattern}\n`);
    expect(secretsSyncExposure(linked, restrictToOwner)).toBeNull();
  });
});

function realpathOf(p: string): string {
  return realpathSync(p);
}
