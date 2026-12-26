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
 *   - `./upgrade-render.ts`   - `renderUpgradePlanJson` and
 *                               `printUpgradePlanText`, loaded through
 *                               `upgradeRenderers()` where a plan prints.
 *   - `./query-render.ts`     - text renderers for `brain query`, imported
 *                               by that verb.
 *   - `./rollback-prompt.ts`  - `diffSummary`, `readSingleLine`, imported
 *                               by the verbs that prompt.
 *
 * Vault resolution and the `parse` flag-parsing wrapper stay in this
 * file because they are tiny and called by every verb.
 */

import type { DreamStatusOperations } from "../../core/dream/index.ts";
import {
  defaultConfigPath,
  resolveAgentName,
  resolveTimezone,
  resolveVault,
  MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY,
  MAINTENANCE_CUSTOM_TASKS_ENV,
  machinePlace,
  resolveMaintenanceCustomTasksSwitch,
  resolveMaintenanceEmbeddings,
  resolveWriteApprovalReportSettled,
} from "../../core/config.ts";
import { formatLocalTimestamp } from "../../core/brain/present-time.ts";
import { isoSecondAt } from "../../core/paths/index.ts";
import { noVaultRoot } from "../../core/runtime/platform-dirs.ts";
import { servedVault, configuredVaultMissing } from "../../core/store/store-only.ts";
import type {
  EntityAliasVerdictPort,
  SemanticHealthPolicy,
  DoctorReadsPort,
  DoctorRepairPort,
  DoctorDreamPort,
  DoctorMigrationPort,
  DoctorBoardPort,
  DoctorTopicsPort,
  DoctorViewPort,
  DoctorUpkeepPort,
} from "../../core/brain/doctor/index.ts";
import type { PolicyGroupName, PolicyGroupsOf } from "../../core/brain/policy/index.ts";
import type {
  SessionBindingPolicy,
  SessionSubmitPolicy,
  SourcePageLookup,
  BasenameReadPolicy,
  MarkerScanPolicy,
  NoteAttributePolicy,
  NoteRootsPolicy,
  NoteTargetPolicy,
  NoteViewGuardPolicy,
  PendingPageResolutionPolicy,
  PendingResolutionPolicy,
  PendingSignalReads,
  RetiredReadPolicy,
  WikilinkRetargetPolicy,
  NotesMarkersGroup,
  NotesPageIdsGroup,
  NotesRecordReadsGroup,
  NotesRetargetGroup,
  NotesWalkGroup,
  StagedWritePort,
} from "../../core/brain/notes/index.ts";
import type { MarkerGrammarPort } from "../../core/brain/text/neutralize-markdown.ts";
import type { IntakeReviewPort } from "../../core/sources/intake/intake-reach.ts";
import type {
  PageLintPolicy,
  StagedSignalsPort,
  MaintenanceCollectPolicy,
  CustomTaskSettingsPort,
  DeadLetterPort,
  DedupVerdictPort,
  HygieneApplyPort,
  HygieneScanPort,
  PayloadReferencesPort,
  StoreMemoryPort,
  LaneTaskBuildOptions,
  PageMergePolicy,
} from "../../core/upkeep/index.ts";
import type { SnapshotHygieneScan } from "../../core/brain/temporal/operator-snapshot.ts";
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
import type { RuleCallerPort, RulesDreamScanGroup } from "../../core/rules/index.ts";

import { CliError, parseFlags, type FlagsSchema } from "../argparse.ts";
import {
  NO_VAULT_ERROR,
  NoVaultConfiguredError,
  namedVault,
  resolveOptionalVault,
  vaultRequiredMessage,
} from "../helpers.ts";
import type { PackStampReads, RecordReads } from "../../core/search/index.ts";

// ── Vault resolution ────────────────────────────────────────────────────────

export function resolveBrainVault(flagVal: string | undefined, configPath: string | null): string {
  // Mirror `requireVault` in `../helpers.ts`: explicit `--vault ""`
  // is a user error, not an excuse to fall through to `resolveVault`.
  const explicit = namedVault(flagVal, configPath);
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
export {
  assertDestinationOutsideView,
  NO_VAULT_ERROR,
  normalizeFlagString,
  refuseBroadFolder,
  refuseBroadVault,
  rootMachine,
  resolveOptionalVault,
} from "../helpers.ts";

export { BRAIN_HELP, MAINTENANCE_USAGE, VERB_HELP } from "./help-text.ts";

/**
 * The renderers of the upgrade plan, loaded by the one command that
 * prints a plan: no other command pays for them or the diff they read.
 */
export function upgradeRenderers(): Promise<typeof import("./upgrade-render.ts")> {
  return import("./upgrade-render.ts");
}

/**
 * Timezone presentation (t_2ccadc6a): additive `timezone` +
 * `local_time` fields for JSON envelopes when the operator configured
 * an IANA zone; empty object (byte-identical output) otherwise.
 */
export function localTimeFields(configPath: string | null): Record<string, string> {
  const tz = resolveTimezone(configPath ?? undefined);
  if (tz === null) return {};
  return { timezone: tz, local_time: formatLocalTimestamp(isoSecondAt({ nowMs: Date.now() }), tz) };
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
 * The lookup of the page a source already has. It loads the ingest, so only a
 * session whose text calls itself a source page asks for it
 * (`sessionNamesSourcePage`).
 */
export async function sourcePageLookup(): Promise<SourcePageLookup> {
  const { primarySourcePage } = await import("../../core/sources/ingest/ingest.ts");
  return (vault, claim) => primarySourcePage(vault, claim);
}

/** The write binding check and the source page lookup the commit of a write session reads. */
export async function sessionBindingOperations(
  primarySourcePage: SourcePageLookup,
): Promise<SessionBindingPolicy> {
  const { checkWriteBinding } = await policyGroups("binding");
  return { checkWriteBinding, primarySourcePage };
}

/** What the submit of a write session reads: the operations of its commit and the schema pack read. */
export async function sessionSubmitOperations(
  primarySourcePage: SourcePageLookup,
): Promise<SessionSubmitPolicy> {
  const binding = await sessionBindingOperations(primarySourcePage);
  const claims = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("schemaPack");
  return { ...binding, loadSchemaPack: claims.loadSchemaPack };
}

/** The view folder guard of a command that writes a path its input names. */
export async function viewGuardOperations(): Promise<NoteViewGuardPolicy> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("gates");
  return { viewFolderRefusalWith: rules.viewFolderRefusalWith };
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

/**
 * What a command that may stage a write hands over so that its agent hears
 * of the verdict at a later session start: the port that notes the interest,
 * or nothing while the owner has not asked (`write_approval.report_settled`).
 */
export async function stagedWriteInterest(
  vault: string,
  configPath: string,
): Promise<{ readonly onStaged?: StagedWritePort }> {
  if (!resolveWriteApprovalReportSettled(configPath)) return {};
  const { storesStateDir } = await import("../../core/store/store-paths.ts");
  const notes = await (await import("../../core/brain/notes/index.ts")).openNotes().settlement();
  const folder = notes.interestFolder(storesStateDir(), vault, resolveAgentName(configPath));
  return { onStaged: (write) => notes.recordPendingInterest(folder, write) };
}

/** The vault map readers a walk over the note roots reads. */
export async function vaultMapOperations(): Promise<
  Pick<NoteRootsPolicy, "loadVaultMap" | "resolveTokens">
> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("vaultMap");
  return { loadVaultMap: rules.loadVaultMap, resolveTokens: rules.resolveTokens };
}

/** The marker grammar a writer of caller text neutralizes with. */
export async function markerGrammarOperation(): Promise<MarkerGrammarPort> {
  const notes = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("markers");
  return { markerGrammar: notes.MARKDOWN_MARKER_GRAMMAR };
}

/** The walk over the note roots a citation scan runs. */
export async function noteWalkOperations(): Promise<
  Pick<NotesWalkGroup, "buildNoteWalkRules" | "resolveNoteRoots" | "walkMarkdownFiles">
> {
  const notes = await (await import("../../core/brain/notes/index.ts")).openNotes().groups("walk");
  return {
    buildNoteWalkRules: notes.buildNoteWalkRules,
    resolveNoteRoots: notes.resolveNoteRoots,
    walkMarkdownFiles: notes.walkMarkdownFiles,
  };
}

/** The walk over the note roots and the marker reader a scan of the open loops runs. */
export async function openLoopOperations(): Promise<
  Pick<NotesWalkGroup, "buildNoteWalkRules" | "resolveNoteRoots" | "walkMarkdownFiles"> &
    Pick<NotesMarkersGroup, "discoverMarkers">
> {
  const notes = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("walk", "markers");
  return {
    buildNoteWalkRules: notes.buildNoteWalkRules,
    resolveNoteRoots: notes.resolveNoteRoots,
    walkMarkdownFiles: notes.walkMarkdownFiles,
    discoverMarkers: notes.discoverMarkers,
  };
}

/** The merge chain, the preference pages and the folder pages the duplicate and lint scans read. */
export async function mergedLinkOperations(): Promise<MaintenanceCollectPolicy> {
  const notes = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("pageIds");
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("preferencePages", "pages");
  return {
    MergeChainError: notes.MergeChainError,
    resolveCanonicalId: notes.resolveCanonicalId,
    memoryFolderPages: rules.memoryFolderPages,
    preferencesStoreOnly: rules.preferencesStoreOnly,
    rewriteStorePreference: rules.rewriteStorePreference,
    storePreferencePages: rules.storePreferencePages,
  };
}

/** What a page merge reads: the merge pointer write and the link rewrite. */
export async function pageMergeOperations(): Promise<PageMergePolicy> {
  const { setMergedInto } = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("pageIds");
  return { ...(await retargetOperations()), setMergedInto };
}

/** The wikilink retarget, with the vault scope and the preference page writers it reads. */
export async function retargetOperations(): Promise<WikilinkRetargetPolicy & NotesRetargetGroup> {
  const scope = await policyGroups("scope");
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("preferencePages");
  const notes = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("retarget");
  return {
    basenameCollides: notes.basenameCollides,
    retargetWikilinks: notes.retargetWikilinks,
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

/** What a pass and a repair of the doctor read of the store migration. */
async function doctorMigrationReads(): Promise<DoctorMigrationPort> {
  const migration = await (
    await import("../../core/store-migration/index.ts")
  )
    .openStoreMigration()
    .groups("diagnostics", "report", "sizes");
  return migration;
}

/**
 * What the doctor pass reads from other modules: the diagnostic groups of
 * the settings, the rules, the claims and the search index, three groups of
 * upkeep, the reads of the store migration, the record views, the notes
 * operations and the link graph operations. The work of the queue is
 * registered, the topics before the board.
 */
export async function doctorReadOperations(): Promise<
  DoctorReadsPort &
    DoctorUpkeepPort &
    DoctorMigrationPort &
    BasenameReadPolicy &
    RetiredReadPolicy &
    NotesRecordReadsGroup &
    Pick<NotesPageIdsGroup, "pageIdToPath" | "reportMergeChain"> &
    MarkerGrammarPort &
    BacklinkIndexPort &
    OrphanSessionPort &
    StoreMemoryPort &
    PayloadReferencesPort &
    RulesDreamScanGroup &
    DoctorDreamPort &
    DoctorTopicsPort &
    DreamStatusOperations["decisions"] &
    DreamStatusOperations["settings"] &
    DoctorViewPort &
    DoctorBoardPort
> {
  const { openDream } = await import("../../core/dream/index.ts");
  const { openTopics } = await import("../../core/topics/index.ts");
  // The reads of the dream come first: their file of the rollups registers its
  // operation, which an executor is offered before those of the topics.
  const dreamReads = await openDream().diagnostics();
  const topics = openTopics();
  await (await topics.work()).registerTopicWork();
  const titles = await topics.titles();
  const role = await topics.viewWriter();
  const { openBoard } = await import("../../core/board/index.ts");
  const board = await openBoard().groups("names", "health");
  const view = await (await import("../../core/view/index.ts")).openView().writerFacts();
  await import("../../core/maintenance/board-dream-work.ts");
  const dream = await (await openDream().operations()).loadDreamStatusOperations();
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("diagnosticReads", "dreamScan", "pages", "pageRecords", "preferences", "signals");
  const links = await (
    await import("../../core/brain/link-graph/index.ts")
  )
    .openLinkGraph()
    .groups("backlinks", "sessionRefs");
  const notes = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("markers", "pageIds", "recordReads");
  const claims = await (await import("../../core/claims/index.ts")).openClaims().diagnosticReads();
  const search = await (await import("../../core/search/index.ts")).openSearch().diagnostics();
  const settings = await (
    await import("../../core/brain/policy/index.ts")
  )
    .openPolicy({ vault: null, configPath: "unused" })
    .diagnosticSettings();
  const upkeep = await (
    await import("../../core/upkeep/index.ts")
  )
    .openUpkeep()
    .groups("payloads", "staleDependencies", "storageSizes");
  const migration = await doctorMigrationReads();
  return {
    ...dreamReads,
    ...titles,
    ...migration,
    ...settings,
    ...rules,
    ...claims,
    ...search,
    ...upkeep,
    VIEW_WRITER_KINDS: role.VIEW_WRITER_KINDS,
    foldViewWriter: role.foldViewWriter,
    chooseBoardFamilyNames: board.chooseBoardFamilyNames,
    entryTaking: board.entryTaking,
    captureHealth: board.captureHealth,
    VIEW_PASS_KIND: view.VIEW_PASS_KIND,
    VIEW_RENDER_KIND: view.VIEW_RENDER_KIND,
    VIEW_WRITER_HERE_COMMAND: view.VIEW_WRITER_HERE_COMMAND,
    VIEW_WRITER_SILENCE_DAYS: view.VIEW_WRITER_SILENCE_DAYS,
    VIEW_WRITER_SILENCE_MS: view.VIEW_WRITER_SILENCE_MS,
    storeRecordPages: rules.storeRecordPages,
    UNSTAGED_STATES: rules.UNSTAGED_STATES,
    storeRetiredRecords: rules.storeRetiredRecords,
    parseRetired: rules.parseRetired,
    storePagesIn: rules.storePagesIn,
    memoryFromStore: rules.memoryFromStore,
    resolveVault,
    storeMemoryRead: rules.storeMemoryRead,
    parseSignal: rules.parseSignal,
    buildChainLookup: rules.buildChainLookup,
    legacyMemoryPage: rules.legacyMemoryPage,
    parsePreferenceMeta: rules.parsePreferenceMeta,
    parseSignalPage: rules.parseSignalPage,
    storeMemoryPages: rules.storeMemoryPages,
    buildBacklinkIndex: links.buildBacklinkIndex,
    ORPHAN_SESSION_SITE: links.ORPHAN_SESSION_SITE,
    collectKnownSessionIds: links.collectKnownSessionIds,
    scanOrphanedSessionRefs: links.scanOrphanedSessionRefs,
    collectAllBasenames: notes.collectAllBasenames,
    readAllRetiredRecords: notes.readAllRetiredRecords,
    readLogSnapshot: notes.readLogSnapshot,
    pageIdToPath: notes.pageIdToPath,
    reportMergeChain: notes.reportMergeChain,
    markerGrammar: notes.MARKDOWN_MARKER_GRAMMAR,
    decisionModelModeFor: dream.decisions.decisionModelModeFor,
    decisionThresholdsPathFor: dream.decisions.decisionThresholdsPathFor,
    mayShareRecord: dream.decisions.mayShareRecord,
    resolveDecisionModelConfig: dream.decisions.resolveDecisionModelConfig,
    loadBrainConfig: dream.settings.loadBrainConfig,
  };
}

/** What a repair and a remediation take beyond the pass: the rule writers and the repair codes. */
export async function doctorRepairOperations(): Promise<DoctorRepairPort> {
  const work = await (await import("../../core/rules/index.ts")).openRules().diagnosticWork();
  const signals = await (
    await import("../../core/brain/policy/index.ts")
  )
    .openPolicy({ vault: null, configPath: "unused" })
    .diagnosticSignals();
  return {
    storePreferenceRecords: work.storePreferenceRecords,
    memoryFromStore: work.memoryFromStore,
    storeMemoryPageAt: work.storeMemoryPageAt,
    routePreferencePage: work.routePreferencePage,
    preferenceLockTarget: work.preferenceLockTarget,
    preferencesStoreOnly: work.preferencesStoreOnly,
    loadPreference: work.loadPreference,
    parsePreference: work.parsePreference,
    preferencePrivacy: work.preferencePrivacy,
    preferenceStoreRecords: work.preferenceStoreRecords,
    storeFieldsOf: work.storeFieldsOf,
    REPAIR_CODE: signals.REPAIR_CODE,
    resolveSignal: signals.resolveSignal,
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

/** The notes operations the lint of written pages calls, and the page view its basename index reads. */
export async function pageLintOperations(): Promise<PageLintPolicy> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("pages");
  const notes = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("artifacts", "pageIds", "recordReads");
  const claims = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("schemaPack");
  return {
    loadSchemaPack: claims.loadSchemaPack,
    storeRecordPages: rules.storeRecordPages,
    UNSTAGED_STATES: rules.UNSTAGED_STATES,
    collectAllBasenames: notes.collectAllBasenames,
    MergeChainError: notes.MergeChainError,
    pageIdToPath: notes.pageIdToPath,
    reportMergeChain: notes.reportMergeChain,
    resolveCanonicalId: notes.resolveCanonicalId,
    validateArtifact: notes.validateArtifact,
  };
}

/** The review queue operations and the marker grammar an intake of extracted entities reads. */
export async function intakeReviewOperations(): Promise<IntakeReviewPort> {
  const notes = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("markers", "pending");
  return {
    assertStagedTargetsAtReach: notes.assertStagedTargetsAtReach,
    listPendingPages: notes.listPendingPages,
    stageForReview: notes.stageForReview,
    markerGrammar: notes.MARKDOWN_MARKER_GRAMMAR,
  };
}

/** The signal readers a listing of the staged signals reads. */
export async function pendingSignalReads(): Promise<PendingSignalReads> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("signals");
  return { parseSignal: rules.parseSignal, parseStoreSignal: rules.parseStoreSignal };
}

/** The listing of the staged signals and the signal readers it takes, for the dead letters. */
export async function stagedSignalOperations(): Promise<StagedSignalsPort & DeadLetterPort> {
  const rules = await (
    await import("../../core/rules/index.ts")
  )
    .openRules()
    .groups("upkeepRecovery");
  const { listPendingLane } = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .pending();
  return { ...rules, ...(await pendingSignalReads()), listPendingLane };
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
export async function markerScanOperations(): Promise<MarkerScanPolicy> {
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
    ...(await viewGuardOperations()),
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
    noForgottenReturn: rules.noForgottenReturn,
    noUntrustedReplace: rules.noUntrustedReplace,
    writePreferenceTxn: rules.writePreferenceTxn,
    ...(await viewGuardOperations()),
  };
}

/** The marker operations the capture of a session event reads. */
export async function captureMarkerOperations(): Promise<
  Pick<NotesMarkersGroup, "discoverMarkersDetailed" | "isFeedbackMarker">
> {
  const notes = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("markers");
  return {
    discoverMarkersDetailed: notes.discoverMarkersDetailed,
    isFeedbackMarker: notes.isFeedbackMarker,
  };
}

/** What a bank bundle import reads: the vault map and the restore of its preferences. */
export async function bankImportOperations(): Promise<BankImportPolicy> {
  return { ...(await packInstallOperations()), ...(await graphImportOperations()) };
}

/** The reads of memory records a query by preference or topic runs. */
export async function recordReadOperations(): Promise<RecordReads> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("recordReads");
  return {
    buildChainLookup: rules.buildChainLookup,
    filterExpired: rules.filterExpired,
    isExpired: rules.isExpired,
    memoryFolderPages: rules.memoryFolderPages,
    memoryPageNamed: rules.memoryPageNamed,
    parsePreferenceMeta: rules.parsePreferenceMeta,
    parseRetiredMeta: rules.parseRetiredMeta,
    parseSignalPage: rules.parseSignalPage,
  };
}

/** The setting and rule page reads the provenance stamp of a context pack runs. */
export async function packStampOperations(): Promise<PackStampReads> {
  const policy = await policyGroups("settingReads");
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("recordReads");
  return { ...policy, listPreferenceFiles: rules.listPreferenceFiles };
}

/** What a hygiene scan reads of the rules and the claims. */
export async function hygieneScanOperations(): Promise<HygieneScanPort> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("upkeepScan");
  const claims = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("upkeepScan");
  return { ...rules, ...claims };
}

/** The hygiene scan of an operator snapshot, bound to its operations. */
export async function snapshotHygieneScan(): Promise<SnapshotHygieneScan> {
  const operations = await hygieneScanOperations();
  const { runHygieneScan } = await (
    await import("../../core/upkeep/index.ts")
  )
    .openUpkeep()
    .hygieneScan();
  return (vault, options) => runHygieneScan(vault, { ...options, operations });
}

/** What the application of a hygiene plan calls beside the policy of its writes. */
export async function hygieneApplyOperations(): Promise<HygieneApplyPort> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("upkeepWork");
  const claims = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("ledger", "upkeepReads");
  return {
    ...rules,
    appendClaimEvent: claims.appendClaimEvent,
    buildEntityIndex: claims.buildEntityIndex,
    normalizeEntityName: claims.normalizeEntityName,
  };
}

/** What the semantic report reads when no pass runs. */
export async function semanticHealthOperations(): Promise<SemanticHealthPolicy> {
  const settings = await (
    await import("../../core/brain/policy/index.ts")
  )
    .openPolicy({ vault: null, configPath: "unused" })
    .diagnosticSettings();
  const rules = await (await import("../../core/rules/index.ts")).openRules().diagnosticReads();
  const search = await (await import("../../core/search/index.ts")).openSearch().diagnostics();
  return { ...settings, ...rules, extractEntities: search.extractEntities };
}

/** The operations of the decision model a verdict on duplicates calls. */
const decisionOperations: DedupVerdictPort["decisionOperations"] = async () => {
  const decisions = await import("../../core/decision-model/index.ts");
  return decisions.openDecisionModel().groups("advisory", "questions", "verdicts");
};

/** What the verdicts on duplicates read; the decision operations load only for a pair to judge. */
export function dedupVerdictOperations(scan: HygieneScanPort): DedupVerdictPort {
  return {
    memoryFromStore: scan.memoryFromStore,
    parsePreference: scan.parsePreference,
    parsePreferenceMeta: scan.parsePreferenceMeta,
    storePagesIn: scan.storePagesIn,
    decisionOperations,
  };
}

/** What the verdicts on alias candidates read; the decision operations load only for a candidate. */
export function entityAliasVerdictOperations(
  reads: Omit<EntityAliasVerdictPort, "decisionOperations">,
): EntityAliasVerdictPort {
  return {
    ENTITY_STATUS_SCOPE: reads.ENTITY_STATUS_SCOPE,
    buildEntityIndex: reads.buildEntityIndex,
    decisionOperations,
    entityLexicalAliasCandidates: reads.entityLexicalAliasCandidates,
    entityStatusInScope: reads.entityStatusInScope,
    resolveEntitySemanticDedupConfig: reads.resolveEntitySemanticDedupConfig,
  };
}

/** The switch of the custom maintenance tasks, read from the configuration. */
export const customTaskSettings: CustomTaskSettingsPort = {
  MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY,
  MAINTENANCE_CUSTOM_TASKS_ENV,
  resolveMaintenanceCustomTasksSwitch,
};

/** What the tasks of the maintenance lane take from their caller, bound to `configPath`. */
export async function laneTaskOperations(
  configPath: string,
): Promise<
  Pick<
    LaneTaskBuildOptions,
    | "agentHost"
    | "customTaskRunner"
    | "customTaskSettings"
    | "maintenanceEmbeddings"
    | "relinkOperations"
    | "newSnapshotGate"
    | "dreamProcess"
    | "place"
  >
> {
  const claims = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("upkeepReads", "extraction");
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("signals");
  const { AGENT_PROGRAMS } = await import("../../core/runtime/run-program.ts");
  const { RUNNING_PROCESS } = await import("../../core/runtime/process-alive.ts");
  const { createCustomTaskRunner } = await import("../../core/runtime/custom-task-host.ts");
  const { oneRecoveryPointGate } = await import("../../core/snapshots/snapshot-gate.ts");
  return {
    agentHost: AGENT_PROGRAMS,
    dreamProcess: RUNNING_PROCESS,
    place: machinePlace(configPath),
    customTaskRunner: createCustomTaskRunner,
    customTaskSettings,
    maintenanceEmbeddings: resolveMaintenanceEmbeddings,
    relinkOperations: {
      ...claims,
      parseSignal: rules.parseSignal,
    },
    newSnapshotGate: () => oneRecoveryPointGate(() => ({ configPath })),
  };
}
