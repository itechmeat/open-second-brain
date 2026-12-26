/**
 * The codegraph check and report for a process that answers others while
 * the partner program runs: the steps, the limit and the results of
 * `codegraph.ts` and `codegraph-report.ts`, with each question awaited. The
 * shared MCP server serves every session on one thread, so a partner that
 * hangs may keep only its own caller waiting.
 */

import { awaitCommand, awaitSteps } from "../../reliability/command-bridge.ts";
import { callerEnv, callerSpawnCwd } from "../../runtime/index.ts";
import type { CheckResult } from "../../types.ts";
import {
  CODEGRAPH_CLI,
  CODEGRAPH_PARTNER_TIMEOUT_MS,
  codegraphCheckSteps,
  PARTNER_ARGS,
  readStatusRun,
  reportsProjectPathSupport,
  statusFault,
  type CodegraphCheckOptions,
  type PartnerRun,
  type PartnerSteps,
} from "./codegraph.ts";
import {
  codegraphReportSteps,
  type CodegraphReport,
  type CodegraphReportOptions,
} from "./codegraph-report.ts";

/** The most the partner may write; its status is a few hundred bytes. */
const MAX_PARTNER_OUTPUT_BYTES = 64 * 1024 * 1024;

function runPartner(args: ReadonlyArray<string>, timeoutMs: number): Promise<PartnerRun> {
  return awaitCommand({
    command: CODEGRAPH_CLI.bin,
    args,
    // Without support for a path the partner reports the project of its folder.
    ...callerSpawnCwd(),
    env: callerEnv(),
    timeoutMs,
    maxOutputBytes: MAX_PARTNER_OUTPUT_BYTES,
  });
}

function awaitAnswers<T>(steps: PartnerSteps<T>, timeoutMs: number): Promise<T> {
  return awaitSteps(steps, (question) =>
    question.ask === "status"
      ? runPartner([...PARTNER_ARGS.status, question.projectPath], timeoutMs)
          .then((run) => readStatusRun(run, timeoutMs))
          .catch(statusFault)
      : runPartner(PARTNER_ARGS.help, timeoutMs).then(reportsProjectPathSupport, () => false),
  );
}

/** `checkCodegraph`, awaited. */
export function checkCodegraphAwaited(
  opts: CodegraphCheckOptions,
  timeoutMs: number = CODEGRAPH_PARTNER_TIMEOUT_MS,
): Promise<CheckResult | null> {
  return awaitAnswers(codegraphCheckSteps(opts), timeoutMs);
}

/** `buildCodegraphReport`, awaited. */
export function buildCodegraphReportAwaited(
  opts: CodegraphReportOptions,
  timeoutMs: number = CODEGRAPH_PARTNER_TIMEOUT_MS,
): Promise<CodegraphReport> {
  return awaitAnswers(codegraphReportSteps(opts), timeoutMs);
}
