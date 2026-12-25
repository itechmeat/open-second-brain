/**
 * `o2b search` subcommand dispatcher.
 *
 * Routes the Brain Search verbs (design doc §8) to thin wrappers over
 * `src/core/search/*`. The core modules own all I/O; each verb handler
 * lives in `./search/verbs/<name>.ts` and only parses flags, resolves the
 * vault, shapes exit codes, and renders either human-readable or JSON
 * output. This file dispatches, loading the file of the verb that runs and
 * no other, and maps thrown errors onto exit codes.
 *
 * Shared parse/validate/config plumbing lives in `./search/helpers.ts`,
 * which is the single barrel every verb imports it through.
 */

import { SafeguardTimeoutError } from "../core/brain/policy/index.ts";
import { SearchError } from "../core/search/index.ts";
import { CliError } from "./argparse.ts";

const KNOWN_VERBS = new Set([
  "query",
  "expand",
  "index",
  "reindex",
  "status",
  "check",
  "focus",
  "feedback",
  "weights",
  "provider",
  "rerank-provider",
  "rerank-fit",
  "rerank-eval",
  "plan",
  "restamp",
  "set-aside",
  "schema",
  "watch",
  "vector-backfill",
  "event-anchor-backfill",
  "properties",
  "comments",
]);

export async function handleSearchSubcommand(argv: ReadonlyArray<string>): Promise<number> {
  // First positional is verb iff it matches a known verb. Otherwise the
  // default verb is `query` and the positional is the query string.
  let verb = "query";
  let rest = argv;
  if (argv.length > 0 && KNOWN_VERBS.has(argv[0]!)) {
    verb = argv[0]!;
    rest = argv.slice(1);
  }

  try {
    switch (verb) {
      case "query":
        return await (await import("./search/verbs/query.ts")).cmdSearchQuery(rest);
      case "expand":
        return await (await import("./search/verbs/expand.ts")).cmdSearchExpand(rest);
      case "index":
        return await (await import("./search/verbs/indexing.ts")).cmdSearchIndex(rest);
      case "reindex":
        return await (await import("./search/verbs/indexing.ts")).cmdSearchReindex(rest);
      case "watch":
        return await (await import("./search/verbs/watch.ts")).cmdSearchWatch(rest);
      case "status":
        return await (await import("./search/verbs/status.ts")).cmdSearchStatus(rest);
      case "check":
        return await (await import("./search/verbs/check.ts")).cmdSearchCheck(rest);
      case "focus":
        return await (await import("./search/verbs/focus.ts")).cmdSearchFocus(rest);
      case "feedback":
        return await (await import("./search/verbs/learned-weights.ts")).cmdSearchFeedback(rest);
      case "weights":
        return await (await import("./search/verbs/learned-weights.ts")).cmdSearchWeights(rest);
      case "provider":
        return await (await import("./search/verbs/provider-registry.ts")).cmdSearchProvider(rest);
      case "rerank-provider":
        return await (
          await import("./search/verbs/provider-registry.ts")
        ).cmdSearchRerankProvider(rest);
      case "rerank-fit":
        return await (await import("./search/verbs/rerank-fit.ts")).cmdSearchRerankFit(rest);
      case "rerank-eval":
        return await (await import("./search/verbs/rerank-eval.ts")).cmdSearchRerankEval(rest);
      case "plan":
        return await (await import("./search/verbs/plan.ts")).cmdSearchPlan(rest);
      case "restamp":
        return await (await import("./search/verbs/restamp.ts")).cmdSearchRestamp(rest);
      case "set-aside":
        return await (await import("./search/verbs/set-aside.ts")).cmdSearchSetAside(rest);
      case "schema":
        return await (await import("./search/verbs/schema-export.ts")).cmdSearchSchema(rest);
      case "vector-backfill":
        return await (
          await import("./search/verbs/vector-backfill.ts")
        ).cmdSearchVectorBackfill(rest);
      case "event-anchor-backfill":
        return await (
          await import("./search/verbs/event-anchor-backfill.ts")
        ).cmdSearchEventAnchorBackfill(rest);
      case "properties":
        return await (await import("./search/verbs/annotations.ts")).cmdSearchProperties(rest);
      case "comments":
        return await (await import("./search/verbs/annotations.ts")).cmdSearchComments(rest);
      default:
        process.stderr.write(`error: unknown search verb: ${verb}\n`);
        return 2;
    }
  } catch (e) {
    if (e instanceof CliError) {
      process.stderr.write(`error: ${e.message}\n`);
      return 2;
    }
    if (e instanceof SafeguardTimeoutError) {
      // Operational failure with a precise cause: the cooperative
      // deadline tripped at a checkpoint (t_06784b8d). Search verbs
      // report errors as stderr text regardless of --json, so the
      // timeout follows the same convention.
      process.stderr.write(`error: ${e.message} [SAFEGUARD_TIMEOUT]\n`);
      return 1;
    }
    if (e instanceof SearchError) {
      process.stderr.write(`error: ${e.message} [${e.code}]\n`);
      return e.code === "INVALID_INPUT" ? 2 : 1;
    }
    process.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
}
