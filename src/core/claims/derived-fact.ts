/**
 * Derived-fact synthesis with premise provenance (Knowledge Provenance suite).
 *
 * A derived fact is a second-order conclusion ("because A and B, therefore C")
 * the calling agent reasons out from existing premise preferences. O2B is
 * provider-agnostic and runs no model: the agent supplies the conclusion and
 * names its premises; O2B owns the deterministic half - it validates that each
 * premise preference exists, then commits the derived fact as an unconfirmed
 * preference carrying a `deduced`/`inferred` provenance level and premise
 * wikilinks in `evidenced_by`. A conclusion drawn from a private premise is
 * private.
 *
 * Recall trusts an operator-stated rule above a machine-derived one; the
 * provenance level is what makes that ordering possible (see
 * provenance/provenance.ts and the recall trust-ordering helper).
 */

import type { RulePolicyPort } from "../brain/policy/index.ts";
import type {
  FrontmatterTierConflictError,
  mergeFrontmatterTiered,
} from "./entities/frontmatter-tier-merge.ts";
import type { loadSchemaPack } from "./schema-pack.ts";
import { vaultRelative } from "../path-safety.ts";
import type { PlatformDirsEnv } from "../paths/index.ts";
import { preferencePath } from "../brain/paths.ts";
import {
  DERIVED_FACT_SHAPE,
  DERIVED_FACT_SURFACE,
  assertResponseShape,
} from "../answers/response-shape.ts";
import { asProvenanceLevel, type ProvenanceLevel } from "../text/index.ts";
import { isoSecondAt, REMOTE_DENY_VISIBILITY_TOKEN } from "../paths/index.ts";
import { logRefsNamePrivatePage } from "../store/reference-privacy.ts";

export interface DeriveFactInput {
  readonly slug: string;
  readonly topic: string;
  readonly principle: string;
  /** Premise preference ids (`pref-<slug>` or bare `<slug>`), at least one. */
  readonly premises: readonly string[];
  /** Trust level of the derivation: `deduced` (entailed) or `inferred` (pattern). */
  readonly level: ProvenanceLevel;
}

/** The unconfirmed preference a derived fact writes, as the preference writer takes it. */
export interface DerivedPreferenceFields {
  readonly slug: string;
  readonly topic: string;
  readonly principle: string;
  readonly created_at: string;
  readonly unconfirmed_until: string;
  readonly status: "unconfirmed";
  readonly evidenced_by: ReadonlyArray<string>;
  readonly provenance: ProvenanceLevel;
  readonly visibility?: ReadonlyArray<string>;
}

/** The policy operations and the claims operations the preference write reads. */
export type DerivedPreferencePolicy = RulePolicyPort & {
  readonly loadSchemaPack: typeof loadSchemaPack;
  readonly mergeFrontmatterTiered: typeof mergeFrontmatterTiered;
  readonly FrontmatterTierConflictError: typeof FrontmatterTierConflictError;
};

/**
 * The memory reads and the preference write a derivation runs through.
 * Both belong to later modules (the memory pages and the rule lifecycle),
 * so the caller supplies them: `memoryPageExists` and `writePreference`.
 */
export interface DeriveFactHost {
  /** Whether the memory page at vault-relative `rel` exists (`memoryPageExists`). */
  readonly memoryPageExists: (vault: string, rel: string) => boolean;
  /** Write the derived preference (`writePreference`). */
  readonly writePreference: (
    vault: string,
    fields: DerivedPreferenceFields,
    options: {
      readonly configPath: string;
      readonly platformDirsEnv: PlatformDirsEnv;
      readonly policy: DerivedPreferencePolicy;
    },
  ) => unknown;
}

export interface DeriveFactOptions {
  /** The policy operations the preference write reads from its caller. */
  readonly policy: DerivedPreferencePolicy;
  readonly now: Date;
  /** Platform directories of the host, forwarded to the preference write. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The reads and the write the derivation runs through (required; see {@link DeriveFactHost}). */
  readonly host: DeriveFactHost;
  /**
   * Days a derived fact stays unconfirmed: `dream.unconfirmed_window_days`
   * of the vault settings, or its default when they cannot be read. The
   * caller reads it through the settings group of the policy module.
   */
  readonly unconfirmedWindowDays: number;
  /**
   * The visibility of the text the fact was taken from; the preference gets
   * it, and is private in any case when one of its premises is.
   */
  readonly visibility?: ReadonlyArray<string>;
  /**
   * Plugin config the writing agent's identity is resolved from when the
   * ownership gate stamps the new preference. Absent falls back to the
   * default config discovery; a surface running against a non-default
   * config passes its own.
   */
  /**
   * The vault-relative paths the caller may read. A premise preference it
   * may not read is refused exactly as a missing one is, before anything
   * is written. Absent, every preference counts.
   */
  readonly readable?: (rel: string) => boolean;
}

export interface DeriveFactResult {
  readonly id: string;
}

/** A derived-fact request failed validation; nothing was written. */
export class DeriveFactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeriveFactError";
  }
}

/**
 * Narrow an agent-supplied level to a derivation level. Shared by the payload
 * ingress and {@link deriveFact} so the rejection reads identically wherever
 * an unusable level arrives.
 */
function requireDerivationLevel(raw: unknown): ProvenanceLevel {
  const level = asProvenanceLevel(raw);
  if (level === null || level === "stated") {
    throw new DeriveFactError(
      `a derived fact must be 'deduced' or 'inferred', not ${JSON.stringify(raw)}`,
    );
  }
  return level;
}

/**
 * Ingress of the agent-authored derived-fact payload. The payload is checked
 * against the frozen derived-fact shape BEFORE any field is read, so a
 * structurally wrong premise list is refused by path rather than silently
 * stringified. A violation throws `ResponseShapeError` and nothing is written.
 */
export function parseDeriveFactInput(payload: unknown): DeriveFactInput {
  assertResponseShape(DERIVED_FACT_SURFACE, DERIVED_FACT_SHAPE, payload);
  const rec = payload as Record<string, unknown>;
  return {
    slug: rec["slug"] as string,
    topic: rec["topic"] as string,
    principle: rec["principle"] as string,
    premises: Object.freeze([...(rec["premises"] as ReadonlyArray<string>)]),
    level: requireDerivationLevel(rec["level"]),
  };
}

/** Strip a leading `pref-` so a premise can be given as an id or a bare slug. */
function premiseSlug(premise: string): string {
  const trimmed = premise.trim();
  return trimmed.startsWith("pref-") ? trimmed.slice("pref-".length) : trimmed;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/**
 * Commit a derived fact. Validates the level is a derivation (not `stated`)
 * and that every premise preference exists, then writes an unconfirmed
 * preference with the provenance level and premise wikilinks. Throws
 * {@link DeriveFactError} with no write on any validation failure, and a
 * `TypeError` when the required host is missing or partial or the config
 * path is missing.
 */
export function deriveFact(
  vault: string,
  input: DeriveFactInput,
  opts: DeriveFactOptions,
  configPath: string,
): DeriveFactResult {
  if (
    typeof opts?.host?.memoryPageExists !== "function" ||
    typeof opts.host.writePreference !== "function"
  ) {
    throw new TypeError("derived fact: the premise read and the preference write are required");
  }
  if (typeof configPath !== "string") {
    throw new TypeError("derived fact requires the config path from host or entry code");
  }
  if (
    typeof opts.unconfirmedWindowDays !== "number" ||
    !Number.isFinite(opts.unconfirmedWindowDays)
  ) {
    throw new TypeError("derived fact requires the unconfirmed window days from the caller");
  }
  const level = requireDerivationLevel(input.level);
  if (!input.slug.trim()) throw new DeriveFactError("derived fact missing slug");
  if (!input.topic.trim()) throw new DeriveFactError("derived fact missing topic");
  if (!input.principle.trim()) throw new DeriveFactError("derived fact missing principle");
  if (input.premises.length === 0) {
    throw new DeriveFactError("a derived fact must cite at least one premise");
  }

  const evidencedBy: string[] = [];
  for (const premise of input.premises) {
    const slug = premiseSlug(premise);
    if (!slug) throw new DeriveFactError("premise id must not be empty");
    const premisePath = preferencePath(vault, slug);
    if (
      !opts.host.memoryPageExists(vault, vaultRelative(premisePath, vault)) ||
      (opts.readable !== undefined && !opts.readable(vaultRelative(premisePath, vault)))
    ) {
      throw new DeriveFactError(`premise preference not found: ${JSON.stringify(premise)}`);
    }
    evidencedBy.push(`[[pref-${slug}]]`);
  }

  // The page names its premises and says what follows from them.
  const visibility = logRefsNamePrivatePage(vault, evidencedBy, undefined, configPath)
    ? [...new Set([...(opts.visibility ?? []), REMOTE_DENY_VISIBILITY_TOKEN])]
    : opts.visibility;

  const now = opts.now;
  opts.host.writePreference(
    vault,
    {
      slug: input.slug,
      topic: input.topic,
      principle: input.principle,
      created_at: isoSecondDate(now),
      unconfirmed_until: isoSecondDate(addDays(now, opts.unconfirmedWindowDays)),
      status: "unconfirmed",
      evidenced_by: evidencedBy,
      provenance: level,
      ...(visibility !== undefined ? { visibility } : {}),
    } satisfies DerivedPreferenceFields,
    {
      configPath,
      platformDirsEnv: opts.platformDirsEnv,
      policy: opts.policy,
    },
  );

  return { id: `pref-${input.slug.trim()}` };
}

function isoSecondDate(value: Date): string {
  if (!Number.isFinite(value.getTime())) value.toISOString();
  return isoSecondAt({ nowMs: value.getTime() });
}
