import { defaultConfigPath } from "../../core/config.ts";
/**
 * The delivery operations the memory benchmark drives, built by entry code
 * (`benchHost`) so the bench phases in `core/bench` import no later domain
 * module.
 */

import { evaluateAttentionFlow, listAttentionFlows } from "../../core/delivery/attention-flows.ts";
import { packContext } from "../../core/delivery/context-pack.ts";
import { extractPreCompactRecords } from "../../core/delivery/pre-compact-extract.ts";
import { decideRecallInject } from "../../core/delivery/recall-inject.ts";
import type { BenchHost } from "../../core/search/bench/phases.ts";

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
