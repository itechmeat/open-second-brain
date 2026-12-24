/**
 * Shared plumbing of the advisory decision-model uses (issue #213, Parts
 * 5 and 6: `dedup`, `tension`, `labels`).
 *
 * An advisory use annotates a proposal the deterministic code already
 * made with a verdict and its probabilities. It never writes to the
 * vault, never hides a proposal and never blocks an answer: on any
 * failure its field is simply absent.
 *
 * This module only resolves the configuration for a vault and a side of
 * a pair from a page on disk; the request itself goes through
 * `runDecision`.
 */

import { readFileSync } from "node:fs";

import { discoverConfigAt } from "../paths/index.ts";
import { declaresVisibilityUnclearly, remoteDenyVisibilityTokens } from "../paths/index.ts";
import { privateRegionTexts } from "../redactor.ts";
import { parseFrontmatterText } from "../vault.ts";
import { decisionModelModeFor, resolveDecisionModelConfig } from "./config.ts";
import { decisionTextLeavesMachine, type TextDestination } from "./state.ts";
import type { ResolvedDecisionModelConfig } from "./config-types.ts";
import type { DecisionModelUse, DecisionProvider } from "./contract.ts";
import type { OwnerProtection } from "../brain/secrets/index.ts";
import type { PlatformDirsEnv } from "../paths/index.ts";
import type { ResolveDecisionSecret } from "./config-types.ts";

/** Injection points shared by every advisory use (tests pass a fake). */
export interface AdvisoryDecisionOptions {
  /** Owner protection for the config resolution's custody reads. */
  readonly protectToOwner: OwnerProtection;
  /** Platform directories of the host, for the measured-tune mark reader. */
  readonly markSource: PlatformDirsEnv | null;
  /** A resolved config; defaults to the operator config for the vault. */
  readonly config?: ResolvedDecisionModelConfig | null;
  /** The operator config file the caller was started against. */
  readonly configPath: string;
  readonly provider?: DecisionProvider;
  /** The caller's environment; required, with no process fallback. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The named-secret resolve supplied beside the environment. */
  readonly resolveSecret: ResolveDecisionSecret;
  /** The thresholds store path; null disables the store. */
  readonly thresholdsPath: string | null;
}

/**
 * The decision config for `vault`, never throwing for a well-formed call:
 * an unreadable config file is treated as no config (the use stays off). A
 * missing required input throws a TypeError naming it.
 */
export function advisoryDecisionConfig(
  vault: string,
  opts: AdvisoryDecisionOptions,
  configPath: string,
): ResolvedDecisionModelConfig | null {
  if (opts === null || typeof opts !== "object") {
    throw new TypeError("advisoryDecisionConfig requires env from the caller");
  }
  if (opts.env === null || typeof opts.env !== "object") {
    throw new TypeError("advisoryDecisionConfig requires env from the caller");
  }
  if (opts.thresholdsPath !== null && typeof opts.thresholdsPath !== "string") {
    throw new TypeError("advisoryDecisionConfig requires thresholdsPath from the caller");
  }
  if (
    opts.markSource !== null &&
    (opts.markSource === undefined || typeof opts.markSource !== "object")
  ) {
    throw new TypeError("advisoryDecisionConfig requires markSource from the caller");
  }
  if (typeof opts.resolveSecret !== "function") {
    throw new TypeError("advisoryDecisionConfig requires resolveSecret from the caller");
  }
  if (typeof opts.protectToOwner !== "function") {
    throw new TypeError("advisoryDecisionConfig requires protectToOwner from the caller");
  }
  if (typeof configPath !== "string" || configPath === "") {
    throw new TypeError("advisoryDecisionConfig requires configPath from the caller");
  }
  if (typeof opts.configPath !== "string" || opts.configPath === "") {
    throw new TypeError("advisoryDecisionConfig requires configPath from the caller");
  }
  if (opts.config !== undefined) return opts.config;
  let data: Readonly<Record<string, string>>;
  try {
    data = discoverConfigAt(opts.configPath).data;
  } catch {
    return null;
  }
  return resolveDecisionModelConfig(
    {
      config: data,
      vault,
      protectToOwner: opts.protectToOwner,
      markSource: opts.markSource,
      resolveSecret: opts.resolveSecret,
      env: opts.env as NodeJS.ProcessEnv,
      thresholdsPath: opts.thresholdsPath,
    },
    configPath,
  );
}

/** Whether `use` would run at all under `cfg` (anything but `off`). */
export function advisoryUseActive(
  cfg: ResolvedDecisionModelConfig | null,
  use: DecisionModelUse,
): boolean {
  return decisionModelModeFor(cfg, use) !== "off";
}

/** Privacy facts about the page one side of a pair comes from. */
export interface PageEgressFacts {
  /** Visibility tokens, or null when the page could not be read. */
  readonly visibility: ReadonlyArray<string> | null;
  /** The page's own `<private>` regions, or null when unreadable. */
  readonly privateRegions: ReadonlyArray<string> | null;
  /**
   * Whether a sentence another page repeats from this one may be sent. A
   * copy does not say where on the page it stood, so a page with a private
   * region gives none to a model on another machine.
   */
  readonly quotable: boolean;
}

const UNREADABLE: PageEgressFacts = Object.freeze({
  visibility: null,
  privateRegions: null,
  quotable: false,
});

/**
 * What of the page at `absPath` may be sent to the model `to` names; without
 * one the text is taken to leave the machine.
 * Anything that cannot be read resolves to null facts, which the state
 * builder never sends, and so does a page whose visibility cannot be told
 * when the text leaves the machine. `stored` is the text of a page the store
 * holds, which has no file.
 */
export function pageEgressFacts(
  absPath: string | null,
  to: TextDestination | null = null,
  stored?: string,
): PageEgressFacts {
  if (absPath === null) return UNREADABLE;
  try {
    const text = stored ?? readFileSync(absPath, "utf8");
    const [meta] = parseFrontmatterText(text);
    const leaves = decisionTextLeavesMachine(to);
    if (leaves && declaresVisibilityUnclearly(text)) return UNREADABLE;
    const privateRegions = privateRegionTexts(text);
    // The tokens fold in an informal privacy marker's reservation
    // (paths/privacy-markers.ts), so a marker-only page cannot leave.
    return {
      visibility: remoteDenyVisibilityTokens(meta),
      privateRegions,
      quotable: !leaves || privateRegions.length === 0,
    };
  } catch {
    return UNREADABLE;
  }
}
