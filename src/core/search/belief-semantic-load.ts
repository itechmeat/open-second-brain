/**
 * The loader half of the belief vector scorer (Honest Embedding Spend):
 * the read side of `brain_context_pack` `semantic` mode that opens the
 * index, refuses a blocked capability tier and a missing sqlite-vec by
 * name BEFORE it embeds anything, embeds the query once and discloses that
 * one spend. The pure scorer and the belief path facts stay in
 * `../brain/belief-semantic.ts`, which this file imports; see its module
 * comment for the whole design.
 */

import {
  BLOCKED_TIER_ERROR_CODE,
  isBlockedCapability,
  resolveSemanticCapability,
  semanticCapabilityLabel,
} from "./capability-tier.ts";
import type { EmbeddingProvider } from "./embeddings/contract.ts";
import { formatEstimatedUsd } from "./embedding-spend.ts";
import type { EmbeddingPriceSource } from "./embeddings/pricing.ts";
import { makeProvider } from "./embeddings/provider.ts";
import {
  prepareQueryEmbed,
  queryEmbedEmptyFitMessage,
  queryEmbedRefusalMessage,
  queryEmbedShortenedMessage,
} from "./embeddings/query-embed.ts";
import { estimateCostUsd } from "./embeddings/signature.ts";
import { SearchError } from "./search-error.ts";
import { isRemotelyReadable } from "../paths/index.ts";
import { resolvedTransportReach, TRANSPORT_REACH, type TransportReach } from "../paths/index.ts";
import { contradictedAbiFields, formatEmbeddingAbiDrift } from "./store/embedding-abi.ts";
import { Store } from "./store.ts";
import type { ResolvedSearchConfig } from "./types.ts";
import { assertValidVector } from "./vector-guard.ts";
import type { BeliefVectorScores, StoredBeliefVector } from "../claims/index.ts";
import { requireOperationFacts, requirePolicyOperations } from "../paths/index.ts";

/** The one query spend of the semantic mode, disclosed rather than hidden. */
export interface BeliefSemanticQueryReport {
  readonly model: string;
  readonly priceSource: EmbeddingPriceSource;
  /** The estimate of the text actually sent, the instruction prefix included. */
  readonly queryTokens: number;
  /** Null when nobody stated the model's price. */
  readonly estimatedUsd: number | null;
}

export interface BeliefSemanticRelevance extends BeliefVectorScores {
  readonly report: BeliefSemanticQueryReport;
  /**
   * The search lane's embedding-ABI drift warning when the index
   * contradicts this build, and one warning when the query was embedded by
   * a part of it or cut to the model's input window.
   */
  readonly warnings: ReadonlyArray<string>;
}

export interface BeliefSemanticDeps {
  /** The query embedder; the configured provider when omitted. */
  readonly provider?: EmbeddingProvider;
  /** Whether the store loads sqlite-vec; omitted loads it. */
  readonly loadVec?: boolean;
  /**
   * The caller's transport reach; remote when omitted, as everywhere else
   * (`resolvedTransportReach`). Below local reach a
   * belief whose INDEXED visibility is not readable there loses its
   * vectors: they were captured from bytes reserved at index time, and a
   * live file rewritten since must not be ordered by them.
   */
  readonly reach?: TransportReach;
  /**
   * Whether the caller may be shown a belief, by vault-relative path; every
   * belief when omitted. A belief it rejects is left out of the read, so the
   * pre-embed refusal below answers for it exactly as for an absent page:
   * the pack drops it after its own reach and owner filters, and a refusal
   * decided over a wider set would tell the two apart.
   */
  readonly inView?: (path: string) => boolean;
}

/**
 * A refusal raised after the query embed still names that spend: the
 * provider answered, so the call was paid whatever is refused after it.
 * Shared by the loader (a query vector the guard rejects) and the pack (a
 * refusal decided over the beliefs it keeps), so both read the same.
 */
export function discloseSpentQuery(e: SearchError, spent: BeliefSemanticQueryReport): SearchError {
  return new SearchError(e.code, `${e.message} ${spentQueryDisclosure(spent)}`);
}

/**
 * The one spend-disclosure sentence, shared by every refusal that lands
 * after the query embed was paid: the pack's lane-empty INVALID_PARAMS
 * reads the same wording the loader's SearchError refusals carry, so a
 * caller cannot learn the spend from one surface and not the other.
 */
export function spentQueryDisclosure(spent: BeliefSemanticQueryReport): string {
  return (
    `(the query embed was still spent: model ${spent.model}, ` +
    `price source ${spent.priceSource}, ${spent.queryTokens} query token(s), ` +
    `${formatEstimatedUsd(spent.estimatedUsd)})`
  );
}

/** The context the query vector is validated under, named in a refusal. */
const QUERY_VECTOR_CONTEXT = "belief semantic query";

/**
 * Embed `query` once, a long one by its question and each fitted to the
 * model's input window, and score every indexed belief note by its stored
 * vectors. Throws a named
 * {@link SearchError} for a blocked tier (`EMBEDDING_DISABLED`,
 * `EMBEDDING_KEY_MISSING`), for a store without sqlite-vec
 * (`VEC_EXTENSION_UNAVAILABLE`), for an unpriced model under a positive
 * cost gate when the caller is not local (`EMBEDDING_COST_UNPRICED`) and
 * for a window the instruction prefix alone fills (`INVALID_INPUT`), each
 * before any embed call.
 */
export async function loadBeliefSemanticRelevance(
  config: ResolvedSearchConfig,
  query: string,
  deps: BeliefSemanticDeps = {},
): Promise<BeliefSemanticRelevance> {
  const capability = resolveSemanticCapability(config.semantic);
  if (isBlockedCapability(capability)) {
    throw new SearchError(
      BLOCKED_TIER_ERROR_CODE[capability.tier],
      await semanticCapabilityLabel(capability.code),
    );
  }
  const group = await (await import("../claims/index.ts")).openClaims().groups("beliefs");
  const beliefs = {
    BELIEF_VECTORS_BACKFILL_COMMAND: group.BELIEF_VECTORS_BACKFILL_COMMAND,
    isBeliefPath: group.isBeliefPath,
    scoreBeliefsByVector: group.scoreBeliefsByVector,
  };
  requirePolicyOperations(
    beliefs,
    ["isBeliefPath", "scoreBeliefsByVector"],
    "loadBeliefSemanticRelevance",
  );
  requireOperationFacts(
    beliefs,
    ["BELIEF_VECTORS_BACKFILL_COMMAND"],
    "loadBeliefSemanticRelevance",
  );
  const store = await Store.open(config, {
    mode: "read",
    ...(deps.loadVec !== undefined ? { loadVec: deps.loadVec } : {}),
  });
  try {
    if (!store.vecLoaded()) {
      throw new SearchError(
        "VEC_EXTENSION_UNAVAILABLE",
        "semantic belief order unavailable: sqlite-vec extension not loaded",
      );
    }
    const reach = resolvedTransportReach(deps.reach);
    const inView = deps.inView ?? (() => true);
    const beliefDocs = [...store.listDocuments()].filter(
      ([path]) => beliefs.isBeliefPath(path) && inView(path),
    );
    const indexed =
      reach === TRANSPORT_REACH.local
        ? new Map<string, ReadonlyArray<string>>()
        : store.indexedVisibilityByPaths(beliefDocs.map(([path]) => path));
    const vectorsByPath = new Map<string, ReadonlyArray<StoredBeliefVector>>();
    for (const [path, doc] of beliefDocs) {
      // Reads as unembedded, exactly as a page whose reserved bytes were never indexed.
      const readable = isRemotelyReadable(indexed.get(path) ?? [], reach);
      vectorsByPath.set(path, readable ? store.storedEmbeddingsForDocument(doc.id) : []);
    }
    // The consent travels with the configuration that would spend it:
    // the provider is built under the decline record of the SAME file
    // (or env, when there is none) this semantic configuration was
    // resolved from.
    const provider =
      deps.provider ??
      makeProvider({
        ...config.semantic,
        configPath: config.configPath ?? null,
      });
    const model = config.semantic.model ?? provider.model;
    // No belief row under the model anywhere means none in reach has one:
    // the pack's refusal is certain, so it is raised before the paid embed.
    // The dimension needs the query vector and is judged after it.
    const anyUsable = [...vectorsByPath.values()].some((rows) =>
      rows.some((r) => r.model === model),
    );
    if (!anyUsable) {
      throw new SearchError(
        "BELIEF_VECTORS_MISSING",
        `semantic belief order unavailable: no belief note has a stored vector ` +
          `for the configured model; run: ${beliefs.BELIEF_VECTORS_BACKFILL_COMMAND}`,
      );
    }
    // The gateway every query embed shares decides whether the embed is
    // sent and with what text; `model` above stays the row filter because
    // it matches the indexer's stamp. This order has no keyword fallback,
    // so a refusal is always an error here.
    const prepared = prepareQueryEmbed(config, query, reach);
    if (prepared.kind === "refused") {
      throw new SearchError(
        prepared.code,
        `semantic belief order refused: ${queryEmbedRefusalMessage(prepared)}`,
      );
    }
    if (prepared.emptyFit) {
      throw new SearchError(
        "INVALID_INPUT",
        `semantic belief order unavailable: ${queryEmbedEmptyFitMessage(prepared)}`,
      );
    }
    const [queryVector = []] = await provider.embed([prepared.text], "query");
    const report: BeliefSemanticQueryReport = {
      model: prepared.model ?? model,
      priceSource: prepared.quote.source,
      queryTokens: prepared.sentTokens,
      estimatedUsd: estimateCostUsd(prepared.sentTokens, prepared.quote),
    };
    try {
      assertValidVector(queryVector, QUERY_VECTOR_CONTEXT);
    } catch (e) {
      throw e instanceof SearchError ? discloseSpentQuery(e, report) : e;
    }
    const contradicted = contradictedAbiFields(store.embeddingAbiMismatches());
    const warnings: string[] = [];
    if (contradicted.length > 0) warnings.push(formatEmbeddingAbiDrift(contradicted));
    const shortenedMessage = queryEmbedShortenedMessage(prepared);
    if (shortenedMessage !== null) warnings.push(`semantic belief order: ${shortenedMessage}`);
    return {
      ...beliefs.scoreBeliefsByVector({ model, queryVector, vectorsByPath }),
      report,
      warnings: Object.freeze(warnings),
    };
  } finally {
    await store.close();
  }
}
