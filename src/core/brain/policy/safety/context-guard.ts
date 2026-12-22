import { maskPromptInjection } from "../../../text/index.ts";
import type { ContextGuardSource, ContextSafetyReason } from "../../../text/index.ts";
import { wrapUntrustedSource } from "../untrusted-source.ts";

export { CONTEXT_GUARD_PLACEHOLDER } from "../../../text/index.ts";

/**
 * The guard of a snippet that enters model context. The pure detector (the
 * pattern tables, the text and metadata detection and the placeholder)
 * lives in kernel text code (`core/text/untrusted-source.ts`), where the
 * knowledge packs read it too; this file adds the trusted and the
 * delimiting mode and the safety report.
 */

export interface ContextSafetyReport {
  readonly filtered: boolean;
  readonly trusted: boolean;
  readonly reasons: ReadonlyArray<ContextSafetyReason>;
}

export interface ContextGuardOptions {
  readonly source?: ContextGuardSource;
  readonly trust?: "trusted-instruction";
  /**
   * Language-agnostic structural containment (Unit 1). When true, an
   * untrusted snippet is wrapped in a provenance-carrying
   * `<untrusted_source>` delimiter and structurally neutralized instead
   * of being matched against the English-only injection blocklist and
   * blanked to a placeholder. Lossless: the content survives as
   * delimited data the model is told to treat as untrusted, and the
   * treatment is identical for every human language. Default off, so a
   * caller that does not opt in is byte-identical to the legacy guard.
   */
  readonly delimitUntrusted?: boolean;
  /**
   * Vault-relative provenance path stamped into the delimiter when
   * {@link delimitUntrusted} is set. Separate from `source.path` (which
   * may be an absolute on-disk path used in safety reasons) so enabling
   * structural mode never alters the legacy reason payload.
   */
  readonly provenancePath?: string;
}

export interface GuardedContextSnippet {
  readonly safeText: string;
  readonly filtered: boolean;
  readonly trusted: boolean;
  readonly reasons: ReadonlyArray<ContextSafetyReason>;
}

export function contextSafetyReport(
  snippet: GuardedContextSnippet,
): ContextSafetyReport | undefined {
  if (!snippet.filtered && !snippet.trusted) return undefined;
  return Object.freeze({
    filtered: snippet.filtered,
    trusted: snippet.trusted,
    reasons: snippet.reasons,
  });
}

export function guardBrainContextSnippet(
  text: string,
  opts: ContextGuardOptions = {},
): GuardedContextSnippet {
  if (opts.trust === "trusted-instruction") {
    return Object.freeze({
      safeText: text,
      filtered: false,
      trusted: true,
      reasons: Object.freeze([]),
    });
  }

  // Structural containment (Unit 1): wrap-and-neutralize instead of the
  // English-only blocklist. Language-agnostic and lossless - the content
  // is preserved as delimited data rather than blanked out.
  if (opts.delimitUntrusted) {
    return Object.freeze({
      safeText: wrapUntrustedSource(text, { path: opts.provenancePath ?? opts.source?.path ?? "" }),
      filtered: false,
      trusted: false,
      reasons: Object.freeze([]),
    });
  }

  const { safeText, reasons } = maskPromptInjection(text, opts.source);
  return Object.freeze({ safeText, filtered: reasons.length > 0, trusted: false, reasons });
}
