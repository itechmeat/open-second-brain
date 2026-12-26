/**
 * Dedup detector (continuity-hygiene-freshness suite; kanban
 * t_da3f138f).
 *
 * Near-duplicate memories surface as merge findings. Two layers:
 *
 *   - Embedding similarity when vectors are available in the search
 *     index (cosine over stored chunk embeddings, threshold default
 *     0.97) - see `embeddingDuplicatePairs`.
 *   - Deterministic lexical fallback otherwise: the shared
 *     `findMergeCandidates` jaccard detector over preference
 *     principles, clearly labeled `method: "lexical"` so a report
 *     never passes lexical similarity off as semantic.
 *
 * The detector only nominates pairs; merging happens through the
 * hygiene apply plan (which routes to the existing merge machinery).
 */

import { existsSync, readdirSync } from "node:fs";
import type {
  EmbeddingProvider,
  SearchConfigOperations,
  SearchGroupsOf,
} from "../../../search/index.ts";
import { providerProducesVectors } from "../../../egress/provider-vectors.ts";
import { join } from "node:path";

import { vaultRelative } from "../../../path-safety.ts";
import { brainDirs } from "../../../brain/paths.ts";
import type { BrainPreference } from "../../../brain/types.ts";
import { hygieneFindingId } from "./id.ts";
import type { HygieneDetectorContext, HygieneFinding } from "../types.ts";
import type { HygieneScanPort } from "../../ports.ts";
import {
  isMergeResolved,
  mergePointerLookup,
  MissingOperationError,
  requirePolicyOperations,
  type OwnerProtection,
  type PlatformDirsEnv,
} from "../../../paths/index.ts";

/** Cosine-similarity threshold for the embedding layer (upstream default). */
export const DEDUP_EMBEDDING_THRESHOLD = 0.97;
/** Jaccard threshold for the lexical fallback - above merge-suggest level. */
export const DEDUP_LEXICAL_THRESHOLD = 0.8;

export interface DedupDetectorOptions {
  readonly lexicalThreshold?: number;
}

/** Bound on how many preferences enter pairwise comparison. */
const DEDUP_CANDIDATE_CAP = 200;

export type DedupMethod = "embedding" | "lexical";

/** The rule operations both layers of the comparison read. */
type DedupPort = Pick<
  HygieneScanPort,
  | "findMergeCandidates"
  | "memoryFromStore"
  | "parsePreference"
  | "parsePreferenceMeta"
  | "storePagesIn"
>;

export interface SemanticDedupOptions {
  /** The rule operations of the caller. */
  readonly operations: DedupPort;
  readonly protectToOwner: OwnerProtection;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  readonly platformDirsEnv: PlatformDirsEnv;
  /**
   * Embedding provider override. `undefined` resolves the vault's
   * configured provider; `null` (or an unusable provider) falls back
   * to the lexical layer.
   */
  readonly provider?: EmbeddingProvider | null;
  readonly threshold?: number;
  readonly lexicalThreshold?: number;
}

export interface SemanticDedupResult {
  readonly method: DedupMethod;
  readonly findings: ReadonlyArray<HygieneFinding>;
}

interface PrefCandidate {
  readonly id: string;
  /** The page of the rule, relative to the vault. */
  readonly path: string;
  readonly topic: string;
  readonly scope: string | null;
  readonly principle: string;
  /** The `merged_into:` pointer the page carries, or `null`. */
  readonly mergedInto: string | null;
}

/**
 * The preferences to read, in name order: the folder's files, or on a
 * store-only machine (task 2.10) the fold's records by their page.
 */
function preferenceReads(
  vault: string,
  { memoryFromStore, parsePreference, parsePreferenceMeta, storePagesIn }: DedupPort,
): ReadonlyArray<{ readonly path: string; readonly read: () => BrainPreference }> | null {
  const dir = brainDirs(vault).preferences;
  if (memoryFromStore(vault)) {
    return storePagesIn(vault, dir).map((page) => ({
      path: vaultRelative(page.path, vault),
      read: () => parsePreferenceMeta(page.meta, page.path),
    }));
  }
  if (!existsSync(dir)) return null;
  return readdirSync(dir)
    .toSorted()
    .filter((name) => name.endsWith(".md"))
    .map((name) => ({
      path: vaultRelative(join(dir, name), vault),
      read: () => parsePreference(join(dir, name)),
    }));
}

function listPreferenceCandidates(vault: string, operations: DedupPort): PrefCandidate[] {
  const reads = preferenceReads(vault, operations);
  if (reads === null) return [];
  const out: PrefCandidate[] = [];
  for (const { path, read } of reads) {
    try {
      const pref = read();
      out.push({
        id: pref.id,
        path,
        topic: pref.topic,
        scope: pref.scope ?? null,
        principle: pref.principle,
        mergedInto: pref.merged_into ?? null,
      });
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      continue;
    }
    if (out.length >= DEDUP_CANDIDATE_CAP) break;
  }
  // A page a merge already resolved is not a duplicate to nominate again
  // (GitHub #180) - the same predicate `page-dedup` and the digest's
  // merge suggestions ask. Filtered after the cap rather than before it
  // so the bound stays a bound on files READ.
  const pointerOf = mergePointerLookup(out.map((c) => [c.id, c.mergedInto] as const));
  return out.filter((c) => !isMergeResolved(c.id, pointerOf));
}

function cosine(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i]! * b[i]!;
    normA += a[i]! * a[i]!;
    normB += b[i]! * b[i]!;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function resolveConfiguredProvider(
  vault: string,
  protectToOwner: OwnerProtection,
  platformDirsEnv: PlatformDirsEnv,
  searchOperations: SearchConfigOperations,
  configPath: string,
  {
    resolveSearchConfig,
    makeProvider,
  }: Pick<SearchGroupsOf<"config" | "embedding">, "resolveSearchConfig" | "makeProvider">,
): EmbeddingProvider | null {
  try {
    const config = resolveSearchConfig({
      vault,
      configPath,
      protectToOwner,
      searchOperations,
      platformDirsEnv,
    });
    // The consent travels with the configuration that would spend it:
    // this semantic configuration was resolved env-only (no config path),
    // so the consent reads the same source instead of whatever file the
    // process happens to default to.
    const provider = makeProvider({ ...config.semantic, configPath: config.configPath ?? null });
    return providerProducesVectors(provider) ? provider : null;
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    return null;
  }
}

/**
 * Semantic dedup layer: embed every preference principle (bounded) and
 * nominate pairs whose cosine similarity reaches the threshold -
 * across topic buckets, which is exactly where the lexical layer is
 * blind. Any provider problem falls back to the deterministic lexical
 * layer, labeled as such.
 */
export async function detectSemanticDedup(
  vault: string,
  opts: SemanticDedupOptions,
  configPath: string,
): Promise<SemanticDedupResult> {
  requirePolicyOperations(
    opts?.operations,
    [
      "findMergeCandidates",
      "memoryFromStore",
      "parsePreference",
      "parsePreferenceMeta",
      "storePagesIn",
    ],
    "detectSemanticDedup",
  );
  const { resolveSearchConfig, makeProvider, embeddingTextGate } = await (
    await import("../../../search/index.ts")
  )
    .openSearch()
    .groups("config", "embedding", "index");
  const provider =
    opts.provider === undefined
      ? resolveConfiguredProvider(
          vault,
          opts.protectToOwner,
          opts.platformDirsEnv,
          opts.searchOperations,
          configPath,
          { resolveSearchConfig, makeProvider },
        )
      : opts.provider;
  const lexical = (): SemanticDedupResult =>
    Object.freeze({
      method: "lexical" as const,
      findings: detectDedup(
        vault,
        { operations: opts.operations },
        opts.lexicalThreshold !== undefined ? { lexicalThreshold: opts.lexicalThreshold } : {},
      ),
    });
  // An INJECTED provider reaches here without passing through
  // `resolveConfiguredProvider`, so the contract predicate is asked again
  // rather than assumed (provenance-at-the-boundary, F2).
  if (provider === null || !providerProducesVectors(provider)) return lexical();

  // A provider on another machine compares only the rules it may get. The
  // others are in no pair of this result; `detectDedup` compares them.
  const sendable = embeddingTextGate(vault, provider.textStaysOnMachine !== true);
  const candidates = listPreferenceCandidates(vault, opts.operations).filter(
    (candidate) => sendable(candidate.path, candidate.principle) === candidate.principle,
  );
  if (candidates.length < 2) return lexical();
  const threshold = opts.threshold ?? DEDUP_EMBEDDING_THRESHOLD;

  let vectors: number[][];
  try {
    vectors = await provider.embed(candidates.map((candidate) => candidate.principle));
  } catch {
    return lexical();
  }
  if (vectors.length !== candidates.length) return lexical();

  const findings: HygieneFinding[] = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const similarity = cosine(vectors[i]!, vectors[j]!);
      if (similarity < threshold) continue;
      const a = candidates[i]!;
      const b = candidates[j]!;
      findings.push(
        Object.freeze({
          id: hygieneFindingId("dedup", [a.id, b.id]),
          detector: "dedup" as const,
          severity: "warning" as const,
          title: `Near-duplicate preferences ${a.id} and ${b.id} (cosine ${similarity.toFixed(3)})`,
          targets: Object.freeze([a.id, b.id].toSorted()),
          proposed_action: "merge" as const,
          evidence: Object.freeze({
            method: "embedding",
            model: provider.model,
            cosine: Number(similarity.toFixed(4)),
            principle_a: a.principle,
            principle_b: b.principle,
          }),
        }),
      );
    }
  }
  return Object.freeze({ method: "embedding" as const, findings: Object.freeze(findings) });
}

export function detectDedup(
  vault: string,
  ctx: Omit<Partial<HygieneDetectorContext>, "operations"> & {
    readonly operations: Pick<HygieneScanPort, "findMergeCandidates">;
  },
  opts: DedupDetectorOptions = {},
): ReadonlyArray<HygieneFinding> {
  const threshold = opts.lexicalThreshold ?? DEDUP_LEXICAL_THRESHOLD;
  const visible = ctx.visible;
  const candidates = ctx.operations.findMergeCandidates(vault, {
    threshold,
    limit: 50,
    ...(visible !== undefined
      ? { keep: (path: string) => visible(vaultRelative(path, vault)) }
      : {}),
  });
  return Object.freeze(
    candidates.map((pair) =>
      Object.freeze({
        id: hygieneFindingId("dedup", [pair.a, pair.b]),
        detector: "dedup" as const,
        severity: "warning" as const,
        title: `Near-duplicate preferences ${pair.a} and ${pair.b} (jaccard ${pair.jaccard})`,
        targets: Object.freeze([pair.a, pair.b]),
        proposed_action: "merge" as const,
        evidence: Object.freeze({
          method: "lexical",
          jaccard: pair.jaccard,
          topic: pair.topic,
          scope: pair.scope,
          principle_a: pair.principle_a,
          principle_b: pair.principle_b,
        }),
      }),
    ),
  );
}
