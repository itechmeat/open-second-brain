/**
 * Brain CLI verb-handler facade.
 *
 * # Import convention (load-bearing)
 *
 * Every file under `src/cli/brain/verbs/` MUST import shared helpers
 * through this module — never directly from `../argparse.ts`,
 * `../output.ts`, `../coerce.ts`, or `../helpers.ts`. The barrel
 * keeps one source of truth for "what is available to a brain verb"
 * and lets the helper bodies move between submodules without a
 * cross-cutting import sweep.
 *
 * # Layout
 *
 *   - `./help-text.ts`        — `BRAIN_HELP` + per-verb `VERB_HELP`.
 *   - `./upgrade-render.ts`   — `renderUpgradePlanJson` (the row-level
 *                               projection; this barrel wraps it to add
 *                               the plan digest), `printUpgradePlanText`,
 *                               `renderUnifiedDiff`.
 *   - `./query-render.ts`     — text renderers for `brain query`.
 *   - `./rollback-prompt.ts`  — `diffSummary`, `readSingleLine`.
 *
 * Vault resolution and the `parse` flag-parsing wrapper stay in this
 * file because they are tiny and called by every verb.
 */

import {
  defaultConfigPath,
  resolveAgentName,
  resolveTimezone,
  resolveVault,
} from "../../core/config.ts";
import { formatLocalTimestamp } from "../../core/brain/present-time.ts";
import { isoSecond } from "../../core/brain/time.ts";
import type { UpgradePlan } from "../../core/maintenance/upgrade.ts";
import { noVaultRoot } from "../../core/runtime/platform-dirs.ts";
import { servedVault, configuredVaultMissing } from "../../core/store/store-only.ts";
import type { PolicyGroupName, PolicyGroupsOf } from "../../core/brain/policy/index.ts";
import type { RuleCallerPort } from "../../core/rules/index.ts";

import { CliError, parseFlags, type FlagsSchema } from "../argparse.ts";
import {
  NO_VAULT_ERROR,
  NoVaultConfiguredError,
  normalizeFlagString,
  resolveOptionalVault,
  vaultRequiredMessage,
} from "../helpers.ts";
import { renderUpgradePlanJson as renderUpgradePlanJsonRows } from "./upgrade-render.ts";

// ── Vault resolution ────────────────────────────────────────────────────────

export function resolveBrainVault(flagVal: string | undefined, configPath: string | null): string {
  // Mirror `requireVault` in `../helpers.ts`: explicit `--vault ""`
  // is a user error, not an excuse to fall through to `resolveVault`.
  const explicit = normalizeFlagString(flagVal);
  if (flagVal !== undefined && explicit === null) {
    throw new CliError(NO_VAULT_ERROR);
  }
  const vault = explicit ?? resolveVault(configPath ?? undefined);
  if (vault === null || vault === undefined) {
    throw new CliError(NO_VAULT_ERROR);
  }
  return vault;
}

// ── Verb context ────────────────────────────────────────────────────────────

/** Parsed flags shape every Brain verb receives from {@link parse}. */
export type BrainVerbFlags = Record<string, string | boolean | string[] | undefined>;

export interface BrainVerbContext {
  readonly config: string;
  readonly vault: string;
}

/**
 * The verb context of a verb that also works with no vault (design D14):
 * `vault` is `null` when none is configured. A verb that needs one after
 * all (a vault-adapter step) asks {@link requireBrainVaultFor}.
 */
export interface OptionalVaultBrainVerbContext {
  readonly config: string;
  readonly vault: string | null;
}

/**
 * Options of {@link brainVerbContext}: how a verb meets a switched
 * machine's vault that is gone or cannot be examined (`servedVault`).
 *
 * - `optional`: `vault: null` when none is configured, and on such a
 *   machine: the verb works from the store.
 * - `store`: a vault must be configured; on such a machine the verb gets
 *   the no-vault stand-in root and reads the store, as with no vault.
 * - `files`: a vault must be configured; on such a machine the verb
 *   needs the vault's files and refuses with the reason.
 *
 * A verb that names none keeps the configured vault as it is.
 */
export interface BrainVerbContextOptions {
  readonly vault: "optional" | "store" | "files";
}

/**
 * Resolve the (config, vault) pair every Brain verb needs.
 *
 * Call it exactly where the verb used to resolve the vault — flag
 * validation that must precede vault resolution (and its error
 * output) stays ahead of this call, so verb output is unchanged.
 * Throws `CliError` for a missing or explicitly empty vault, same as
 * {@link resolveBrainVault}.
 */
export function brainVerbContext(flags: BrainVerbFlags): BrainVerbContext;
export function brainVerbContext(
  flags: BrainVerbFlags,
  options: { readonly vault: "store" | "files" },
): BrainVerbContext;
export function brainVerbContext(
  flags: BrainVerbFlags,
  options: BrainVerbContextOptions,
): OptionalVaultBrainVerbContext;
export function brainVerbContext(
  flags: BrainVerbFlags,
  options?: BrainVerbContextOptions,
): BrainVerbContext | OptionalVaultBrainVerbContext {
  const config = defaultConfigPath();
  const flag = flags["vault"] as string | undefined;
  if (options === undefined) return { config, vault: resolveBrainVault(flag, config) };
  if (options.vault !== "optional") {
    return { config, vault: brainVaultFor(resolveBrainVault(flag, config), config, options.vault) };
  }
  // The shared rule (an explicit empty `--vault` is a user error), with
  // the brain dispatcher's error type.
  try {
    return { config, vault: servedOptionalVault(flag, config) };
  } catch (err) {
    if (err instanceof NoVaultConfiguredError) throw new CliError(NO_VAULT_ERROR);
    throw err;
  }
}

/**
 * The notice for a configured vault whose folder is not there, on stderr:
 * the brain is not a fresh installation, and the operator has to read that
 * before any advice to initialise a new brain.
 *
 * Written before the verb's own output, so it leads the advice rather
 * than following it. Nothing is written when the machine is not in that
 * state, and a failure to read the config writes nothing either: a notice
 * must never break the verb it precedes.
 */
export function noticeMissingVault(configPath: string = defaultConfigPath()): void {
  try {
    const missing = configuredVaultMissing(resolveVault(configPath), { configPath });
    if (missing === null) return;
    process.stderr.write(`warning: ${missing.notice}\n`);
  } catch {
    // best-effort - see above
  }
}

/**
 * The vault an `optional` verb works on (see {@link BrainVerbContextOptions}):
 * the configured one, or `null` with none and on a switched machine whose
 * vault cannot be reached. An explicit empty `--vault` is a user error.
 */
export function servedOptionalVault(flag: string | undefined, config: string): string | null {
  return servedVault(resolveOptionalVault(flag, config), { configPath: config }).vault;
}

/**
 * The vault a `store` or `files` verb works on (see
 * {@link BrainVerbContextOptions}): `vault` itself, unless this machine
 * switched and the vault cannot be reached.
 */
export function brainVaultFor(vault: string, config: string, mode: "store" | "files"): string {
  const { unreachable } = servedVault(vault, { configPath: config });
  if (unreachable === null) return vault;
  if (mode === "files") throw unreachable.error;
  return noVaultRoot();
}

/**
 * The vault of an optional-vault context, or a `CliError` that names the
 * verb when there is none: `o2b brain <verb>` needs a vault here. The
 * brain dispatcher (`handleBrainSubcommand`) answers every `CliError` with
 * exit 1, the code the no-vault error always had inside `o2b brain`; it is
 * not the exit-2 usage error of the top-level commands.
 */
export function requireBrainVaultFor(context: OptionalVaultBrainVerbContext, verb: string): string {
  if (context.vault === null) throw new CliError(vaultRequiredMessage(`o2b brain ${verb}`));
  return context.vault;
}

/** Acting agent name: an explicit `--agent` flag wins over the config. */
export function resolveBrainAgent(flags: BrainVerbFlags, config: string): string {
  return (flags["agent"] as string | undefined) ?? resolveAgentName(config);
}

// ── Flag-parsing wrapper ────────────────────────────────────────────────────

export function parse(
  argv: ReadonlyArray<string>,
  schema: FlagsSchema,
): {
  flags: Record<string, string | boolean | string[] | undefined>;
  positional: string[];
} {
  return parseFlags(argv, schema);
}

// ── Re-exports (the barrel that verb handlers import from) ──────────────────

export { CliError } from "../argparse.ts";
export { describeErrorChain, fail, failWith, info, ok, okJson, writeJson } from "../output.ts";

/**
 * Usage / argument error: plain message to stderr, exit code 2. Distinct
 * from `fail()` (exit 1), which is reserved for operational/runtime
 * failures. Mirrors the exit-2 usage-error contract the brain verbs use
 * (e.g. `tune`, `bridges`).
 */
export function usageError(message: string): number {
  process.stderr.write(`error: ${message}\n`);
  return 2;
}
export { ISO_8601_RE, parseOptionalIsoDate } from "../coerce.ts";
export { NO_VAULT_ERROR, normalizeFlagString, resolveOptionalVault } from "../helpers.ts";

export { BRAIN_HELP, MAINTENANCE_USAGE, VERB_HELP } from "./help-text.ts";
export { printUpgradePlanText, renderUnifiedDiff } from "./upgrade-render.ts";

/**
 * The plan JSON an operator reads, with its seal (t_18fda844): the
 * digest carried from `--dry-run` to `--apply` via `--approval-digest`
 * (`brain upgrade --apply` requires it in non-interactive mode and
 * verifies it against the freshly computed plan, exactly as
 * import-claude-memory's does), so what lands is what was reviewed.
 * Emitted unconditionally - a `planUpgrade` result is always sealed -
 * and the row projection stays in `./upgrade-render.ts` (imported above
 * under an alias); the barrel is where the seal becomes visible, because
 * this is the module every verb imports its renderers through.
 */
export function renderUpgradePlanJson(
  plan: UpgradePlan,
): ReturnType<typeof renderUpgradePlanJsonRows> & { digest: string } {
  return { ...renderUpgradePlanJsonRows(plan), digest: plan.digest };
}
export {
  renderQueryPreferenceText,
  renderQueryRuleTopicText,
  renderQueryLogText,
} from "./query-render.ts";
export { diffSummary, readSingleLine, type DiffSummary } from "./rollback-prompt.ts";

/**
 * Timezone presentation (t_2ccadc6a): additive `timezone` +
 * `local_time` fields for JSON envelopes when the operator configured
 * an IANA zone; empty object (byte-identical output) otherwise.
 */
export function localTimeFields(configPath: string | null): Record<string, string> {
  const tz = resolveTimezone(configPath ?? undefined);
  if (tz === null) return {};
  return { timezone: tz, local_time: formatLocalTimestamp(isoSecond(new Date()), tz) };
}

/**
 * The members of the named policy operation groups, for a command that
 * hands them to the notes operations: the policy door loads here, at the
 * demand point, and only the named groups load.
 */
export async function policyGroups<K extends PolicyGroupName>(
  ...names: K[]
): Promise<PolicyGroupsOf<K>> {
  const { openPolicy } = await import("../../core/brain/policy/index.ts");
  return openPolicy({ vault: null, configPath: "unused" }).groups(...names);
}

/**
 * The policy operations and the claims operations a brain verb hands to the
 * rule writers: the policy door with its handle groups and the claims
 * door both load at the demand point, never at the load of this
 * facade.
 *
 * The handle is not closed, on purpose: the members of the port are
 * guarded by it and would refuse every call after a close, and they take
 * their vault and configuration path as arguments, so they never fill
 * the handle's run memo, the one thing a close releases.
 */
export async function openRulePolicy(): Promise<RuleCallerPort> {
  const { openPolicy } = await import("../../core/brain/policy/index.ts");
  const claims = await import("../../core/claims/index.ts");
  const handle = openPolicy({ vault: null, configPath: "unused" });
  return {
    ...(await handle.rulePolicy()),
    loadSchemaPack: claims.loadSchemaPack,
    listDeadEnds: claims.listDeadEnds,
    buildEntityIndex: claims.buildEntityIndex,
    guardEntityMerge: claims.guardEntityMerge,
    mergeFrontmatterTiered: claims.mergeFrontmatterTiered,
    FrontmatterTierConflictError: claims.FrontmatterTierConflictError,
    buildClaimGraph: claims.buildClaimGraph,
    whatContests: claims.whatContests,
    whatReplaced: claims.whatReplaced,
    readClaimEvents: claims.readClaimEvents,
    appendClaimEvent: claims.appendClaimEvent,
    ClaimWindowRefusal: claims.ClaimWindowRefusal,
    correctionEndState: claims.correctionEndState,
    isValidityPoint: claims.isValidityPoint,
  };
}
