/**
 * In-process SDK (Brain Portability & Interop suite, Unit C).
 *
 * `createBrain(vault)` returns a thin facade over the existing core
 * functions, so other tools, scripts, and agents can manage brain
 * content programmatically without the CLI or MCP layer. Every method is
 * a one-line delegation; the SDK adds no behaviour of its own and forks
 * no logic. It is the in-process analogue of the CLI/MCP surfaces, not a
 * new subsystem.
 *
 * Source-backed writes map to O2B's actual model: `ingestSource` is the
 * write (the upstream `writeStatus` analogue - O2B stamps `updated_at`
 * and rewrites idempotently rather than tracking a separate status
 * lifecycle), and `listSources`/`getSource`/`deleteSource` operate on the
 * `kind: brain-source` summary pages.
 *
 * The published call is `createBrain(vault)`. The facade is a composition
 * point: it takes the operations the core functions read from their caller
 * through the light doors of policy, claims, rules and notes when this file
 * is loaded, so every method stays synchronous. Host code that has its own
 * configuration, snapshot gate or operations passes them.
 */

import { openClaims } from "../claims/index.ts";
import { defaultConfigPath } from "../config.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../runtime/markdown-neutralize-mode.ts";
import { permissionWarningSinkFor } from "../runtime/permission-warnings.ts";
import { processDirsEnv } from "../runtime/platform-dirs.ts";
import { openRules } from "../rules/index.ts";
import { oneRecoveryPointGate } from "../snapshots/snapshot-gate.ts";
import { openPolicy } from "./policy/index.ts";
import type { PlatformDirsEnv } from "../paths/index.ts";
import type { DestructiveSnapshotGate } from "./types.ts";
import { openNotes, type CreateNoteInput, type CreateNoteResult } from "./notes/index.ts";
import type { ExportedPreferencesJson, LlmsTxtExport } from "./portability/index.ts";
import {
  exportPreferencesJson,
  exportPreferencesLlmsTxt,
  exportPreferencesLlmsTxtDetailed,
} from "./portability/export.ts";
import { type BankBundle, exportBankBundle } from "./portability/bundle.ts";
import type { BankExportPolicy } from "./portability/index.ts";
import {
  openPortability,
  type BankImportPolicy,
  type BankImportResult,
} from "./portability/index.ts";
import type { GraphImportMode } from "./portability/index.ts";
import {
  type GraphImportResult,
  type VaultGraph,
  exportVaultGraph,
  importVaultGraph,
} from "./portability/graph.ts";
import type { OkfBundle } from "./portability/index.ts";
import {
  type OkfImportOptions,
  type OkfImportResult,
  type ParsedOkfBundle,
  buildOkfBundle,
  importOkfBundle,
  readOkfBundle,
  writeOkfBundle,
} from "./portability/okf.ts";
import type {
  IngestSourceInput,
  IngestSourceOptions,
  IngestSourceResult,
} from "../sources/ingest/ingest.ts";
import { ingestSource } from "../sources/ingest/ingest.ts";
import type { IngestedSource, IngestedSourceDetail } from "../sources/ingest/sources-registry.ts";
import {
  deleteIngestedSource,
  getIngestedSource,
  listIngestedSources,
} from "../sources/ingest/sources-registry.ts";

/** The operations the methods of the facade pass to the core functions. */
export type BrainSdkOperations = BankExportPolicy &
  BankImportPolicy &
  IngestSourceOptions["policy"] &
  CreateNoteInput["policy"];

/** The host values a method fills in when its caller leaves them out. */
type HostValues = "policy" | "platformDirsEnv" | "configPath" | "readMarkdownNeutralizeMode";
type HostOptional<T> = Omit<T, HostValues> & Partial<Pick<T, HostValues & keyof T>>;

export interface BrainSdk {
  /** The vault every method is bound to. */
  readonly vault: string;

  // Whole-vault bank export/import (Unit A).
  exportBank(): BankBundle;
  importBank(
    bundle: Parameters<typeof importBankBundle>[1],
    opts?: { platformDirsEnv?: PlatformDirsEnv; mode?: GraphImportMode; agent?: string },
  ): BankImportResult;

  // Page link-graph export/import.
  exportGraph(): VaultGraph;
  importGraph(
    graph: { nodes?: ReadonlyArray<unknown> },
    opts?: { platformDirsEnv?: PlatformDirsEnv; mode?: GraphImportMode },
  ): GraphImportResult;

  // Preference export.
  exportPreferencesJson(): ExportedPreferencesJson;
  /**
   * The stable string signature, kept for every existing caller.
   *
   * @deprecated the string carries no denial report - a preference the
   * privacy deny markers reserve leaves the text silently, so a caller
   * cannot name what stayed out. Use
   * {@link BrainSdk.exportPreferencesLlmsTxtDetailed}, which returns the
   * same text beside the omission report; the CLI surface (which names
   * every omission on stderr) is the model.
   */
  exportPreferencesLlmsTxt(): string;
  /** The llms-txt document beside the omissions its privacy policy made. */
  exportPreferencesLlmsTxtDetailed(): LlmsTxtExport;

  // Open Knowledge Format bundle export/import (Unit C).
  buildOkfBundle(): OkfBundle;
  writeOkfBundle(dir: string, bundle: OkfBundle, opts?: { force?: boolean }): ReadonlyArray<string>;
  readOkfBundle(dir: string): ParsedOkfBundle;
  importOkf(
    bundle: ParsedOkfBundle,
    opts?: Omit<HostOptional<OkfImportOptions>, "policy" | "configPath">,
  ): OkfImportResult;

  // Source-backed writes + reads.
  ingestSource(
    input: IngestSourceInput,
    opts: HostOptional<IngestSourceOptions>,
  ): IngestSourceResult;
  listSources(): ReadonlyArray<IngestedSource>;
  getSource(id: string): IngestedSourceDetail | null;
  deleteSource(id: string): boolean;

  // Note authoring.
  createNote(input: HostOptional<CreateNoteInput>): CreateNoteResult;
}

/**
 * The product's own operations, taken through the doors. The policy handle
 * stays open: its members refuse a call after a close, and take their
 * vault and configuration path as arguments.
 */
async function productOperations(): Promise<BrainSdkOperations> {
  const policy = openPolicy({ vault: null, configPath: "unused" });
  const claims = await openClaims().groups("guards", "schemaPack");
  const rules = await openRules().groups("gates", "pages", "preferences", "signals", "vaultMap");
  const notes = await openNotes().groups("markers", "pending");
  return {
    ...(await policy.rulePolicy()),
    ...(await policy.groups("scope", "binding", "settings")),
    loadSchemaPack: claims.loadSchemaPack,
    mergeFrontmatterTiered: claims.mergeFrontmatterTiered,
    FrontmatterTierConflictError: claims.FrontmatterTierConflictError,
    viewFolderRefusalWith: rules.viewFolderRefusalWith,
    refuseCrossOwnerWrite: rules.refuseCrossOwnerWrite,
    decideWriteDisposition: rules.decideWriteDisposition,
    legacyMemoryPage: rules.legacyMemoryPage,
    storeMemoryPages: rules.storeMemoryPages,
    memoryFolderPages: rules.memoryFolderPages,
    parsePreferenceMeta: rules.parsePreferenceMeta,
    BrainCollisionError: rules.BrainCollisionError,
    noRevisionRewind: rules.noRevisionRewind,
    noForgottenReturn: rules.noForgottenReturn,
    noUntrustedReplace: rules.noUntrustedReplace,
    writePreferenceTxn: rules.writePreferenceTxn,
    parseSignalPage: rules.parseSignalPage,
    loadVaultMap: rules.loadVaultMap,
    resolveTokens: rules.resolveTokens,
    assertStagedTargetsAtReach: notes.assertStagedTargetsAtReach,
    listPendingPages: notes.listPendingPages,
    stageForReview: notes.stageForReview,
    markerGrammar: notes.MARKDOWN_MARKER_GRAMMAR,
  };
}

const PRODUCT_OPERATIONS: BrainSdkOperations = Object.freeze(await productOperations());

/** The note writer, loaded with this file so that the method stays synchronous. */
const { createNote } = await openNotes().create();

/** The bank import, loaded with this file for the same reason. */
const { importBankBundle } = await openPortability().bankImport();

/**
 * Build an in-process Brain facade bound to one vault. Each method
 * delegates to the corresponding core function.
 *
 * The facade outlives any one call, so it takes a factory of snapshot
 * gates, not a gate: each gated method builds its own, so one decision
 * never runs behind the recovery point an earlier call took.
 *
 * Only the vault is required. The configuration defaults to the one the
 * process discovers. The default gate and the default neutralization mode
 * follow the configuration of the facade, the caller's when it names one.
 * An operation `policy` does not name is the product's own; one it names
 * with no value is refused by the core function, by name.
 */
export function createBrain(
  vault: string,
  configPath: string = defaultConfigPath(),
  snapshotGateForCall: () => DestructiveSnapshotGate = () =>
    oneRecoveryPointGate(() => ({ configPath })),
  policy: Partial<BrainSdkOperations> = {},
): BrainSdk {
  const operations = { ...PRODUCT_OPERATIONS, ...policy } as BrainSdkOperations;
  return {
    vault,

    exportBank: () => exportBankBundle(vault, { policy: operations }),
    importBank: (bundle, opts) =>
      importBankBundle(
        vault,
        bundle,
        {
          platformDirsEnv: processDirsEnv(),
          ...opts,
          policy: operations,
          warn: permissionWarningSinkFor(vault, configPath),
        },
        configPath,
      ),

    exportGraph: () => exportVaultGraph(vault),
    importGraph: (graph, opts) =>
      importVaultGraph(vault, graph, {
        platformDirsEnv: processDirsEnv(),
        ...opts,
        policy: operations,
        configPath,
      }),

    exportPreferencesJson: () => exportPreferencesJson(vault, operations),
    exportPreferencesLlmsTxt: () => exportPreferencesLlmsTxt(vault, operations),
    exportPreferencesLlmsTxtDetailed: () => exportPreferencesLlmsTxtDetailed(vault, operations),

    buildOkfBundle: () => buildOkfBundle(vault),
    writeOkfBundle: (dir, bundle, opts) => writeOkfBundle(dir, bundle, opts ?? {}),
    readOkfBundle: (dir) => readOkfBundle(dir),
    importOkf: (bundle, opts) =>
      importOkfBundle(vault, bundle, {
        platformDirsEnv: processDirsEnv(),
        ...opts,
        policy: operations,
        configPath,
      }),

    // Options left out altogether stay left out: the core function refuses them by name.
    ingestSource: (input, opts) =>
      ingestSource(
        vault,
        input,
        snapshotGateForCall(),
        opts && {
          policy: operations,
          platformDirsEnv: processDirsEnv(),
          readMarkdownNeutralizeMode: () => resolveMarkdownNeutralizeModeForProcess(configPath),
          ...opts,
          warn: opts.warn ?? permissionWarningSinkFor(vault, configPath),
        },
      ),
    listSources: () => listIngestedSources(vault),
    getSource: (id) => getIngestedSource(vault, id),
    deleteSource: (id) => deleteIngestedSource(vault, id, snapshotGateForCall()),

    createNote: (input) =>
      createNote(vault, {
        policy: operations,
        platformDirsEnv: processDirsEnv(),
        configPath,
        ...input,
        warn: input.warn ?? permissionWarningSinkFor(vault, configPath),
      }),
  };
}
