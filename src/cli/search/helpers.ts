/**
 * Shared plumbing for the `o2b search` verbs.
 *
 * # Import convention (load-bearing)
 *
 * Every file under `src/cli/search/verbs/` MUST import shared helpers
 * through this module — never directly from `../../argparse.ts`. The
 * barrel keeps one source of truth for "what is available to a search
 * verb" and lets the helper bodies move between submodules without a
 * cross-cutting import sweep. It mirrors the convention
 * `src/cli/brain/helpers.ts` already establishes for the Brain verbs.
 */

import { resolve } from "node:path";

import { defaultConfigPath, resolveVault } from "../../core/config.ts";
import { stripInjectionControls } from "../../core/text/index.ts";
import { configPathFromEnv, MissingOperationError } from "../../core/paths/index.ts";
import type { ParkedIndexTarget, ResolvedSearchConfig } from "../../core/search/index.ts";
import { CliError, type FlagsSchema } from "../argparse.ts";
import {
  NoVaultConfiguredError,
  requireVaultFor,
  resolveOptionalVault,
  searchConfigOperations,
} from "../helpers.ts";
import type { AdvisoryStream } from "../advisory-rail.ts";
import { restrictToOwner } from "../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../core/runtime/platform-dirs.ts";

/** Parsed flags shape every search verb receives from `parseFlags`. */
export type SearchVerbFlags = Record<string, string | boolean | string[] | undefined>;

/**
 * The vault-addressing triple every search verb accepts. Spread first in
 * each verb's schema so the declaration order — and therefore the parse —
 * stays what it was when each verb spelled the three out itself.
 */
/**
 * `text` of a note or a file name for one line of a terminal: its white space
 * as single spaces, and none of the characters a terminal obeys or that turn
 * the direction of a text.
 */
export function terminalLine(text: string): string {
  return stripInjectionControls(text.replace(/\s+/gu, " "));
}

/** How many unread paths a text report names; `--json` names all. */
export const UNREAD_PATH_CAP = 20;

export const VAULT_FLAGS: FlagsSchema = Object.freeze({
  vault: { type: "string" },
  config: { type: "string" },
  db: { type: "string" },
});

/** A flag's value when it was supplied as a string, `undefined` otherwise. */
export function flagString(flags: SearchVerbFlags, name: string): string | undefined {
  const value = flags[name];
  return typeof value === "string" ? value : undefined;
}

/** Every value of a repeatable (`string-array`) flag, in argv order; empty when absent. */
export function flagStrings(flags: SearchVerbFlags, name: string): ReadonlyArray<string> {
  const value = flags[name];
  return Array.isArray(value) ? value : [];
}

/** True when the flag was passed; every boolean flag is opt-in. */
export function flagBoolean(flags: SearchVerbFlags, name: string): boolean {
  return flags[name] === true;
}

/**
 * Whether a numeric flag parsed to an integer inside `bounds`.
 *
 * Only the predicate is shared. Each verb words its own bound differently
 * (`--raw-limit must be a positive integer` vs `--limit must be a positive
 * integer, got '<raw>'`) and every one of those strings is part of the CLI
 * contract, so both the message and the `throw` stay at the call site —
 * which is also what keeps each verb's refusal visible where it is made.
 */
export function isIntegerWithin(
  value: number,
  bounds: { readonly min: number; readonly max?: number },
): boolean {
  return (
    Number.isInteger(value) &&
    value >= bounds.min &&
    (bounds.max === undefined || value <= bounds.max)
  );
}

/** The config file this invocation reads: an explicit `--config`, else the default. */
export function resolveConfigPath(flags: SearchVerbFlags): string {
  return flagString(flags, "config") ?? defaultConfigPath();
}

/**
 * The search config of this invocation. With no vault configured (design
 * D14) the config has `vault: null` and the index holds the brain store's
 * records only, keyed by the store id; a verb that needs vault notes asks
 * {@link requireSearchVault}. An explicit `--vault ""` is still an error.
 */
export async function resolveConfig(flags: SearchVerbFlags): Promise<ResolvedSearchConfig> {
  const configPath = resolveConfigPath(flags);
  // The shared rule (`resolveOptionalVault`: a trimmed flag, an explicit
  // empty one refused), with the search verbs' error type.
  let vault: string | null;
  try {
    vault = resolveOptionalVault(flagString(flags, "vault"), configPath);
  } catch (err) {
    if (!(err instanceof NoVaultConfiguredError)) throw err;
    throw new CliError(
      "no vault configured. Pass --vault <path> or run `o2b init --vault <path> ...` first.",
    );
  }
  const dbFlag = flagString(flags, "db");
  const kwFlag = flagString(flags, "keyword-weight");
  const semFlag = flagString(flags, "semantic-weight");
  const concurrencyFlag = flagString(flags, "concurrency");
  const overrides = {
    ...(dbFlag !== undefined ? { dbPath: dbFlag } : {}),
    ...(kwFlag !== undefined ? { keywordWeight: Number(kwFlag) } : {}),
    ...(semFlag !== undefined ? { semanticWeight: Number(semFlag) } : {}),
    ...(concurrencyFlag !== undefined
      ? { semantic: { concurrency: Number(concurrencyFlag) } }
      : {}),
  };
  const { resolveSearchConfig } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .config();
  return resolveSearchConfig({
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault,
    configPath,
    searchOperations: await searchConfigOperations(configPath),
    overrides,
  });
}

/** The vault of `config`, or the refusal naming `command` when there is none. */
export function requireSearchVault(config: ResolvedSearchConfig, command: string): string {
  return requireVaultFor(config.vault, `o2b ${command}`);
}

/**
 * The index a release step must act on, and the target a plain command
 * acts on: the flags a copied command needs, and only those.
 *
 * The report names the index this invocation acts on - the one `--db`,
 * `--vault` or a config override selected. A command printed without
 * that context would act on the default index instead, and release
 * nothing. So the effective index is carried here, and compared with the
 * index a command without target flags acts on: the two halves that
 * differ are the flags the printed command carries.
 *
 * A plain command that cannot be resolved (no vault configured and no
 * store to index) leaves the defaults unknown, and every flag is spelled
 * out: a command that names the index is right, a command that names
 * nothing is not.
 *
 * A plain command acts under the config the environment names, whatever
 * config this run was given. A run given another one spells every flag out
 * for that reason alone, so the defaults stay unknown and the brain of the
 * environment is not resolved: a resolution notes the store it found in
 * the state of that brain.
 */
export async function resolveParkedTarget(cfg: ResolvedSearchConfig): Promise<ParkedIndexTarget> {
  const configPath = configPathFromEnv(processDirsEnv());
  const target = {
    dbPath: cfg.dbPath,
    vaultPath: cfg.vault,
    // Resolved, so that one file spelled in two ways is one file.
    configPath: cfg.configPath ? resolve(cfg.configPath) : null,
    defaultConfigPath: resolve(configPath),
  };
  const unknown = Object.freeze({ ...target, defaultDbPath: "", defaultVaultPath: null });
  if (target.configPath !== null && target.configPath !== target.defaultConfigPath) return unknown;
  try {
    const searchOperations = await searchConfigOperations(configPath);
    const { resolveSearchConfig } = await (
      await import("../../core/search/index.ts")
    )
      .openSearch()
      .config();
    const plain = resolveSearchConfig({
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault: resolveVault(configPath),
      configPath,
      searchOperations,
    });
    return Object.freeze({ ...target, defaultDbPath: plain.dbPath, defaultVaultPath: plain.vault });
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    // Unresolvable plain target: keep the defaults unknown.
    return unknown;
  }
}

/**
 * Advisory stream for the search verbs that name an exit (no-dead-ends,
 * task 5). `index` and `reindex` reach the same terminal state — an index
 * that now exists and has not been queried — so they name the same exit
 * through the same registry code; `status` names the indexer from the
 * opposite state.
 *
 * The read path is deliberately NOT covered: `search query` self-heals a
 * missing index by building it, and pointing an operator at the indexer
 * there would describe a world that self-heal removed.
 */
export function searchAdvisoryStream(
  argv: ReadonlyArray<string>,
  jsonRequested: boolean,
): AdvisoryStream {
  return { command: "search", argv, jsonRequested };
}

// ── Re-exports (the names that verb handlers import from here) ──────────────

export { CliError, parseFlags } from "../argparse.ts";
