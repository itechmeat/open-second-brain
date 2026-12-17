import { defaultConfigPath } from "../../core/config.ts";
/**
 * The delivery operations the memory benchmark drives, built by entry code
 * (`benchHost`) so the bench phases in `core/bench` import no later domain
 * module.
 */

import { evaluateAttentionFlow, listAttentionFlows } from "../../core/brain/attention-flows.ts";
import { packContext } from "../../core/brain/context-pack.ts";
import { extractPreCompactRecords } from "../../core/brain/pre-compact-extract.ts";
import { decideRecallInject } from "../../core/brain/recall-inject.ts";
import type { BenchHost } from "../../core/bench/phases.ts";

/** The production host operations of a memory bench run. */
export function benchHost(): BenchHost {
  return {
    listAttentionFlows,
    evaluateAttentionFlow,
    packContext: (vault, opts) => packContext(vault, opts, defaultConfigPath()),
    extractPreCompactRecords,
    decideRecallInject: (prompt, retriever, options) =>
      decideRecallInject(prompt, retriever, options),
  };
}
