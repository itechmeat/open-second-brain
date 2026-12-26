import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DIAGNOSTIC_SIGNALS } from "../../../src/core/brain/policy/signals/registry.ts";
import { NEXT_COMMAND_KEY, resolveNextStep } from "../../../src/core/answers/next-step.ts";
import {
  collectRuntimeNotices,
  renderRuntimeNotices,
} from "../../../src/core/brain/runtime-notices.ts";
import { writeVaultIdentity } from "../../../src/core/brain/vault-identity.ts";
import { IndexBuildRecorder } from "../../../src/core/search/build-progress.ts";
import { acquireWriterLease } from "../../../src/core/search/store/writer-lock.ts";
import { vaultCommand } from "../../../src/core/text/index.ts";
import { connectStoreCommand } from "../../../src/core/shell-quote.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { bindVaultToStore } from "../../../src/core/vault-adapter/vault-binding.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { noVaultRoot, processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { searchMembers } from "../../helpers/search-members.ts";

let vault: string;
let configPath: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-notices-"));
  configPath = join(vault, "config.yaml");
});

afterEach(() => {
  // Restore writability so cleanup succeeds even after a read-only test.
  try {
    chmodSync(vault, 0o700);
  } catch {
    /* ignore */
  }
  rmSync(vault, { recursive: true, force: true });
});

function writeConfig(body: string): void {
  writeFileSync(configPath, `vault: "${vault}"\n${body}`, "utf8");
}

/** Pretend the search index already exists so index-missing does not fire. */
function seedIndex(): void {
  mkdirSync(join(vault, ".open-second-brain"), { recursive: true });
  writeFileSync(join(vault, ".open-second-brain", "brain.sqlite"), "x", "utf8");
}

test("a healthy, indexed, lexical-only vault yields no notices", () => {
  writeConfig("");
  seedIndex();
  expect(
    collectRuntimeNotices(
      vault,
      {
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env: {},
      },
      configPath,
      searchMembers,
    ),
  ).toEqual([]);
});

test("semantic enabled without a resolvable key yields a degraded notice", () => {
  writeConfig(
    [
      `search_semantic_enabled: "true"`,
      `embedding_provider: "openai-compat"`,
      `embedding_base_url: "https://example.invalid/v1"`,
      `embedding_model: "m"`,
      "",
    ].join("\n"),
  );
  seedIndex();
  const notices = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  );
  const codes = notices.map((n) => n.code);
  expect(codes).toContain("semantic_degraded");
  const degraded = notices.find((n) => n.code === "semantic_degraded")!;
  expect(degraded.severity).toBe("warning");
  expect(degraded.message.toLowerCase()).toContain("embedding");
});

test("a missing search index yields an index notice", () => {
  writeConfig("");
  const notices = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  );
  expect(notices.map((n) => n.code)).toContain("search_index_missing");
});

// chmod cannot deny access on Windows or as root (tests/helpers/platform.ts).
test.skipIf(CHMOD_CANNOT_DENY)("a read-only vault yields a read-only notice", () => {
  writeConfig("");
  seedIndex();
  chmodSync(vault, 0o500);
  const notices = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  );
  expect(notices.map((n) => n.code)).toContain("vault_read_only");
});

test("the opt-out env suppresses all notices", () => {
  writeConfig("");
  // Index missing would normally fire; the opt-out silences everything.
  const notices = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: { OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false" },
    },
    configPath,
    searchMembers,
  );
  expect(notices).toEqual([]);
});

test("renderRuntimeNotices formats a compact block and is empty when clean", () => {
  expect(renderRuntimeNotices([])).toBe("");
  const block = renderRuntimeNotices([
    { code: "semantic_degraded", severity: "warning", message: "no key" },
    { code: "search_index_missing", severity: "info", message: "build it" },
  ]);
  expect(block).toContain("Runtime notices:");
  expect(block).toContain("no key");
  expect(block).toContain("build it");
});

test("an initialized vault with no identity marker yields a marker notice", () => {
  writeConfig("");
  seedIndex();
  mkdirSync(join(vault, "Brain"), { recursive: true });
  const codes = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  ).map((n) => n.code);
  expect(codes).toContain("vault_marker_absent");
});

test.skipIf(process.platform === "win32")(
  "a settings file that is a link out of the vault does not hide the marker notice",
  () => {
    writeConfig("");
    seedIndex();
    mkdirSync(join(vault, "Brain"), { recursive: true });
    // Any file that is there and lies outside the vault.
    symlinkSync(import.meta.path, join(vault, "Brain", "_brain.yaml"));
    const codes = collectRuntimeNotices(
      vault,
      {
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env: {},
      },
      configPath,
      searchMembers,
    ).map((n) => n.code);
    expect(codes).toContain("vault_marker_absent");
  },
);

test("a vault with no Brain tree yields no marker notice", () => {
  // Nothing has been written here, so there is no store to be wrong
  // about - and `o2b brain init` must not be nagged at before it runs.
  writeConfig("");
  seedIndex();
  const codes = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  ).map((n) => n.code);
  expect(codes).not.toContain("vault_marker_absent");
});

test("a marked vault yields no marker notice", () => {
  writeConfig("");
  seedIndex();
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeVaultIdentity(vault);
  const codes = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  ).map((n) => n.code);
  expect(codes).not.toContain("vault_marker_absent");
});

test("an unreadable _brain.yaml is named rather than silently defaulted", () => {
  writeConfig("");
  seedIndex();
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeVaultIdentity(vault);
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 9\n", "utf8");
  const codes = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  ).map((n) => n.code);
  expect(codes).toContain("brain_config_unreadable");
});

// ----- The structured next command (no-dead-ends, task 3) -------------------

/** Config that leaves semantic search enabled with no resolvable key. */
const SEMANTIC_DEGRADED_CONFIG = [
  `search_semantic_enabled: "true"`,
  `embedding_provider: "openai-compat"`,
  `embedding_base_url: "https://example.invalid/v1"`,
  `embedding_model: "m"`,
  "",
].join("\n");

/**
 * The `semantic_degraded` block exactly as the SessionStart injection has
 * always carried it, back when the command lived in the sentence. Pinned
 * literally because this block lands in an agent's context: the command
 * moving from prose to a field must not change one byte of what the agent
 * reads.
 */
const HISTORICAL_SEMANTIC_BLOCK =
  "Runtime notices:\n" +
  "- [warning] Semantic search is enabled but no embedding key resolved, " +
  "so search has fallen back to lexical. Run: o2b search check";

test("a registered notice code carries its command as a structured field", () => {
  writeConfig("");
  const notices = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  );
  const missing = notices.find((n) => n.code === "search_index_missing");
  expect(missing).toBeDefined();
  expect(missing![NEXT_COMMAND_KEY]).toBe(
    DIAGNOSTIC_SIGNALS.get("search_index_missing")!.nextCommand,
  );
  expect(missing![NEXT_COMMAND_KEY]).toBe("o2b search index");
});

test("a notice code with no registered exit carries no command and invents none", () => {
  writeConfig("");
  seedIndex();
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 9\n", "utf8");
  const notices = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  );
  // Both conditions are ambiguous by construction (see the comments at
  // each notice site), so neither may acquire a command to look uniform.
  for (const code of ["vault_marker_absent", "brain_config_unreadable"]) {
    const notice = notices.find((n) => n.code === code);
    expect(`${code}: ${notice !== undefined}`).toBe(`${code}: true`);
    expect(`${code}: ${NEXT_COMMAND_KEY in notice!}`).toBe(`${code}: false`);
    expect(`${code}: ${resolveNextStep(code)}`).toBe(`${code}: null`);
  }
});

test("no notice embeds its command in prose", () => {
  writeConfig(SEMANTIC_DEGRADED_CONFIG);
  const notices = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  );
  // Both prose-carrying conditions hold at once: no index, and semantic
  // enabled with no key.
  expect(notices.map((n) => n.code).toSorted()).toEqual([
    "search_index_missing",
    "semantic_degraded",
  ]);
  for (const notice of notices) {
    expect(`${notice.code}: ${notice.message.includes("Run:")}`).toBe(`${notice.code}: false`);
  }
});

test("the rendered block still names the command, byte-identically", () => {
  writeConfig(SEMANTIC_DEGRADED_CONFIG);
  seedIndex();
  const notices = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  );
  expect(notices.map((n) => n.code)).toEqual(["semantic_degraded"]);
  expect(renderRuntimeNotices(notices)).toBe(HISTORICAL_SEMANTIC_BLOCK);
});

test("a notice with no registered command renders with no command tail", () => {
  expect(
    renderRuntimeNotices([
      { code: "reindex_in_progress", severity: "info", message: "Search index is rebuilding." },
    ]),
  ).toBe("Runtime notices:\n- [info] Search index is rebuilding.");
});

test("the index notice describes the self-healing read path, not a dead end", () => {
  writeConfig("");
  const notices = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  );
  const missing = notices.find((n) => n.code === "search_index_missing")!;
  // `openReadOrSelfHeal` builds the index and retries, so the old claim
  // that recall returns nothing describes a world self-heal removed.
  expect(missing.message).toBe(
    "Search index is not built yet: a recall while a background build runs answers " +
      "from what it has indexed so far, and one with no build running builds it " +
      "before returning (that call pays the full index build).",
  );
  expect(renderRuntimeNotices(notices)).toContain("Run: o2b search index");
});

test("a readable _brain.yaml yields no config notice", () => {
  writeConfig("");
  seedIndex();
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeVaultIdentity(vault);
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n", "utf8");
  const codes = collectRuntimeNotices(
    vault,
    {
      searchOperations,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: {},
    },
    configPath,
    searchMembers,
  ).map((n) => n.code);
  expect(codes).not.toContain("brain_config_unreadable");
});

test("an index the first build is still building names the build and how far it is", async () => {
  writeConfig("");
  const dbPath = join(vault, ".open-second-brain", "brain.sqlite");
  mkdirSync(join(vault, ".open-second-brain"), { recursive: true });
  const lease = await acquireWriterLease(dbPath);
  try {
    const recorder = new IndexBuildRecorder(dbPath);
    recorder.ready();
    recorder.storeBegins();
    recorder.store(500, 1000, 1234);
    const notices = collectRuntimeNotices(
      vault,
      {
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env: {},
      },
      configPath,
      searchMembers,
    );
    expect(notices.map((n) => n.code)).toEqual(["search_index_building"]);
    const [building] = notices;
    expect(building!.message).toBe(
      "Search index is being built (started less than a minute ago; " +
        "50% of the brain store read, 1,234 records indexed, the vault's notes come next); " +
        "until it finishes, recall answers from what it has indexed so far.",
    );
    // It clears itself: no command to run.
    expect(NEXT_COMMAND_KEY in building!).toBe(false);
    recorder.end();
  } finally {
    lease.release();
  }
  // With the build gone the old notice is back.
  expect(
    collectRuntimeNotices(
      vault,
      {
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env: {},
      },
      configPath,
      searchMembers,
    ).map((n) => n.code),
  ).toEqual(["search_index_missing"]);
});

test("a vault that is not the bound one is told with the command that helps, until it is bound", () => {
  for (const old of [false, true]) {
    const env = makeStoreEnv("o2b-notices-unbound-", { legacyTree: old });
    try {
      appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
        partition: "shared",
        stream: "settings",
        kind: "device-switched",
        agent: "test",
        body: { authority: "human", device: "dev-a" },
      });
      if (old) {
        mkdirSync(join(env.vault, "Brain", "inbox"), { recursive: true });
        writeFileSync(join(env.vault, "Brain", "inbox", "sig-a.md"), "a signal\n");
      }
      const other = join(env.parent, "bound-elsewhere");
      mkdirSync(other);
      bindVaultToStore(other, { configPath: env.configPath });
      const told = (withholdsPrivate: boolean): string | undefined =>
        collectRuntimeNotices(
          env.vault,
          {
            searchOperations,
            platformDirsEnv: processDirsEnv(),
            protectToOwner: restrictToOwner,
            env: {},
            withholdsPrivate,
          },
          env.configPath,
          searchMembers,
        ).find((n) => n.code === "vault_not_bound")?.message;
      const command = old
        ? vaultCommand("brain migrate-store", env.vault, process.platform)
        : connectStoreCommand(env.vault);
      expect(told(false)).toContain("is refused");
      expect(told(false)).toContain(command);
      expect(told(false)).toContain("To keep a second vault");
      expect(told(true)).toContain("<path>");
      expect(told(true)).not.toContain(env.parent);
      bindVaultToStore(env.vault, { configPath: env.configPath });
      expect(told(false)).toBeUndefined();
    } finally {
      env.cleanup();
    }
  }
});

test("with no vault configured, the vault bound to the store is no reason for a notice", () => {
  const env = makeStoreEnv("o2b-notices-no-vault-", {
    legacyTree: false,
    configureVault: false,
  });
  try {
    bindVaultToStore(env.vault, { configPath: env.configPath });
    const notices = collectRuntimeNotices(
      noVaultRoot(),
      {
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env: {},
      },
      env.configPath,
      searchMembers,
    );
    expect(notices.map((n) => n.code)).not.toContain("vault_not_bound");
    expect(JSON.stringify(notices)).not.toContain("o2b init");
  } finally {
    env.cleanup();
  }
});
