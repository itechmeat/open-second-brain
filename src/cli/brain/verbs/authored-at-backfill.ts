import { planAuthoredAtBackfill } from "../../../core/repairs/authored-at-backfill.ts";
import { appendLogEvent } from "../../../core/brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../../core/paths/index.ts";
import { isoSecond } from "../../../core/paths/index.ts";
import { resolveAgentName } from "../../../core/config.ts";
import { brainVerbContext, parse } from "../helpers.ts";
import { info, ok, okJson } from "../../output.ts";

/**
 * `o2b brain authored-at-backfill` (conversation chronology, S1).
 *
 * Materialise the additive `authored_at` frontmatter field on
 * session-imported signals that preserved a transcript turn instant but
 * predate the field. Dry-run by DEFAULT (report only); `--apply` writes.
 * Idempotent, and never re-embeds - it only edits frontmatter.
 */
export async function cmdBrainAuthoredAtBackfill(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    apply: { type: "boolean" },
    json: { type: "boolean" },
  });
  const { config, vault } = brainVerbContext(flags);
  const apply = flags["apply"] === true;

  const result = planAuthoredAtBackfill(vault, { apply });

  if (apply && result.updated > 0) {
    try {
      appendLogEvent(
        vault,
        {
          timestamp: isoSecond(new Date()),
          eventType: BRAIN_LOG_EVENT_KIND.authoredAtBackfill,
          body: {
            agent: resolveAgentName(config),
            updated: String(result.updated),
            scanned: String(result.scanned),
          },
        },
        { failOpen: true },
      );
    } catch (err) {
      process.stderr.write(
        `warning: append authored-at-backfill log failed: ${(err as Error).message}\n`,
      );
    }
  }

  if (flags["json"]) {
    okJson({
      dry_run: !apply,
      scanned: result.scanned,
      updated: result.updated,
      candidates: result.candidates.map((c) => ({ path: c.path, authored_at: c.authoredAt })),
      skipped: result.skipped,
    });
    return 0;
  }

  if (apply) {
    ok(
      `authored-at-backfill: updated ${result.updated} of ${result.candidates.length} candidate(s)`,
    );
  } else {
    ok(
      `authored-at-backfill dry-run: ${result.candidates.length} candidate(s) (scanned ${result.scanned})`,
    );
    info("re-run with --apply to write the authored_at field");
  }
  for (const c of result.candidates) {
    info(`  ${c.path}: authored_at=${c.authoredAt}`);
  }
  for (const s of result.skipped) info(`  skipped ${s.path}: ${s.reason}`);
  return 0;
}
