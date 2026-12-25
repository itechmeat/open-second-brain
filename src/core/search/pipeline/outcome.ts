/**
 * Outcome assembly: the evidence pack and its terminal-state downrank,
 * the opt-in access recording, the opt-in trust metadata, the retrieval
 * trail, and the two surfaced shapes (full rows or
 * progressive-disclosure cards).
 *
 * The only place a `SearchOutcome` is constructed, so the optional fields
 * are omitted from exactly one set of rules - which is why the retrieval
 * trail is assembled here rather than at either surface.
 */

import type { NoteRootsPolicy } from "../../brain/notes/index.ts";
import type { PolicyHandle } from "../../brain/policy/index.ts";
import { requirePolicyOperations, MissingOperationError } from "../../paths/index.ts";
import { ACCESS_EVENT_PATHS_CAP, recordAccessEvent } from "../activation/store.ts";
import { toSearchCard } from "../cards.ts";
import { DEFAULT_DISCLOSURE_MODE, DISCLOSURE_MODE } from "../disclosure-mode.ts";
import { classifyNegativeRecall, withoutCorpusCounts } from "../negative-recall.ts";
import { resolvedTransportReach, TRANSPORT_REACH, type TransportReach } from "../../paths/index.ts";
import { buildEvidencePack, downrankTerminalEvidenceResults } from "../evidence-pack.ts";
import {
  buildRetrievalTrail,
  corpusStatementFor,
  RETRIEVAL_RELATIONAL_PATH_CODE,
  type RelationalPathTrailEntry,
  type RetrievalDegradationDetail,
} from "../retrieval-trail.ts";
import { INDEX_STALE_SECONDS, RETRIEVAL_DEGRADATION } from "../vocabulary.ts";
import {
  buildEvidenceVerification,
  coverageOverResults,
  type UnionAdmission,
} from "../evidence-verification.ts";
import { fnv1aHex } from "../feedback.ts";
import { attachTrustMetadata, buildTerminalPaths } from "../result-filters.ts";
import { isPathReadableAtReach } from "../../sources/provenance/reach-read.ts";
import type { FrontmatterCache } from "../../brain/artifact-ref-view.ts";
import { admitIndexRefs, resolvePoolFilters, type FilterContext } from "./pool-filters.ts";
import type { RelationalReach } from "./relational-arm.ts";
import type { CoverageIndexSnapshot, CoverageScope } from "../negative-recall.ts";
import type { NegativeRecallVerdict } from "../../audit/gate-telemetry.ts";
import type { RetrievalCorpusStatement, RetrievalDegradation } from "../retrieval-trail.ts";
import type { TrustReceipts } from "./post-rank.ts";
import type { Store } from "../store.ts";
import type { BrainSearchResult } from "../search-result.ts";
import type {
  EarlierNote,
  QuerySurface,
  ResolvedSearchConfig,
  SearchOptionsBase,
  SearchOutcome,
  SearchOutcomeIterative,
} from "../types.ts";

const NO_RESULTS: ReadonlyArray<BrainSearchResult> = Object.freeze([]);

/**
 * The relational arm's reach-gated ordered paths for the surfaced rows,
 * one entry per surfaced relational row in ranked order - the projection
 * the trail renders as `relational-path` entries. Undefined when the arm
 * contributed nothing or none of its rows survived to this window, so an
 * arm-off answer is byte-identical to the pre-change one.
 */
function relationalPathEntries(
  reach: ReadonlyMap<number, RelationalReach> | undefined,
  results: ReadonlyArray<BrainSearchResult>,
): ReadonlyArray<RelationalPathTrailEntry> | undefined {
  if (reach === undefined || reach.size === 0) return undefined;
  const entries: RelationalPathTrailEntry[] = [];
  for (const r of results) {
    const node = reach.get(r.chunkId);
    if (node === undefined) continue;
    entries.push({
      code: RETRIEVAL_RELATIONAL_PATH_CODE,
      path: node.path.map((step) => step.documentId),
    });
  }
  return entries.length > 0 ? entries : undefined;
}

/**
 * The evidence pack's recall union names pages fetched past the ranked
 * pool, so it runs the caller's own pool filters - the ones that built
 * the result list - over every page it would name.
 */
function unionAdmission(
  store: Store,
  vault: string | null,
  opts: SearchOptionsBase,
  frontmatterCache: FrontmatterCache,
  snapshot: FilterContext["snapshot"],
): UnionAdmission {
  const filters = resolvePoolFilters(opts);
  const ctx: FilterContext = { vault, store, frontmatterCache, snapshot };
  return (refs) => admitIndexRefs(refs, filters, ctx);
}

export interface EmptyOutcomeInput {
  /** The graph snapshot reads of the search, for a degree predicate. */
  readonly operations: FilterContext["snapshot"];
  readonly store: Store;
  /** The vault the frontmatter-reading filters resolve paths against. */
  readonly vault: string | null;
  readonly frontmatterCache: FrontmatterCache;
  readonly opts: SearchOptionsBase;
  /** Residual query text. */
  readonly query: string;
  readonly pathPrefix: string | undefined;
  readonly warnings: ReadonlyArray<string>;
  readonly routedSurface: QuerySurface;
  /** Every narrowing the lanes recorded on the way to zero candidates. */
  readonly degraded: ReadonlyArray<RetrievalDegradation>;
  /**
   * The corpus statement, when the caller probed for one. Null when a
   * degradation already accounts for the empty, which is the only case
   * where the probe is skipped.
   */
  readonly corpus: RetrievalCorpusStatement | null;
  /**
   * The iterative recall marker (recall-quality wave), projected verbatim
   * onto the outcome when the opt-in mode ran. Absent - the mode off, or
   * an inert loop - keeps the outcome byte-identical.
   */
  readonly iterative?: SearchOutcomeIterative;
}

/** The zero-candidate outcome: no pool to rank, filter or attribute. */
export function emptyOutcome(input: EmptyOutcomeInput): SearchOutcome {
  // Match quality is stated on every outcome, including this one: a
  // retrieval that returned nothing covers none of the query's IDF mass,
  // and saying so is what lets a floor distinguish "nothing matched" from
  // "something matched badly" instead of inferring both from one score.
  const coverage = coverageOverResults(input.store, input.query, NO_RESULTS);
  const evidencePack =
    input.opts.evidencePack === true
      ? buildEvidencePack(
          input.query,
          [],
          buildEvidenceVerification(
            input.store,
            input.pathPrefix,
            coverage,
            unionAdmission(
              input.store,
              input.vault,
              input.opts,
              input.frontmatterCache,
              input.operations,
            ),
          ),
        )
      : undefined;
  // A zero-candidate outcome is always attributable: either a lane
  // narrowed the query away, or the corpus statement answers for it.
  const retrievalTrail = buildRetrievalTrail({
    retrieved: 0,
    pool: 0,
    degraded: input.degraded,
    empty: input.corpus ?? undefined,
  });
  return Object.freeze({
    results: NO_RESULTS,
    warnings: Object.freeze(input.warnings),
    total: 0,
    idfWeightedCoverage: coverage.idfWeightedCoverage,
    ...(evidencePack !== undefined ? { evidencePack } : {}),
    ...(input.routedSurface === "summary" ? { surface: input.routedSurface } : {}),
    ...(retrievalTrail !== undefined ? { retrievalTrail } : {}),
    ...(input.iterative !== undefined ? { iterative: input.iterative } : {}),
  });
}

export interface OutcomeInput {
  /** The graph snapshot reads of the search, for a degree predicate. */
  readonly operations: FilterContext["snapshot"];
  readonly store: Store;
  readonly config: ResolvedSearchConfig;
  readonly opts: SearchOptionsBase;
  /** Residual query text. */
  readonly query: string;
  readonly pathPrefix: string | undefined;
  readonly results: ReadonlyArray<BrainSearchResult>;
  /** Mutable: access recording appends its own failure warning. */
  readonly warnings: string[];
  readonly secondPass: SearchOutcome["secondPass"];
  readonly routedSurface: QuerySurface;
  readonly trustReceipts: TrustReceipts | null;
  readonly frontmatterCache: FrontmatterCache;
  /**
   * Size of the ranked pool the caller's `limit` sliced `results` out of
   * (what-the-index-already-knew, task F). Reported inline as `total`:
   * it is the only place the outcome says how many candidates were
   * ranked and then dropped, and it is a property of the answer rather
   * than a diagnostic, so no flag gates it. Always >= `results.length`,
   * because the results ARE its prefix.
   */
  readonly poolSize: number;
  /** Decision-model extras from the rerank stage (Part 8); absent by default. */
  readonly decisionModel?: SearchOutcome["decisionModel"];
  /**
   * Typed degradations collected across the lanes, the counterpart of
   * `warnings`. Mutable because it is the same sink every lane pushed into
   * on the way here; nothing in THIS module appends to it.
   *
   * In particular the access-recording failure below stays a warning and
   * gets no code. The vocabulary names what narrowed a RETRIEVAL, and that
   * failure is a write on the recording side, after ranking, over rows the
   * caller already has: giving it a code would tell a reader their answer
   * was cut short when it is exactly the answer the index holds - and
   * `searchTelemetryGaps` would file it as a recall gap.
   */
  readonly degraded: RetrievalDegradation[];
  /**
   * The corpus statement behind a zero-result answer, probed by the
   * caller only when the window came back empty with nothing degraded.
   * Null otherwise - including on every non-empty answer, which is what
   * keeps that path free of the index reads the probe performs.
   */
  readonly corpus: RetrievalCorpusStatement | null;
  /**
   * The relational arm's reach map (deepened traversal,
   * truth-correctable-time-aware), handed over so the trail renders the
   * ordered provenance of the rows this outcome actually surfaces.
   * Absent or empty - the arm off, or none of its rows surviving to the
   * surfaced window - projects to no trail entry, keeping those answers
   * byte-identical to the pre-change shape.
   */
  readonly relationalReach?: ReadonlyMap<number, RelationalReach>;
  /**
   * The iterative recall marker (recall-quality wave), projected verbatim
   * onto the outcome when the opt-in mode ran. Absent - the mode off, or
   * an inert loop - keeps the outcome byte-identical to the pre-wave one.
   */
  readonly iterative?: SearchOutcomeIterative;
  /** See {@link SearchOutcome.beforeWindow}; an empty list is left out. */
  readonly beforeWindow?: ReadonlyArray<EarlierNote>;
}

export function buildSearchOutcome(input: OutcomeInput): SearchOutcome {
  const { config, opts, query, warnings } = input;
  // Terminal-state downrank (recall-trust-suite) is structural and
  // language-agnostic: a result is terminal when its frontmatter
  // `status:` field declares a terminal value (controlled vocabulary),
  // never because the note's prose happens to contain an English word
  // like "done". One cached frontmatter read per candidate path, only
  // in evidence-pack mode.
  const wantsEvidencePack = opts.evidencePack === true;
  const terminalPaths = wantsEvidencePack
    ? buildTerminalPaths(config.vault, input.results, input.frontmatterCache)
    : new Set<string>();
  const finalResults = wantsEvidencePack
    ? downrankTerminalEvidenceResults(input.results, terminalPaths)
    : input.results;
  // Built once, over the rows this outcome actually carries, and read by
  // both consumers: the evidence pack's verification block and the
  // outcome's own `idfWeightedCoverage`. Computing it here rather than
  // only in evidence-pack mode is the whole change - the number existed
  // and was thrown away on every ordinary search, while four thresholds
  // downstream had nothing absolute left to read.
  const coverage = coverageOverResults(input.store, query, finalResults);
  const evidencePack = wantsEvidencePack
    ? buildEvidencePack(
        query,
        finalResults,
        buildEvidenceVerification(
          input.store,
          input.pathPrefix,
          coverage,
          unionAdmission(input.store, config.vault, opts, input.frontmatterCache, input.operations),
        ),
        terminalPaths,
      )
    : undefined;

  // Access recording (Time-Aware Recall & Activation Suite): the
  // orchestrator edge opted in, so persist which documents this query
  // surfaced - AFTER ranking, so the current query is never affected
  // by its own recording. Cache hits return earlier and never reach
  // this point. Best-effort: a failed write never breaks the search.
  if (opts.recordAccess === true && config.recall.activationEnabled && finalResults.length > 0) {
    const surfacedPaths = Array.from(new Set(finalResults.map((r) => r.path))).slice(
      0,
      ACCESS_EVENT_PATHS_CAP,
    );
    const normalized = query.trim().replace(/\s+/gu, " ").toLowerCase();
    try {
      recordAccessEvent(config.vault, {
        ts: Date.now(),
        queryHash: fnv1aHex(normalized),
        paths: surfacedPaths,
      });
    } catch {
      warnings.push("activation: failed to record access event");
    }
  }

  // Inline trust metadata (Search & Recall Quality Suite): opt-in,
  // computed at read time from the document mtime and the surfaced
  // typed relations, never stored. Off by default keeps the result
  // shape byte-identical.
  const resultsOut =
    opts.trust === true
      ? attachTrustMetadata(config.vault, finalResults, input.frontmatterCache)
      : finalResults;

  const relationalPaths = relationalPathEntries(input.relationalReach, resultsOut);
  const retrievalTrail = buildRetrievalTrail({
    retrieved: resultsOut.length,
    pool: input.poolSize,
    degraded: input.degraded,
    empty: input.corpus ?? undefined,
    ...(relationalPaths !== undefined ? { relationalPaths } : {}),
  });

  const tail = {
    idfWeightedCoverage: coverage.idfWeightedCoverage,
    ...(retrievalTrail !== undefined ? { retrievalTrail } : {}),
    ...(evidencePack !== undefined ? { evidencePack } : {}),
    ...(input.secondPass !== undefined ? { secondPass: input.secondPass } : {}),
    ...(input.routedSurface === "summary" ? { surface: input.routedSurface } : {}),
    ...input.trustReceipts,
    ...(input.decisionModel !== undefined ? { decisionModel: input.decisionModel } : {}),
    // The iterative marker is a sibling of `secondPass` (recall-quality
    // wave): absent whenever the mode did nothing, so every no-marker
    // outcome serializes exactly as before.
    ...(input.iterative !== undefined ? { iterative: input.iterative } : {}),
    ...((input.beforeWindow?.length ?? 0) > 0 ? { beforeWindow: input.beforeWindow } : {}),
  };

  // Progressive disclosure (D3): layer 1. When the caller opts into
  // `cards`, project the SAME ranked rows into token-cheap cards and
  // return them on `cards` with an empty `results`. The ranking,
  // filtering, and evidence pack are computed identically to full mode -
  // only the surfaced depth differs - so the contract stays
  // deterministic and the default `full` path is byte-identical.
  if ((opts.disclosure ?? DEFAULT_DISCLOSURE_MODE) === DISCLOSURE_MODE.cards) {
    // The residual query text anchors each card's snippet window on the
    // match instead of the head of the chunk (task E).
    const cards = resultsOut.map((result) => toSearchCard(result, query));
    return Object.freeze({
      results: NO_RESULTS,
      cards: Object.freeze(cards),
      warnings: Object.freeze(warnings),
      total: input.poolSize,
      ...tail,
    });
  }

  return Object.freeze({
    results: Object.freeze(resultsOut),
    warnings: Object.freeze(warnings),
    total: input.poolSize,
    ...tail,
  });
}

/**
 * Name a stale index on an outcome's trail, at read time. The code is not
 * part of the computed answer: the query cache stores outcomes without it
 * (an index run that changes nothing keeps the cache generation, so a
 * stored code would outlive the staleness it reports), and every answer,
 * hit or miss, gains it here from the index age it is served at. The
 * result is the trail the pipeline would have built with the code in its
 * sink: the code leads, and a corpus statement gives way to it.
 *
 * `behindCount` is the measured index-behind census the caller computed
 * under the same gate (t_e4438152). Measured - including a measured
 * zero - it rides the detail beside the age; `null` or absent means not
 * measured, and the detail then names the age alone. A count is a plain
 * integer, so the open degradation-detail object needs no schema change
 * and no new code appears.
 */
export function withIndexStale(
  outcome: SearchOutcome,
  ageSeconds: number | null,
  behindCount?: number | null,
): SearchOutcome {
  if (ageSeconds === null || ageSeconds <= INDEX_STALE_SECONDS) return outcome;
  // Spread, not a ternary of literals: a ternary union synthesizes a
  // `behindCount?: undefined` arm, and undefined is not a detail value.
  // Absent stays absent, exactly like the null-measured case.
  const detail: RetrievalDegradationDetail = Object.freeze({
    ageSeconds,
    ...(behindCount === null || behindCount === undefined ? {} : { behindCount }),
  });
  const stale = Object.freeze({
    code: RETRIEVAL_DEGRADATION.indexStale,
    detail,
  });
  const trail = outcome.retrievalTrail;
  const retrievalTrail = Object.freeze({
    retrieved: trail?.retrieved ?? outcome.cards?.length ?? outcome.results.length,
    pool: trail?.pool ?? outcome.total,
    degraded: Object.freeze([stale, ...(trail?.degraded ?? [])]),
    // The walked provenance is not a degradation statement, so unlike the
    // corpus statement it does not give way to the stale note: the rebuilt
    // trail is the one the pipeline would have built with this code in its
    // sink, and that build carries the arm's ordered paths whenever the
    // arm contributed surfaced rows. Absent stays absent, so an arm-off
    // answer's rebuilt trail is shaped exactly as before.
    ...(trail?.relationalPaths?.length ? { relationalPaths: trail.relationalPaths } : {}),
  });
  if (trail !== undefined) return Object.freeze({ ...outcome, retrievalTrail });
  // A healthy answer has no trail; it goes where the outcome builders put
  // it, right after the match quality, so the serialized shape matches a
  // freshly built degraded answer.
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(outcome)) {
    out[key] = value;
    if (key === "idfWeightedCoverage") out["retrievalTrail"] = retrievalTrail;
  }
  if (!("retrievalTrail" in out)) out["retrievalTrail"] = retrievalTrail;
  return Object.freeze(out) as unknown as SearchOutcome;
}

/** The operations `resolveNoteRoots` reads from the value {@link probeRetrievalCorpus} composes. */
const NOTE_ROOTS_MEMBERS = Object.freeze([
  "getBrainSettingAt",
  "carryOverBrainSetting",
  "loadNotesConfigSafe",
  "loadVaultMap",
  "resolveTokens",
] as const satisfies ReadonlyArray<keyof NoteRootsPolicy>);

/**
 * Both root sets unresolved. Handed to the classifier when the index facts
 * could not be read at all, which it reports as
 * `unknown`/`coverage-unavailable` - deliberately not as an absent index
 * and never as an exhaustively searched one.
 */
const UNRESOLVED_COVERAGE_SCOPE: CoverageScope = Object.freeze({
  authorizedRoots: Object.freeze([]),
  indexedRoots: Object.freeze([]),
});

/**
 * The corpus statement behind a zero-result retrieval.
 *
 * Gathers the two universes the verdict is judged against - what the index
 * holds and which authorized note roots it actually reached - and hands
 * them to the pure classifier in `brain/negative-recall.ts`, which has
 * implemented this contract since the silence-is-not-an-answer wave and
 * reached exactly one surface: the recall gate. Lifted here so the search
 * pipeline, and through it both the CLI and the MCP tool, can give the
 * same answer instead of an unexplained empty array.
 *
 * Every read is attempted before anything is committed to, so a failure
 * anywhere leaves BOTH inputs unresolved rather than half-resolved: a
 * partially gathered picture is exactly the material a misleading
 * `not_found` would be built from. The failure is not swallowed either -
 * it surfaces as the named `coverage-unavailable` reason.
 *
 * The config arrives as a thunk because its two callers hold it
 * differently: the pipeline already has the resolved, override-carrying
 * config for the index it just searched, while the recall gate has only a
 * vault and a config path and must resolve one. Resolving inside the guard
 * keeps a config failure reported the same way as every other read
 * failure, which is what a caller-side resolve would lose.
 *
 * The index reads are deferred imports: `indexer.ts` and the note walker
 * sit above this module in the graph, and the sanctioned cure for that in
 * this tree is an import evaluated at call time. It is called only on the
 * zero-result path, so the cost lands where the answer is owed.
 *
 * `reach` decides which indexed pages reach a root: below local reach a
 * root counts as reached only through a page that caller may read
 * ({@link isPathReadableAtReach}, honouring the visibility the index
 * measured), so a root holding nothing that caller can read answers
 * exactly like an empty one. An absent reach is remote, the convention
 * {@link corpusVerdictAtReach} keeps. At local reach nothing is read
 * beyond the index.
 */
export async function probeRetrievalCorpus(
  resolveConfig: () => ResolvedSearchConfig,
  reach?: TransportReach,
): Promise<NegativeRecallVerdict> {
  let snapshot: CoverageIndexSnapshot | null = null;
  let scope: CoverageScope = UNRESOLVED_COVERAGE_SCOPE;
  let policyHandle: PolicyHandle | null = null;
  try {
    const { indexRootCoverage, indexStatus } = await import("../indexer.ts");
    const { resolveNoteRoots } = await (
      await import("../../brain/notes/index.ts")
    )
      .openNotes()
      .walk();
    const config = resolveConfig();
    const status = await indexStatus(config, { pendingPages: "owed" });
    const { openPolicy } = await import("../../brain/policy/index.ts");
    policyHandle = openPolicy({
      vault: config.vault,
      configPath: config.configPath ?? "",
    });
    const settings = await policyHandle.rulePolicy();
    const rules = await (await import("../../rules/index.ts")).openRules().groups("vaultMap");
    const policy = {
      ...settings,
      loadVaultMap: rules.loadVaultMap,
      resolveTokens: rules.resolveTokens,
    };
    requirePolicyOperations(policy, NOTE_ROOTS_MEMBERS, "probeRetrievalCorpus");
    // No vault: no note roots to cover (design D14).
    const authorizedRoots =
      config.vault === null
        ? []
        : resolveNoteRoots(config.vault, config.configPath!, config.platformDirsEnv, policy);
    // Skip the second open when there is nothing it could answer: no
    // index to read, or no note root the operator authorized.
    const indexedRoots =
      status.exists && authorizedRoots.length > 0
        ? (await indexRootCoverage(config, authorizedRoots, rootAdmitAtReach(config, reach)))
            .rootsWithDocuments
        : [];
    snapshot = status;
    scope = { authorizedRoots, indexedRoots };
  } catch (e) {
    // A value composed without an operation the walk reads is a fault of this
    // function, not a read failure, so it is not reported as unknown coverage.
    if (e instanceof MissingOperationError) throw e;
    // Deliberately empty: the unresolved defaults above ARE the report.
  } finally {
    policyHandle?.close();
  }
  return classifyNegativeRecall({ snapshot, scope });
}

/**
 * The page filter root coverage applies at `reach`: none at local reach,
 * otherwise the per-path reach verdict over one frontmatter cache for the
 * whole probe.
 */
function rootAdmitAtReach(
  config: ResolvedSearchConfig,
  reach: TransportReach | undefined,
): ((path: string, indexedTags: ReadonlyArray<string>) => boolean) | undefined {
  const resolved = resolvedTransportReach(reach);
  if (resolved === TRANSPORT_REACH.local) return undefined;
  const cache: FrontmatterCache = new Map();
  return (path, indexedTags) =>
    isPathReadableAtReach(config.vault, path, resolved, cache, indexedTags);
}

/**
 * The corpus statement a zero-result window owes, or `null` when it owes
 * none. One decision point for both outcome shapes: a window with rows in
 * it has nothing to explain, and a window a degradation already accounts
 * for would be over-claiming if it also stated what the corpus holds.
 */
export async function corpusStatementForEmptyWindow(
  resolveConfig: () => ResolvedSearchConfig,
  retrieved: number,
  degraded: ReadonlyArray<RetrievalDegradation>,
  reach: TransportReach | undefined,
): Promise<RetrievalCorpusStatement | null> {
  if (retrieved > 0 || degraded.length > 0) return null;
  return corpusStatementFor(
    corpusVerdictAtReach(await probeRetrievalCorpus(resolveConfig, reach), reach),
  );
}

/**
 * The corpus verdict a caller at `reach` is told: below local reach the
 * index counts are left out ({@link withoutCorpusCounts}), because they
 * count pages that caller cannot read.
 */
export function corpusVerdictAtReach(
  verdict: NegativeRecallVerdict,
  reach: TransportReach | undefined,
): NegativeRecallVerdict {
  return resolvedTransportReach(reach) === TRANSPORT_REACH.local
    ? verdict
    : withoutCorpusCounts(verdict);
}
