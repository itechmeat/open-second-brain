/**
 * Orphan observations: `session_ref` resolved, at last (t_6cc80627).
 *
 * An observation signal carries `session_ref` - the portable session
 * coordinates the capture writer (`session:<id>#<event>`) and the import
 * writer (`<transcript basename>#<turn>`) stamp - and nothing anywhere
 * resolved it. An observation whose parent session was gone was silently
 * accepted, which for a provenance field is the same as the field not
 * existing. This check is the read-only half of the answer: it parses
 * every signal and resolves the ref against the two halves of the
 * sessions/continuity store, through the predicates of
 * `src/core/brain/link-graph/session-refs.ts`. The write half - a repair verb that DETACHES
 * the dangling reference, keeping the observation - is
 * `src/core/brain/link-graph/orphan-repair.ts`, reachable only through
 * the command the `fix` field carries. The doctor never repairs.
 *
 * ## What resolves
 *
 * A ref's identity half (everything before the first `#`, with the
 * writer's `session:` prefix dropped) is resolved against:
 *
 *   - the continuity ledger, whose records carry `session_id` in their
 *     payload - the surface both writers also stamp; and
 *   - the Brain log's `session-lifecycle` events, whose body carries the
 *     session id of a captured host session.
 *
 * An imported transcript ref (`<transcript basename>#<turn>`, the only
 * writer form with a turn half and no `session:` prefix) is NOT judged.
 * Its parent is a transcript file outside the vault, and the import
 * leaves no record it is guaranteed to keep: the resume checkpoint is
 * cleared when the file drains, and the recall, skill-invocation and
 * dedup records are each conditional. A missing record therefore proves
 * nothing about such a ref, and a repair run on that report would strip
 * valid provenance. The capture form (`session:<id>#<event>`) and the
 * extract-signals form (the bare raw-turn session id, whose turns live
 * in the continuity ledger) are judged.
 *
 * `session:unknown` is the capture writer's stand-in for a payload that
 * named no session at all. It is a statement that there was no session,
 * not a pointer to a missing one, so it resolves by vocabulary: detaching
 * it would erase the honesty rather than repair a dangle.
 *
 * ## What may never be judged
 *
 * A resolution surface this check could not read is not an empty one.
 * Reading it as empty would name every observation an orphan, and a
 * repair run on that report would strip provenance off healthy signals -
 * so an incomplete universe emits what it could not read into the
 * `uncertain` stream and raises NO finding. The same holds for the
 * signals subtree itself: an unreadable directory is swept uncertainty
 * (the shared `vault-walk-entry-skipped` code), never silence.
 *
 * Below local reach the check is silent on a machine that reads the brain
 * store. Whether a reference dangles is known only from the records of both
 * partitions, and a finding that goes when a private shard cannot be read
 * would tell of that shard.
 *
 * Signal files that fail to parse are skipped: the record check already
 * reports them under `signal-invalid`, and saying it twice says nothing
 * new.
 */

import { pushUncertain, type SweptPath } from "../../integrity/index.ts";
import { memoryFromStore } from "../../store/read/memory-ids.ts";
import { withholdsPrivate } from "./store-check.ts";
import type { DoctorIssue } from "../types.ts";
import type { DoctorCheck, DoctorCheckContext, DoctorFindings } from "./check.ts";

/** An observation's `session_ref` resolves to no session or continuity record. */
export const ORPHAN_SESSION_REF_CODE = "orphan-session-ref";

/**
 * The exact repair command, carried on the issue's `fix` field.
 *
 * The verb it names detaches the stale reference and keeps the
 * observation, under the repair-lane discipline (dry-run default, exact
 * confirm phrase, hard per-run write cap). It is a structural CLI
 * string, never prose, and nothing in this module runs it.
 */
export const ORPHAN_SESSION_REPAIR_COMMAND = "o2b brain orphan-repair";

/** What the check can no longer claim for a signals subtree it could not list. */
const SIGNALS_CONSEQUENCE =
  "no observation in it had its session_ref resolved, so an orphaned one is missing from this report";

/**
 * The registered check. Fail-soft: a store this module cannot read must
 * cost the pass an uncertainty, never a throw - and never a finding
 * either, for the reason the module docblock gives.
 */
export const orphanSessionCheck: DoctorCheck = {
  failSoft: true,
  run(ctx: DoctorCheckContext, out: DoctorFindings): void {
    if (withholdsPrivate(ctx) && memoryFromStore(ctx.vault, ctx.configPath)) return;
    const swept: SweptPath = {
      site: ctx.policy.ORPHAN_SESSION_SITE,
      consequence: SIGNALS_CONSEQUENCE,
      uncertain: out.uncertain,
    };
    const universe = ctx.policy.collectKnownSessionIds(
      ctx.vault,
      {
        entries: ctx.logs.flatMap((r) => r.entries),
        unreadableDays: ctx.unreadableLogDays ?? [],
      },
      ctx.now.getTime(),
    );
    if (!universe.complete) {
      // The id set is partial. Folding the gap into the stream and
      // reporting nothing is the only honest answer: a finding here
      // would be a resolution the check never managed to make.
      for (const entry of universe.uncertain) {
        pushUncertain(out.uncertain, entry, swept.consequence);
      }
      return;
    }
    for (const finding of ctx.policy.scanOrphanedSessionRefs(
      ctx.vault,
      universe,
      swept,
      ctx.policy,
    )) {
      out.issues.push({
        severity: "warning",
        code: ORPHAN_SESSION_REF_CODE,
        path: finding.path,
        fix: ORPHAN_SESSION_REPAIR_COMMAND,
        message:
          `session_ref '${finding.session_ref}' resolves to no session or continuity record; ` +
          `the observation is orphaned. Run ${ORPHAN_SESSION_REPAIR_COMMAND} to detach the ` +
          "stale reference - the observation itself is kept",
      } satisfies DoctorIssue);
    }
  },
};
