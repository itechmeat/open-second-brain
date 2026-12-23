import { boardStoreSource } from "../../../core/maintenance/board-store.ts";
import "../../../core/maintenance/board-dream-work.ts";
import { defaultConfigPath } from "../../../core/config.ts";
import { resolveLinkOutputFormat } from "../../../core/config.ts";
import {
  captureReportDelta,
  renderReportDelta,
  reportSnapshotsEnabled,
} from "../../../core/brain/temporal/report-snapshot.ts";
import { isoDate } from "../../../core/paths/index.ts";
import { MissingOperationError } from "../../../core/paths/index.ts";
import { renderDigest } from "../../../core/delivery/digest.ts";
import type { RenderDigestOptions } from "../../../core/delivery/digest-types.ts";
import {
  brainVerbContext,
  backlinkIndexOperation,
  mergedLinkOperations,
  parse,
  openRulePolicy,
} from "../helpers.ts";
import { fail } from "../../output.ts";
import { parseOptionalIsoDate } from "../../coerce.ts";
import { storePagesIn } from "../../../core/rules/memory-pages.ts";

export function parseWindow(raw: string): number {
  const m = /^(\d+)(?:d)?$/.exec(raw);
  if (!m) throw new Error(`invalid --window value: ${raw} (expected Nd or N, e.g. 7d)`);
  const n = parseInt(m[1]!, 10);
  if (n <= 0) throw new Error(`invalid --window value: ${raw} (must be positive)`);
  return n;
}

export async function cmdBrainDigest(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    since: { type: "string" },
    until: { type: "string" },
    window: { type: "string" },
    json: { type: "boolean" },
    "silent-if-empty": { type: "boolean" },
  });
  const { config, vault } = brainVerbContext(flags);

  const { value: parsedSinceDate, error: sinceErr } = parseOptionalIsoDate(flags, "since");
  if (sinceErr) return fail(sinceErr);
  let sinceDate = parsedSinceDate;
  const { value: untilDate, error: untilErr } = parseOptionalIsoDate(flags, "until");
  if (untilErr) return fail(untilErr);
  if (flags["window"]) {
    if (flags["since"]) {
      return fail("--since and --window are mutually exclusive");
    }
    let windowDays: number;
    try {
      windowDays = parseWindow(String(flags["window"]));
    } catch (e) {
      process.stderr.write(`error: ${(e as Error).message}\n`);
      return 2;
    }
    const until = untilDate ?? new Date();
    sinceDate = new Date(until.getTime() - windowDays * 24 * 60 * 60 * 1000);
  }
  const { openTopics } = await import("../../../core/topics/index.ts");
  const { loadTopicReviewOperations, readTopicReview, renderTopicReview } =
    await openTopics().review();
  const { openDream } = await import("../../../core/dream/index.ts");
  const { dreamWorkOperation } = await openDream().queue();
  const opts: RenderDigestOptions = {
    policy: {
      ...(await openRulePolicy()),
      ...(await backlinkIndexOperation()),
      ...(await mergedLinkOperations()),
    },
    storePagesIn,
    topicReview: {
      readTopicReview,
      renderTopicReview,
      dreamWorkOperation,
      ...(await loadTopicReviewOperations()),
    },
    ...(sinceDate ? { since: sinceDate } : {}),
    ...(untilDate ? { until: untilDate } : {}),
    format: flags["json"] ? "json" : "markdown",
    linkOutputFormat: resolveLinkOutputFormat(config),
    ...(config !== undefined ? { configPath: config } : {}),
    // The CLI's text is read by a person (change task-board, review of WP12, ruling 4).
    boardReader: "person",
    boardStore: await boardStoreSource(config),
  };

  let result;
  try {
    result = renderDigest(vault, opts, defaultConfigPath());
  } catch (exc) {
    if (exc instanceof MissingOperationError) throw exc;
    return fail(`digest failed: ${(exc as Error).message ?? exc}`);
  }

  if (result.empty && flags["silent-if-empty"]) return 2;

  // Dual-output (t_00eece5d): snapshot the structured JSON digest and
  // report the run-over-run delta when report snapshots are enabled.
  let delta = null;
  // The structured form is a second digest of the same window, so it is
  // built only for a snapshot that will be written.
  if (reportSnapshotsEnabled(config)) {
    const digestDate = isoDate(untilDate ?? new Date());
    const jsonContent = flags["json"]
      ? result.content
      : renderDigest(vault, { ...opts, format: "json" }, defaultConfigPath()).content;
    try {
      delta = captureReportDelta(
        vault,
        "digest",
        digestDate,
        JSON.parse(jsonContent),
        config ? { configPath: config } : {},
      );
    } catch {
      // Snapshots are observability, not correctness.
    }
  }

  if (flags["json"] && delta !== null) {
    const parsed = JSON.parse(result.content) as Record<string, unknown>;
    process.stdout.write(JSON.stringify({ ...parsed, delta }, null, 2) + "\n");
    return 0;
  }
  process.stdout.write(result.content);
  if (!result.content.endsWith("\n")) process.stdout.write("\n");
  if (!flags["json"] && delta !== null) {
    process.stdout.write("\n" + renderReportDelta(delta) + "\n");
  }
  return 0;
}
