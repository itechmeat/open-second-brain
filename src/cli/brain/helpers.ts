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
import type {
  SessionSubmitPolicy,
  BasenameReadPolicy,
  FactMarkerPolicy,
  NoteAttributePolicy,
  NoteRootsPolicy,
  NoteTargetPolicy,
  PendingPageResolutionPolicy,
  PendingResolutionPolicy,
  PendingSignalReads,
  RetiredReadPolicy,
  WikilinkRetargetPolicy,
} from "../../core/brain/notes/index.ts";
import type {
  BankExportPolicy,
  BankImportPolicy,
  GraphImportPolicy,
  InstalledPackPort,
  PackInstallPolicy,
  PackReadPort,
  PreferenceRowPort,
  SourceReadPort,
} from "../../core/brain/portability/index.ts";
import type { BacklinkIndexPort, OrphanSessionPort } from "../../core/brain/link-graph/index.ts";
import type { RuleCallerPort, RulesSignalsGroup } from "../../core/rules/index.ts";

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

/** The schema pack read and the write binding check the submit of a write session reads. */
export async function sessionSubmitOperations(): Promise<SessionSubmitPolicy> {
  const { checkWriteBinding } = await policyGroups("binding");
  const claims = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("schemaPack");
  return { checkWriteBinding, loadSchemaPack: claims.loadSchemaPack };
}

/** The view folder guard, the owner gate and the review disposition of a note write. */
async function noteGateOperations() {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("gates");
  return {
    viewFolderRefusalWith: rules.viewFolderRefusalWith,
    refuseCrossOwnerWrite: rules.refuseCrossOwnerWrite,
    decideWriteDisposition: rules.decideWriteDisposition,
    refuseDocumentDeny: rules.refuseDocumentDeny,
  };
}

/** The vault scope, write binding and gate operations a note write reads. */
export async function noteWriteOperations() {
  return { ...(await policyGroups("scope", "binding")), ...(await noteGateOperations()) };
}

/** The vault map readers a walk over the note roots reads. */
export async function vaultMapOperations(): Promise<
  Pick<NoteRootsPolicy, "loadVaultMap" | "resolveTokens">
> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("vaultMap");
  return { loadVaultMap: rules.loadVaultMap, resolveTokens: rules.resolveTokens };
}

/** The vault scope and the preference page writers a wikilink retarget reads. */
export async function retargetOperations(): Promise<WikilinkRetargetPolicy> {
  const scope = await policyGroups("scope");
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("preferencePages");
  return {
    resolveVaultScopeAt: scope.resolveVaultScopeAt,
    matchScope: scope.matchScope,
    mayDescend: scope.mayDescend,
    pathCovers: scope.pathCovers,
    rewriteStorePreference: rules.rewriteStorePreference,
    storePreferencePages: rules.storePreferencePages,
  };
}

/** What a note or folder move reads: its targets and the retarget of the links to them. */
export async function noteLifecycleOperations(): Promise<
  NoteTargetPolicy & WikilinkRetargetPolicy
> {
  const policy = await policyGroups("scope", "binding");
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("gates", "preferencePages");
  return {
    resolveVaultScopeAt: policy.resolveVaultScopeAt,
    inspectPathAt: policy.inspectPathAt,
    matchScope: policy.matchScope,
    mayDescend: policy.mayDescend,
    pathCovers: policy.pathCovers,
    checkWriteBinding: policy.checkWriteBinding,
    viewFolderRefusalWith: rules.viewFolderRefusalWith,
    rewriteStorePreference: rules.rewriteStorePreference,
    storePreferencePages: rules.storePreferencePages,
  };
}

/** The record views and the link graph operations the doctor pass reads. */
export async function doctorReadOperations(): Promise<
  BasenameReadPolicy & RetiredReadPolicy & BacklinkIndexPort & OrphanSessionPort
> {
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("pages", "pageRecords", "preferences", "signals");
  const links = await (
    await import("../../core/brain/link-graph/index.ts")
  )
    .openLinkGraph()
    .groups("backlinks", "sessionRefs");
  return {
    storeRecordPages: rules.storeRecordPages,
    UNSTAGED_STATES: rules.UNSTAGED_STATES,
    storeRetiredRecords: rules.storeRetiredRecords,
    parseRetired: rules.parseRetired,
    storePagesIn: rules.storePagesIn,
    storeMemoryRead: rules.storeMemoryRead,
    parseSignal: rules.parseSignal,
    buildBacklinkIndex: links.buildBacklinkIndex,
    ORPHAN_SESSION_SITE: links.ORPHAN_SESSION_SITE,
    collectKnownSessionIds: links.collectKnownSessionIds,
    scanOrphanedSessionRefs: links.scanOrphanedSessionRefs,
  };
}

/** The backlink index build of the link graph module. */
export async function backlinkIndexOperation(): Promise<
  Pick<BacklinkIndexPort, "buildBacklinkIndex">
> {
  const links = await (
    await import("../../core/brain/link-graph/index.ts")
  )
    .openLinkGraph()
    .groups("backlinks");
  return { buildBacklinkIndex: links.buildBacklinkIndex };
}

/** The page view of the store records a basename index reads. */
export async function basenameReadOperations(): Promise<BasenameReadPolicy> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("pages");
  return { storeRecordPages: rules.storeRecordPages, UNSTAGED_STATES: rules.UNSTAGED_STATES };
}

/** The signal readers a listing of the staged signals reads. */
export async function pendingSignalReads(): Promise<PendingSignalReads> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("signals");
  return { parseSignal: rules.parseSignal, parseStoreSignal: rules.parseStoreSignal };
}

/** The ledger append an applied or rejected page of the queue reads. */
export async function pendingPageOperations(): Promise<PendingPageResolutionPolicy> {
  const { appendDecisionLedgerAt: appendDecisionLedger } = await policyGroups("ledger");
  return { appendDecisionLedger };
}

/** The ledger append and the signal state writer an applied or rejected signal reads. */
export async function pendingResolutionOperations(): Promise<PendingResolutionPolicy> {
  const { appendDecisionLedger } = await pendingPageOperations();
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("signals");
  return { appendDecisionLedger, routeSignalState: rules.routeSignalState };
}

/** The attribute operations of the claims door a marker write-back reads. */
export async function noteAttributeOperations(): Promise<NoteAttributePolicy> {
  const claims = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("attributes");
  return {
    assignNoteAttribute: claims.assignNoteAttribute,
    AttributeVocabularyError: claims.AttributeVocabularyError,
    readAttributes: claims.readAttributes,
    validateAttributeAssignment: claims.validateAttributeAssignment,
  };
}

/** What an inline scan writes through: the signal writer and the routes of a fact marker. */
export async function markerScanOperations(): Promise<
  FactMarkerPolicy & Pick<RulesSignalsGroup, "writeSignal">
> {
  const claims = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("derivedFacts");
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("pages", "preferences", "signals");
  return {
    deriveFact: claims.deriveFact,
    DeriveFactError: claims.DeriveFactError,
    parseDeriveFactInput: claims.parseDeriveFactInput,
    memoryPageExists: rules.memoryPageExists,
    resolvePreferenceSlug: rules.resolvePreferenceSlug,
    writePreference: rules.writePreference,
    writeSignal: rules.writeSignal,
  };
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
  const claims = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("claimGraph", "deadEnds", "entityIndex", "guards", "ledger", "schemaPack");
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

/** The preference page readers an export of the preferences reads. */
export async function preferenceRowOperations(): Promise<PreferenceRowPort> {
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("pages", "preferences");
  return {
    legacyMemoryPage: rules.legacyMemoryPage,
    storeMemoryPages: rules.storeMemoryPages,
    parsePreferenceMeta: rules.parsePreferenceMeta,
  };
}

/** The signal page readers the sources dashboard reads. */
export async function sourceReadOperations(): Promise<SourceReadPort> {
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("pages", "signals");
  return { memoryFolderPages: rules.memoryFolderPages, parseSignalPage: rules.parseSignalPage };
}

/** The page readers a bank bundle export reads: its preferences and its sources. */
export async function bankExportOperations(): Promise<BankExportPolicy> {
  return { ...(await preferenceRowOperations()), ...(await sourceReadOperations()) };
}

/** The page readers a selection or a preview of a knowledge pack reads. */
export async function packReadOperations(): Promise<PackReadPort> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("pages");
  return { ...(await preferenceRowOperations()), memoryPageNamed: rules.memoryPageNamed };
}

/** The folder reader the list and the uninstall of knowledge packs read. */
export async function installedPackOperations(): Promise<InstalledPackPort> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("pages");
  return { memoryFolderPages: rules.memoryFolderPages };
}

/** The vault map readers and the settings operations a graph import reads. */
export async function graphImportOperations(): Promise<GraphImportPolicy> {
  const settings = await policyGroups("settings");
  return {
    ...(await vaultMapOperations()),
    getBrainSettingAt: settings.getBrainSettingAt,
    carryOverBrainSetting: settings.carryOverBrainSetting,
  };
}

/** The rule writer and the readers a knowledge pack install reads. */
export async function packInstallOperations(): Promise<PackInstallPolicy> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("preferences");
  return {
    ...(await openRulePolicy()),
    ...(await packReadOperations()),
    BrainCollisionError: rules.BrainCollisionError,
    noRevisionRewind: rules.noRevisionRewind,
    writePreferenceTxn: rules.writePreferenceTxn,
  };
}

/** What a bank bundle import reads: the vault map and the restore of its preferences. */
export async function bankImportOperations(): Promise<BankImportPolicy> {
  return { ...(await packInstallOperations()), ...(await graphImportOperations()) };
}
