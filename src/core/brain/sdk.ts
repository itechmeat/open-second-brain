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
 */

import { permissionWarningSinkFor } from "../runtime/permission-warnings.ts";
import type { PlatformDirsEnv } from "../paths/index.ts";
import type { DestructiveSnapshotGate } from "./types.ts";
import type { NoteViewGuardPolicy } from "./notes/note-walk.ts";
import type { CreateNoteInput, CreateNoteResult } from "./notes/create-note.ts";
import { createNote } from "./notes/create-note.ts";
import type { ExportedPreferencesJson, LlmsTxtExport } from "./portability/export.ts";
import {
  exportPreferencesJson,
  exportPreferencesLlmsTxt,
  exportPreferencesLlmsTxtDetailed,
} from "./portability/export.ts";
import { type BankBundle, exportBankBundle } from "./portability/bundle.ts";
import { type BankImportResult, importBankBundle } from "./portability/bundle-import.ts";
import {
  type GraphImportMode,
  type GraphImportResult,
  type VaultGraph,
  exportVaultGraph,
  importVaultGraph,
} from "./portability/graph.ts";
import {
  type OkfBundle,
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

export interface BrainSdk {
  /** The vault every method is bound to. */
  readonly vault: string;

  // Whole-vault bank export/import (Unit A).
  exportBank(): BankBundle;
  importBank(
    bundle: Parameters<typeof importBankBundle>[1],
    opts: { platformDirsEnv: PlatformDirsEnv; mode?: GraphImportMode; agent?: string },
  ): BankImportResult;

  // Page link-graph export/import.
  exportGraph(): VaultGraph;
  importGraph(
    graph: { nodes?: ReadonlyArray<unknown> },
    opts: { platformDirsEnv: PlatformDirsEnv; mode?: GraphImportMode },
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
  writeOkfBundle(dir: string, bundle: OkfBundle, opts?: { force?: boolean }): void;
  readOkfBundle(dir: string): ParsedOkfBundle;
  importOkf(
    bundle: ParsedOkfBundle,
    opts: Omit<OkfImportOptions, "policy" | "configPath">,
  ): OkfImportResult;

  // Source-backed writes + reads.
  ingestSource(input: IngestSourceInput, opts: IngestSourceOptions): IngestSourceResult;
  listSources(): ReadonlyArray<IngestedSource>;
  getSource(id: string): IngestedSourceDetail | null;
  deleteSource(id: string): boolean;

  // Note authoring.
  createNote(input: CreateNoteInput): CreateNoteResult;
}

/**
 * Build an in-process Brain facade bound to one vault. Each method
 * delegates to the corresponding core function.
 *
 * The facade outlives any one call, so it takes a factory of snapshot
 * gates, not a gate: each gated method builds its own, so one decision
 * never runs behind the recovery point an earlier call took.
 */
export function createBrain(
  vault: string,
  configPath: string,
  snapshotGateForCall: () => DestructiveSnapshotGate,
  policy: import("../rules/index.ts").RuleCallerPort & NoteViewGuardPolicy,
): BrainSdk {
  return {
    vault,

    exportBank: () => exportBankBundle(vault),
    importBank: (bundle, opts) =>
      importBankBundle(
        vault,
        bundle,
        { ...opts, policy, warn: permissionWarningSinkFor(vault, configPath) },
        configPath,
      ),

    exportGraph: () => exportVaultGraph(vault),
    importGraph: (graph, opts) => importVaultGraph(vault, graph, { ...opts, policy, configPath }),

    exportPreferencesJson: () => exportPreferencesJson(vault),
    exportPreferencesLlmsTxt: () => exportPreferencesLlmsTxt(vault),
    exportPreferencesLlmsTxtDetailed: () => exportPreferencesLlmsTxtDetailed(vault),

    buildOkfBundle: () => buildOkfBundle(vault),
    writeOkfBundle: (dir, bundle, opts) => writeOkfBundle(dir, bundle, opts ?? {}),
    readOkfBundle: (dir) => readOkfBundle(dir),
    importOkf: (bundle, opts) => importOkfBundle(vault, bundle, { ...opts, policy, configPath }),

    ingestSource: (input, opts) =>
      ingestSource(vault, input, snapshotGateForCall(), {
        ...opts,
        warn: opts?.warn ?? permissionWarningSinkFor(vault, configPath),
      }),
    listSources: () => listIngestedSources(vault),
    getSource: (id) => getIngestedSource(vault, id),
    deleteSource: (id) => deleteIngestedSource(vault, id, snapshotGateForCall()),

    createNote: (input) =>
      createNote(vault, {
        ...input,
        warn: input.warn ?? permissionWarningSinkFor(vault, configPath),
      }),
  };
}
