/**
 * Shared CLI utilities used across subcommand modules.
 */

import { readFileSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isatty } from "node:tty";

import {
  configuredViewTargetDir,
  defaultConfigPath,
  discoverConfig,
  machineConfiguredVault,
  resolveVault,
} from "../core/config.ts";
import {
  assertPageNotLocked,
  isLockedPage,
  isViewPageFile,
  isViewPageText,
  LockedPageError,
  ViewPageWriteError,
} from "../core/fs-atomic.ts";
import { isPathInside, isPathInsideResolved, landingPath } from "../core/fs/index.ts";
import {
  BroadRootError,
  broadRootOf,
  commandLineConfig,
  configPathFromEnv,
  configuredViewTargetDirWith,
  expandTilde,
  LEGACY_VIEW_DEFAULT_DIR,
  refuseBroadRoot,
  type PlatformDirsEnv,
  type RootMachine,
  type RootUse,
} from "../core/paths/index.ts";
import { accountHome } from "../core/runtime/owner-acl.ts";
import { noVaultRoot, processDirsEnv } from "../core/runtime/platform-dirs.ts";
import { readRelocationMarker, STORE_PARTITIONS } from "../core/store-engine/index.ts";
import { ownerVerbIn, type OwnerVerbFound } from "../core/store/constants.ts";
import { resolveConfiguredStoreRoot } from "../core/store/store-paths.ts";
import { CliError } from "./argparse.ts";
import { ownsInternalJson, wantsJsonFlag } from "./json-helpers.ts";
import type {
  ReindexStartInput,
  SearchConfigOperations,
  SearchGroupsOf,
} from "../core/search/index.ts";
import type { OwnerCopies } from "../core/store-migration/index.ts";
import type { DreamPassMigration } from "../core/upkeep/index.ts";
import type { ViewPassSteps } from "../core/view/index.ts";

export const NO_VAULT_ERROR =
  "error: no vault configured. Pass --vault <path> explicitly, " +
  "set VAULT_DIR in the environment, or run " +
  "`o2b init --vault <path> ...` first to persist a default.";

export class NoVaultConfiguredError extends Error {
  constructor(message: string = NO_VAULT_ERROR) {
    super(message);
    this.name = "NoVaultConfiguredError";
  }
}

/**
 * The refusal of a command that needs a vault on a machine with none
 * (design D14): it names the command, so the operator knows which verb
 * asked and that the rest of the CLI works without one.
 */
export function vaultRequiredMessage(command: string): string {
  return (
    `\`${command}\` needs a vault, and none is configured. Pass --vault <path>, ` +
    "set VAULT_DIR in the environment, or run `o2b init --vault <path> ...` to persist one; " +
    "commands that work on the brain store alone run without a vault."
  );
}

/**
 * Normalise a CLI flag value into a trimmed non-empty string, or
 * `null` when the user did not supply something usable.
 *
 * Callers receive `null` for any of: `undefined`, non-string values
 * (boolean / array — `parseFlags` can produce these for misconfigured
 * schemas), the empty string, and whitespace-only strings.
 *
 * This is the load-bearing guard that prevents `--agent ""`,
 * `--vault "   "`, `--id $UNSET_VAR`, etc. from being treated as
 * authoritative user input and silently producing malformed
 * artefacts (`@` identities, vault paths pointing at the CWD,
 * unparseable preference ids). Every verb that reads a string flag
 * should normalise through this helper before falling back to
 * config-driven defaults.
 */
export function normalizeFlagString(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** This machine as the rule on folders that are no vault asks for it. */
export function rootMachine(configPath?: string | null): RootMachine {
  return { dirs: processDirsEnv(), configPath: configPath ?? defaultConfigPath() };
}

/**
 * Refuse a folder the command line names as a vault, a source or a project
 * when it is no place for one: the root of a file system, a system folder,
 * the home folder or a folder that holds keys. One in use already passes.
 */
export function refuseBroadFolder(
  path: string,
  configPath: string | null | undefined,
  use?: RootUse,
): void {
  try {
    refuseBroadRoot(path, rootMachine(configPath), use);
  } catch (err) {
    if (err instanceof BroadRootError) throw new CliError(err.message, { cause: err });
    throw err;
  }
}

/** `path` as this platform compares paths: Windows ignores letter case. */
const pathAsCompared = (path: string): string =>
  process.platform === "win32" ? path.toLowerCase() : path;

/**
 * {@link refuseBroadFolder} for the `--vault` of a command that chooses a
 * vault and keeps it: one that creates a brain or a profile there,
 * or writes the path into the configuration of a host. The stand-in folder
 * for no vault is refused as well. A flag that is absent or blank names nothing.
 */
export function refuseBroadVault(raw: unknown, configPath?: string | null): void {
  const named = normalizeFlagString(raw);
  if (named === null) return;
  if (pathAsCompared(resolve(named)) === pathAsCompared(noVaultRoot())) {
    throw new CliError(
      `${named} stands for no vault on this machine and cannot be one; name the folder of your notes`,
    );
  }
  refuseBroadFolder(named, configPath);
}

/** The folders {@link warnOfBroadVault} has spoken of: one line for each in a process. */
const warnedOf = new Set<string>();

/**
 * Say on stderr that the vault a command works on is a folder of
 * {@link refuseBroadFolder}, and go on. Such a command is not refused:
 * where the brain is a store outside the vault, nothing tells that the
 * folder is in use, and a host or a scheduled job may name it at every
 * start. What cannot be read for the warning costs the warning alone.
 */
function warnOfBroadVault(vault: string, configPath: string | null): void {
  if (warnedOf.has(vault)) return;
  const machine = rootMachine(configPath);
  try {
    refuseBroadRoot(vault, machine);
  } catch (err) {
    const broad = err instanceof BroadRootError ? broadRootOf(vault, machine.dirs) : null;
    if (broad === null) return;
    warnedOf.add(vault);
    const example = broad.example === null ? "" : `, for example ${broad.example}`;
    process.stderr.write(
      `warning: ${vault} ${broad.what} and everything in it counts as notes; ` +
        `a folder of its own is better${example}\n`,
    );
  }
}

/** The vault `--vault` names, or null for none, with the line of {@link warnOfBroadVault}. */
export function namedVault(flagVal: string | undefined, configPath: string | null): string | null {
  const named = normalizeFlagString(flagVal);
  if (named !== null) warnOfBroadVault(named, configPath);
  return named;
}

/**
 * The vault a command may use, or `null` when none is configured (design
 * D14: the vault is optional). An explicit `--vault ""` is still a user
 * error, never "no vault".
 */
export function resolveOptionalVault(
  flagVal: string | undefined,
  configPath: string | null,
): string | null {
  const explicit = namedVault(flagVal, configPath);
  if (flagVal !== undefined && explicit === null) {
    throw new NoVaultConfiguredError();
  }
  return explicit ?? resolveVault(configPath ?? undefined) ?? null;
}

/** `vault`, or the {@link vaultRequiredMessage} refusal for `command` when there is none. */
export function requireVaultFor(vault: string | null, command: string): string {
  if (vault === null) throw new NoVaultConfiguredError(vaultRequiredMessage(command));
  return vault;
}

export function requireVault(flagVal: string | undefined, configPath: string | null): string {
  // Explicit `--vault ""` / `"  "` is a user error, not an excuse to
  // fall through to `resolveVault` — treat it the same as the no-vault
  // case so the operator sees a clean error instead of commands
  // operating against an unintended relative path.
  const explicit = namedVault(flagVal, configPath);
  if (flagVal !== undefined && explicit === null) {
    throw new NoVaultConfiguredError();
  }
  const vault = explicit ?? resolveVault(configPath ?? undefined);
  if (vault === null || vault === undefined) {
    throw new NoVaultConfiguredError();
  }
  return vault;
}

// The replacer lives in `sorted-replacer.ts`, a module with no import, so
// the surfaces that need nothing else from this file do not load it for
// the replacer alone.
export { sortedReplacer } from "./sorted-replacer.ts";

// ── Semantic-search state (v0.10.10) ────────────────────────────────────────

const SEMANTIC_HINT_MESSAGE = "run 'o2b search check' for setup steps";

export interface SemanticConfigState {
  readonly semantic_enabled: boolean;
  readonly embedding_key_present: boolean;
  /** True when the operator deliberately turned the search layer off. */
  readonly search_disabled: boolean;
  /**
   * True when semantic search is meaningfully unusable AND search has
   * not been explicitly disabled. Drives the `o2b status` hint line:
   * we do not nag operators who have search switched off outright.
   */
  readonly off: boolean;
  /** Human-friendly one-liner; `null` when `off === false`. */
  readonly hint: string | null;
}

function truthyConfigString(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const s = value.trim().toLowerCase();
  return s === "true" || s === "1";
}

/**
 * Resolve whether semantic search is meaningfully usable for a given
 * flat config map and process environment. Shared by `o2b status`
 * (hint-line render) and `writeSearchInitBlock` (post-init banner).
 */
export function resolveSemanticConfigState(
  configData: Readonly<Record<string, unknown>>,
  env: NodeJS.ProcessEnv,
  {
    EMBEDDING_KEY_CONFIG,
    EMBEDDING_KEY_ENV,
  }: Pick<SearchGroupsOf<"providers">, "EMBEDDING_KEY_CONFIG" | "EMBEDDING_KEY_ENV">,
): SemanticConfigState {
  const searchDisabled = configData["search_enabled"] === "false";
  const enabled =
    truthyConfigString(configData["search_semantic_enabled"]) ||
    truthyConfigString(env["OPEN_SECOND_BRAIN_SEARCH_SEMANTIC"]);
  // `discoverConfig().data` is typed `Record<string, string>`, but
  // this helper accepts the wider `unknown`-keyed map for forward
  // compat with future callers; coerce defensively without throwing.
  const cfgKey = configData[EMBEDDING_KEY_CONFIG];
  const envKey = env[EMBEDDING_KEY_ENV];
  const keyPresent =
    (typeof cfgKey === "string" && cfgKey.trim().length > 0) ||
    (typeof envKey === "string" && envKey.trim().length > 0);
  const off = !searchDisabled && (!enabled || !keyPresent);
  return Object.freeze({
    semantic_enabled: enabled,
    embedding_key_present: keyPresent,
    search_disabled: searchDisabled,
    off,
    hint: off ? SEMANTIC_HINT_MESSAGE : null,
  });
}

/**
 * The reindex-start input of a search run by this command line
 * (`ReindexStartInput`): the background build a search that finds no
 * index starts. Each member loads the module that implements it when
 * it is first called, so a search that never reaches the background
 * build loads none of them.
 */
export function reindexStartInput(): ReindexStartInput {
  return {
    startReindex: async (vault, configPath, dbPath, errors) => {
      const { startSelfHealReindex } = await import("../core/maintenance/ensure-current.ts");
      const { isWriterLockHeld } = await (
        await import("../core/search/index.ts")
      )
        .openSearch()
        .maintenance();
      startSelfHealReindex(vault, configPath, dbPath, errors, { isWriterLockHeld });
    },
    defaultConfigPath: async () => {
      const { defaultConfigPath } = await import("../core/config.ts");
      return defaultConfigPath();
    },
    resolveChildConfig: async (request) => {
      const { resolveSearchConfig } = await (
        await import("../core/search/index.ts")
      )
        .openSearch()
        .config();
      return resolveSearchConfig({
        vault: request.vault,
        configPath: request.configPath,
        protectToOwner: request.protectToOwner,
        platformDirsEnv: request.platformDirsEnv,
        searchOperations: request.searchOperations,
      });
    },
    spawnFreshen: async (args) => {
      const { spawnFreshenChild } = await import("../core/maintenance/o2b-command.ts");
      spawnFreshenChild(args);
    },
  };
}

/**
 * What a resolution of the search configuration at `configPath` takes from
 * its caller. The custody and the decision model are loaded only when that
 * configuration asks for them. The policy handle stays open: the resolved
 * configuration carries its members.
 */
export async function searchConfigOperations(configPath: string): Promise<SearchConfigOperations> {
  const { searchConfigNeeds } = await (
    await import("../core/search/index.ts")
  )
    .openSearch()
    .config();
  const { readDeviceId } = await import("../core/config.ts");
  const { openPolicy } = await import("../core/brain/policy/index.ts");
  const policy = await openPolicy({ vault: null, configPath: "unused" }).groups("scope");
  const needs = searchConfigNeeds(configPath);
  let operations: SearchConfigOperations = {
    readDeviceId,
    resolveVaultScope: policy.resolveVaultScopeAt,
  };
  if (needs.custody) {
    const secrets = await import("../core/brain/secrets/index.ts");
    operations = {
      ...operations,
      resolveMergedValue: secrets.resolveMergedValue,
      resolveNamedSecret: secrets.resolveNamedSecret,
    };
  }
  if (needs.decision) {
    const decision = await (
      await import("../core/decision-model/index.ts")
    )
      .openDecisionModel()
      .groups("config");
    operations = {
      ...operations,
      decisionModelModeFor: decision.decisionModelModeFor,
      decisionThresholdsPathFor: decision.decisionThresholdsPathFor,
      resolveDecisionModelConfig: decision.resolveDecisionModelConfig,
    };
  }
  return operations;
}

/**
 * The owner-only copies a state move, a migration, a rollback and a removal
 * take from their caller: those of the custody capability, with the
 * restriction of this platform.
 */
export async function ownerCopies(): Promise<OwnerCopies> {
  const [{ restrictToOwner }, { copyOwnerOnly, ensureOwnerOnlyRoot }] = await Promise.all([
    import("../core/runtime/owner-acl.ts"),
    import("../core/brain/secrets/index.ts"),
  ]);
  return { protectToOwner: restrictToOwner, copyOwnerOnly, ensureOwnerOnlyRoot };
}

/**
 * The steps a view pass runs before it renders: the import of late legacy
 * writes with what it takes of the rules module, and the collection after
 * it, loaded before the pass begins.
 */
export async function viewSteps(): Promise<ViewPassSteps> {
  const { openRules } = await import("../core/rules/index.ts");
  const preferenceText = await openRules().preferenceText();
  const { openStoreMigration } = await import("../core/store-migration/index.ts");
  const { runAutoTransition } = await openStoreMigration().transition();
  const { viewPassSteps } = await import("../core/maintenance/view-pass-steps.ts");
  return viewPassSteps({ preferenceText, runAutoTransition });
}

/** What a live dream pass takes of the store migration: the import of late legacy writes and the repair of misfiled lane ids. */
export async function dreamTransitionImport(): Promise<DreamPassMigration> {
  const { importLateWrites } = await viewSteps();
  const { openStoreMigration } = await import("../core/store-migration/index.ts");
  const { repairLaneEntryIds } = await openStoreMigration().laneRepair();
  return { importLateWrites, repairLaneEntryIds };
}

/** The stderr line naming the notes an export left out as pages of the human view. */
export function viewPageOmissionNotice(paths: ReadonlyArray<string>): string {
  return (
    `note: ${paths.length} page(s) of the human view left out, known by the view's id line ` +
    `in their text: ${paths.join(", ")}\n`
  );
}

/** The stderr line naming the files of an earlier export that stay in the folder, or nothing. */
export function leftFromEarlierExportNotice(paths: ReadonlyArray<string>): string {
  if (paths.length === 0) return "";
  return (
    `note: ${paths.length} file(s) that this export did not write stay in the folder ` +
    `unchanged, as an earlier export leaves them: ${paths.join(", ")}\n`
  );
}

/** A file name a file system may open as a Markdown page: ignored characters, trailing dots and streams included. */
const MARKDOWN_FILE_RE = /\.md(?:[. ]*|:.*)$/iu;

/** Whether a file system may open the file at `path` as a Markdown page. */
function namesMarkdown(path: string): boolean {
  return MARKDOWN_FILE_RE.test(basename(path).replace(/\p{Default_Ignorable_Code_Point}/gu, ""));
}

/** The text of the file at `path` when it has a second name, so that a write to it changes that one too. */
function textOfHardLink(path: string): string | null {
  try {
    return statSync(path).nlink > 1 ? readFileSync(path, "utf8") : null;
  } catch {
    return null; // absent, or the write itself says what stands in its way
  }
}

/**
 * Refuse a destination the caller named (an export's `--out`) when it is a
 * page of the human view, present or missing, or, with `folder`, a folder
 * of the view: the view would read the export as the owner's edit. A file
 * that is no Markdown page, by its own name or the one a link leads to, is
 * none of the view's inputs and is not judged, unless it is a second name of
 * a page. A page its owner locked, or one that cannot be read, is refused as
 * a file too. `holds` names the folders an
 * export makes in its destination: each is judged as the destination is.
 * `configPath` is the machine config the command was given, if any.
 */
export async function assertDestinationOutsideView(
  destination: string,
  kind: "file" | "folder" = "file",
  holds: ReadonlyArray<string> = [],
  configPath?: string,
): Promise<void> {
  for (const name of holds) {
    await assertDestinationOutsideView(join(destination, name), kind, [], configPath);
  }
  const path = resolve(destination);
  const host = processDirsEnv();
  if (kind === "file") {
    const linked = textOfHardLink(path);
    if (linked !== null && isViewPageText(linked)) {
      throw new CliError(
        `${destination} is a link to a page of the human view, which the export would overwrite; ` +
          "name another destination",
      );
    }
    if (linked !== null && isLockedPage(path, linked)) {
      throw new CliError(new LockedPageError(path).message);
    }
    const places = [path, landingPath(path)];
    if (!places.some(namesMarkdown)) return;
    // Where the path lands first: that names the page, not a link to it.
    const page = places.toReversed().find(isViewPageFile);
    if (page !== undefined) throw new CliError(new ViewPageWriteError(page).message);
    try {
      for (const place of places.toReversed()) assertPageNotLocked(place);
    } catch (err) {
      throw new CliError((err as Error).message);
    }
  } else {
    // A folder outside the view, and outside the name the default view
    // folder had before, needs no page name to be judged.
    const view = configuredViewTargetDirWith(host, configPath);
    if (view === null) return;
    const folders = [view, join(dirname(view), LEGACY_VIEW_DEFAULT_DIR)];
    if (!folders.some((folder) => isPathInsideResolved(path, folder, host.platform))) return;
  }
  const { viewFolderRefusalWith } = await (
    await import("../core/rules/index.ts")
  )
    .openRules()
    .groups("gates");
  // Judged from the destination's own folder: the view may stand anywhere.
  const refusal = viewFolderRefusalWith(dirname(path), basename(path), "an export", host, {
    container: kind === "folder",
    ...(configPath !== undefined ? { configPath } : {}),
  });
  if (refusal !== null) throw new CliError(refusal);
}

// ---- The owner's calls ---------------------------------------------------
//
// The commands of `OWNER_VERBS` write with the owner's own authority, and no
// reader of the record can tell later who typed them. So the router asks,
// with the exact arguments, what shows that the owner makes the call: a
// terminal, the owner's statement, or a scratch brain that holds nothing of
// theirs. It is a guard against a mistake and overreach of an agent, not
// against a program of the same account that means to pass for the owner.

/**
 * The names that mark a shell call an agent's host makes.
 * They matter only where such a call has a terminal: without one it is
 * refused whatever its environment holds. `CLAUDECODE` and `AI_AGENT` are
 * not here, because an editor sets the first in the owner's own terminal
 * and the second names no call.
 */
const AGENT_CALL_MARKS: ReadonlyArray<string> = [
  "CLAUDE_CODE_CHILD_SESSION",
  "CODEX_CI",
  "CODEX_TOOL_CALL_ID",
  "COPILOT_AGENT_SESSION_ID",
  "COPILOT_CLI",
  "CURSOR_AGENT",
  "GEMINI_CLI",
  "OPENCODE_SESSION_ID",
];

/**
 * Whether this process belongs to a child session, whose calls are never the
 * owner's. The name and the value are `SESSION_ROLE_ENV` and
 * `PULSE_CHILD_ROLE` of the board, written out because that module would be
 * one more file for every command.
 */
export const inChildSession = (env: Readonly<Record<string, string | undefined>>): boolean =>
  env["OPEN_SECOND_BRAIN_SESSION_ROLE"] === "child";

/** Whether this process runs at a terminal that no agent host opened. */
function atOwnTerminal(env: NodeJS.ProcessEnv): boolean {
  // `GROK_AGENT` is a mark only as `1`: the same name also selects an agent file.
  if (env["GROK_AGENT"] === "1" || AGENT_CALL_MARKS.some((name) => env[name])) return false;
  return [0, 1, 2].some((descriptor) => isatty(descriptor));
}

/** Every `--vault` a command line may hold, whichever flag its command would read it as. */
function givenVaults(argv: ReadonlyArray<string>): string[] {
  return argv.flatMap((word, at) => {
    if (word.startsWith("--vault=")) return [word.slice("--vault=".length)];
    return word === "--vault" && argv[at + 1] !== undefined ? [argv[at + 1]!] : [];
  });
}

/**
 * The stores and vaults of a brain that is one of `vaults` under the config
 * at `configPath`, links resolved, and the network server's token map, which
 * lies beside the config (`deviceTokenStorePath`, a file this check does not
 * load). A store that moved is opened where its marker says, so that root is
 * one of them; a marker another store left there only makes the answer
 * stricter. A partition of a store may be a link of its own, so each is
 * named besides the store.
 */
function brainFolders(
  configPath: string,
  vaults: ReadonlyArray<string | null>,
  dirs?: PlatformDirsEnv,
): string[] {
  const stores = vaults.flatMap((vault) => {
    const { root } = resolveConfiguredStoreRoot(configPath, vault, dirs);
    const moved = readRelocationMarker(root);
    return moved.kind === "valid" ? [root, moved.marker.to] : [root];
  });
  const partitions = stores.flatMap((store) => STORE_PARTITIONS.map((name) => join(store, name)));
  const tokenMap = join(dirname(configPath), "mcp-tokens.json");
  return [...stores, ...partitions, tokenMap, ...vaults]
    .filter((path) => path !== null)
    .map(landingPath);
}

/**
 * Whether the brain this command line acts on is a scratch one: every
 * folder of it (the store, the vault, the folder of its pages) and its token
 * map lie in a temporary folder of the machine, or its configuration says
 * `scratch_brain: true`. Neither holds for the brain the account's own
 * configuration file names, so a temporary configuration that names it, or
 * a temporary folder set around it, makes nothing scratch.
 */
function actsOnScratchBrain(argv: ReadonlyArray<string>): boolean {
  const { platform } = process;
  const within = (child: string, parent: string): boolean => isPathInside(child, parent, platform);
  const home = accountHome();
  const account: PlatformDirsEnv = { platform, home, env: {} };
  try {
    const configPath = commandLineConfig()?.given || defaultConfigPath();
    const config = discoverConfig(configPath);
    const pages = (dir: string | null): string[] => (dir === null ? [] : [landingPath(dir)]);
    const configured = machineConfiguredVault(config);
    const folders = [
      ...brainFolders(configPath, [
        resolveVault(configPath),
        // Where the config names none, the vault above alone says where the store is.
        ...(configured === null ? [] : [configured]),
        ...givenVaults(argv).map((vault) => expandTilde(vault, platform, homedir())),
      ]),
      ...pages(configuredViewTargetDir(configPath)),
    ];
    const accountConfig = configPathFromEnv(account);
    const own = [
      ...brainFolders(
        accountConfig,
        [machineConfiguredVault(discoverConfig(accountConfig), home)],
        account,
      ),
      ...pages(configuredViewTargetDirWith(account, accountConfig)),
    ];
    if (folders.some((a) => own.some((b) => within(a, b) || within(b, a)))) return false;
    if (config.data["scratch_brain"] === "true") return true;
    const temporary = [tmpdir(), ...(platform === "win32" ? [] : ["/tmp", "/var/tmp"])]
      .map(landingPath)
      .filter((root) => !within(landingPath(home), root));
    return folders.every((path) => temporary.some((root) => path !== root && within(path, root)));
  } catch {
    // A configuration that cannot be read names no brain that is known to be scratch.
    return false;
  }
}

/** What a refused call reads. How the owner runs it is told in the command's help, not here. */
function ownerOnly({ entry, name }: OwnerVerbFound, child: boolean): string {
  // The help of `brain` stands per verb, any other command's at the word before the last.
  const words = name.split(" ");
  const own = words[0] === "brain" ? 2 : Math.max(1, words.length - 1);
  const help = `o2b ${words.slice(0, own).join(" ")} --help`;
  const instead = entry.agent === undefined ? "" : `${entry.agent}, or `;
  if (child) {
    return (
      `o2b ${name} acts with the owner's own authority, and a child session never does. Nothing was ` +
      "written. It puts the question for the owner into its report, which its parent raises or decides."
    );
  }
  return (
    `o2b ${name} acts with the owner's own authority, and nothing shows that the owner makes this ` +
    "call: it runs at no terminal, or in a shell an agent's program opened. Nothing was written. " +
    `An agent does not run this command: it ${instead}gives the owner the command to type. If ` +
    `this is the owner's own script or terminal, ${help} says how the owner runs it there.`
  );
}

/**
 * Whether something shows that the owner makes this call: their own
 * terminal, their statement or a brain that is a scratch one. For a child
 * session the first two never count.
 */
export function isOwnersCall(stated: boolean, argv: ReadonlyArray<string>): boolean {
  if (!inChildSession(process.env) && (stated || atOwnTerminal(process.env))) return true;
  return actsOnScratchBrain(argv);
}

/**
 * The arguments of a command line as its handler takes them, or the exit
 * code when it is an owner's verb that nothing shows to be the owner's call.
 * The owner's statement is read before a `--` only and not as the value of
 * another flag, and taken off the owner's verbs only. Any other command gets
 * it as it stands: `brain secret import` reads it, to the rest it is unknown.
 */
export function ownerCall(command: string, rest: ReadonlyArray<string>): string[] | number {
  const verb = ownerVerbIn([command, ...rest]);
  if (verb === null) return [...rest];
  // The command itself stands at the first place of the words it was judged by.
  const argv = rest.filter((_, at) => !verb.statedAt.includes(at + 1));
  if (!verb.writes) return argv;
  if (isOwnersCall(argv.length < rest.length, argv)) return argv;
  const child = inChildSession(process.env);
  const message = ownerOnly(verb, child);
  const reason = child ? "child-session" : "owner-only";
  // Any other command's text goes into the envelope the entry makes around it.
  if (wantsJsonFlag(argv) && ownsInternalJson(command, argv)) {
    const answer = { ok: false, status: "refused", reason, message };
    process.stdout.write(`${JSON.stringify(answer, null, 2)}\n`);
  } else process.stderr.write(`error: ${reason}: ${message}\n`);
  return 1;
}
