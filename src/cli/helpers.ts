/**
 * Shared CLI utilities used across subcommand modules.
 */

import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { resolveVault } from "../core/config.ts";
import { isViewPageFile, isViewPageText, ViewPageWriteError } from "../core/fs-atomic.ts";
import { isPathInsideResolved, landingPath } from "../core/fs/index.ts";
import { configuredViewTargetDirWith, LEGACY_VIEW_DEFAULT_DIR } from "../core/paths/index.ts";
import { processDirsEnv } from "../core/runtime/platform-dirs.ts";
import { CliError } from "./argparse.ts";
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

/**
 * The vault a command may use, or `null` when none is configured (design
 * D14: the vault is optional). An explicit `--vault ""` is still a user
 * error, never "no vault".
 */
export function resolveOptionalVault(
  flagVal: string | undefined,
  configPath: string | null,
): string | null {
  const explicit = normalizeFlagString(flagVal);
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
  const explicit = normalizeFlagString(flagVal);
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

/** A file name a file system may open as a Markdown page: ignored characters, trailing dots and streams included. */
const MARKDOWN_FILE_RE = /\.md(?:[. ]*|:.*)$/iu;

/** Whether a file system may open the file at `path` as a Markdown page. */
function namesMarkdown(path: string): boolean {
  return MARKDOWN_FILE_RE.test(basename(path).replace(/\p{Default_Ignorable_Code_Point}/gu, ""));
}

/** Whether the file at `path` has a second name and holds a page of the human view. */
function isHardLinkToViewPage(path: string): boolean {
  try {
    return statSync(path).nlink > 1 && isViewPageText(readFileSync(path, "utf8"));
  } catch {
    return false; // absent, or the write itself says what stands in its way
  }
}

/**
 * Refuse a destination the caller named (an export's `--out`) when it is a
 * page of the human view, present or missing, or, with `folder`, a folder
 * of the view: the view would read the export as the owner's edit. A file
 * that is no Markdown page, by its own name or the one a link leads to, is
 * none of the view's inputs and is not judged, unless it is a second name of
 * a page. `holds` names the folders an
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
    if (isHardLinkToViewPage(path)) {
      throw new CliError(
        `${destination} is a link to a page of the human view, which the export would overwrite; ` +
          "name another destination",
      );
    }
    const places = [path, landingPath(path)];
    if (!places.some(namesMarkdown)) return;
    // Where the path lands first: that names the page, not a link to it.
    const page = places.toReversed().find(isViewPageFile);
    if (page !== undefined) throw new CliError(new ViewPageWriteError(page).message);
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
