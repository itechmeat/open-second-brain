/**
 * The two structural repairs the lint consolidation pass
 * (`core/brain/lint-consolidate.ts`) performs, spelled once. They are also
 * the codes the applier capability table publishes for that pass and the
 * codes the diagnostic signal registry (`registry.ts`) registers, and the
 * capability test binds the two together.
 */
export const LINT_CONSOLIDATE_KIND = Object.freeze({
  mergedLink: "fix-merged-link",
  staleStableDemotion: "demote-stale-stable",
} as const);
