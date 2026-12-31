/**
 * The body of the `o2b` CLI: every command handler, and the dispatcher
 * that routes argv to one of them. Mirrors `src/open_second_brain/cli.py`
 * from the legacy implementation: same subcommands, same flag names, same
 * exit codes, same error messages (verified by ports of the Python
 * integration tests).
 *
 * Each subcommand resolves its inputs, delegates to `core/*` for business
 * logic, and returns a `0`/`1` exit code. The dispatcher is a small `switch`
 * statement, not a registry — keeps the control flow obvious.
 *
 * The entry point (`main.ts`, design o2b-y3bre) loads this module on
 * demand, and this module loads its own heavy modules on demand too: a
 * handler that lives in another file is imported in its `case`, and a
 * module only one command here needs is imported inside that command. A
 * verb therefore evaluates its own graph and none of its siblings'. What
 * stays static is what the dispatcher itself needs - the flag parser, the
 * error classes its handler maps, the usage text - and the modules that
 * cost a few milliseconds, because a static import here is paid by every
 * command. A type-only import costs nothing and stays static.
 */

import { INSTALL_MANIFEST_REL } from "../core/brain/path-constants.ts";
import { MissingOperationError, BrainConfigError } from "../core/paths/index.ts";
import {
  type HttpTransport,
  isToolScope,
  loadHttpTransport,
  loadStdioTransport,
  type HttpServerHandle,
  type McpLaunch,
  mcpTokenMinted,
  resolveLaunchProfile,
  type RuntimeCapabilityWindow,
  TOOL_SCOPE,
  TOOL_SCOPES,
  toolProfileNames,
  type ToolScope,
} from "../core/serving/index.ts";
import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type {
  EnsureBrainStoreResult,
  ReadinessReport,
  ReadinessStatus,
  SelftestReport,
} from "../core/install/index.ts";
import type { HarnessId } from "../core/paths/index.ts";

import { ConfigReadError } from "../core/paths/index.ts";
import {
  declaredListSource,
  configuredVaultKey,
  defaultConfigPath,
  brainYamlMayHold,
  discoverConfig,
  installNamedSecretResolver,
  resolveMcpToolProfile,
  resolveVault,
  setConfigValue,
  unlinkedPointerNotice,
  validateTimezoneName,
} from "../core/config.ts";
import {
  commandForGivenConfig,
  type CommandLineConfig,
  commandLineConfig,
  configPathFromEnv,
  withCommandLineConfig,
  withConfigFile,
} from "../core/paths/index.ts";
import { EGRESS_OUTCOME, declaredForExport, redactForEgress } from "../core/egress/guard.ts";
// The named-secret resolver fills `config.ts`'s port
// (`installNamedSecretResolver`), which `resolveInstallationSecret` and
// `resolveTelegramBotToken` go through wherever a `$secret:` reference is
// met. The install happens here, in entry code, when this module loads:
// the entry's static graph used to load it for every command; the body
// does now, for every command the entry dispatches, before any
// configuration use or launch resolution. The forms the entry answers
// itself (`--version`, `--help`, the per-command help line) resolve no
// secret.
import {
  listNamedSecretAvailabilityIn,
  namedSecretAvailableIn,
  resolveNamedSecret,
} from "../core/brain/secrets/secret-resolver.ts";
import { restrictToOwner } from "../core/runtime/owner-acl.ts";
import { listSecretReferences } from "../core/brain/secrets/secret-ref.ts";
import { CliError, parseFlags, readRoutedConfigFrom } from "./argparse.ts";
import { describeErrorChain } from "./output.ts";
import type { McpSignalDrainHandle } from "./mcp-drain.ts";
import {
  callerCwd,
  callerEnv,
  runInConnection,
  startedForCheck,
} from "../core/runtime/connection-context.ts";
import {
  assertDestinationOutsideView,
  NoVaultConfiguredError,
  normalizeFlagString,
  ownerCall,
  refuseBroadVault,
  requireVault,
  resolveOptionalVault,
  resolveSemanticConfigState,
  searchConfigOperations,
} from "./helpers.ts";
import { sortedReplacer } from "./sorted-replacer.ts";
import { VaultUnexaminableError } from "../core/fs/index.ts";
import type { AdvisoryStream } from "./advisory-rail.ts";
import { renderHelp, renderUsage } from "./help-render.ts";
import { ownsInternalJson, wantsJsonFlag } from "./json-helpers.ts";
import { cmdVersion } from "./version.ts";
import { CLI_COMMAND_MANIFEST, manifestForJson } from "./command-manifest.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../core/version.ts";
import {
  INSTALL_TARGET_IDS,
  isInstallTargetId,
  type InstallTargetId,
} from "../core/paths/index.ts";
import {
  assertDestinationOutsideGatedVault,
  MigrationInProgressError,
} from "../core/migration-gate.ts";
import {
  assertPageNotLocked,
  LockedPageError,
  UnreadablePageError,
  ViewPageWriteError,
} from "../core/fs-atomic.ts";
import { VaultFrozenError } from "../core/store/freeze-gate.ts";
import { StoreClockDamagedError } from "../core/store-engine/index.ts";

// Wire the named-secret resolver port (see the import above).
installNamedSecretResolver({ resolveNamedSecret });
// The parser refuses a line on which it and the router read two configs.
readRoutedConfigFrom(commandLineConfig);

// ── Subcommands ─────────────────────────────────────────────────────────────

/** The vault `o2b status` looks at for the store block: the flag, else the configured one, when it is a directory. */
function statusVault(flag: string | undefined, configPath: string | undefined): string | null {
  let vault: string | null;
  try {
    vault = flag ?? resolveVault(configPath);
  } catch {
    return null;
  }
  return vault !== null && statSync(vault, { throwIfNoEntry: false })?.isDirectory() === true
    ? vault
    : null;
}

async function cmdStatus(argv: string[]): Promise<number> {
  // The store block and the advisory rail are this command's alone, and
  // heavy: loaded here, so no other command pays for them.
  const { buildStoreStatusBlock } = await import("../core/delivery/store-status.ts");
  const { storeStatusLine } = await import("./store-path.ts");
  const { emitNextStep } = await import("./advisory-rail.ts");
  const { nextCommandField } = await import("../core/answers/next-step.ts");
  const { flags } = parseFlags(argv, {
    config: { type: "string" },
    vault: { type: "string" },
    json: { type: "boolean" },
  });
  const result = discoverConfig(flags["config"] as string | undefined);
  // v0.10.10 — semantic-search hint. Same truthy / key-present logic as
  // `writeSearchInitBlock`; lifted into `resolveSemanticConfigState`
  // so both call sites share a single source of truth.
  const { EMBEDDING_KEY_CONFIG, EMBEDDING_KEY_ENV } = await (
    await import("../core/search/index.ts")
  )
    .openSearch()
    .providers();
  const semantic = resolveSemanticConfigState(result.data, process.env, {
    EMBEDDING_KEY_CONFIG,
    EMBEDDING_KEY_ENV,
  });
  // The brain store block `second_brain_status` carries too (design D12).
  // It is extra information: a fault reading it (a locked index or store
  // file) degrades to its error, never a crash of the config report.
  let store: Record<string, unknown>;
  try {
    const { resolveSearchConfig, readStoreIndexSummary } = await (
      await import("../core/search/index.ts")
    )
      .openSearch()
      .groups("config", "storeFiles");
    store = buildStoreStatusBlock(
      {
        vault: statusVault(
          flags["vault"] as string | undefined,
          flags["config"] as string | undefined,
        ),
        configPath: (flags["config"] as string | undefined) ?? null,
      },
      {
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        searchOperations: await searchConfigOperations(
          (flags["config"] as string | undefined) ?? defaultConfigPath(),
        ),
      },
      (flags["config"] as string | undefined) ?? defaultConfigPath(),
      { resolveSearchConfig, readStoreIndexSummary },
    );
  } catch (exc) {
    if (exc instanceof MissingOperationError) throw exc;
    store = { error: exc instanceof Error ? exc.message : String(exc) };
  }
  if (flags["json"]) {
    const output: Record<string, unknown> = {
      config_path: String(result.path),
      config_exists: result.exists,
      semantic_enabled: semantic.semantic_enabled,
      embedding_key_present: semantic.embedding_key_present,
      semantic_hint: semantic.hint,
    };
    if (Object.keys(result.data).length > 0) {
      output["config_keys"] = Object.keys(result.data).toSorted();
    }
    if (flags["vault"]) output["vault"] = String(flags["vault"]);
    // no-dead-ends, phase 3: the human stream prints this exit as a rail
    // line; the machine stream carried nothing at all until now.
    if (!result.exists) Object.assign(output, nextCommandField("cli-config-absent"));
    output["store"] = store;
    process.stdout.write(JSON.stringify(output, sortedReplacer, 2) + "\n");
  } else {
    process.stdout.write(`config_path: ${result.path}\n`);
    process.stdout.write(`config_exists: ${result.exists ? "true" : "false"}\n`);
    if (Object.keys(result.data).length > 0) {
      process.stdout.write("config_keys:\n");
      for (const key of Object.keys(result.data).toSorted()) {
        process.stdout.write(`- ${key}\n`);
      }
    }
    if (semantic.off && semantic.hint) {
      process.stdout.write(`semantic: off (${semantic.hint})\n`);
    }
    process.stdout.write(`${storeStatusLine(store)}\n`);
    // A store outside the vault, or late writes waiting in its old folder
    // (patch 2.0.1): said every time, with the command a person runs.
    const migration = store["migration"] as
      | { relocation?: { problem?: unknown } | null }
      | undefined;
    const move = migration?.relocation?.problem;
    if (typeof move === "string") process.stdout.write(`store_move: ${move}\n`);
    const topics = store["topics"] as { advice?: unknown } | null | undefined;
    if (typeof topics?.advice === "string") process.stdout.write(`topics: ${topics.advice}\n`);
  }
  // no-dead-ends, task 7: the terminal-state census found this one. With
  // no configuration file there is nothing else this verb can report and
  // nothing the caller can do with the report, so it names the command
  // that creates one. With a config present it stays byte-identical.
  if (!result.exists) {
    emitNextStep("cli-config-absent", {
      command: "status",
      argv,
      jsonRequested: Boolean(flags["json"]),
    });
  }
  return 0;
}

/** Creates the brain store unless it exists and prints the outcome; `null` after printing the failure. */
type StoreCreation = (configPath: string, vault: string | null) => EnsureBrainStoreResult | null;

/**
 * The creation of the brain store with the claims it needs. An operation
 * that is missing is refused here by its name, so `o2b init` asks for the
 * creation before it writes the machine config.
 */
async function openStoreCreation(): Promise<StoreCreation> {
  const { openInstall } = await import("../core/install/index.ts");
  const { ensureBrainStore, requireNewBrainClaims } = await openInstall().store();
  const { openView } = await import("../core/view/index.ts");
  const { claimViewWriter } = await openView().writer();
  const { openTopics } = await import("../core/topics/index.ts");
  const viewWriterRole = await openTopics().viewWriter();
  const { openDream } = await import("../core/dream/index.ts");
  const { claimDreamOwnerOnCreate } = await openDream().creation();
  requireNewBrainClaims({ claimViewWriter, viewWriterRole, claimDreamOwnerOnCreate }, "o2b init");
  return (configPath, vault) => {
    let store: EnsureBrainStoreResult;
    try {
      // A store created here is a new brain unless the vault holds a legacy
      // tree: it claims the dream owner role for this device.
      store = ensureBrainStore({
        configPath,
        claimViewWriter,
        viewWriterRole,
        dreamOwnerFor: { vault, claimDreamOwnerOnCreate },
      });
    } catch (exc) {
      if (exc instanceof MissingOperationError) throw exc;
      process.stderr.write(
        `error: failed to create the brain store: ${(exc as Error).message ?? exc}\n`,
      );
      return null;
    }
    process.stdout.write(
      store.status === "created"
        ? `initialized the brain store: ${store.root}\n`
        : `the brain store already exists: ${store.root}\n`,
    );
    if (store.viewWriter !== null) process.stdout.write(`${store.viewWriter.message}\n`);
    if (store.dreamOwner !== null) process.stdout.write(`${store.dreamOwner.message}\n`);
    return store;
  };
}

/**
 * The store step of `o2b init --vault`: create the store unless it exists
 * and bind the vault to it. Prints the outcome; false on a failure.
 */
async function initBrainStoreForVault(
  createStore: StoreCreation,
  vault: string,
  configPath: string,
): Promise<boolean> {
  const store = createStore(configPath, vault);
  if (store === null) return false;
  try {
    const { bindVaultToStore } = await import("../core/vault-adapter/vault-binding.ts");
    const bound = bindVaultToStore(vault, {
      configPath,
      store: { root: store.root, storeId: store.storeId },
    });
    if (bound !== null) process.stdout.write("vault bound to the brain store\n");
  } catch (exc) {
    process.stderr.write(
      `error: failed to bind the vault to the brain store: ${(exc as Error).message ?? exc}\n`,
    );
    return false;
  }
  return true;
}

/** `o2b init` with no `--vault` and none configured: machine values, then the store (see `cmdInit`). */
async function initWithoutVault(
  agentName: string | null,
  timezone: string | null,
  requestedConfigPath = defaultConfigPath(),
): Promise<number> {
  const createStore = await openStoreCreation();
  let configPath = requestedConfigPath;
  try {
    if (agentName) configPath = setConfigValue("agent_name", agentName, configPath);
    if (timezone) configPath = setConfigValue("timezone", timezone, configPath);
  } catch (exc) {
    process.stderr.write(
      `error: failed to persist plugin config: ${(exc as Error).message ?? exc}\n`,
    );
    return 1;
  }
  if (createStore(configPath, null) === null) return 1;
  await recordFreshSwitchQuietly(null, configPath);
  // The onboarding checklist below names the optional vault step and its
  // command, so this line does not repeat it.
  process.stdout.write("no vault configured: the brain works without one\n");
  if (agentName) process.stdout.write(`agent name registered: ${agentName}\n`);
  if (timezone) process.stdout.write(`timezone registered: ${timezone}\n`);
  try {
    const onboarding = await import("./onboarding.ts");
    process.stdout.write(
      onboarding.renderOnboardingChecklist(
        await onboarding.buildOnboardingChecklist(null, { configPath }),
      ),
    );
  } catch {
    // onboarding is advisory; never break init
  }
  return 0;
}

/**
 * A fresh install (no legacy `Brain/` tree in the vault) whose store exists
 * records this device's switch, so a later writer of an older release that
 * creates `Brain/` cannot flip the machine back (design D14 item 1). Never
 * fails the init: with no store yet, `o2b store init` records it.
 */
async function recordFreshSwitchQuietly(vault: string | null, configPath: string): Promise<void> {
  try {
    const { recordFreshInstallSwitch } = await import("../core/store/fresh-switch.ts");
    recordFreshInstallSwitch({ vault, configPath });
  } catch {
    // An unreadable store is reported by doctor; the config write stands.
  }
}

export async function cmdInit(
  argv: string[],
  runMain: (command: string[]) => Promise<number>,
): Promise<number> {
  // `--interactive` is its own mode — composed of `init` + `brain init` +
  // per-target `install`. The non-interactive path below requires --vault.
  if (argv.includes("--interactive")) {
    const { cmdInitInteractive } = await import("./install/init-interactive.ts");
    return await cmdInitInteractive(
      argv.filter((a) => a !== "--interactive"),
      runMain,
    );
  }
  const { flags } = parseFlags(argv, {
    vault: { type: "string" },
    name: { type: "string", default: "Second Brain" },
    "agent-name": { type: "string" },
    timezone: { type: "string" },
    config: { type: "string" },
    force: { type: "boolean" },
  });
  const requestedConfigPath = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const agentName = (flags["agent-name"] as string | undefined) ?? null;
  const timezone = (flags["timezone"] as string | undefined) ?? null;

  if (timezone) {
    const timezoneValidation = validateTimezoneName(timezone);
    if (!timezoneValidation.ok) {
      process.stderr.write(
        `error: --timezone ${JSON.stringify(timezone)} is not a valid IANA name ` +
          `(${timezoneValidation.error}). ` +
          "Examples: Europe/Belgrade, America/New_York, UTC.\n",
      );
      return 1;
    }
  }

  // An explicit `--vault` must name a path: `resolve("")` is the working
  // directory, which must never become the vault by accident.
  const flagVault =
    flags["vault"] === undefined ? undefined : normalizeFlagString(String(flags["vault"]));
  if (flagVault === null) {
    process.stderr.write("error: --vault must be a non-empty path\n");
    return 1;
  }
  // Before the first write: no config, store or binding names such a folder.
  refuseBroadVault(flagVault, requestedConfigPath);
  // With no `--vault` the vault already configured is the one this run
  // initializes (a re-run to change the agent name or the timezone); with
  // none configured either, the brain lives in the store alone (design D14
  // item 1): init persists the other values and creates the store. Only
  // the machine config's own `vault` key counts: `VAULT_DIR`, a linked
  // project folder or an active profile name a vault for one session, and
  // must never be written back as the machine's vault.
  let configured: string | null;
  try {
    configured = flagVault === undefined ? configuredVaultKey(requestedConfigPath) : null;
  } catch (exc) {
    process.stderr.write(
      `error: cannot read the machine config: ${(exc as Error).message ?? exc}\n`,
    );
    return 1;
  }
  const vault = flagVault ?? configured;
  if (vault === null) return await initWithoutVault(agentName, timezone, requestedConfigPath);

  // v0.11.0: `o2b init` no longer writes content into the vault.
  // Content scaffolding belongs to `o2b brain init` (the Brain layer).
  // This verb persists machine-local config (vault path, agent name,
  // timezone) so other CLI verbs default to the right vault without
  // a --vault flag.
  void flags["force"]; // accepted for backward CLI compat; unused
  void flags["name"]; // accepted for backward CLI compat; unused
  const resolvedVault = resolve(vault).replace(/\\/g, "/");
  // On a fresh vault (no legacy `Brain/` tree) `o2b init` runs `o2b store
  // init` (design D14 item 1) and binds the vault to the store in the
  // device-local state, so the vault is store-only from its first write
  // and the note tools can tell it from a swapped one without a marker
  // file in the vault. A legacy vault gets no store here: a store moves
  // its search index (design D5), and the migration is its way in.
  const { holdsLegacyBrain } = await import("../core/store/legacy-tree.ts");
  const createStore = holdsLegacyBrain(resolvedVault) ? null : await openStoreCreation();
  let configPath: string;
  try {
    configPath = setConfigValue("vault", resolvedVault, requestedConfigPath);
    if (agentName) setConfigValue("agent_name", agentName, configPath);
    if (timezone) setConfigValue("timezone", timezone, configPath);
  } catch (exc) {
    process.stderr.write(
      `error: failed to persist plugin config: ${(exc as Error).message ?? exc}\n`,
    );
    return 1;
  }
  process.stdout.write(`initialized vault: ${resolvedVault}\n`);
  process.stdout.write(`vault path persisted to: ${configPath}\n`);
  if (
    createStore !== null &&
    !(await initBrainStoreForVault(createStore, resolvedVault, configPath))
  ) {
    return 1;
  }
  // After the store exists: a fresh vault records this device's switch
  // here, so its machine state moves to the device-local state at once.
  await recordFreshSwitchQuietly(resolvedVault, configPath);
  if (agentName) {
    process.stdout.write(`agent name registered: ${agentName}\n`);
    process.stdout.write(`agent name persisted to: ${configPath}\n`);
  }
  if (timezone) {
    process.stdout.write(`timezone registered: ${timezone}\n`);
    process.stdout.write(`timezone persisted to: ${configPath}\n`);
  }
  await writeSearchInitBlock(resolvedVault, configPath, {
    command: "init",
    argv,
    jsonRequested: flags["json"] === true,
  });
  // Guided first-run onboarding: turn the bare init into a walked-through
  // checklist of state-aware next steps (t_84500f39). Additive - the search
  // block above is unchanged. Best-effort: a checklist failure must never fail
  // the init that already persisted config.
  try {
    const onboarding = await import("./onboarding.ts");
    const checklist = await onboarding.buildOnboardingChecklist(resolvedVault, { configPath });
    process.stdout.write(onboarding.renderOnboardingChecklist(checklist));
  } catch {
    // onboarding is advisory; never break init
  }
  return 0;
}

async function cmdOnboarding(argv: string[]): Promise<number> {
  const { buildOnboardingChecklist, renderOnboardingChecklist } = await import("./onboarding.ts");
  const { flags } = parseFlags(argv, {
    vault: { type: "string" },
    config: { type: "string" },
    json: { type: "boolean" },
  });
  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  // With no vault the checklist walks the store (design D14).
  const vault = resolveOptionalVault(flags["vault"] as string | undefined, config);
  const checklist = await buildOnboardingChecklist(vault, { configPath: config });
  if (flags["json"]) {
    process.stdout.write(JSON.stringify(checklist, sortedReplacer, 2) + "\n");
    return 0;
  }
  process.stdout.write(renderOnboardingChecklist(checklist));
  return 0;
}

/**
 * Print the post-init search-onboarding block (design §10).
 *
 * Advertises `o2b search index` when the vault has no index. When the
 * user has already flipped `search_semantic_enabled` to true but no
 * embedding key is resolvable, the detailed configuration template is
 * appended. The block prints once, only during `o2b init` — no nagging
 * on other CLI invocations (the dedicated diagnostic is
 * `o2b search check`).
 */
async function writeSearchInitBlock(
  vault: string,
  configPath: string,
  stream: AdvisoryStream,
): Promise<void> {
  process.stdout.write("\nSearch:\n");
  // The index predicate and the rail are `init`'s alone here; loaded after
  // the heading, so the heading is out before either is evaluated.
  const [{ searchIndexExists }, { emitNextStep }] = await Promise.all([
    import("./onboarding.ts"),
    import("./advisory-rail.ts"),
  ]);
  // no-dead-ends, phase 3. Two defects at one line. It hand-wrote the
  // rail's own `next: <command>` format, which is the second mechanism
  // the rail exists to prevent; and it advertised the indexer
  // unconditionally, so on a vault that already had an index this block
  // asserted `search-index-missing` two lines above the onboarding
  // checklist reporting that same step as done. One command, two
  // contradictory answers. The predicate is shared with the checklist so
  // they cannot disagree again.
  if (!(await searchIndexExists(vault, configPath))) emitNextStep("search-index-missing", stream);

  const data = discoverConfig(configPath).data;
  // v0.10.10 — share the truthy / key-present logic with `o2b status`
  // through `resolveSemanticConfigState`. We only emit the detailed
  // template when the operator explicitly turned semantic search on
  // but did not configure the key.
  const { EMBEDDING_KEY_CONFIG, EMBEDDING_KEY_ENV } = await (
    await import("../core/search/index.ts")
  )
    .openSearch()
    .providers();
  const semantic = resolveSemanticConfigState(data, process.env, {
    EMBEDDING_KEY_CONFIG,
    EMBEDDING_KEY_ENV,
  });
  // Skip the embedding-key prompt when search is explicitly disabled
  // (no point onboarding semantic when the whole layer is off), the
  // semantic flag is off, or the key is already present.
  if (semantic.search_disabled || !semantic.semantic_enabled || semantic.embedding_key_present) {
    return;
  }

  process.stdout.write(
    [
      "",
      "Semantic search is enabled but no embedding key is configured.",
      "",
      "Either set in the config file (printed above), or via env vars:",
      "",
      `  search_semantic_enabled: "true"`,
      `  embedding_base_url:      "https://openrouter.ai/api/v1"`,
      `  embedding_model:         "google/gemini-embedding-2-preview"`,
      `  embedding_api_key:       "<your key>"`,
      "",
      "Env equivalents:",
      "  OPEN_SECOND_BRAIN_SEARCH_SEMANTIC=true",
      "  OPEN_SECOND_BRAIN_EMBEDDING_BASE_URL=...",
      "  OPEN_SECOND_BRAIN_EMBEDDING_MODEL=...",
      "  OPEN_SECOND_BRAIN_EMBEDDING_KEY=...",
      "",
      "A provider on another machine is sent the text of your pages, private ones excepted.",
      "",
      "Then:",
      "  o2b search check",
      "  o2b search index --embeddings",
      "",
    ].join("\n"),
  );
}

/**
 * Every code `o2b doctor` can return, named once so the returns below and
 * the tests read the same table.
 *
 * `probeIncomplete` carries the value `o2b search check` already spends on
 * a probe that did not complete, so one number means one thing across this
 * CLI; the assertion that they agree lives in the tests. It exists because
 * the other two numbers were both wrong for that finding. A readiness
 * probe whose budget elapsed used to be counted as a failure and exit 1,
 * which made a loaded machine report a healthy installation as broken;
 * classifying it honestly (see `READINESS_STATUS.unknown`) would otherwise
 * have moved it into the 0 that says the opposite. A run that could not
 * find out is neither, and now says so.
 */
export const DOCTOR_EXIT = Object.freeze({
  ok: 0,
  failed: 1,
  probeIncomplete: 6,
} as const);

export type DoctorExit = (typeof DOCTOR_EXIT)[keyof typeof DOCTOR_EXIT];

/**
 * The exit this run earned, from the counts rather than from what was
 * printed.
 *
 * Precedence follows `exitCodeForCheck` in `search/verbs/check.ts`: a
 * PROVED failure keeps the generic code even when a probe also failed to
 * complete, so the specific code never masks the more basic finding.
 */
export function doctorExitCode(
  failedChecks: number,
  readiness: ReadinessReport | null,
): DoctorExit {
  if (failedChecks > 0 || (readiness?.failed ?? 0) > 0) return DOCTOR_EXIT.failed;
  if ((readiness?.unknown ?? 0) > 0) return DOCTOR_EXIT.probeIncomplete;
  return DOCTOR_EXIT.ok;
}

/** The program an entry of a host starts, as the entry states it. */
interface RegisteredProgram {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * The hosts registered from this vault whose entry is not the one this
 * version writes, or null when there is none: a healthy doctor prints what
 * it did before. An old entry can lack what a release changed in the
 * command itself, which the host starts as it stands. An entry the user
 * changed stays, and is a fault once the program it names is gone. Registrations that
 * cannot be read are named as not checked, and are no fault of this check:
 * the `installed_runtimes` probe of `--readiness` counts them as one it
 * could not measure.
 */
async function checkHostRegistrations(
  vault: string,
  configPath: string,
): Promise<{ name: string; ok: boolean; message: string; fix?: string } | null> {
  const { machineStatePath } = await import("../core/state/machine-state.ts");
  const name = "host_registrations";
  try {
    // Looked at first, so a machine with no registration loads no adapter.
    if (!existsSync(machineStatePath(vault, INSTALL_MANIFEST_REL))) return null;
    const { openInstall } = await import("../core/install/index.ts");
    const {
      buildInstallEnv,
      driftedRegistrations,
      openInstallBlockReader,
      registerRecordedAdapters,
    } = await openInstall().groups("environment", "update");
    const loadInstallBlockSafe = await openInstallBlockReader();
    const env = buildInstallEnv({ vault, configPath, loadInstallBlockSafe });
    const found = driftedRegistrations(await registerRecordedAdapters(vault), env);
    if (found.length === 0) return null;
    const absent = await absentPrograms(found, env);
    const { platformWord } = await import("../core/shell-quote.ts");
    // An update works on the configured brain; for another one the command names it.
    const configured = resolveVault(configPath);
    const updated = configured !== null && realPathOf(configured) === realPathOf(vault);
    const command = ({ target, brain, byHand }: (typeof found)[number]) =>
      brain === undefined && updated
        ? `o2b update --target ${target} --force`
        : `o2b install --target ${target} --vault ${platformWord(brain ?? vault)} --apply` +
          (brain === undefined && byHand ? " --force" : "");
    const message = found
      .map((host) => {
        const { target, reason, byHand, unprotected, brain, unreadable } = host;
        if (unreadable) return `${target}: could not be checked: ${reason.replace(/\s+/g, " ")}`;
        const again = `\`${command(host)}\` writes it again`;
        if (brain !== undefined) {
          return (
            `${target}: ${reason}, and still starts commands that read the settings files of the ` +
            `project you are in; ${again}, with --force also what was changed by hand`
          );
        }
        if (!byHand) return `${target}: ${reason}`;
        const gone = absent.get(target);
        if (gone !== undefined) {
          return `${target}: changed by hand and kept, but it cannot start: ${gone}; ${again}`;
        }
        return unprotected
          ? `${target}: changed by hand and kept, but it still starts commands that read the ` +
              `settings files of the project you are in; ${again}`
          : `${target}: changed by hand, so \`o2b update\` keeps it; ${again}`;
      })
      .join("; ");
    // What the user changed and keeps is no fault while its programs are there
    // and its commands carry the start flags.
    const faults = found.filter(
      ({ target, byHand, unprotected, unreadable }) =>
        !unreadable && (!byHand || unprotected || absent.has(target)),
    );
    if (faults.length === 0) return { name, ok: true, message };
    const plain = faults.some(({ byHand, brain }) => !byHand && brain === undefined);
    // One that needs no --force goes first.
    const first = faults.find(({ byHand }) => !byHand) ?? faults[0]!;
    const fix = plain && updated ? "o2b update" : command(first);
    return { name, ok: false, message, fix };
  } catch (exc) {
    if (exc instanceof MissingOperationError) throw exc;
    const why = (exc as Error).message.replace(/\s+/g, " ");
    return { name, ok: true, message: `could not check the commands your hosts start: ${why}` };
  }
}

/**
 * By host, what is missing of the program that a registration kept as the
 * user changed it starts. Only a path that is not there counts: a bare name
 * may still be found by the host itself.
 */
async function absentPrograms(
  found: ReadonlyArray<{ target: string; commands?: ReadonlyArray<RegisteredProgram> }>,
  { env, cwd }: { env: Readonly<Record<string, string | undefined>>; cwd: string },
): Promise<ReadonlyMap<string, string>> {
  const absent = new Map<string, string>();
  // Loaded only for a changed registration: every other doctor run needs no probe.
  if (!found.some(({ commands }) => commands !== undefined && commands.length > 0)) return absent;
  const { openInstall } = await import("../core/install/index.ts");
  const { COMMAND_PROBE_VERDICT, probeCommandResolvability } = await openInstall().commandProbe();
  for (const { target, commands = [] } of found) {
    for (const { command, args } of commands) {
      if (absent.has(target) || command.trim() === "") continue;
      const { verdict, detail } = probeCommandResolvability(command, args, { env, cwd });
      if (verdict === COMMAND_PROBE_VERDICT.absent) absent.set(target, detail);
    }
  }
  return absent;
}

/**
 * Whether a setting may name a command, in the settings of the brain or in
 * this machine's configuration, or whether that is unknown. Nothing is loaded
 * for it that the doctor has not loaded.
 */
async function mayNameCommand(vault: string, config: string): Promise<boolean> {
  const { MACHINE_COMMAND_SETTINGS } = await import("../core/store/constants.ts");
  const { isStoreOnly, storedSettingMayHold } = await import("../core/store/store-only.ts");
  const { resolveConfiguredStoreRoot } = await import("../core/store/store-paths.ts");
  const names = [...MACHINE_COMMAND_SETTINGS];
  const fields = names.map((name) => name.slice(name.indexOf(".") + 1));
  try {
    const { data } = discoverConfig(config);
    return (
      names.some((name) => Object.hasOwn(data, `brain_${name.replaceAll(".", "_")}`)) ||
      brainYamlMayHold(vault, names) ||
      // The store the settings are read from is the configured one, whatever vault is looked at.
      (isStoreOnly({ vault, configPath: config }) &&
        storedSettingMayHold(resolveConfiguredStoreRoot(config).root, fields))
    );
  } catch {
    return true;
  }
}

/**
 * The lines that name a command Open Second Brain runs: in the settings of
 * the brain, where they have no effect, and in this machine's configuration.
 * It never fails: neither is a fault of the installation. Settings that
 * cannot be read are said to be.
 */
async function checkMachineCommands(vault: string, config: string) {
  const name = "machine_commands";
  const none = { name, ok: true, message: "no setting names a command for contested facts" };
  if (!(await mayNameCommand(vault, config))) return none;
  const { openPolicy } = await import("../core/brain/policy/index.ts");
  const { commandFindings } = await openPolicy({ vault, configPath: config }).settingReads();
  try {
    const found = commandFindings(vault, config);
    if (found.length === 0) return none;
    const message = found.map((line) => `${line.path}: ${line.message}`).join("; ");
    return { name, ok: true, message };
  } catch (exc) {
    if (exc instanceof MissingOperationError) throw exc;
    const why = (exc as Error).message.replace(/\s+/g, " ");
    return { name, ok: true, message: `could not look for commands in the settings: ${why}` };
  }
}

async function cmdDoctor(argv: string[]): Promise<number> {
  const { flags, positional } = parseFlags(argv, {
    vault: { type: "string" },
    config: { type: "string" },
    repo: { type: "string" },
    json: { type: "boolean" },
    readiness: { type: "boolean" },
  });
  // Sub-verbs: `o2b doctor selftest` and nothing else (yet). A positional
  // the doctor grammar does not know is a usage error, not something to
  // silently ignore - plain `doctor` with no positional is untouched.
  if (positional.length > 0) {
    const verb = positional[0]!;
    if (verb !== DOCTOR_SELFTEST_VERB) {
      throw new CliError(`unknown doctor verb: ${verb} (expected "${DOCTOR_SELFTEST_VERB}")`);
    }
    if (positional.length > 1) {
      throw new CliError(`unexpected argument after "${DOCTOR_SELFTEST_VERB}": ${positional[1]}`);
    }
    return await cmdDoctorSelftest(flags["json"] === true);
  }
  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const vault = requireVault(flags["vault"] as string | undefined, config);

  // The checks are `doctor`'s alone and heavy (the self-heal state pulls
  // the store): loaded here, so no other command pays for them.
  const [{ doctor }, { checkHermesResolverParity }, { checkSelfHealUpgrade }] = await Promise.all([
    import("../core/doctor.ts"),
    import("../core/install/index.ts").then(({ openInstall }) => openInstall().resolverParity()),
    import("../core/maintenance/self-heal-upgrade-state.ts"),
  ]);
  let results;
  try {
    const repoRoot = (flags["repo"] as string | undefined) ?? null;
    results = doctor({ vault, config, repoRoot });
    // Appended here rather than inside `doctor()` because it spawns a Python
    // interpreter to run the plugin's own resolver, and `core/doctor.ts` is
    // bundled into the OpenClaw artifact, which refuses a Python reference.
    // See the module docblock: OpenClaw has no Hermes plugin, so the check is
    // meaningless there, and this verb is the surface that owns the question.
    const parity = checkHermesResolverParity({ config, repoRoot });
    if (parity) results.push(parity);
    const drifted = await checkHostRegistrations(vault, config);
    if (drifted) results.push(drifted);
    // Also outside `doctor()`, which is bundled into the OpenClaw artifact.
    results.push(checkSelfHealUpgrade(vault));
    results.push(await checkMachineCommands(vault, config));
    // The shared MCP process and the role; outside `doctor()` for the same reason.
    const sessionDoctor = await import("./shared-doctor.ts");
    const sharedModule = await import("./mcp-shared.ts");
    results.push(
      await sessionDoctor.checkSharedMcp(
        { configPath: config, env: process.env },
        {
          control: sharedModule.control,
          privateFolder: sharedModule.privateFolder,
          SHARED_CODE_ROOT: sharedModule.SHARED_CODE_ROOT,
        },
      ),
    );
    results.push(...(await sessionDoctor.networkMcpResults(processDirsEnv())));
    results.push(await sessionDoctor.checkSessionRole(process.env));
  } catch (exc) {
    process.stderr.write(`error: doctor failed: ${(exc as Error).message ?? exc}\n`);
    return DOCTOR_EXIT.failed;
  }
  const failed = results.filter((r) => !r.ok).length;

  // Opt-in fail-fast readiness probes (t_cc234ff5). Without `--readiness`
  // this stays null and neither the output nor the exit code changes, so
  // plain `doctor` is byte-identical to before.
  let readiness: ReadinessReport | null = null;
  /** The terminal tag for one readiness status - probe lines and row lines alike. */
  let readinessTag: Readonly<Record<ReadinessStatus, string>> | null = null;
  if (flags["readiness"]) {
    // The probes (and their status vocabulary) are opt-in: loaded only when
    // asked for.
    const { runReadinessProbes, READINESS_STATUS } = await (
      await import("../core/install/index.ts")
    )
      .openInstall()
      .readiness();
    readinessTag = {
      [READINESS_STATUS.pass]: "PASS",
      [READINESS_STATUS.fail]: "FAIL",
      [READINESS_STATUS.skipped]: "SKIP",
      [READINESS_STATUS.unknown]: "UNKNOWN",
    };
    try {
      readiness = await runReadinessProbes({
        configPath: defaultConfigPath(),
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        vault,
        config,
        cwd: process.cwd(),
        expectedTools,
        // The probes resolve `config`, so its needs decide what is composed.
        searchOperations: await searchConfigOperations(config),
      });
    } catch (exc) {
      process.stderr.write(`error: doctor readiness failed: ${(exc as Error).message ?? exc}\n`);
      // The readiness run itself did not complete, so it established
      // nothing about readiness - but a base check that already failed is a
      // proved fault and outranks it, exactly as inside `doctorExitCode`.
      return failed > 0 ? DOCTOR_EXIT.failed : DOCTOR_EXIT.probeIncomplete;
    }
  }

  const exitCode = doctorExitCode(failed, readiness);

  if (flags["json"]) {
    const payload = {
      // Read off the same exit code the process returns, so the two
      // surfaces of one command cannot give contradictory answers. It is
      // two-valued and so cannot distinguish a proved failure from a run
      // that could not find out - `false` means only "not established as
      // healthy". WHICH of the two it was is in `readiness_summary`, in
      // each probe's own `status`, and in the exit code itself.
      ok: exitCode === DOCTOR_EXIT.ok,
      checks: results.map((r) => ({
        name: r.name,
        ok: r.ok,
        message: r.message,
        ...(r.fix !== undefined ? { fix: r.fix } : {}),
      })),
      ...(readiness
        ? {
            readiness: readiness.probes.map((p) => ({
              name: p.name,
              status: p.status,
              detail: p.detail,
              duration_ms: p.durationMs,
              // `client_versions`' per-target rows - the only probe that
              // sets them (t_8e49ec96). Absent on every other probe, so
              // the payload shape of the existing probes is unchanged.
              ...(p.rows !== undefined
                ? {
                    rows: p.rows.map((row) => ({
                      target: row.target,
                      status: row.status,
                      version: row.version,
                      detail: row.detail,
                    })),
                  }
                : {}),
            })),
            // The counts the human shape has always printed on its summary
            // line, so a caller reading JSON is not the only one who has to
            // reduce the array to learn that something went unmeasured.
            readiness_summary: {
              probes: readiness.probes.length,
              failed: readiness.failed,
              unknown: readiness.unknown,
            },
          }
        : {}),
      summary: { total: results.length, failed },
    };
    process.stdout.write(JSON.stringify(payload, sortedReplacer, 2) + "\n");
    return exitCode;
  }

  for (const r of results) {
    process.stdout.write(`[${r.ok ? "OK" : "FAIL"}] ${r.name}: ${r.message}\n`);
    // Attach the copy-pasteable remediation right under a failing check so an
    // operator can fix it without leaving the doctor output.
    if (!r.ok && r.fix) process.stdout.write(`       fix: ${r.fix}\n`);
  }
  // Scriptable aggregate: a summary line plus the {@link DOCTOR_EXIT} code
  // make `o2b doctor` usable as a setup/CI gate.
  process.stdout.write(`\ndoctor: ${results.length} checks, ${failed} failed\n`);

  if (readiness) {
    // Set together with the probes above: a report cannot exist without it.
    const READINESS_TAG = readinessTag as Readonly<Record<ReadinessStatus, string>>;
    process.stdout.write(
      `\nreadiness: ${readiness.probes.length} probes, ${readiness.failed} failed` +
        (readiness.unknown > 0 ? `, ${readiness.unknown} unknown\n` : `\n`),
    );
    for (const p of readiness.probes) {
      // Rendering `unknown` as SKIP would say "not configured" about a probe
      // that found something it could not read, which is the conflation this
      // release is about: the vocabulary grew a fourth member precisely
      // because three could not carry "could not measure" without lying in
      // one direction. Only the new member gets a new tag - the three that
      // already existed keep their exact spelling, so a reader sees a
      // byte-identical line for every outcome it already knew.
      const tag = READINESS_TAG[p.status];
      process.stdout.write(`[${tag}] ${p.name}: ${p.detail}\n`);
      // The per-target rows a probe reports (today, `client_versions`'):
      // one indented line each, so an operator reading the terminal sees
      // WHICH client answered and with what. The probe's own detail is
      // the census only, so this is where each client's answer is named.
      for (const row of p.rows ?? []) {
        process.stdout.write(
          `       ${READINESS_TAG[row.status]} ${row.target}` +
            (row.version !== null ? `: ${row.version}` : "") +
            (row.version === null && row.detail ? ` (${row.detail})` : "") +
            `\n`,
        );
      }
    }
  }
  return exitCode;
}

/** The one sub-verb the `doctor` command carries today. */
const DOCTOR_SELFTEST_VERB = "selftest";

/**
 * `o2b doctor selftest` - the functional self-test harness (t_c00cc548).
 *
 * Drives a real throwaway store end to end (open + migrate, index pass,
 * direct document roundtrip, keyword/trigram query, concurrent writers
 * through the writer lock, delete, orderly close) and reports one
 * CheckResult-shaped entry per stage. This is a VERB, not a `doctor()`
 * check, for two reasons: a full store roundtrip is the heaviest probe
 * imaginable and would defeat the readiness registry's per-probe budget,
 * and `core/doctor.ts` is bundled into the OpenClaw artifact under import
 * policing, so the harness module is standalone and only this verb imports
 * it.
 *
 * Exit codes reuse {@link DOCTOR_EXIT} - the wave-wide vocabulary, no new
 * numbers: 0 every stage passed; 1 a stage failed (the entry names the
 * fault and the fix); 6 the harness itself could not run (temp storage
 * unavailable), because it then established nothing about the store.
 *
 * The `--json` payload is the harness module's stable projection: no
 * timestamps, no paths, no durations - two healthy runs on one machine
 * stringify byte-identically. Wall-clock timings render in the human
 * surface only.
 */
async function cmdDoctorSelftest(json: boolean): Promise<number> {
  // The harness opens a real store; only this verb needs it, so only this
  // verb loads it.
  const { runDoctorSelftest, selftestJsonPayload, SELFTEST_STAGE_NAMES } = await (
    await import("../core/install/index.ts")
  )
    .openInstall()
    .selftest();
  let report: SelftestReport;
  try {
    report = await runDoctorSelftest({
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      searchOperations: await searchConfigOperations(defaultConfigPath()),
    });
  } catch (exc) {
    // Stage faults are caught inside the harness; a throw here means the
    // harness could not even assemble a report, which is the run-incomplete
    // case, not a proved store fault.
    process.stderr.write(`error: doctor selftest could not run: ${describeErrorChain(exc)}\n`);
    return DOCTOR_EXIT.probeIncomplete;
  }
  const exit: DoctorExit = !report.harnessRan
    ? DOCTOR_EXIT.probeIncomplete
    : report.ok
      ? DOCTOR_EXIT.ok
      : DOCTOR_EXIT.failed;

  if (json) {
    process.stdout.write(JSON.stringify(selftestJsonPayload(report), sortedReplacer, 2) + "\n");
    return exit;
  }

  /** Column width for the stage-name column of the human rendering. */
  const SELFTEST_STAGE_NAME_WIDTH = Math.max(...SELFTEST_STAGE_NAMES.map((name) => name.length));
  const tempState =
    report.tempRoot === null ? "not created" : report.tempRemoved ? "removed" : "NOT removed";
  process.stdout.write(
    `doctor selftest: temp vault ${report.tempRoot ?? "(none)"} (${tempState})\n`,
  );
  for (const stage of report.stages) {
    const tag = stage.ok ? "ok" : "FAIL";
    const timing = stage.timingMs
      ? `; p50 ${stage.timingMs.p50Ms}ms / p100 ${stage.timingMs.p100Ms}ms`
      : "";
    process.stdout.write(
      `  ${stage.name.padEnd(SELFTEST_STAGE_NAME_WIDTH)}  ${tag.padEnd(4)}  ` +
        `${stage.message} (${stage.durationMs}ms${timing})\n`,
    );
    for (const warning of stage.warnings) {
      process.stdout.write(`       warning: ${warning}\n`);
    }
    if (!stage.ok && stage.fix) {
      process.stdout.write(`       fix: ${stage.fix}\n`);
    }
  }
  const warnings = report.warnings;
  const warningCount = `${warnings} warning${warnings === 1 ? "" : "s"}`;
  if (!report.harnessRan) {
    const firstFault = report.stages.find((stage) => !stage.ok)?.message ?? "unknown fault";
    process.stdout.write(`doctor selftest: could not run (${firstFault})\n`);
  } else if (report.ok) {
    process.stdout.write(`doctor selftest: ok (${report.stages.length} stages, ${warningCount})\n`);
  } else {
    const failed = report.stages.filter((stage) => !stage.ok).length;
    process.stdout.write(
      `doctor selftest: FAILED (${failed} of ${report.stages.length} stages failed, ${warningCount})\n`,
    );
  }
  return exit;
}

/**
 * `o2b export-config --output <file>` - the machine-config snapshot an
 * operator hands to someone else when reporting a problem, which is
 * exactly why it is an egress path (registry entry `config-export`).
 *
 * It used to redact through a private copy in `config.ts` that matched
 * five substrings against KEY NAMES and never inspected a value, so a
 * credential stored under a name that copy did not recognise was written
 * out in full. Both halves now come from the shared redactor, and a value
 * the redactor could only partially scan refuses the write instead of
 * producing a file that claims to be clean.
 */
async function cmdExportConfig(argv: string[]): Promise<number> {
  const { flags } = parseFlags(argv, {
    config: { type: "string" },
    output: { type: "string", required: true },
  });
  const result = discoverConfig(flags["config"] as string | undefined);
  const declared = declaredForExport(declaredListSource(flags["config"] as string | undefined));
  const verdict = redactForEgress(
    "config-export",
    {
      config_path: String(result.path),
      config_exists: result.exists,
      config: result.data as Record<string, unknown>,
    },
    { declared: declared.hide },
  );
  if (verdict.outcome !== EGRESS_OUTCOME.released) {
    process.stderr.write(`error: ${verdict.detail}\n`);
    return 1;
  }
  const output = String(flags["output"]);
  // A destination the caller names is no way past a migration gate.
  assertDestinationOutsideGatedVault(output);
  await assertDestinationOutsideView(
    output,
    "file",
    [],
    normalizeFlagString(flags["config"]) ?? undefined,
  );
  try {
    mkdirSync(resolve(output, ".."), { recursive: true });
    writeFileSync(output, JSON.stringify(verdict.payload, sortedReplacer, 2) + "\n", "utf8");
  } catch (exc) {
    process.stderr.write(`error: failed to export config: ${(exc as Error).message ?? exc}\n`);
    return 1;
  }
  process.stdout.write(`exported: ${output}\n`);
  process.stderr.write(declared.notice());
  return 0;
}

async function cmdSecrets(argv: string[]): Promise<number> {
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    // The one clarification the two surfaces cannot state inline: without
    // --vault the fallback reads the reference name itself, so a store
    // name and its env-var spelling can disagree without either lying.
    process.stdout.write(
      "usage: o2b secrets list|status [args...]\n" +
        "Without --vault, the env fallback reads the reference name verbatim, case-sensitively.\n",
    );
    return argv.length === 0 ? 2 : 0;
  }
  const verb = argv[0]!;
  const rest = argv.slice(1);
  switch (verb) {
    case "list":
      return await cmdSecretsList(rest);
    case "status":
      return await cmdSecretsStatus(rest);
    default:
      process.stderr.write(`error: unknown secrets verb: ${verb}\n`);
      return 2;
  }
}

async function cmdSecretsList(argv: string[]): Promise<number> {
  const { flags, positional } = parseFlags(argv, {
    config: { type: "string" },
    json: { type: "boolean" },
    vault: { type: "string" },
  });
  if (positional.length > 0) {
    process.stderr.write(
      `error: secrets list does not accept positional arguments: ${positional.join(" ")}\n`,
    );
    return 2;
  }
  const discovery = discoverConfig(flags["config"] as string | undefined);
  // With `--vault`, availability joins the vault's custody store (metadata
  // only - a locked envelope still counts), read through the door at this
  // demand point; without it, the env-only lookup exactly as before loads
  // no custody. The names the door listed are handed to the inspection,
  // which reads the store no second time.
  const vault = normalizeFlagString(flags["vault"]);
  const refs =
    vault !== null
      ? listNamedSecretAvailabilityIn(
          new Set(
            (await import("../core/brain/secrets/index.ts"))
              .listSecrets(vault, restrictToOwner)
              .map((meta) => meta.name),
          ),
          discovery.data,
        )
      : listSecretReferences(discovery.data, process.env);
  if (flags["json"]) {
    process.stdout.write(
      JSON.stringify(
        {
          config_path: discovery.path,
          config_exists: discovery.exists,
          secrets: refs.map((ref) => ({
            config_key: ref.configKey,
            name: ref.name,
            available: ref.available,
            // Present only on a reference the grammar cannot spell - a
            // value that refuses at use time no matter what the store or
            // the environment holds (additive-only row shape).
            ...(ref.invalid === true ? { invalid: true } : {}),
          })),
        },
        null,
        2,
      ) + "\n",
    );
    return 0;
  }
  for (const ref of refs) {
    const state =
      ref.invalid === true ? "invalid reference" : ref.available ? "available" : "missing";
    process.stdout.write(`${ref.configKey}: ${ref.name} (${state})\n`);
  }
  return 0;
}

async function cmdSecretsStatus(argv: string[]): Promise<number> {
  const { flags, positional } = parseFlags(argv, {
    config: { type: "string" },
    json: { type: "boolean" },
    vault: { type: "string" },
  });
  if (positional.length !== 1) {
    process.stderr.write("error: secrets status requires exactly one secret name\n");
    return 2;
  }
  void flags["config"];
  const name = positional[0]!;
  // With `--vault`, a store-held name counts as available from metadata
  // alone (a locked envelope still counts, no decrypt); without it, the
  // env-only lookup exactly as before. The exit-code contract is
  // unchanged: available exits 0, missing exits 1.
  const vault = normalizeFlagString(flags["vault"]);
  const available =
    vault !== null
      ? namedSecretAvailableIn(
          new Set(
            (await import("../core/brain/secrets/index.ts"))
              .listSecrets(vault, restrictToOwner)
              .map((meta) => meta.name),
          ),
          name,
        )
      : Boolean(process.env[name]);
  if (flags["json"]) {
    process.stdout.write(JSON.stringify({ name, available }, null, 2) + "\n");
  } else {
    process.stdout.write(`${name}: ${available ? "available" : "missing"}\n`);
  }
  return available ? 0 : 1;
}

async function cmdIndex(argv: string[]): Promise<number> {
  const { flags } = parseFlags(argv, { vault: { type: "string" } });
  const vault = requireVault(flags["vault"] as string | undefined, defaultConfigPath());
  // The page lister, the write guard and the index path are `index`'s alone.
  const [
    { listVaultPages, writeFrontmatter },
    { BRAIN_INDEX_REL },
    { BRAIN_ROOT_REL, lookAtDirectory },
    { assertOutsideCore, pathIsInside, vaultRelative },
    { assertVaultIdentityForWrite },
    { CLI_TRANSPORT_REACH },
  ] = await Promise.all([
    import("../core/vault.ts"),
    import("../core/brain/paths.ts"),
    import("../core/fs/index.ts"),
    import("../core/path-safety.ts"),
    import("../core/brain/vault-identity.ts"),
    import("./transport-reach.ts"),
  ]);
  let pages;
  try {
    pages = listVaultPages(vault, { reach: CLI_TRANSPORT_REACH });
  } catch (exc) {
    process.stderr.write(`error: failed to list vault pages: ${(exc as Error).message ?? exc}\n`);
    return 1;
  }
  if (pages.length === 0) {
    process.stdout.write(`no markdown pages found in vault: ${vault}\n`);
    return 0;
  }
  // The index is a file of the `Brain/` tree, and a vault without that
  // folder keeps its brain in the store. Creating the folder for the index
  // would make every machine of this vault that has no switch record of its
  // own read as one with file memory (`store-only.ts`), its records in the
  // store set aside. Only a folder that is not there counts: a failed look
  // goes on to the write, which names its own error.
  if (lookAtDirectory(resolve(vault, BRAIN_ROOT_REL)) === "absent") {
    process.stdout.write(
      `no index written: ${vault} has no ${BRAIN_ROOT_REL}/ folder. A brain kept in the brain ` +
        `store has no ${BRAIN_INDEX_REL}; a search finds the pages without one.\n`,
    );
    return 0;
  }
  const lines: string[] = [
    `# Vault Index`,
    "",
    `Auto-generated index of ${pages.length} pages.`,
    "",
  ];
  for (const p of pages) {
    // `vaultRelative`, not a prefix strip: slicing off `vault` and a
    // leading `/` left `\notes\a.md` on Windows, where the separator
    // is a backslash and the listing wants the vault's POSIX form.
    const rel = pathIsInside(p.path, vault) ? vaultRelative(p.path, vault) : p.path;
    lines.push(`- [[${p.title}]]  \`${rel}\``);
  }
  const indexPath = resolve(vault, BRAIN_INDEX_REL);
  try {
    // `Brain/_INDEX.md` is a vault write: the guard refuses it on a frozen
    // vault, a wrong store and a vault a migration is moving.
    assertVaultIdentityForWrite(vault);
    assertOutsideCore(vault, indexPath);
    assertPageNotLocked(indexPath);
    writeFrontmatter(indexPath, { title: "Index", type: "index" }, lines.join("\n"));
  } catch (exc) {
    process.stderr.write(`error: failed to write index: ${(exc as Error).message ?? exc}\n`);
    return 1;
  }
  process.stdout.write(`index regenerated: ${indexPath} (${pages.length} pages)\n`);
  return 0;
}

/** The C1 control range, which `JSON.stringify` leaves as raw characters. */
const C1_CONTROL_RE = /[\u0080-\u009f]/g;

/**
 * A refused argv value as it is echoed to stderr: JSON-quoted, which
 * escapes the C0 controls, with the C1 controls (the 8-bit CSI U+009B
 * among them) escaped as `\uXXXX` too, so no terminal control sequence
 * reaches the operator's screen.
 */
function quoteRefusedValue(value: string): string {
  return JSON.stringify(value).replace(
    C1_CONTROL_RE,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

import type { McpSharedOps } from "./mcp-shared.ts";
import { processDirsEnv } from "../core/runtime/platform-dirs.ts";
import type { TokenSourceContext } from "../core/serving/index.ts";

/**
 * The bound shared-process operations for the pulse watch start: this
 * module lazy-loads the shared module at the same demand point the
 * watch start did, and binds its process runner to the assembly
 * loader above, which is this module's own.
 */
export async function loadMcpSharedOps(): Promise<McpSharedOps> {
  const shared = await import("./mcp-shared.ts");
  return {
    control: shared.control,
    SHARED_NOT_SERVED_EXIT: shared.SHARED_NOT_SERVED_EXIT,
    privateFolder: shared.privateFolder,
    SHARED_CODE_ROOT: shared.SHARED_CODE_ROOT,
    watchServicePaths: shared.watchServicePaths,
    runSharedProcess: (opts) =>
      shared.runSharedProcess(opts, { loadMcpAssembly, resolveMcpLaunch }),
  };
}

/**
 * The MCP operations the transports are given (`MCP_ASSEMBLY`,
 * `core/serving/transport-contract.ts`), loaded once a transport is
 * selected: through the server module this command already loads on
 * demand, so no transport imports the MCP assembly and no new import of
 * MCP is added. The shared process takes it from here after its lock.
 */
export async function loadMcpAssembly() {
  const { MCP_ASSEMBLY } = await import("../mcp/server.ts");
  MCP_ASSEMBLY.rememberPackagePaths();
  return MCP_ASSEMBLY;
}

const MCP_READ_ONLY_ENV = "OPEN_SECOND_BRAIN_MCP_READ_ONLY";
/** The only values that leave the server writing: a slip closes and does not open. */
const NOT_READ_ONLY: ReadonlyArray<string> = Object.freeze(["", "0", "false"]);

/** Whether the environment of the caller asks for a server that only reads. */
const readOnlyByEnvironment = (): boolean =>
  !NOT_READ_ONLY.includes(callerEnv()[MCP_READ_ONLY_ENV] ?? "");

export async function resolveMcpLaunch(
  argv: string[],
  err: (text: string) => void = (text) => {
    process.stderr.write(text);
  },
): Promise<McpLaunch | number> {
  const { flags } = parseFlags(argv, {
    vault: { type: "string" },
    config: { type: "string" },
    repo: { type: "string" },
    scope: { type: "string" },
    "writer-only": { type: "boolean" },
    "read-only": { type: "boolean" },
    "tool-profile": { type: "string" },
    "host-target": { type: "string" },
    harness: { type: "string" },
    probe: { type: "boolean" },
    json: { type: "boolean" },
    transport: { type: "string", default: "stdio" },
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "0" },
    "api-key": { type: "string" },
    "allow-tool": { type: "string-array" },
    "disable-tool": { type: "string-array" },
    "max-tools": { type: "string" },
  });

  const readOnlyFlag = Boolean(flags["read-only"]);
  const readOnly = readOnlyFlag || readOnlyByEnvironment();

  // The server of a dream session (change `dream-launched-agent`): an exact
  // profile reachable only by this flag, never by the config key, and
  // only for a live run the dream worker made. The executor is compared
  // once a profile is named at all: the ordinary server has no use for it.
  const toolProfileFlag = flags["tool-profile"] as string | undefined;
  if (toolProfileFlag !== undefined) {
    const { DREAM_EXECUTOR_PROFILE, serveDreamExecutor } = await import("../mcp/dream-executor.ts");
    if (toolProfileFlag === DREAM_EXECUTOR_PROFILE) {
      if (readOnly) {
        err(
          `o2b mcp: a dream session writes its answers, so its server refuses ` +
            `${readOnlyFlag ? "--read-only" : MCP_READ_ONLY_ENV}\n`,
        );
        return 2;
      }
      const dreamConfigPath = (flags["config"] as string | undefined) ?? defaultConfigPath();
      const dreamVault = normalizeFlagString(flags["vault"] as string | undefined) ?? null;
      return {
        kind: "dream",
        run: () =>
          serveDreamExecutor({ env: process.env, configPath: dreamConfigPath, vault: dreamVault }),
      };
    }
  }

  // `--writer-only` is an alias for `--scope writer`. The two flags
  // are mutually consistent; if the user passes both, `--writer-only`
  // wins only when `--scope` is absent or already "writer". A
  // contradictory pair (e.g. `--scope full --writer-only`) is
  // rejected to avoid silent surprises.
  const writerOnly = Boolean(flags["writer-only"]);
  const explicitScope =
    (flags["scope"] as string | undefined) ?? (writerOnly ? TOOL_SCOPE.writer : undefined);
  if (explicitScope !== undefined && !isToolScope(explicitScope)) {
    err(
      `o2b mcp: invalid --scope value: ${explicitScope}; expected one of: ${TOOL_SCOPES.join(", ")}\n`,
    );
    return 2;
  }
  if (writerOnly && explicitScope !== TOOL_SCOPE.writer) {
    err(`o2b mcp: --writer-only conflicts with --scope ${explicitScope}\n`);
    return 2;
  }

  // The two flags name two servers. The variable is no contradiction: it
  // reaches every server of a session, and a writer server under it keeps
  // its reading forms.
  let writerFlag: string | null = null;
  if (writerOnly) writerFlag = "--writer-only";
  else if (explicitScope === TOOL_SCOPE.writer) writerFlag = "--scope writer";
  else if (explicitScope === undefined && toolProfileFlag?.trim() === TOOL_SCOPE.writer) {
    writerFlag = "--tool-profile writer";
  }
  if (readOnlyFlag && writerFlag !== null) {
    err(`o2b mcp: --read-only conflicts with ${writerFlag}\n`);
    return 2;
  }

  // Which runtime launched this server. Written into the generated
  // registration by the install adapter, and read back only by the
  // capability report, which cites that host's published tool ceiling.
  // An unrecognised value is refused rather than dropped: silently
  // ignoring it would report the ceiling as unchecked on a host that
  // publishes one, which is the exact silence this flag exists to end.
  // The refused value is echoed quoted and escaped (quoteRefusedValue),
  // so a control character in it reaches stderr escaped.
  const hostTargetFlag = flags["host-target"] as string | undefined;
  if (hostTargetFlag !== undefined && !isInstallTargetId(hostTargetFlag)) {
    err(
      `o2b mcp: invalid --host-target value: ${quoteRefusedValue(hostTargetFlag)}; ` +
        `expected one of: ${INSTALL_TARGET_IDS.join(", ")}\n`,
    );
    return 2;
  }
  const hostTarget = hostTargetFlag as InstallTargetId | undefined;

  // Which harness launched this server, for the scoped standing rules
  // (`Brain/standing-rules/harness/<id>.md`). Written by the packager into
  // the plugin registration (Claude Code) or the bridge argv (Hermes);
  // absent falls back to `--host-target`. Refused when unknown for the
  // same reason `--host-target` is: a typo would silently match no file.
  const harnessFlag = flags["harness"] as string | undefined;
  const { openRules } = await import("../core/rules/index.ts");
  const { HARNESS_IDS, isHarnessId } = await openRules().standing();
  if (harnessFlag !== undefined && !isHarnessId(harnessFlag)) {
    err(
      `o2b mcp: invalid --harness value: ${quoteRefusedValue(harnessFlag)}; ` +
        `expected one of: ${HARNESS_IDS.join(", ")}\n`,
    );
    return 2;
  }
  const harness = harnessFlag as HarnessId | undefined;
  // Captured once, at launch: the project scope is the directory the
  // runtime started this server in, not wherever a later chdir points.
  const workspaceDir = callerCwd();

  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const transport = flags["transport"] as "stdio" | "http";
  if (transport !== "stdio" && transport !== "http") {
    err(`o2b mcp: invalid --transport value: ${transport}; expected one of: stdio, http\n`);
    return 2;
  }
  const rawPort = flags["port"] as string;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    err(`o2b mcp: --port must be an integer from 0 to 65535\n`);
    return 2;
  }
  const host = flags["host"] as string;
  // An argv flag is visible in every process listing on the host, so the
  // key can arrive through the environment instead. The flag wins when
  // both are set - an explicit argument is the operator's most recent
  // word.
  const apiKey =
    (flags["api-key"] as string | undefined) ??
    process.env["OPEN_SECOND_BRAIN_MCP_API_KEY"] ??
    undefined;
  // Bearer is optional on a loopback bind (the loopback bind + Host/Origin
  // rebinding guard are the baseline defence) but a credential source is
  // mandatory on a non-loopback host, which would otherwise expose the Brain
  // unauthenticated on the network: the shared key, or a non-empty per-agent
  // token map (write-side-trust, Task 7). The vault resolves without
  // throwing here so the pre-check keeps its answer (and its exit code) on
  // a machine with no vault at all.
  // An explicit blank `--vault` names no vault (it is refused below); it
  // must not resolve the token file against the working directory.
  const mapVault =
    normalizeFlagString(flags["vault"] as string | undefined) ?? resolveVault(config) ?? null;
  // The HTTP transport's module is an HTTP server's alone: a stdio server
  // never loads it. The pre-check and the serving branch below share the
  // one load.
  let httpModule: HttpTransport | null = null;
  const loadHttp = async (): Promise<HttpTransport> => {
    if (httpModule === null) httpModule = await loadHttpTransport();
    return httpModule;
  };
  if (transport === "http") {
    const http = await loadHttp();
    if (
      !http.isLoopbackHost(host) &&
      (apiKey === undefined || apiKey === "") &&
      !(await mintedTokenKnown({
        vault: mapVault,
        configPath: config,
        protectToOwner: restrictToOwner,
      }))
    ) {
      err(
        "o2b mcp: --api-key (or OPEN_SECOND_BRAIN_MCP_API_KEY) or at least one minted agent token " +
          "is required when --transport http binds a non-loopback --host\n",
      );
      return 2;
    }
  }

  // Named tool-surface profile: flag wins over the config key. An unknown
  // name FAILS CLOSED (audit L5): a profile is how an operator narrows
  // what an agent may call, and a typo that silently widened it to the
  // full surface would grant exactly the tools the profile withheld. The
  // choice is made below the entry units and loads no tool registration;
  // a windowed profile's window stays named until the tool surface
  // expands it (`evaluateToolSurface`).
  const explicitWindow = parseCapabilityWindow(flags);
  const surface = await resolveLaunchProfile({
    profileName: flags["tool-profile"] as string | undefined,
    configuredProfile: () => resolveMcpToolProfile(config),
    // Only a registration `o2b install` wrote names its target.
    installed: hostTarget !== undefined,
    ...(harness !== undefined ? { harness } : {}),
    ...(explicitScope !== undefined ? { explicitScope } : {}),
    ...(explicitWindow !== undefined ? { explicitWindow } : {}),
  });
  if (surface.unknownProfile !== undefined) {
    err(
      `o2b mcp: unknown tool profile "${surface.unknownProfile}" ` +
        `(from ${surface.unknownProfile === (flags["tool-profile"] as string | undefined)?.trim() ? "--tool-profile" : "mcp_tool_profile / OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE"}); ` +
        `refusing to start rather than serve the full surface ` +
        `(known: ${toolProfileNames().join(", ")})\n`,
    );
    return 2;
  }
  const scope = surface.scope;
  const serverName = scope === "writer" ? "open-second-brain-writer" : "open-second-brain";
  const capabilityWindow = surface.window;

  if (flags["probe"]) {
    const probe = {
      vault: flags["vault"] as string | undefined,
      config,
      scope,
      readOnly,
      serverName,
      json: Boolean(flags["json"]),
      capabilityWindow,
      hostTarget,
    };
    return { kind: "probe", run: () => runMcpProbe(probe) };
  }

  // The vault is optional (design D14): a server with none starts, answers
  // `second_brain_status` and the store tools, and refuses each
  // vault-adapter tool by name.
  const vault = resolveOptionalVault(flags["vault"] as string | undefined, config);
  const repoRoot = (flags["repo"] as string | undefined) ?? null;
  return {
    kind: "serve",
    scope,
    readOnly,
    serverName,
    capabilityWindow,
    hostTarget,
    harness,
    workspaceDir,
    config,
    transport,
    host,
    port,
    apiKey,
    vault,
    repoRoot,
  };
}

/** The tool surface a server started this way shows. */
async function toolSurfaceOf(
  launch: Pick<
    Extract<McpLaunch, { kind: "serve" }>,
    "scope" | "serverName" | "capabilityWindow" | "hostTarget"
  > & { readonly readOnly?: boolean },
) {
  const { shownToolSurface } = await import("../mcp/tools.ts");
  const { scope, serverName, capabilityWindow: window, hostTarget } = launch;
  return shownToolSurface({ scope, serverName, window, hostTarget }, launch.readOnly === true);
}

const CONFIG_FLAG = "--config";

/**
 * The tools a server of this version lists when it is started as
 * `o2b mcp <args>` in `env` and in the folder `cwd`, or null when it refuses that start. Every
 * setting is read from `env`, the config file it names included, a relative
 * one below `cwd`, and the environment of this process stays as it is.
 */
async function expectedTools(
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<ReadonlyArray<string> | null> {
  const machine = processDirsEnv();
  // A program takes its home folder from the environment it is started in.
  const home = env[machine.platform === "win32" ? "USERPROFILE" : "HOME"] || machine.home;
  const config = resolve(cwd, configPathFromEnv({ ...machine, home, env }));
  const own = args.map((arg, at) => {
    // An empty value names no file in either form.
    if (args[at - 1] === CONFIG_FLAG) return arg === "" ? arg : resolve(cwd, arg);
    const inline = arg.startsWith(`${CONFIG_FLAG}=`) ? arg.slice(CONFIG_FLAG.length + 1) : "";
    return inline === "" ? arg : `${CONFIG_FLAG}=${resolve(cwd, inline)}`;
  });
  const connection = { id: "connection-check", env: { ...env }, cwd };
  const listed = async (): Promise<ReadonlyArray<string> | null> => {
    try {
      // The file of the arguments counts over that of the environment.
      const launch = await resolveMcpLaunch([CONFIG_FLAG, config, ...own], () => {});
      if (typeof launch === "number" || launch.kind !== "serve") return null;
      const { tools } = await toolSurfaceOf(launch);
      return tools.filter((tool) => tool.hidden !== true).map((tool) => tool.name);
    } catch (exc) {
      // A server started this way ends with the same words.
      const refusals = [CliError, ConfigReadError, NoVaultConfiguredError];
      if (refusals.some((refusal) => exc instanceof refusal)) return null;
      throw exc;
    }
  };
  // The `--config` of the command running now is none of the server's.
  return runInConnection(connection, () => withCommandLineConfig(undefined, listed));
}

async function cmdMcp(argv: string[]): Promise<number> {
  // `o2b mcp token` is a management sub-dispatcher, not the server: it
  // mints, rotates, revokes and lists the named per-agent tokens in the
  // vault's store. Routed before any flag parsing - the server's schema
  // would read `token` as a stray positional and start serving - and it
  // is dispatched through the same switch-case-visible `mcp` command, so
  // the manifest census stays untouched.
  if (argv[0] === "token") {
    const { handleMcpTokenCommand } = await import("./bootstrap/token-cli.ts");
    return await handleMcpTokenCommand(argv.slice(1));
  }
  // The shared MCP process's own verbs (`serve`, `status`, `drain`):
  // routed before flag parsing for the reason `token` is.
  if (argv[0] === "shared") {
    const { cmdMcpShared } = await import("./mcp-shared.ts");
    return await cmdMcpShared(argv.slice(1), { loadMcpAssembly, resolveMcpLaunch });
  }
  // The HTTP server as a service of this user's service manager: routed
  // before flag parsing for the same reason.
  if (argv[0] === "http") {
    const { cmdMcpHttp } = await import("./mcp-http.ts");
    return await cmdMcpHttp(argv.slice(1), { resolveMcpLaunch, runMcpServer });
  }
  const launch = await resolveMcpLaunch(argv);
  if (typeof launch === "number") return launch;
  if (launch.kind !== "serve") return await launch.run();
  return await runMcpServer(launch);
}

/**
 * Serve a resolved launch until it ends. `onListening` runs once an HTTP
 * server is bound; when it throws, the server is closed and the error goes on.
 */
async function runMcpServer(
  launch: Extract<McpLaunch, { kind: "serve" }>,
  onListening?: (handle: HttpServerHandle) => void,
): Promise<number> {
  const {
    scope,
    readOnly,
    serverName,
    capabilityWindow,
    hostTarget,
    harness,
    workspaceDir,
    config,
    transport,
    host,
    port,
    apiKey,
    vault,
    repoRoot,
  } = launch;
  const vaultLabel = vault ?? "none";

  // A served transport outlives every other verb, so it is the one place
  // a stray rejection from core can end the process mid-session, and
  // Claude Code and Codex never restart a dead MCP server. Installed
  // before the background vault refresh (its detached work is the first
  // that could reject; on stdio it starts only once the first
  // `tools/list` answer is out, still under this guard) and released
  // before the verb returns, so the top-level `main().catch` still fails
  // loudly once the server stops. The probe above returns before this
  // point: a one-shot check should crash loudly. See `mcp-fault-guard.ts`.
  const { installMcpFaultGuard } = await import("./mcp-fault-guard.ts");
  const faults = installMcpFaultGuard();
  try {
    // A served transport's own modules: the signal drain, and - per
    // transport below - the transport itself. The probe returned above and
    // never loads them.
    const { installMcpSignalDrain } = await import("./mcp-drain.ts");
    // Hands-off post-upgrade maintenance: if the vault's on-disk state lags the
    // running version (stale Brain managed files, stale/missing search index),
    // bring it current with no user action. Fire-and-forget, full scope only
    // (the writer server skips it), never blocks or fails server start; a needed
    // reindex runs detached in the background.
    //
    // On stdio the refresh starts from the first of three moments: the
    // answer to the first `tools/list`, a 10 s timer, or - added back for
    // a client that reaches neither - the server's normal end of input
    // (below), where the verb also waits for the hand-off to complete.
    //
    // A server started only to see whether it answers, and one that only
    // reads, leave the vault as it is: none of the moments starts anything.
    const onlyAnswers = startedForCheck();
    let vaultRefreshStarted = false;
    let vaultRefresh: Promise<void> = Promise.resolve();
    let vaultRefreshTimer: ReturnType<typeof setTimeout> | undefined;
    const startVaultRefresh = (): void => {
      if (scope !== "full" || vault === null || onlyAnswers || readOnly) return;
      if (vaultRefreshStarted) return;
      vaultRefreshStarted = true;
      clearTimeout(vaultRefreshTimer);
      // The maintenance module and the migration host are this refresh's
      // alone: loaded when the refresh first starts, in the same detached,
      // best-effort way. The promise is kept: a stdio server that ends
      // before its triggers waits for the hand-off before it returns.
      vaultRefresh = Promise.all([
        import("../core/maintenance/index.ts").then(({ openMaintenance }) =>
          openMaintenance().current(),
        ),
        import("./store-migration-host.ts"),
        searchConfigOperations(config),
      ])
        .then(([maintenance, host, searchOperations]) =>
          maintenance.ensureVaultCurrent(vault, {
            storeMigrationHost: host.storeMigrationHost,
            platformDirsEnv: processDirsEnv(),
            protectToOwner: restrictToOwner,
            searchOperations,
            background: true,
            configPath: config,
          }),
        )
        .then(() => undefined)
        .catch((error: unknown) => {
          // best-effort; the server must come up regardless. A fault of this
          // command's own composition is named, for no later start repairs it.
          if (error instanceof MissingOperationError) {
            process.stderr.write(`open-second-brain: vault refresh: ${error.message}\n`);
          }
        });
    };

    if (transport === "http") {
      // The HTTP transport's module is an HTTP server's alone: a stdio
      // server never loads it.
      const http = await loadHttpTransport();
      // The HTTP transport keeps starting it at server start.
      startVaultRefresh();
      // Enforcement needs both halves: the operator key AND a map to
      // enforce against. With the key on but nothing minted yet the server
      // starts and only says so - an outage would be the wrong answer for
      // an operator one mint away from the posture they asked for.
      if (
        http.resolveMcpTokensRequired(config) &&
        !(await mintedTokenKnown({ vault, configPath: config, protectToOwner: restrictToOwner }))
      ) {
        process.stderr.write(
          "o2b mcp: mcp_tokens_required is on, but no agent token is minted for this server yet; " +
            "credential-less requests are not refused until one exists " +
            "(the owner mints one with `o2b mcp token mint --agent <name> --as-owner`)\n",
        );
      }
      const handle = await http.startHttp(
        await loadMcpAssembly(),
        { vault, configPath: config, repoRoot },
        { host, port, apiKey, faultCounts: () => faults.counts() },
        {
          scope,
          readOnly,
          serverName,
          capabilityWindow,
          hostTarget,
          harness,
          workspaceDir,
          // A served server keeps its mark while its guard refuses (design D7.5).
          keepsOutdatedMark: true,
        },
      );
      // Log the actually-bound endpoint. With the default --port 0 the OS
      // assigns an ephemeral port, so the requested `port` value ("0") would
      // advertise the wrong URL. handle.url carries the real bound port.
      process.stderr.write(
        `[mcp] ${serverName} ${OPEN_SECOND_BRAIN_VERSION} listening on ${handle.url} (vault=${vaultLabel})\n`,
      );
      // A served transport outlives every other verb in this CLI, so it is
      // the one place a shutdown signal has work to do: stop accepting,
      // finish what is running, then let the registered `exit` hooks
      // checkpoint the index and release the locks. Released in a `finally`
      // because the listeners are process-global.
      const signals = installMcpSignalDrain({ close: () => handle.close() });
      try {
        try {
          onListening?.(handle);
        } catch (err) {
          await handle.close();
          throw err;
        }
        // `closed` rather than `resolve`: this module imports `resolve` from
        // `node:path`, and shadowing it here hid that import inside the closure.
        await new Promise<void>((closed) => handle.server.once("close", closed));
      } finally {
        signals.release();
      }
      return signals.exitCode() ?? 0;
    }

    process.stderr.write(
      `[mcp] ${serverName} ${OPEN_SECOND_BRAIN_VERSION} listening on stdio (vault=${vaultLabel})\n`,
    );
    // A holder rather than a `let`, because the assignment happens inside a
    // callback: the compiler cannot see that it ran and would narrow a bare
    // binding to `null` at both reads below.
    const stdio: { signals: McpSignalDrainHandle | null } = { signals: null };
    try {
      // On stdio the refresh waits for the handshake: its synchronous
      // part used to run before the first line was read and delayed the
      // `initialize` answer by most of its duration. It starts once, from
      // the first of: the answer to the first `tools/list` (a client that
      // got this far is served), or a fallback timer that covers a client
      // which never lists tools. The timer is unref'd, so it never holds
      // the process open, and it is cleared when the callback starts the
      // refresh first.
      vaultRefreshTimer = setTimeout(startVaultRefresh, 10_000);
      vaultRefreshTimer.unref();
      const { serveStdio } = await loadStdioTransport();
      const code = await serveStdio(
        await loadMcpAssembly(),
        { vault, configPath: config, repoRoot },
        {
          onStart: (live) => {
            stdio.signals = installMcpSignalDrain({ close: () => live.close() });
          },
          afterFirstToolsList: startVaultRefresh,
        },
        {
          scope,
          readOnly,
          serverName,
          capabilityWindow,
          hostTarget,
          harness,
          workspaceDir,
          // A served server keeps its mark while its guard refuses (design D7.5).
          keepsOutdatedMark: true,
        },
      );
      const exitCode = stdio.signals?.exitCode() ?? code;
      if (stdio.signals?.exitCode() === null) {
        // The server ended by its input closing, not by a signal (a
        // signal exit is not waited for: the host asked for the end). A
        // client that never sent `tools/list` and ended inside the
        // timer's 10 s (a probe, a health check) reached neither trigger,
        // and the vault's self-heal was never started for it; the base
        // started it at every server start. Start it now, whichever
        // trigger got there first, and wait for the hand-off: in
        // background mode it only spawns detached workers, and the
        // process would otherwise exit before they were spawned. The
        // workers themselves are not waited for.
        startVaultRefresh();
        await vaultRefresh;
      }
      return exitCode;
    } finally {
      // A signal ended the server: a refresh that did not start stays so.
      clearTimeout(vaultRefreshTimer);
      stdio.signals?.release();
    }
  } finally {
    faults.release();
  }
}

/**
 * Whether the token map the transport reads holds a minted agent token, as
 * far as this machine can tell at start.
 *
 * On a vault that cannot be examined (`VaultUnexaminableError`) the
 * machine cannot tell which token map is the one in force, and that must
 * not keep the server from starting: a host would see a dead server
 * instead of a `vault_unreadable` answer per tool. It counts as no token
 * here, so a non-loopback bind still needs the shared key, and every HTTP
 * request reads the map again and is refused while it cannot be read.
 */
async function mintedTokenKnown(context: TokenSourceContext): Promise<boolean> {
  try {
    return await mcpTokenMinted(context);
  } catch (err) {
    if (err instanceof VaultUnexaminableError) return false;
    throw err;
  }
}

function parseCapabilityWindow(
  flags: Record<string, string | boolean | string[] | undefined>,
): RuntimeCapabilityWindow | undefined {
  const allowedTools = flags["allow-tool"] as string[] | undefined;
  const disabledTools = flags["disable-tool"] as string[] | undefined;
  const rawMaxTools = flags["max-tools"] as string | undefined;
  let maxTools: number | undefined;
  if (rawMaxTools !== undefined) {
    const parsed = Number(rawMaxTools);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new CliError("--max-tools must be a positive integer");
    }
    maxTools = parsed;
  }
  if (!allowedTools && !disabledTools && maxTools === undefined) return undefined;
  return {
    ...(allowedTools ? { allowedTools } : {}),
    ...(disabledTools ? { disabledTools } : {}),
    ...(maxTools !== undefined ? { maxTools } : {}),
  };
}

export async function runMcpProbe(args: {
  vault: string | undefined;
  config: string;
  scope: ToolScope;
  /** Absent for a caller that counts the tools of a plain server. */
  readOnly?: boolean;
  serverName: string;
  json: boolean;
  capabilityWindow: RuntimeCapabilityWindow | undefined;
  hostTarget: InstallTargetId | undefined;
}): Promise<number> {
  // The probe is an in-process MCP handshake: it counts the tools the
  // server would advertise and exits. Used by `o2b install --check`
  // to verify the server starts cleanly.
  let vault: string | null;
  try {
    vault = resolveOptionalVault(args.vault, args.config);
  } catch (e) {
    process.stdout.write(`mcp probe FAIL: vault not configured (${(e as Error).message})\n`);
    return 1;
  }
  try {
    const evaluated = await toolSurfaceOf(args);
    if (args.json) {
      process.stdout.write(
        JSON.stringify(
          {
            ok: true,
            server_name: args.serverName,
            vault,
            capabilities: evaluated.report,
          },
          null,
          2,
        ) + "\n",
      );
      return 0;
    }
    const tools = evaluated.tools;
    process.stdout.write(
      `mcp probe ok: ${args.serverName} (${tools.length} tools, vault=${vault ?? "none"})\n`,
    );
    return 0;
  } catch (e) {
    process.stdout.write(`mcp probe FAIL: ${(e as Error).message}\n`);
    return 1;
  }
}

async function cmdInstallCli(argv: string[]): Promise<number> {
  const { flags } = parseFlags(argv, { bindir: { type: "string" } });
  const { installCli, renderInstallResult } = await import("./install-cli.ts");
  const { windowsPathHint } = await import("./windows-path-hint.ts");
  const result = await installCli({ bindir: flags["bindir"] as string | undefined });
  process.stdout.write(renderInstallResult(result));
  const pathHint = windowsPathHint(result.bindir);
  if (pathHint !== null) process.stdout.write(pathHint);
  return result.errors.length > 0 ? 1 : 0;
}

async function cmdUninstall(argv: string[]): Promise<number> {
  // `--target X` (and the `--target=X` form) is its own mode —
  // per-runtime uninstall, distinct from the legacy `--apply-local`
  // config-removal path.
  if (argv.some((a) => a === "--target" || a.startsWith("--target="))) {
    const { cmdUninstallTarget } = await import("./install/uninstall-target.ts");
    return await cmdUninstallTarget(argv);
  }
  const { flags } = parseFlags(argv, {
    config: { type: "string" },
    "apply-local": { type: "boolean" },
    "remove-cli": { type: "boolean" },
  });
  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  // Loaded before the first removal, so a run that removed a service can report it.
  const { networkServerUninstall, planUninstall, renderPlan } = await import("./uninstall.ts");
  const network = await networkServerUninstall(Boolean(flags["apply-local"]), processDirsEnv());
  // The shared MCP processes of this install go first, with their sockets,
  // locks and logs (`./shared-update.ts`): drained, their watch module with
  // them, so the watch step below finds no service of theirs.
  const shared = flags["apply-local"]
    ? await (async () => {
        const { sharedUpdateStep } = await import("./shared-update.ts");
        const sharedModule = await import("./mcp-shared.ts");
        return await sharedUpdateStep(
          {
            configPath: config,
            env: process.env,
            running: OPEN_SECOND_BRAIN_VERSION,
            dryRun: false,
            uninstall: true,
            startWatch: async () => null,
          },
          {
            control: sharedModule.control,
            privateFolder: sharedModule.privateFolder,
            SHARED_CODE_ROOT: sharedModule.SHARED_CODE_ROOT,
          },
        );
      })()
    : null;
  // The pulse board's watch service and its unit go with the machine-local
  // state (design D10.1): stopped and removed before the config that
  // finds the store goes. The watch unit is `--apply-local`'s alone.
  const watch = flags["apply-local"]
    ? (await import("./install/pulse-watch-unit.ts")).pulseWatchUninstall(config)
    : null;
  // A service that still runs keeps its configuration: nothing machine-local
  // is removed under it, and the run exits non-zero.
  const plan = planUninstall({
    configPath: config,
    applyLocal:
      Boolean(flags["apply-local"]) && watch?.serviceStillRuns !== true && !network.stillRuns,
  });
  process.stdout.write(renderPlan(plan));
  if (shared !== null) {
    const { describeSharedUpdate } = await import("./shared-update.ts");
    process.stdout.write(`${describeSharedUpdate(shared)}\n`);
  }
  for (const line of watch?.lines ?? []) process.stdout.write(`${line}\n`);
  for (const line of network.lines) process.stdout.write(`${line}\n`);
  let returnCode = watch?.serviceStillRuns === true || network.stillRuns ? 1 : 0;
  if (flags["remove-cli"]) {
    const { renderUninstallResult, uninstallCli } = await import("./install-cli.ts");
    const result = uninstallCli();
    process.stdout.write("\n" + renderUninstallResult(result));
    if (result.errors.length > 0) returnCode = 1;
  }
  if (plan.errors.length > 0) returnCode = 1;
  return returnCode;
}

/**
 * The tools `o2b tool-call` runs for the project of the shell's folder:
 * `brain_pulse`, so a session whose own server refuses writes still raises
 * what it needs from the owner in its project (change
 * stale-session-after-update, design D7.3), and `brain_pinned_context`,
 * whose note belongs to a project, and `brain_context`, which answers for one
 * (change lighter-faster-context, D13 and D14).
 */
const FOLDER_TOOLS: ReadonlySet<string> = new Set([
  "brain_pulse",
  "brain_pinned_context",
  "brain_context",
]);

async function cmdToolCall(argv: string[]): Promise<number> {
  const { flags, positional } = parseFlags(argv, {
    vault: { type: "string" },
    "tool-arg": { type: "string-array" },
  });
  if (positional.length < 1) {
    process.stderr.write("error: tool-call requires a tool name argument\n");
    return 2;
  }
  const toolName = positional[0]!;
  const config = defaultConfigPath();
  const vault = resolveOptionalVault(flags["vault"] as string | undefined, config);

  // The argument object has no prototype, and the keys that would reach
  // one are refused: an argument named `__proto__` otherwise changed the
  // object's prototype, so the handler read an `op` the gate never saw.
  const args: Record<string, unknown> = Object.create(null);
  for (const pair of (flags["tool-arg"] as string[] | undefined) ?? []) {
    const eq = pair.indexOf("=");
    if (eq === -1) {
      // Argument-shape error: align with the dispatcher convention
      // (CliError → exit 2). Tool execution failures keep using exit 1.
      process.stderr.write(`error: --tool-arg must be key=value, got: ${pair}\n`);
      return 2;
    }
    const k = pair.slice(0, eq);
    if (k === "__proto__" || k === "constructor" || k === "prototype") {
      process.stderr.write(`error: --tool-arg names no tool argument: ${k}\n`);
      return 2;
    }
    const v = pair.slice(eq + 1);
    try {
      args[k] = JSON.parse(v);
    } catch {
      args[k] = v;
    }
  }
  // The server is this command's alone, and the heaviest module in the
  // CLI: loaded once the arguments are known to be well-formed, so a usage
  // error never pays for it.
  const { MCPServer } = await import("../mcp/server.ts");
  const { CLI_TRANSPORT_REACH } = await import("./transport-reach.ts");
  // The CLI tool-call bridge runs in the operator's own shell against
  // the operator's own vault, so it establishes the same reach stdio
  // does - and for the same reason: filesystem-equivalent access is
  // already held before the first argument is parsed. The outdated-server
  // guard judges the version installed for the shell's working folder for
  // every tool, as a server started in that folder would; the tools of
  // FOLDER_TOOLS also get the folder as the caller's, and every other tool
  // keeps running with no working folder.
  const shellFolder = process.cwd();
  const server = new MCPServer(
    { vault, configPath: config },
    {
      reach: CLI_TRANSPORT_REACH,
      guardWorkspaceDir: shellFolder,
      // The bridge would be the way round a server that only reads.
      readOnly: readOnlyByEnvironment(),
      ...(FOLDER_TOOLS.has(toolName) ? { workspaceDir: shellFolder } : {}),
    },
  );
  try {
    const result = await server.callTool(toolName, args);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return 0;
  } catch (exc) {
    process.stderr.write(`error: ${(exc as Error).message ?? exc}\n`);
    return 1;
  }
}

function cmdHelp(argv: ReadonlyArray<string>): number {
  const { flags, positional } = parseFlags(argv, {});
  if (positional.length > 0) {
    process.stderr.write(
      `error: help does not accept positional arguments: ${positional.join(" ")}\n`,
    );
    return 2;
  }
  if (flags["json"]) {
    process.stdout.write(JSON.stringify(manifestForJson(), null, 2) + "\n");
  } else {
    process.stdout.write(renderHelp());
  }
  return 0;
}

async function cmdCompletions(argv: ReadonlyArray<string>): Promise<number> {
  // The shell is named either way: `--shell zsh`, the form the manifest
  // declares and the reference shows, or the positional `zsh`.
  // A list, so a second `--shell` is counted and refused rather than
  // silently replacing the first.
  const { flags, positional } = parseFlags(argv, { shell: { type: "string-array" } });
  const named = Array.isArray(flags["shell"]) ? flags["shell"] : [];
  const shells = [...named, ...positional];
  const { COMPLETION_SHELLS, isCompletionShell, renderCompletions } =
    await import("./completions.ts");
  if (shells.length !== 1) {
    process.stderr.write(
      `error: completions requires one shell, as --shell <name> or a positional name (${COMPLETION_SHELLS.join("|")})\n`,
    );
    return 2;
  }
  const shell = shells[0]!;
  if (!isCompletionShell(shell)) {
    process.stderr.write(`error: unsupported completion shell: ${shell}\n`);
    return 2;
  }
  process.stdout.write(renderCompletions(shell, CLI_COMMAND_MANIFEST));
  return 0;
}

/**
 * Run one nested command line in this process, for the setup wizard's
 * `init`, `brain init` and `install` steps: the entry point has already
 * claimed the origin channel, so the line goes straight to the dispatcher.
 */
function runCommandLine(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) {
    throw new TypeError("runCommandLine requires a command line that names a command");
  }
  return dispatchCommand(command, rest);
}

/**
 * The commands that read or write a brain with the config `--config` names
 * as the config of the whole run ({@link withConfigFile}): what they call
 * asks for the default on its own in many places, and would find the brain
 * of the environment there. `dream` opens the scope in its verbs, `mcp`
 * opens it in its server and here for its token verbs; `topic` hands the
 * path on and records the agent of the environment; the rest hand the path
 * on in every place they read one.
 */
const CONFIG_SCOPED_COMMANDS: ReadonlySet<string> = new Set([
  "bootstrap",
  "brain",
  "decision-model",
  "discipline",
  "doctor",
  "init",
  "install",
  "onboarding",
  "search",
  "setup",
  "status",
  "uninstall",
]);

/**
 * The value of `--config` on a command line, by the rules of `parseFlags`:
 * either spelling, the last one wins, nothing after `--` counts. A command
 * that takes no `--config` refuses the flag before it does anything, and
 * `parseFlags` refuses a line on which a flag of the command takes `--` or
 * `--config` as its value, so that the two would read different files.
 */
function givenConfigPath(argv: ReadonlyArray<string>): string | undefined {
  let given: string | undefined;
  for (let i = 0; i < argv.length && argv[i] !== "--"; i++) {
    const token = argv[i]!;
    if (token === "--config") given = argv[++i];
    else if (token.startsWith("--config=")) given = token.slice("--config=".length);
  }
  return given;
}

/** What a printed command needs, and the file it stands for as the system names it. */
interface PrintedConfig {
  readonly path: string;
  readonly printed: NonNullable<CommandLineConfig["printed"]>;
  /** The words for the file that a printed command may carry. */
  readonly words: ReadonlyArray<string>;
}

/**
 * What a printed command needs to act on `given`, or `undefined` when the
 * environment names the same file and a plain command acts on it.
 */
async function printedConfig(given: string): Promise<PrintedConfig | undefined> {
  const path = resolve(given);
  if (path === resolve(configPathFromEnv(processDirsEnv()))) return undefined;
  const { shellWord, windowsShellWords } = await import("../core/text/index.ts");
  if (process.platform !== "win32") {
    const word = shellWord(path);
    return {
      path,
      printed: { flag: `--config ${word}`, variable: `OPEN_SECOND_BRAIN_CONFIG=${word}` },
      words: [word],
    };
  }
  const { cmd, powershell } = windowsShellWords(path);
  // A word the two shells read differently would name another file in one of them.
  return {
    path,
    printed: { flag: cmd === powershell ? `--config ${cmd}` : null, variable: null },
    words: cmd === null ? [powershell] : [cmd, powershell],
  };
}

/** A command of this product named in a line of text; `o2b mcp: ` at its start begins a message and names none. */
const NAMED_COMMAND = /(?<![\w./-])(?!^o2b [a-z -]+:)o2b [a-z]/u;

/**
 * Run a command line given another config than the environment's and, when
 * a sentence it wrote names an `o2b` command without that config, end with
 * one line on stderr that says what the command needs: a next step carries
 * the config itself, a sentence cannot. Nothing written is changed.
 */
async function sayingWhatACommandNeeds(
  { path, printed, words }: PrintedConfig,
  run: () => Promise<number>,
): Promise<number> {
  // Each word a command may carry, and the same word inside a JSON string.
  const carried = words.flatMap((word) => [word, JSON.stringify(word).slice(1, -1)]);
  let named = false;
  const streams = [process.stdout, process.stderr] as const;
  const writes = streams.map((stream) => stream.write);
  streams.forEach((stream, i) => {
    stream.write = ((...args: Parameters<typeof stream.write>) => {
      const [chunk] = args as [unknown];
      if (typeof chunk === "string") {
        named ||= chunk
          .split("\n")
          .some((line) => NAMED_COMMAND.test(line) && !carried.some((c) => line.includes(c)));
      }
      return writes[i]!.apply(stream, args);
    }) as typeof stream.write;
  });
  let code: number;
  try {
    code = await run();
  } finally {
    streams.forEach((stream, i) => {
      stream.write = writes[i]!;
    });
  }
  // A usage error prints how the command is spelled, not one to run.
  if (named && code !== 2) {
    // Where no one form serves every shell, the path is given as it is.
    const setting =
      printed.variable ?? `OPEN_SECOND_BRAIN_CONFIG to this path, without quotes: ${path}`;
    process.stderr.write(
      "note: a command named above without a configuration acts on the brain of the " +
        `environment; for the one of this run set ${setting}\n`,
    );
  }
  return code;
}

/**
 * Run `run` as the command line `command rest`: every line that names a
 * config is read against the command's own reading and prints steps for
 * that config; the ones of {@link CONFIG_SCOPED_COMMANDS} also run under
 * it. `mcp` as a server is no such line: its answers name no path.
 */
async function asCommandLine(
  command: string,
  rest: ReadonlyArray<string>,
  run: () => Promise<number>,
): Promise<number> {
  const scoped = CONFIG_SCOPED_COMMANDS.has(command) || (command === "mcp" && rest[0] === "token");
  if (command === "mcp" && !scoped) return await withCommandLineConfig(undefined, run);
  const given = givenConfigPath(rest);
  const needs = given === undefined || given === "" ? undefined : await printedConfig(given);
  const printed = needs?.printed;
  // A command line inside another one leaves the line at the end to it.
  const inner = commandLineConfig()?.printed !== undefined;
  return await withCommandLineConfig({ given, printed }, () =>
    withConfigFile(scoped ? given : undefined, () =>
      needs === undefined || inner ? run() : sayingWhatACommandNeeds(needs, run),
    ),
  );
}

/** Run one command line, under the config it names. */
export async function dispatchCommand(command: string, rest: string[]): Promise<number> {
  const code = await asCommandLine(command, rest, () => routeCommand(command, rest));
  sayUnlinkedPointer(rest);
  return code;
}

/**
 * Tell the person at the terminal, once per link, that the link to a brain
 * this folder came with is not followed. Only a terminal: an agent's shell,
 * a script and a hook read no such line, for its names come from the project.
 */
function sayUnlinkedPointer(rest: ReadonlyArray<string>): void {
  if (process.stderr.isTTY !== true) return;
  try {
    const line = unlinkedPointerNotice(givenConfigPath(rest) || defaultConfigPath(), process.cwd());
    if (line !== null) process.stderr.write(`note: ${line}\n`);
  } catch {
    // A config that cannot be read is the command's own finding.
  }
}

/**
 * Route one command line to its handler, and map the refusals the handlers
 * throw onto what the shell sees: a usage error (`CliError`) is `error:
 * <message>` and exit 2, and a machine that cannot answer is exit 1.
 *
 * A handler that lives in another file is imported in its own `case`, so
 * the command loads that file's graph and none of its siblings'.
 */
async function routeCommand(command: string, given: string[]): Promise<number> {
  // An owner's verb goes on only when something shows that the owner makes the call.
  const rest = ownerCall(command, given);
  if (typeof rest === "number") return rest;
  try {
    switch (command) {
      case "status":
        return await cmdStatus(rest);
      case "init":
        return await cmdInit(rest, runCommandLine);
      case "setup":
        return await (
          await import("./setup.ts")
        ).cmdSetup(rest, {
          cmdInit: (argv) => asCommandLine("init", argv, () => cmdInit(argv, runCommandLine)),
          runMcpProbe,
          expectedTools,
          runMain: runCommandLine,
        });
      case "doctor":
        return await cmdDoctor(rest);
      case "onboarding":
        return await cmdOnboarding(rest);
      case "export-config":
        return await cmdExportConfig(rest);
      case "index":
        return await cmdIndex(rest);
      case "mcp":
        return await cmdMcp(rest);
      case "install-cli":
        return await cmdInstallCli(rest);
      case "install":
        return await (await import("./install/install.ts")).cmdInstall(rest, { expectedTools });
      case "bootstrap":
        return await (await import("./bootstrap/run.ts")).cmdBootstrap(rest);
      case "update":
        return await (await import("./update.ts")).cmdUpdate(rest);
      case "uninstall":
        return await cmdUninstall(rest);
      case "tool-call":
        return await cmdToolCall(rest);
      case "secrets":
        return await cmdSecrets(rest);
      case "help":
        return cmdHelp(rest);
      case "completions":
        return await cmdCompletions(rest);
      // A string literal like every sibling case, and not the constant
      // the entry point matches the root flag's synonym through
      // (`main.ts`): `tests/cli/manifest-completeness.test.ts` reads this
      // switch with `case "([^"]+)":`, so a case named through a
      // constant is a case that census cannot see.
      case "version":
        return cmdVersion(rest);
      case "aider":
        return await (await import("./aider.ts")).handleAiderSubcommand(rest);
      case "brain":
        return await (await import("./brain.ts")).handleBrainSubcommand(rest, loadMcpSharedOps);
      case "discipline":
        return await (await import("./discipline.ts")).handleDisciplineSubcommand(rest);
      case "search":
        return await (await import("./search.ts")).handleSearchSubcommand(rest);
      case "state":
        return await (await import("./state.ts")).handleStateSubcommand(rest);
      case "store":
        return await (await import("./store.ts")).handleStoreSubcommand(rest);
      case "view":
        return await (await import("./view.ts")).handleViewSubcommand(rest);
      case "dream":
        return await (await import("./dream/owner.ts")).handleDreamSubcommand(rest);
      case "topic":
        return await (await import("./topic.ts")).handleTopicSubcommand(rest);
      case "vault":
        return await (await import("./vault.ts")).handleVaultSubcommand(rest);
      case "partner":
        return await (await import("./partner.ts")).handlePartnerSubcommand(rest);
      case "decision-model":
        return await (await import("./decision-model.ts")).handleDecisionModelSubcommand(rest);
      default:
        process.stderr.write(`error: unknown command: ${command}\n`);
        process.stderr.write(renderUsage());
        return 2;
    }
  } catch (exc) {
    if (exc instanceof CliError) {
      process.stderr.write(`error: ${exc.message}\n`);
      return 2;
    }
    if (exc instanceof NoVaultConfiguredError) {
      process.stderr.write(exc.message + "\n");
      return 1;
    }
    if (exc instanceof MigrationInProgressError) {
      return reportMigrationRefusal(exc, command, rest);
    }
    if (exc instanceof VaultFrozenError) return reportFrozenRefusal(exc, rest);
    if (exc instanceof StoreClockDamagedError) return reportDamagedClock(exc, rest);
    if (
      exc instanceof ViewPageWriteError ||
      exc instanceof LockedPageError ||
      exc instanceof UnreadablePageError
    ) {
      // A write whose target turned out to be a page of the human view, one
      // its owner locked or one that cannot be read: the page stands as it
      // was, and the message names it and says what to do.
      process.stderr.write(`error: ${exc.message}\n`);
      return 1;
    }
    if (exc instanceof ConfigReadError) {
      return reportConfigReadError(exc, command, rest);
    }
    if (exc instanceof VaultUnexaminableError) {
      // The machine cannot tell whether the vault holds a legacy tree (the
      // vault cannot be examined), so the verb neither read nor wrote: one
      // line naming the vault and the error, exit 1, as for a config the
      // machine cannot read.
      process.stderr.write(`error: ${exc.message}\n`);
      return 1;
    }
    if (exc instanceof BrainConfigError) {
      // Joins `NoVaultConfiguredError` on exit 1 for the reason stated at
      // {@link reportConfigReadError}: nothing is wrong with the argv, the
      // machine cannot answer. The message already names the file and the
      // field, because {@link BrainConfigError} composes both.
      //
      // Reached from `o2b install` and `o2b update`, where the settings
      // ladder reads `<vault>/Brain/_brain.yaml` and REFUSES an unreadable
      // one rather than regenerating a default the operator never chose.
      // The refusal is right; printing it as a stack trace was not, and it
      // took every other target's status down with it - `detectAll` walks
      // ten adapters and one of them reads that file.
      process.stderr.write(`error: ${exc.message}\n`);
      return 1;
    }
    throw exc;
  }
}

/**
 * A write a store migration's gate refused, wherever in a verb it was met
 * (a caller-named destination inside the gated vault, any guarded write):
 * exit 1 and one error line, as a machine that cannot answer now, and for a
 * --json caller a parseable object naming the refusal. A command the
 * {@link withJsonFallback} envelope wraps reports it in that envelope and
 * never gets here.
 */
function reportMigrationRefusal(
  exc: MigrationInProgressError,
  command: string,
  rest: string[],
): number {
  process.stderr.write(`error: ${exc.message}\n`);
  // A refusal that reached this point escaped no envelope (the wrapper
  // catches it), so a --json caller gets this one object whatever the verb.
  if (wantsJsonFlag(rest)) {
    process.stdout.write(
      JSON.stringify(
        {
          ok: false,
          code: "migration_in_progress",
          error: exc.message,
          retry: exc.retry,
          next_command: exc.next_command === null ? null : commandForGivenConfig(exc.next_command),
        },
        sortedReplacer,
        2,
      ) + "\n",
    );
  }
  return 1;
}

/**
 * A write a freeze refused and its verb did not report: exit 1 and one
 * error line, as a refusal of the migration gate, and for a --json caller
 * the same object with what the freeze marker says.
 */
function reportFrozenRefusal(exc: VaultFrozenError, rest: string[]): number {
  process.stderr.write(`error: ${exc.message}\n`);
  if (wantsJsonFlag(rest)) {
    process.stdout.write(
      JSON.stringify(
        {
          ok: false,
          code: "vault_frozen",
          error: exc.message,
          frozen_at: exc.frozen_at,
          by: exc.by,
          reason: exc.reason,
          next_command: commandForGivenConfig(exc.next_command),
        },
        sortedReplacer,
        2,
      ) + "\n",
    );
  }
  return 1;
}

/**
 * A damaged saved clock a verb met and did not report (a read raises the
 * clock too): exit 1 and one error line, which names the file and the way
 * out, and for a --json caller an object that names the refusal.
 */
function reportDamagedClock(exc: StoreClockDamagedError, rest: string[]): number {
  process.stderr.write(`error: ${exc.message}\n`);
  if (wantsJsonFlag(rest)) {
    const next = commandForGivenConfig("o2b store clock restore");
    const body = { ok: false, code: "store_clock_damaged", error: exc.message, next_command: next };
    process.stdout.write(`${JSON.stringify(body, sortedReplacer, 2)}\n`);
  }
  return 1;
}

/**
 * Refusal for a plugin config that is present but unreadable.
 *
 * Exit 1, joining `NoVaultConfiguredError` rather than `CliError`: this
 * command line reserves 2 for a mistake in the argv and 1 for a machine
 * that cannot answer the question. Nothing about the invocation is wrong
 * here - the same argv works the moment the file mode does.
 *
 * The message needs no assembly. {@link ConfigReadError} carries its own
 * remedy so that every surface it escapes through (here, an MCP error
 * envelope, a subcommand's own wrapper) says the same thing.
 *
 * A `--json` caller additionally gets a parseable object on stdout. For
 * every other command the {@link withJsonFallback} envelope already carries
 * the refusal - it could not before, because a THROWN error escaped the
 * envelope entirely and left stdout empty. A command that renders its own
 * JSON is not wrapped, so it would still be the one surface where a machine
 * consumer sees a non-zero exit and nothing to parse. The keys are the ones
 * `o2b status --json` and its MCP twin already use for this condition.
 */
function reportConfigReadError(exc: ConfigReadError, command: string, rest: string[]): number {
  process.stderr.write(`error: ${exc.message}\n`);
  if (wantsJsonFlag(rest) && ownsInternalJson(command, rest)) {
    process.stdout.write(
      JSON.stringify({ config_path: exc.path, error: exc.message }, sortedReplacer, 2) + "\n",
    );
  }
  return 1;
}
