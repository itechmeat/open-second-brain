/**
 * Deterministic query expansion producer (link-recall-intelligence,
 * t_2fa95db1).
 *
 * The structured lex/vec/hyde recall document has had a consumer since
 * `structured-query.ts` landed, but the lanes had to be authored
 * upstream by the caller. `expandQuery` is the local producer: pure
 * string work plus one read of the vault's entity registry - no local
 * model, no paid call, identical output for identical input.
 *
 *   - lex: the query tokens (deduped, capped), minus any the caller
 *     flags as corpus-common via `commonTokens` (high document frequency,
 *     not a hardcoded stopword list - the FTS lane is implicit AND, so a
 *     ubiquitous token would otherwise kill the match). Language-agnostic.
 *   - vec: the raw query, plus one entity-context line when registry
 *     entities match a query token - anchors the semantic lane to the
 *     vault's own vocabulary.
 *   - hyde: one template passage shaped like the note that would
 *     answer the query, for embedding retrieval.
 *
 * Expansion is OPT-IN per call (`search(config, {expand: true})`,
 * `o2b brain search --expand`) and never silently active, so cached
 * queries and benchmark runs stay comparable.
 */

import type { BrainEntity, ClaimsEntityReadsGroup } from "../claims/index.ts";
import { TRANSPORT_REACH, type TransportReach } from "../paths/index.ts";
import { tokenizeForExpansion } from "./synonyms.ts";
import type { StructuredRecallQueryDocument } from "./types.ts";

/** Default cap on lex include terms. */
export const EXPANSION_MAX_LEX_TERMS = 8;
/** Default cap on matched registry entities woven into vec/hyde. */
export const EXPANSION_MAX_ENTITIES = 3;

/** The entity page reads an expansion takes from its caller. */
export type ExpansionReads = Pick<
  ClaimsEntityReadsGroup,
  "ENTITY_STATUS_SCOPE" | "entityStatusInScope" | "listEntities"
>;

/**
 * The operations of one search with their entity reads bounded by the
 * caller's reach (an absent reach is remote, as the row filters take it).
 * An entity whose page is reserved lends no name or alias to the query, so
 * no reason, no ambiguity note, no order and no embedded text depends on it.
 */
export function entityReadsAtReach<
  Reads extends Pick<ClaimsEntityReadsGroup, "listEntities" | "resolvePersonDerivedIndex">,
>(operations: Reads, reach: TransportReach | undefined): Reads {
  if (reach === TRANSPORT_REACH.local) return operations;
  const keep = (entity: BrainEntity): boolean => entity.reserved !== true;
  return {
    ...operations,
    listEntities: (vault, opts) => operations.listEntities(vault, { ...opts, keep }),
    resolvePersonDerivedIndex: (vault) => operations.resolvePersonDerivedIndex(vault, keep),
  };
}

/** Every status an entity can have; a listing without one leaves out the quarantined. */
const EVERY_ENTITY_STATUS = Object.keys({
  active: true,
  archived: true,
  quarantine: true,
} satisfies Record<BrainEntity["status"], true>) as ReadonlyArray<BrainEntity["status"]>;

/**
 * The entities {@link entityReadsAtReach} leaves out for this caller, by
 * category and id, whatever their status; none at local reach.
 */
export function reservedEntityIds(
  operations: Pick<ClaimsEntityReadsGroup, "listEntities">,
  vault: string | null,
  reach: TransportReach | undefined,
): string[] {
  if (vault === null || reach === TRANSPORT_REACH.local) return [];
  const keep = (entity: BrainEntity): boolean => entity.reserved === true;
  return EVERY_ENTITY_STATUS.flatMap((status) =>
    operations
      .listEntities(vault, { status, keep })
      .map((entity) => `${entity.category}/${entity.id}`),
  );
}

export interface ExpandQueryOptions {
  readonly maxLexTerms?: number;
  readonly maxEntities?: number;
  /**
   * Corpus-common tokens to drop from the implicit-AND lex lane. The
   * caller derives these from document frequency (a token present in
   * most documents carries little signal, in ANY language), never from a
   * hardcoded stopword list. Defaults to none.
   */
  readonly commonTokens?: ReadonlySet<string>;
}

/**
 * Build a structured recall query document from a bare query.
 * Deterministic; reads only the entity registry under `vault`.
 */
export function expandQuery(
  vault: string | null,
  query: string,
  entities: ExpansionReads,
  opts: ExpandQueryOptions = {},
): StructuredRecallQueryDocument {
  const maxLexTerms = Math.max(1, opts.maxLexTerms ?? EXPANSION_MAX_LEX_TERMS);
  const maxEntities = Math.max(0, opts.maxEntities ?? EXPANSION_MAX_ENTITIES);
  const trimmed = query.trim();

  // Language-agnostic by construction: no stopword list. Corpus-common
  // tokens (high document frequency, supplied by the caller) are dropped
  // from the implicit-AND lex lane so one ubiquitous word cannot kill the
  // match - in ANY language, driven by data rather than an English word
  // list. Fall back to all tokens when every token is common, so the lex
  // lane never goes empty.
  const commonTokens = opts.commonTokens ?? new Set<string>();
  const allTokens = [...new Set(tokenizeForExpansion(trimmed))];
  const meaningful = allTokens.filter((t) => !commonTokens.has(t));
  const baseTokens = meaningful.length > 0 ? meaningful : allTokens;
  const lexTerms = baseTokens.slice(0, maxLexTerms);

  const entityNames = matchEntities(vault, baseTokens, entities).slice(0, maxEntities);

  const vec: string[] = [trimmed];
  if (entityNames.length > 0) {
    vec.push(`${trimmed} - related to ${entityNames.join(", ")}`);
  }

  const subject = lexTerms.join(" ");
  const hydeParts = [`A note about ${subject}.`];
  if (entityNames.length > 0) {
    hydeParts.push(`It covers ${entityNames.join(", ")}.`);
  }
  hydeParts.push(`Key decisions, references, and context for ${subject}.`);

  return Object.freeze({
    intent: null,
    lex: Object.freeze({
      include: Object.freeze(lexTerms) as ReadonlyArray<string>,
      exclude: Object.freeze([]) as ReadonlyArray<string>,
    }),
    vec: Object.freeze(vec) as ReadonlyArray<string>,
    hyde: Object.freeze([hydeParts.join(" ")]) as ReadonlyArray<string>,
  });
}

/**
 * Registry entities whose name (or alias) shares a token with the
 * query, sorted by name for determinism. Fail-soft: a vault without a
 * registry simply matches nothing.
 *
 * Anchoring is a CANONICAL-scope read: only a record that may hold an
 * identity may lend its name to a query. The scope comes from the shared
 * predicate rather than from an explicit `{ status }` ask, because the
 * explicit ask is the registry's deliberate bypass of that predicate -
 * it exists so an operator can look at what is quarantined, and a
 * machine read path taking it would re-implement the filter it is meant
 * to defer to.
 */
function matchEntities(
  vault: string | null,
  queryTokens: ReadonlyArray<string>,
  entities: ExpansionReads,
): string[] {
  // No vault: no entity registry to match against (design D14).
  if (vault === null) return [];
  if (queryTokens.length === 0) return [];
  const wanted = new Set(queryTokens);
  let names: string[];
  try {
    names = entities
      .listEntities(vault)
      .filter((entity) =>
        entities.entityStatusInScope(entity.status, entities.ENTITY_STATUS_SCOPE.canonical),
      )
      .filter((entity) =>
        [entity.name, ...entity.aliases].some((label) =>
          tokenizeForExpansion(label).some((token) => wanted.has(token)),
        ),
      )
      .map((entity) => entity.name);
  } catch {
    return [];
  }
  return [...new Set(names)].toSorted();
}
