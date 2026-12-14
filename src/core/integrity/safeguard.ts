/**
 * The cooperative deadline shape a long-running operation carries: the
 * checkpoint its loops call at their natural boundaries.
 *
 * The interface only. Creating a safeguard (its budgets, its config
 * keys, its abort signal) stays with the policy module
 * (`brain/safeguard.ts`), which takes this type from here and re-exports
 * it, so a kernel reader that checkpoints against a safeguard (the
 * dedup index walk) need not reach up into policy for the shape.
 */

export interface Safeguard {
  /** Throws when the deadline has passed or the operation was aborted. */
  checkpoint(): void;
  /** The active budget, or null when the deadline is disabled. */
  readonly timeoutMs: number | null;
  /** The operation this guard protects (for error reporting). */
  readonly operation: string;
}
