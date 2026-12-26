/**
 * The resolved decision-model config shape, split out from `config.ts` so
 * modules that only name the type (the search config) do not import the
 * resolver and its endpoint validation.
 */

import type { DecisionCallOrigin, DecisionModelMode, DecisionModelUse } from "./contract.ts";
import type { DecisionModelAdapter } from "./presets.ts";
import type { OwnerProtection } from "../brain/secrets/index.ts";

/**
 * The named-secret resolve the caller supplies beside the environment. It
 * has the signature the custody resolver already has, so composition, hooks,
 * scripts and host code pass the function they import.
 */
export type ResolveDecisionSecret = (
  vault: string | null,
  value: string,
  protectToOwner: OwnerProtection,
) => string;

/**
 * Why the feature is (not) active. Only `active` ever builds a state or
 * sends a request.
 */
export type DecisionModelStatus =
  /** `decision_model_enabled` is not "true" (the default). */
  | "disabled"
  /**
   * Enabled, but the named env var is unset or empty (and the endpoint is
   * not a loopback server whose preset makes the key optional).
   */
  | "no_key"
  /** Enabled with a key, but this vault's `_brain.yaml` opted out. */
  | "disabled_by_vault"
  /** Enabled, but a value is invalid; `errors` names each key. */
  | "invalid"
  | "active";

export type DecisionModelUses = Readonly<Record<DecisionModelUse, DecisionModelMode>>;

/**
 * One entry of the provider chain (`decision_model_providers`, issue
 * #264): a preset resolved against its own defaults, with the endpoint
 * override keys applied to the first entry only. The top-level fields of
 * {@link ResolvedDecisionModelConfig} mirror the FIRST entry, so readers
 * written for the single-provider era keep working unchanged.
 */
export interface ResolvedDecisionProvider {
  /** The preset name, as configured. */
  readonly name: string;
  readonly adapter: DecisionModelAdapter;
  readonly baseUrl: string | null;
  readonly model: string | null;
  /** NAME of the env var holding this entry's key; never the value. */
  readonly envKey: string | null;
  readonly keyPresent: boolean;
  /** False only for a loopback server whose preset makes the key optional. */
  readonly keyRequired: boolean;
  readonly maxStateTokens: number;
  readonly maxChoiceOptions: number;
  readonly calibrated: boolean;
  readonly inputPriceUsdPerMtok: number | null;
  readonly outputPriceUsdPerMtok: number | null;
  /** The threshold profile this entry's answers are held to; null when unknown. */
  readonly thresholdProfile: string | null;
  readonly licenceNote: string | null;
  /** Who processes the data; null when no preset resolves. */
  readonly processor: string | null;
  /**
   * The effective per-use modes held to THIS entry's thresholds: an
   * `enforce` setting without tuned thresholds for this entry's model is
   * `shadow` here.
   */
  readonly uses: DecisionModelUses;
  /** Uses configured `enforce` that run as `shadow` on this entry. */
  readonly shadowOnlyUses: ReadonlyArray<DecisionModelUse>;
}

export interface ResolvedDecisionModelConfig {
  readonly status: DecisionModelStatus;
  /** Config errors, each naming its key. Non-empty only when `invalid`. */
  readonly errors: ReadonlyArray<string>;
  /** Advisory notes for the diagnostics (never printed by hot paths). */
  readonly notes: ReadonlyArray<string>;
  readonly enabled: boolean;
  readonly provider: string | null;
  readonly adapter: DecisionModelAdapter;
  readonly baseUrl: string | null;
  readonly model: string | null;
  /**
   * The ordered provider chain (`decision_model_providers`), first entry
   * first. Absent on configs built before the chain existed (hand-built
   * test configs); {@link resolvedProviderEntries} then derives the
   * single implied entry from the top-level fields.
   */
  readonly providers?: ReadonlyArray<ResolvedDecisionProvider>;
  /** NAME of the env var holding the key; never the key. */
  readonly envKey: string | null;
  readonly keyPresent: boolean;
  /**
   * False only for a loopback server whose preset makes the key optional
   * (`laya` and `openjev` on localhost): the request is then
   * sent without an `authorization` header when no key is set. Absent
   * means true.
   */
  readonly keyRequired?: boolean;
  readonly allowInsecureHttp: boolean;
  readonly timeoutMs: number;
  /** The text of the owner's declared patterns; private, printed nowhere. */
  readonly declaredList: string | undefined;
  readonly hookBudgetMs: number;
  readonly maxStateTokens: number;
  /**
   * Most options one `choice` question may carry on this route, enforced
   * client-side: a larger question degrades with `budget` unless the use
   * splits it. Absent means the wire maximum (255).
   */
  readonly maxChoiceOptions?: number;
  /**
   * The effective per-use modes. An `enforce` setting on a use whose
   * thresholds are not tuned for {@link thresholdProfile} is `shadow` here;
   * {@link configuredUses} keeps what the operator wrote.
   */
  readonly uses: DecisionModelUses;
  /**
   * The uses as configured, whatever the status. Diagnostics only: shows
   * what would run once the feature is active. Never consulted by a use.
   */
  readonly configuredUses: DecisionModelUses;
  readonly dailyCostGateUsd: number;
  /** USD per million input tokens for routes that report no cost; null when unknown. */
  readonly inputPriceUsdPerMtok: number | null;
  /**
   * USD per million output tokens. Read only for `llm-emulation`, whose
   * cost is unknown unless both prices are set. Absent means null.
   */
  readonly outputPriceUsdPerMtok?: number | null;
  readonly allowUncalibrated: boolean;
  readonly calibrated: boolean;
  /**
   * The threshold profile (`questions.ts`) answers are held to; null when
   * unknown, in which case no use enforces. Absent is treated as unknown by
   * the resolver's own downgrade only; hand-built configs keep their modes.
   */
  readonly thresholdProfile?: string | null;
  /** Uses configured `enforce` that run as `shadow` for want of tuned thresholds. */
  readonly shadowOnlyUses?: ReadonlyArray<DecisionModelUse>;
  /**
   * The topic and agent-context uses opted in for private-record egress
   * to a hosted provider (`decision_model_private_uses`). Absent means
   * empty.
   */
  readonly privateHostedUses?: ReadonlyArray<DecisionModelUse>;
  /** Licence restriction note for the diagnostics; null when none. */
  readonly licenceNote?: string | null;
  /** Who processes the data, for the diagnostics. */
  readonly processor: string | null;
  /** The vault whose `_brain.yaml` was consulted and where records go; null when none. */
  readonly vault: string | null;
  /**
   * The thresholds store this resolution reads (`decision-thresholds.json`
   * beside the config), null when the store is disabled. The uses compare
   * their answers against the values stored there for the answering
   * model. Absent (hand-built configs) means no store: built-in values.
   */
  readonly thresholdsPath?: string | null;
  /**
   * Set by a caller that runs requests outside an ordinary use (the rerank
   * eval gate); stamped on each record. Never set by the resolver.
   */
  readonly recordOrigin?: DecisionCallOrigin;
}
