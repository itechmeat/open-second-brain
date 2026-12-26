/**
 * `o2b search check` — pre-flight diagnostics over everything search needs
 * (vault, index directory, SQLite/FTS5, the vector extension, the
 * embedding key, the provider) plus the ABI stamp of the stored vectors.
 *
 * Exit codes ({@link SEARCH_CHECK_EXIT}):
 *   0  nothing this report can prove is wrong
 *   1  a fault in the machine facts, or a requested integrity scan that
 *      condemned the index or could not run
 *   5  the embedding provider is configured and was PROVED unreachable
 *   6  the provider probe did not complete, so nothing was proved
 *
 * Codes 5 and 6 exist because 0 was wrong. The live probe has always run,
 * always asked the provider for one vector, and always printed what it
 * learned - and then pushed the finding into `warnings`, which the exit
 * code does not read. A provider that was configured and proved
 * unreachable therefore exited 0, and every script gating on the exit
 * code read the installation as healthy. Code 5 is the same answer
 * `o2b install --check` gives for a runtime it proved unreachable, so the
 * two verbs agree on what that number means.
 *
 * 6 is separate from 5 on purpose, and separate from 0 for the same
 * reason: a probe that timed out has not found the provider broken and
 * has not found it working. "I could not find out" is a third answer, and
 * folding it into either of the other two is the defect this exit table
 * exists to end. A probe the operator declined with `--no-probe` is the
 * fourth state and exits 0 - nothing was claimed, and nothing was spent.
 *
 * `--integrity` adds the one probe the rest of this report cannot give:
 * a full `PRAGMA quick_check` over the index FILE, run on demand
 * (what-the-index-already-knew, unit K, reader-side half).
 *
 * The store's own integrity gate runs that scan at WRITE open, behind a
 * 24-hour interval. That closes the hole for anyone who indexes; it
 * closes nothing for a pure reader, who never opens the store for
 * writing, never triggers a scan, and therefore never gets the fault key
 * the read open refuses on. Since the index file lives inside the vault
 * and vaults are replicated between machines, that reader is the person
 * most likely to end up with a rotting index and no signal at all.
 *
 * Three properties are deliberate here:
 *
 *   - It is OPT-IN. The scan is linear in the size of the index (~22 ms
 *     per megabyte, so roughly half a minute on a 1.3 GB one) and
 *     `search check` is advertised as a cheap pre-flight by onboarding,
 *     by the semantic-search hint and by two registered diagnostic
 *     exits. Absent the flag this verb emits exactly the bytes it always
 *     did and touches no `index_state` cell.
 *   - It REPORTS; it does not repair. The verdict is recorded in the same
 *     two `index_state` cells the write-open gate writes - there is one
 *     notion of this store's health, not two - and the exit is named for
 *     the operator to run, never run for them.
 *   - It never reports the ABSENCE of a fault as a pass. "Never checked"
 *     and "checked and clean" are separate states of the world and stay
 *     separate in both report shapes.
 *
 * One boundary note, stated rather than left to be discovered. `store.ts`
 * is the single SQL boundary for `core/search`, and it re-exports the
 * `index_state` keys the rest of the system reads - but not the two
 * integrity keys, and not `runIntegrityCheck`. This module therefore
 * reaches `store/lifecycle.ts`, `store/state.ts` and `store/sql.ts`
 * directly. Those are the SAME symbols the write-open gate uses, so the
 * two paths cannot disagree about what was scanned or where the verdict
 * lives; what is missing is a `Store` method to reach them through. The
 * clean home for the block below is `store.ts`, as one exported
 * `scanStoreIntegrity(config)`, and moving it there is a pure lift.
 */

import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";

import {
  SEARCH_INDEX_CORRUPT_CODE,
  SEARCH_INDEX_SCAN_INCOMPLETE_CODE,
  SEARCH_INDEX_MISSING_CODE,
} from "../../../core/brain/policy/signals/codes.ts";
import { nextCommandField } from "../../../core/answers/next-step.ts";
import { formatStampMismatch } from "../../../core/integrity/index.ts";
import type {
  CredentialSourceReport,
  EmbedderRecordCensus,
  IndexCheckReport,
  PendingVectorCensus,
  ResolvedSearchConfig,
  SearchGroupsOf,
  VisibilityHonestyFinding,
} from "../../../core/search/index.ts";
import { emitNextStep } from "../../advisory-rail.ts";
import {
  flagBoolean,
  resolveConfig,
  resolveConfigPath,
  searchAdvisoryStream,
  VAULT_FLAGS,
} from "../helpers.ts";
import { parseFlags } from "../../argparse.ts";
import { closeDatabase } from "../../../core/sqlite-close.ts";

/**
 * Every code this verb can return, named once so the docblock above, the
 * return below and the tests all read the same table. `providerUnreachable`
 * deliberately carries the value `o2b install --check` uses for the same
 * finding (`INSTALL_EXIT.mcpUnreachable`), so one number means one
 * thing across the CLI; the assertion that they agree lives in the tests.
 */
export const SEARCH_CHECK_EXIT = Object.freeze({
  ok: 0,
  fatal: 1,
  providerUnreachable: 5,
  probeIncomplete: 6,
} as const);

export type SearchCheckExit = (typeof SEARCH_CHECK_EXIT)[keyof typeof SEARCH_CHECK_EXIT];

/**
 * The exit this run earned, from the report rather than from what was
 * printed.
 *
 * Precedence is by how basic the fault is, not by how specific the code
 * is: a machine that cannot read the vault or open SQLite has a fault the
 * operator must fix before an endpoint is worth investigating, so it keeps
 * the generic code even when the probe also failed. `fatal` carries the
 * provider's own line when the probe condemned it, which is why the count
 * is compared against the one entry that arm contributes rather than
 * against zero - the alternative is matching on message text, which is
 * how a reworded sentence silently becomes a wrong exit.
 */
export function exitCodeForCheck(
  report: IndexCheckReport,
  integrityExitCode: string | null,
  { PROVIDER_PROBE }: Pick<SearchGroupsOf<"providers">, "PROVIDER_PROBE">,
): SearchCheckExit {
  const probeFatal = report.providerProbe === PROVIDER_PROBE.unreachable ? 1 : 0;
  if (report.fatal.length > probeFatal || integrityExitCode !== null) {
    return SEARCH_CHECK_EXIT.fatal;
  }
  if (report.providerProbe === PROVIDER_PROBE.unreachable) {
    return SEARCH_CHECK_EXIT.providerUnreachable;
  }
  // Neither a pass nor a fault: the probe did not complete. A skipped
  // probe is NOT this state - nothing was attempted, so nothing failed.
  if (report.providerProbe === PROVIDER_PROBE.timedOut) return SEARCH_CHECK_EXIT.probeIncomplete;
  return SEARCH_CHECK_EXIT.ok;
}

// ─────────────────────────────────────────────────────────────────────────────
// The on-demand structural scan
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What a completed scan concluded, or that it did not run. `notRun` is a
 * first-class arm rather than a fault: a check that could not run has not
 * found the file healthy and must never be rendered as if it had.
 */
const INTEGRITY_VERDICT = Object.freeze({
  ok: "ok",
  faulty: "faulty",
  notRun: "not-run",
} as const);

type IntegrityVerdictLabel = (typeof INTEGRITY_VERDICT)[keyof typeof INTEGRITY_VERDICT];

/**
 * Scan cost as measured on this project's own indexes: about 22 ms per
 * megabyte of index file (0.85 s on 38 MB, 30 s on 1.3 GB). Used only to
 * tell the operator what the command is about to spend, before it spends
 * it - the estimate never gates anything.
 */
const SCAN_MS_PER_MEGABYTE = 22;

const BYTES_PER_MEGABYTE = 1024 * 1024;
const MS_PER_SECOND = 1000;
/** Decimal places for the sizes and durations this verb prints. */
const REPORT_PRECISION = 1;

/**
 * Where the value column of this report's aligned `label:` lines starts.
 * Used to indent the continuation lines of a multi-line value.
 */
const VALUE_COLUMN = " ".repeat("vault_readable:        ".length);

/**
 * The `integrity_checked_at` cell as found BEFORE this run. `at: null`
 * on the `read` arm is the load-bearing state - no full check has ever
 * completed against this file - and it is kept apart from `unreadable`
 * because a store nobody has verified and a store whose metadata is
 * itself damaged are different findings, and reporting the second as
 * "never" would be an invented fact.
 */
type PriorCheck =
  | { readonly kind: "read"; readonly at: string | null }
  | { readonly kind: "unreadable"; readonly detail: string };

/** The result of one on-demand integrity scan, in full. */
interface IntegrityReport {
  /** Whether a full `PRAGMA quick_check` actually completed this run. */
  readonly scanned: boolean;
  readonly verdict: IntegrityVerdictLabel;
  /** What this file said about its own last full check, or `null` when none ran. */
  readonly priorCheck: PriorCheck | null;
  /** The stamp this run recorded, or `null` when no scan ran. */
  readonly checkedAt: string | null;
  /** Wall time the scan itself took, or `null` when no scan ran. */
  readonly elapsedMs: number | null;
  /** Size of the file that was scanned, or `null` when there was none. */
  readonly indexBytes: number | null;
  /** The verdict text, only when the scan condemned the file. */
  readonly fault: string | null;
  /** Why the scan could not run, only on the `not-run` arm. */
  readonly reason: string | null;
  /** Whether the verdict reached `index_state`; false is reported, never hidden. */
  readonly recorded: boolean;
  /** Registered diagnostic code naming this state's exit, or `null` when clean. */
  readonly exitCode: string | null;
}

/** The `not-run` arm: a stated reason and the exit that ends it. */
function scanDidNotRun(reason: string, exitCode: string): IntegrityReport {
  return {
    scanned: false,
    verdict: INTEGRITY_VERDICT.notRun,
    priorCheck: null,
    checkedAt: null,
    elapsedMs: null,
    indexBytes: null,
    fault: null,
    reason,
    recorded: false,
    exitCode,
  };
}

/** `n` bytes as megabytes, for the size this verb quotes to the operator. */
function megabytes(bytes: number): string {
  return (bytes / BYTES_PER_MEGABYTE).toFixed(REPORT_PRECISION);
}

/**
 * `ms` in the unit that carries information at its magnitude. A small
 * vault's scan really does take a few milliseconds, and rounding that to
 * "0.0 s" would read as a scan that did not happen.
 */
function duration(ms: number): string {
  return ms < MS_PER_SECOND
    ? `${Math.round(ms)} ms`
    : `${(ms / MS_PER_SECOND).toFixed(REPORT_PRECISION)} s`;
}

/**
 * The line written BEFORE the scan starts. It goes to stderr in both
 * report shapes: an operator who typed the flag still cannot know that
 * their 1.3 GB index means a thirty-second wait, and stdout under
 * `--json` is a payload a caller parses.
 */
function announceScan(dbPath: string, bytes: number): void {
  const estimate = duration((bytes / BYTES_PER_MEGABYTE) * SCAN_MS_PER_MEGABYTE);
  process.stderr.write(
    `integrity scan: reading all ${megabytes(bytes)} MB of ${dbPath}; ` +
      `expect roughly ${estimate} (the scan is linear in the size of the index)\n`,
  );
}

/**
 * Record a completed scan's verdict in the SAME two cells the write-open
 * gate uses, so this verb adds no second notion of the store's health and
 * the read open starts refusing a condemned file immediately.
 *
 * Returns whether the record landed. A file damaged badly enough may
 * refuse the write; that is reported on stderr and carried in the report
 * rather than swallowed, because a fault nobody could record is a fault
 * the read path will not act on.
 */
function recordVerdict(
  db: Database,
  dbPath: string,
  stamp: string,
  fault: string | null,
  {
    setState,
    INTEGRITY_CHECKED_AT_STATE_KEY,
    deleteState,
    INTEGRITY_FAULT_STATE_KEY,
  }: Pick<
    SearchGroupsOf<"storeRecords">,
    "setState" | "INTEGRITY_CHECKED_AT_STATE_KEY" | "deleteState" | "INTEGRITY_FAULT_STATE_KEY"
  >,
): boolean {
  try {
    setState(db, INTEGRITY_CHECKED_AT_STATE_KEY, stamp);
    if (fault === null) deleteState(db, INTEGRITY_FAULT_STATE_KEY);
    else setState(db, INTEGRITY_FAULT_STATE_KEY, fault);
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    process.stderr.write(`warning: could not record the integrity verdict in ${dbPath}: ${msg}\n`);
    return false;
  }
}

/** What this file records about its own last completed full check. */
function readPriorCheck(
  db: Database,
  {
    getState,
    INTEGRITY_CHECKED_AT_STATE_KEY,
  }: Pick<SearchGroupsOf<"storeRecords">, "getState" | "INTEGRITY_CHECKED_AT_STATE_KEY">,
): PriorCheck {
  try {
    return { kind: "read", at: getState(db, INTEGRITY_CHECKED_AT_STATE_KEY) };
  } catch (e) {
    return { kind: "unreadable", detail: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Run the scan on demand, ignoring the interval gate the write path
 * honours: an operator who asked for a check has asked for THIS check,
 * and a gate that answered "one ran yesterday" would defeat the purpose
 * of the verb.
 *
 * The writer lock is held across the scan so no concurrent index run can
 * mutate the file underneath it, and so the verdict this run records
 * cannot race the one a write open records.
 */
async function scanIntegrity(config: ResolvedSearchConfig): Promise<IntegrityReport> {
  const dbPath = config.dbPath;
  if (!existsSync(dbPath)) {
    return scanDidNotRun(`no search index at ${dbPath}`, SEARCH_INDEX_MISSING_CODE);
  }
  const indexBytes = statSync(dbPath).size;
  announceScan(dbPath, indexBytes);

  const { acquireWriterLock, keepWriterLeasesFresh, WRITER_LEASE_BLOCKING_BUDGET_MS } = await (
    await import("../../../core/search/index.ts")
  )
    .openSearch()
    .maintenance();
  const {
    setState,
    INTEGRITY_CHECKED_AT_STATE_KEY,
    deleteState,
    INTEGRITY_FAULT_STATE_KEY,
    getState,
    runIntegrityCheck,
    nowIso,
  } = await (
    await import("../../../core/search/index.ts")
  )
    .openSearch()
    .groups("storeRecords", "storeFiles");
  const release = await acquireWriterLock(dbPath);
  try {
    let db: Database;
    try {
      db = new Database(dbPath);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return scanDidNotRun(`cannot open ${dbPath}: ${msg}`, SEARCH_INDEX_CORRUPT_CODE);
    }
    try {
      // Read the previous stamp through the SAME key the write-open gate
      // writes, so this verb consults the store's own record of its
      // health rather than a second one.
      const priorCheck = readPriorCheck(db, { getState, INTEGRITY_CHECKED_AT_STATE_KEY });

      const startedAt = performance.now();
      // Held under the writer lock, which is kept fresh off this blocked
      // thread while the scan reads a large index.
      const verdict = keepWriterLeasesFresh(WRITER_LEASE_BLOCKING_BUDGET_MS, () =>
        runIntegrityCheck(db),
      );
      const elapsedMs = Math.round(performance.now() - startedAt);
      // A scan that could not complete (an I/O error, a busy file) is not
      // a verdict: nothing is recorded, and the file is not called faulty.
      if (!verdict.ok && verdict.inconclusive === true) {
        return scanDidNotRun(
          `the scan of ${dbPath} could not complete: ${verdict.fault}`,
          SEARCH_INDEX_SCAN_INCOMPLETE_CODE,
        );
      }

      // `quick_check` passes any well-formed sqlite file, including one
      // that is not a search index at all. A PASS therefore needs the
      // metadata read above as its proof, or it would report a foreign
      // database as a healthy index - exactly the misleading pass this
      // unit exists to prevent. A FAILURE needs no such proof: a
      // malformed database at the index path is a fault either way, and
      // is reported as the fault it is.
      if (verdict.ok && priorCheck.kind === "unreadable") {
        return scanDidNotRun(
          `${dbPath} does not read as a search index: ${priorCheck.detail}`,
          SEARCH_INDEX_CORRUPT_CODE,
        );
      }

      const stamp = nowIso();
      const fault = verdict.ok ? null : verdict.fault;
      const recorded = recordVerdict(db, dbPath, stamp, fault, {
        setState,
        INTEGRITY_CHECKED_AT_STATE_KEY,
        deleteState,
        INTEGRITY_FAULT_STATE_KEY,
      });

      return {
        scanned: true,
        verdict: verdict.ok ? INTEGRITY_VERDICT.ok : INTEGRITY_VERDICT.faulty,
        priorCheck,
        checkedAt: stamp,
        elapsedMs,
        indexBytes,
        fault,
        reason: null,
        recorded,
        exitCode: verdict.ok ? null : SEARCH_INDEX_CORRUPT_CODE,
      };
    } finally {
      closeDatabase(db);
    }
  } finally {
    await release();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Rendering
// ─────────────────────────────────────────────────────────────────────────────

/** Render one pre-flight probe's verdict, in the wording the check has always used. */
function ok(passed: boolean): string {
  return passed ? "OK" : "MISSING";
}

function serializeCredentialSources(report: CredentialSourceReport): Record<string, unknown> {
  return { consulted: report.consulted, present_elsewhere: report.presentElsewhere };
}

function jsonForCheck(
  r: IndexCheckReport,
  {
    serializePendingVectorCensus,
    serializeEmbedderRecordCensus,
    serializeVisibilityHonestyFinding,
    serializeStampMismatches,
  }: Pick<
    SearchGroupsOf<"render">,
    | "serializePendingVectorCensus"
    | "serializeEmbedderRecordCensus"
    | "serializeVisibilityHonestyFinding"
    | "serializeStampMismatches"
  >,
): Record<string, unknown> {
  return {
    vault_readable: r.vaultReadable,
    index_dir_writable: r.indexDirWritable,
    sqlite_ok: r.sqliteOk,
    fts5_ok: r.fts5Ok,
    vec_extension: r.vecExtension,
    embedding_key_resolved: r.embeddingKeyResolved,
    // Replaces `provider_reachable`, whose two truth values could not
    // hold the four answers this probe has (E1). A caller that gated on
    // the old key gets a missing key rather than a wrong one, which is
    // the failure mode worth having.
    provider_probe: r.providerProbe,
    provider_reason: r.providerReason,
    // Emitted in every state, unlike the drift block below: an index
    // whose pending-vector count could not be taken is the one state
    // this key exists to report, and an absent key would be read as a
    // count of zero (nothing-writes-silently, unit A).
    pending_vectors: serializePendingVectorCensus(r.pendingVectors),
    // Same terms again: the audit says what it compared, or that it
    // compared nothing (nothing-writes-silently, unit G).
    embedder_record: serializeEmbedderRecordCensus(r.embedderRecord),
    // Present only when the vault/index carries at least one
    // visibility:-tagged page, so a vault that never uses the field
    // stays byte-identical (nothing-writes-silently, unit H, form B).
    ...(r.visibilityHonesty !== undefined
      ? { visibility_honesty: serializeVisibilityHonestyFinding(r.visibilityHonesty) }
      : {}),
    // Emitted only on drift, so a matching store's JSON is byte-identical
    // to the pre-gate output (context-integrity-gates, Unit E).
    ...(r.embeddingAbi.length > 0
      ? { embedding_abi: serializeStampMismatches(r.embeddingAbi) }
      : {}),
    // Only on a credential-missing tier, so a configured setup's JSON is
    // byte-identical. Names only: no env value is ever part of it.
    ...(r.credentialSources !== undefined
      ? { credential_sources: serializeCredentialSources(r.credentialSources) }
      : {}),
    warnings: r.warnings,
    fatal: r.fatal,
    recommendations: r.recommendations,
  };
}

/** The `integrity` sub-object, present only when the flag asked for one. */
function jsonForIntegrity(r: IntegrityReport): Record<string, unknown> {
  return {
    scanned: r.scanned,
    verdict: r.verdict,
    ...(r.scanned
      ? {
          // The key is present exactly when the cell was READ, so an
          // absent key is never mistaken for a store nobody checked.
          ...(r.priorCheck?.kind === "read"
            ? { previously_checked_at: r.priorCheck.at }
            : { previous_check_unreadable: r.priorCheck?.detail ?? null }),
          checked_at: r.checkedAt,
          elapsed_ms: r.elapsedMs,
          index_bytes: r.indexBytes,
          recorded: r.recorded,
        }
      : {}),
    ...(r.fault !== null ? { fault: r.fault } : {}),
    ...(r.reason !== null ? { reason: r.reason } : {}),
    ...(r.exitCode !== null ? nextCommandField(r.exitCode) : {}),
  };
}

/** The record-vs-data audit as one operator-facing value. */
function describeEmbedderRecord(census: EmbedderRecordCensus): string {
  if (census.verdict === "unrecorded") return `${census.verdict} (${census.reason})`;
  const stored = census.storedDimensions.join(", ");
  return (
    `${census.outcome} (records ${census.recordedDimension}; ` +
    `stored ${stored === "" ? "none" : stored}; ` +
    `chunk_vec declares ${census.vecDeclaredWidth ?? "nothing"})`
  );
}

/** The pending-vector census as one operator-facing value. */
function describePendingVectors(census: PendingVectorCensus): string {
  if (census.verdict === "unrecorded") return `${census.verdict} (${census.reason})`;
  const pending = `${census.pending} of ${census.chunks} chunk(s) have no vector`;
  return census.withheld === undefined ? pending : `${pending}; ${census.withheld.detail}`;
}

/**
 * The visibility honesty finding as one operator-facing line. Every
 * number in it is a measurement read at render time - the surface counts
 * off the registry, the document counts off the index's own column -
 * never hand-written here.
 *
 * The sentence changed shape when the boundary did. It used to say the
 * field was a caller-supplied view filter and not a privacy boundary,
 * which was true and is no longer: the reserved token is enforced at
 * three read roots and cannot be lifted by a caller argument. What stays
 * is the honesty the finding was built for - the population that is still
 * outside the boundary, and the population the index cannot measure.
 *
 * The line names the ENUMERATED population rather than implying it is
 * the product's whole surface area. It is not: the MCP half is swept
 * mechanically and its rule has stated blind spots, and the CLI half is
 * hand-enumerated one row per MCP mirror. A reader who took the
 * denominator for "every note-returning surface there is" would size the
 * remaining work against a number that is a floor.
 */
function describeVisibilityHonesty(finding: VisibilityHonestyFinding): string {
  return (
    `${finding.reservedDocumentCount} indexed document(s) reserve themselves against remote ` +
    `reads; ${finding.excludedSurfaceCount} of the ${finding.totalSurfaceCount} note-returning ` +
    "surfaces the visibility census enumerates still do not consult the field, and the census " +
    "does not claim to enumerate them all " +
    "(see tests/core/architecture/visibility-surface-census.test.ts); " +
    `${finding.unmeasuredDocumentCount} indexed document(s) hold no frontmatter the index can ` +
    "measure, and are reported rather than counted as declaring nothing"
  );
}

function renderCheckHuman(r: IndexCheckReport): string {
  const lines: string[] = [];
  lines.push(`vault_readable:        ${ok(r.vaultReadable)}`);
  lines.push(`index_dir_writable:    ${ok(r.indexDirWritable)}`);
  lines.push(`sqlite_ok:             ${ok(r.sqliteOk)}`);
  lines.push(`fts5_ok:               ${ok(r.fts5Ok)}`);
  lines.push(`vec_extension:         ${r.vecExtension}`);
  lines.push(`embedding_key:         ${ok(r.embeddingKeyResolved)}`);
  // Only on drift: a matching store renders exactly as before.
  for (const m of r.embeddingAbi) {
    lines.push(`embedding_abi:         ${formatStampMismatch(m)}`);
  }
  // Always emitted, in every state. The line used to appear only when a
  // probe had run, so a skipped one and an unconfigured one were both
  // rendered as nothing at all - and silence is the one thing a report
  // about what could not be checked must not say.
  lines.push(`provider_probe:        ${r.providerProbe}`);
  if (r.providerReason) lines.push(`provider_reason:       ${r.providerReason}`);
  // Always emitted, on the same terms and for the same reason: a count
  // nobody could take is reported as unrecorded, never as zero.
  lines.push(`pending_vectors:       ${describePendingVectors(r.pendingVectors)}`);
  lines.push(`embedder_record:       ${describeEmbedderRecord(r.embedderRecord)}`);
  // Present only when the vault/index carries at least one
  // visibility:-tagged page - a vault that never uses the field gets no
  // line at all, never a zero-count one.
  if (r.visibilityHonesty !== undefined) {
    lines.push(`visibility_honesty:    ${describeVisibilityHonesty(r.visibilityHonesty)}`);
  }
  for (const w of r.warnings) lines.push(`warning: ${w}`);
  // Under the keyless warning, and only on a credential-missing tier.
  if (r.credentialSources !== undefined) {
    const { consulted, presentElsewhere } = r.credentialSources;
    lines.push(`key_sources_checked:   ${consulted.join(", ")}`);
    const holders = presentElsewhere.length > 0 ? presentElsewhere.join(", ") : "none";
    lines.push(`key_present_under:     ${holders}`);
  }
  for (const f of r.fatal) lines.push(`fatal:   ${f}`);
  if (r.recommendations.length > 0) {
    lines.push("");
    lines.push("recommendations:");
    for (const rec of r.recommendations) lines.push(`  - ${rec}`);
  }
  return lines.join("\n") + "\n";
}

/** The three things this file can say about its own last full check. */
function describePriorCheck(prior: PriorCheck | null): string {
  if (prior === null || prior.kind === "unreadable") {
    return `unreadable (${prior?.detail ?? "no scan ran"})`;
  }
  return prior.at ?? "never";
}

/** The human integrity block, appended only when the flag asked for one. */
function renderIntegrityHuman(r: IntegrityReport): string {
  const lines: string[] = [];
  if (!r.scanned) {
    lines.push(`integrity:             ${r.verdict} (${r.reason})`);
    return lines.join("\n") + "\n";
  }
  const cost =
    r.elapsedMs !== null && r.indexBytes !== null
      ? ` (scanned ${megabytes(r.indexBytes)} MB in ${duration(r.elapsedMs)})`
      : "";
  lines.push(`integrity:             ${r.verdict}${cost}`);
  // "Never" is a state, not a blank: it is what makes a store nobody has
  // verified readable as such instead of as a healthy one. "Unreadable"
  // is a third state and is never folded into it.
  lines.push(`previous_full_check:   ${describePriorCheck(r.priorCheck)}`);
  // `quick_check` reports one line per damaged tree, so the verdict is
  // routinely multi-line. Every line is kept - the trees it names are the
  // cause an operator reports - and the continuations are indented to the
  // value column so the block stays readable beside the aligned labels.
  if (r.fault !== null) {
    lines.push(`integrity_fault:       ${r.fault.split("\n").join(`\n${VALUE_COLUMN}`)}`);
  }
  if (!r.recorded) {
    lines.push("integrity_recorded:    NO (the verdict could not be written to the index)");
  }
  return lines.join("\n") + "\n";
}

// ─────────────────────────────────────────────────────────────────────────────
// Verb
// ─────────────────────────────────────────────────────────────────────────────

export async function cmdSearchCheck(argv: ReadonlyArray<string>): Promise<number> {
  const { flags } = parseFlags(argv, {
    ...VAULT_FLAGS,
    integrity: { type: "boolean" },
    "no-probe": { type: "boolean" },
    json: { type: "boolean" },
  });
  const cfg = await resolveConfig(flags);
  const jsonRequested = flagBoolean(flags, "json");
  const {
    indexCheck,
    resolveCredentialContext,
    PROVIDER_PROBE,
    serializePendingVectorCensus,
    serializeEmbedderRecordCensus,
    serializeVisibilityHonestyFinding,
    serializeStampMismatches,
  } = await (
    await import("../../../core/search/index.ts")
  )
    .openSearch()
    .groups("config", "render", "index", "providers");
  // The one outbound call this verb makes. It is opt-OUT rather than
  // opt-in: every release so far has made it whenever a key resolved, and
  // a pre-flight that silently stopped testing the provider would be a
  // worse surprise than one that still does. `--no-probe` is for the
  // caller who cannot spend a network round-trip - an air-gapped machine,
  // a tight CI loop - and it reports `skipped` rather than a verdict.
  // The credential-source report reads names from this env and the
  // vault's registry, handed over explicitly; it never reads a value out.
  const report = await indexCheck(cfg, {
    probeProvider: !flagBoolean(flags, "no-probe"),
    credentialContext: resolveCredentialContext({
      vault: cfg.vault,
      configPath: resolveConfigPath(flags),
    }),
  });
  // Absent the flag nothing below runs, nothing is written, and the two
  // report shapes are byte-identical to what they were before it existed.
  const integrity = flagBoolean(flags, "integrity") ? await scanIntegrity(cfg) : null;

  if (jsonRequested) {
    process.stdout.write(
      JSON.stringify({
        ...jsonForCheck(report, {
          serializePendingVectorCensus,
          serializeEmbedderRecordCensus,
          serializeVisibilityHonestyFinding,
          serializeStampMismatches,
        }),
        ...(integrity === null ? {} : { integrity: jsonForIntegrity(integrity) }),
      }) + "\n",
    );
  } else {
    process.stdout.write(renderCheckHuman(report));
    if (integrity !== null) process.stdout.write(renderIntegrityHuman(integrity));
  }
  if (integrity?.exitCode != null) {
    emitNextStep(integrity.exitCode, searchAdvisoryStream(argv, jsonRequested));
  }
  // A requested check that found a fault, could not run at all, or proved
  // the configured provider unreachable is not a clean pre-flight - none
  // of them may exit 0.
  return exitCodeForCheck(report, integrity?.exitCode ?? null, { PROVIDER_PROBE });
}
