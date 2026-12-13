/**
 * The shape of a diagnostic signal, shared by the registry
 * (`registry.ts`), its readers and the repair driver
 * (`core/brain/diagnostics.ts`).
 */

/**
 * One diagnostics signal: an issue class plus the exact CLI command an
 * operator runs next to act on it. `autoRepairable` is true only when a
 * fixer of the repair driver (`core/brain/diagnostics.ts`) can safely,
 * idempotently repair the class.
 */
export interface DiagnosticSignal {
  /** Stable code: a doctor issue code, a fixer code, or an O3 source code. */
  readonly code: string;
  /** Short human label for the issue class. */
  readonly issueClass: string;
  /** Exact next command to run (a structural CLI string, never prose). */
  readonly nextCommand: string;
  /** True iff a fixer of the repair driver repairs the class. */
  readonly autoRepairable: boolean;
}
