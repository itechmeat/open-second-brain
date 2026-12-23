import { BRAIN_LOG_EVENT_KIND } from "./log-event-kinds.ts";
import { normalizeSchemaToken, splitCompoundSchemaKey } from "../text/index.ts";

export const SCHEMA_VOCAB_CATEGORIES = Object.freeze([
  "preference_types",
  "signal_types",
  "page_types",
  "log_event_kinds",
] as const);

export type SchemaVocabularyCategory = (typeof SCHEMA_VOCAB_CATEGORIES)[number];

export interface BrainSchemaDeclarations {
  readonly preference_types?: ReadonlyArray<string>;
  readonly signal_types?: ReadonlyArray<string>;
  readonly page_types?: ReadonlyArray<string>;
  readonly log_event_kinds?: ReadonlyArray<string>;
}

export interface BrainSchemaVocabulary {
  readonly preference_types: ReadonlyArray<string>;
  readonly signal_types: ReadonlyArray<string>;
  readonly page_types: ReadonlyArray<string>;
  readonly log_event_kinds: ReadonlyArray<string>;
}

export class SchemaVocabularyError extends Error {
  readonly field: string;
  readonly token: unknown;

  constructor(field: string, token: unknown, message: string) {
    super(`${field}: ${message}`);
    this.name = "SchemaVocabularyError";
    this.field = field;
    this.token = token;
  }
}

const TOKEN_RE = /^[\p{L}][\p{L}\p{N}_-]*$/u;

export const DEFAULT_SCHEMA_VOCAB: BrainSchemaVocabulary = Object.freeze({
  preference_types: Object.freeze(["preference"]),
  signal_types: Object.freeze(["feedback"]),
  page_types: Object.freeze(["note"]),
  log_event_kinds: Object.freeze(Object.values(BRAIN_LOG_EVENT_KIND)),
});

export function validateSchemaDeclarations(
  declarations: BrainSchemaDeclarations | undefined | null,
): BrainSchemaDeclarations {
  if (declarations == null) return Object.freeze({});

  const normalized: Partial<Record<SchemaVocabularyCategory, ReadonlyArray<string>>> = {};
  for (const category of SCHEMA_VOCAB_CATEGORIES) {
    const values = declarations[category];
    if (values === undefined) continue;
    if (!Array.isArray(values)) {
      throw new SchemaVocabularyError(`schema.${category}`, values, "must be an array of tokens");
    }
    normalized[category] = Object.freeze(
      values.map((value, index) => validateSchemaToken(value, `schema.${category}[${index}]`)),
    );
  }

  return Object.freeze(normalized) as BrainSchemaDeclarations;
}

export function resolveSchemaVocabulary(
  declarations: BrainSchemaDeclarations | undefined | null = undefined,
): BrainSchemaVocabulary {
  const normalized = validateSchemaDeclarations(declarations);

  return Object.freeze({
    preference_types: mergeCategory(
      DEFAULT_SCHEMA_VOCAB.preference_types,
      normalized.preference_types,
    ),
    signal_types: mergeCategory(DEFAULT_SCHEMA_VOCAB.signal_types, normalized.signal_types),
    page_types: mergeCategory(DEFAULT_SCHEMA_VOCAB.page_types, normalized.page_types),
    log_event_kinds: mergeCategory(
      DEFAULT_SCHEMA_VOCAB.log_event_kinds,
      normalized.log_event_kinds,
    ),
  });
}

export function isKnownSchemaToken(
  vocab: BrainSchemaVocabulary,
  category: SchemaVocabularyCategory,
  token: string,
): boolean {
  const normalized = normalizeSchemaToken(token);
  return vocab[category].includes(normalized);
}

function mergeCategory(
  builtins: ReadonlyArray<string>,
  declared: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const token of [...builtins, ...(declared ?? [])]) {
    const normalized = normalizeSchemaToken(token);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    merged.push(normalized);
  }
  return Object.freeze(merged);
}

export function validateSchemaToken(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new SchemaVocabularyError(field, value, "must be a string token");
  }
  const normalized = normalizeSchemaToken(value);
  if (!TOKEN_RE.test(normalized)) {
    throw new SchemaVocabularyError(
      field,
      value,
      "must start with a letter and contain only letters, numbers, underscores, or hyphens",
    );
  }
  return normalized;
}

// Frontmatter field tiers: the four-level model and the built-in tier map.
export const FRONTMATTER_TIERS = Object.freeze(["identity", "system", "business", "user"] as const);

export type FrontmatterTier = (typeof FRONTMATTER_TIERS)[number];

/** The part of a schema pack the tier resolution reads. */
export interface TierPack {
  readonly frontmatter_tiers: Readonly<
    Record<string, Readonly<Record<string, FrontmatterTier>> | undefined>
  >;
}

/**
 * Built-in tier defaults for framework-owned kinds, grounded in the
 * fields the writers actually emit (preference.ts, entities/registry,
 * signal.ts, dead-ends.ts). Fields not listed here fall through to
 * the `_`-prefix system rule, then to `user`.
 */
export const DEFAULT_TIER_MAP: Readonly<Record<string, Readonly<Record<string, FrontmatterTier>>>> =
  Object.freeze({
    "brain-preference": Object.freeze<Record<string, FrontmatterTier>>({
      kind: "identity",
      id: "identity",
      created_at: "system",
      unconfirmed_until: "system",
      topic: "business",
      principle: "business",
      scope: "business",
      tags: "business",
      aliases: "business",
      supersedes: "business",
      // Legacy unprefixed Group C names (pre-§24). System tier so a
      // tier-merging rewrite drops them instead of preserving a stale
      // copy beside the `_`-prefixed field the writer emits today.
      status: "system",
      confirmed_at: "system",
      evidenced_by: "system",
      applied_count: "system",
      violated_count: "system",
      last_evidence_at: "system",
      confidence: "system",
      confidence_value: "system",
    }),
    "brain-retired": Object.freeze<Record<string, FrontmatterTier>>({
      kind: "identity",
      id: "identity",
      created_at: "system",
      retired_at: "system",
    }),
    // Derived cluster notes (link-recall-intelligence, t_4ba927ec):
    // fully framework-owned and regenerated every run, so every field
    // is system except the identity pair.
    "brain-cluster": Object.freeze<Record<string, FrontmatterTier>>({
      kind: "identity",
      cluster: "identity",
      generated_at: "system",
      size: "system",
      density: "system",
      members: "system",
    }),
    "brain-signal": Object.freeze<Record<string, FrontmatterTier>>({
      kind: "identity",
      id: "identity",
      created_at: "system",
      agent: "system",
      topic: "business",
      signal: "business",
      scope: "business",
    }),
    "brain-entity": Object.freeze<Record<string, FrontmatterTier>>({
      kind: "identity",
      entity_id: "identity",
      category: "identity",
      created_at: "system",
      updated_at: "system",
      status: "system",
      source_agent: "system",
      name: "business",
      aliases: "business",
      confidence: "business",
    }),
    "brain-dead-end": Object.freeze<Record<string, FrontmatterTier>>({
      kind: "identity",
      id: "identity",
      created_at: "system",
      agent: "system",
    }),
  });

/**
 * Resolve one field's tier: pack override > built-in default >
 * `_`-prefix system rule (framework kinds only) > `user`.
 */
export function resolveFieldTier(pack: TierPack, kind: string, field: string): FrontmatterTier {
  const packKind = pack.frontmatter_tiers[kind];
  const override =
    packKind !== undefined && Object.hasOwn(packKind, field) ? packKind[field] : undefined;
  if (override !== undefined) return override;
  const isFrameworkKind = DEFAULT_TIER_MAP[kind] !== undefined || packKind !== undefined;
  if (!isFrameworkKind) return "user";
  const builtins = DEFAULT_TIER_MAP[kind];
  const builtin =
    builtins !== undefined && Object.hasOwn(builtins, field) ? builtins[field] : undefined;
  if (builtin !== undefined) return builtin;
  if (field.startsWith("_")) return "system";
  return "user";
}

/**
 * Every field of a kind with a declared non-`user` tier (pack
 * overrides merged over built-ins). The drift check walks this map;
 * `user`-tier overrides are omitted because they need no protection.
 */
export function tieredFieldsForKind(pack: TierPack, kind: string): Record<string, FrontmatterTier> {
  const out: Record<string, FrontmatterTier> = {};
  for (const [field, tier] of Object.entries(DEFAULT_TIER_MAP[kind] ?? {})) out[field] = tier;
  for (const [field, tier] of Object.entries(pack.frontmatter_tiers[kind] ?? {})) {
    if (tier === "user") delete out[field];
    else out[field] = tier;
  }
  return out;
}
