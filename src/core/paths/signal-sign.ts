/**
 * The sign of a brain signal, in the paths kernel beside the brain types
 * that are planned into it; the stance primitives derive it from prose and
 * the brain types keep exporting it.
 */

export const BRAIN_SIGNAL_SIGN = {
  positive: "positive",
  negative: "negative",
} as const;
export type BrainSignalSign = (typeof BRAIN_SIGNAL_SIGN)[keyof typeof BRAIN_SIGNAL_SIGN];
