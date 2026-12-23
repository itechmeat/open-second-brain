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
import type { BenchHost } from "../../core/search/index.ts";

/** The production host operations of a memory bench run. */
export async function benchHost(): Promise<BenchHost> {
  const {
    sessionFocusIsActive,
    scoreSessionFocusTarget,
    buildPackStamp,
    emitRecallTelemetry,
    recallTelemetryEnvelope,
  } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .groups("recallTelemetry", "focus", "packStamp");
  const { runJsonCommandBridge } = await import("../../core/reliability/command-bridge.ts");
  return {
    listAttentionFlows,
    evaluateAttentionFlow,
    packContext: (vault, opts) =>
      packContext(vault, opts, defaultConfigPath(), {
        sessionFocusIsActive,
        scoreSessionFocusTarget,
        buildPackStamp,
        emitRecallTelemetry,
        recallTelemetryEnvelope,
      }),
    extractPreCompactRecords,
    decideRecallInject: (prompt, retriever, options) =>
      decideRecallInject(prompt, retriever, options),
    runJudgeCommand: runJsonCommandBridge,
  };
}
