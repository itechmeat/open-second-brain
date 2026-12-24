/**
 * `o2b brain pending <list|apply|reject>` - the write-approval queue surface
 * (A3, t_e540b093; multi-lane since write-side trust Task 9). Thin CLI
 * wrapper over `src/core/brain/notes/pending/pending-lanes.ts`.
 *
 * When a review lane's gate is on, writes stage into `Brain/pending/` -
 * signals flat in `Brain/pending/`, note creates under `notes/`, ingest
 * summary pages under `ingest/`. `list` shows every lane sorted (filter
 * with `--lane`), `apply <id>` moves an entry into its decoded publish
 * target unchanged (`--dry-run` reports the move and writes nothing),
 * and `reject <id> --reason <text>` renders it into `Brain/retired/`
 * (`--dry-run` previews that too). A missing id is a typed error
 * surfaced as exit 2 (not a silent no-op).
 */

import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";
import { defaultConfigSnapshotGate } from "../../../core/snapshots/snapshot-gate.ts";
import type { NotesPendingGroup, PendingViewGuard } from "../../../core/brain/notes/index.ts";
import { REVIEW_LANE, REVIEW_LANES, isReviewLane } from "../../../core/brain/policy/write-gate.ts";
import {
  brainVerbContext,
  parse,
  usageError,
  pendingSignalReads,
  pendingPageOperations,
  pendingResolutionOperations,
  viewGuardOperations,
} from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";
import { normalizeFlagString } from "../../helpers.ts";

/** The `--lane` values, in registry order plus the all-lane wildcard. */
const LANE_FLAGS = [...REVIEW_LANES, "all"] as const;

type LaneFlag = (typeof LANE_FLAGS)[number];

function coerceLaneFlag(raw: string | null): LaneFlag | null {
  if (raw === null) return null;
  if (raw === "all") return "all";
  return isReviewLane(raw) ? raw : null;
}

export async function cmdBrainPending(argv: string[]): Promise<number> {
  const sub = argv[0];
  const rest = argv.slice(1);
  switch (sub) {
    case "list":
      return pendingList(rest);
    case "apply":
      return pendingApply(rest);
    case "reject":
      return pendingReject(rest);
    default:
      return usageError(
        "brain pending requires a subcommand: list | apply <id> | reject <id> --reason <text>",
      );
  }
}

async function pendingList(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    lane: { type: "string" },
    json: { type: "boolean" },
  });
  const lane = coerceLaneFlag(typeof flags["lane"] === "string" ? flags["lane"] : null);
  if (flags["lane"] !== undefined && lane === null) {
    return usageError(`brain pending list --lane must be one of ${LANE_FLAGS.join(", ")}`);
  }
  const { vault } = brainVerbContext(flags);
  const { listPendingLane, listPendingPages } = await (
    await import("../../../core/brain/notes/index.ts")
  )
    .openNotes()
    .pending();
  try {
    const listing =
      lane === REVIEW_LANE.notes || lane === REVIEW_LANE.ingest
        ? listPendingPages(vault, lane)
        : listPendingLane(vault, lane ?? "all", await pendingSignalReads());
    if (flags["json"]) {
      okJson({
        pending: listing.entries.map((e) => ({
          id: e.id,
          lane: e.lane,
          ...(e.signal !== undefined
            ? {
                topic: e.signal.topic,
                principle: e.signal.principle,
                created_at: e.signal.created_at,
              }
            : {}),
          publish_target: e.publishTarget,
          path: e.path,
        })),
        unreadable: listing.unreadable,
        total: listing.entries.length,
      });
    } else if (listing.entries.length === 0 && listing.unreadable.length === 0) {
      ok(
        lane === null || lane === "all"
          ? "no entries in any review lane"
          : `no entries in the ${lane} review lane`,
      );
    } else {
      for (const e of listing.entries) {
        const what =
          e.signal?.topic ??
          (e.publishTarget !== undefined ? `publish target: ${e.publishTarget}` : "");
        ok(`${e.id}  [${e.lane}]  ${what}`);
      }
      for (const u of listing.unreadable) {
        ok(`${u.path}  [unreadable]  ${u.reason}`);
      }
    }
    return 0;
  } catch (exc) {
    const message = `brain pending list failed: ${(exc as Error).message}`;
    if (flags["json"]) {
      okJson({ ok: false, message });
      return 1;
    }
    return fail(message);
  }
}

/** Warning lines of the resolution go to the standard error of the command. */
const writeWarning = (line: string): void => void process.stderr.write(line);

/** The writes of one resolution, loaded for its lane only; a preview writes nothing. */
async function resolutionWrites(
  laneOfId: NotesPendingGroup["laneOfId"],
  id: string,
  dryRun: boolean,
) {
  if (dryRun) return { dryRun: true } as const;
  const signal = laneOfId(id) === REVIEW_LANE.signals;
  return {
    warn: writeWarning,
    policy: signal ? await pendingResolutionOperations() : await pendingPageOperations(),
  };
}

/** The view folder guard an applied note asks, judged by the machine config of the command. */
async function viewGuard(configPath: string): Promise<PendingViewGuard> {
  const { viewFolderRefusalWith } = await viewGuardOperations();
  const host = processDirsEnv();
  return {
    viewFolderRefusal: (vault, relPath, surface) =>
      viewFolderRefusalWith(vault, relPath, surface, host, { configPath }),
  };
}

async function pendingApply(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    "dry-run": { type: "boolean" },
    json: { type: "boolean" },
  });
  if (positional.length < 1) return usageError("brain pending apply requires an <id> argument");
  const { vault, config: configPath } = brainVerbContext(flags);
  const dryRun = flags["dry-run"] === true;
  const id = positional[0]!;
  const { PendingSignalNotFoundError, applyPendingLane, laneOfId } = await (
    await import("../../../core/brain/notes/index.ts")
  )
    .openNotes()
    .pending();
  try {
    const res = applyPendingLane(vault, id, defaultConfigSnapshotGate(), {
      ...(await resolutionWrites(laneOfId, id, dryRun)),
      ...(laneOfId(id) === REVIEW_LANE.notes ? { viewGuard: await viewGuard(configPath) } : {}),
    });
    // `status` is the one field that distinguishes the preview from the
    // move, so a caller reading JSON cannot mistake one for the other.
    if (flags["json"]) {
      okJson({ id: res.id, path: res.path, status: dryRun ? "would-apply" : "applied" });
    } else {
      ok(`${dryRun ? "would apply" : "applied"}: ${res.id} -> ${res.path}`);
    }
    return 0;
  } catch (exc) {
    if (exc instanceof PendingSignalNotFoundError) {
      process.stderr.write(`${exc.message}\n`);
      return 2;
    }
    const message = `brain pending apply failed: ${(exc as Error).message}`;
    if (flags["json"]) {
      okJson({ ok: false, message });
      return 1;
    }
    return fail(message);
  }
}

async function pendingReject(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    reason: { type: "string" },
    "dry-run": { type: "boolean" },
    json: { type: "boolean" },
  });
  if (positional.length < 1) return usageError("brain pending reject requires an <id> argument");
  const reason = normalizeFlagString(flags["reason"]);
  if (reason === null) return usageError("brain pending reject requires --reason <text>");
  const { vault } = brainVerbContext(flags);
  const dryRun = flags["dry-run"] === true;
  const { PendingSignalNotFoundError, laneOfId, rejectPendingLane } = await (
    await import("../../../core/brain/notes/index.ts")
  )
    .openNotes()
    .pending();
  try {
    const res = rejectPendingLane(vault, positional[0]!, reason, defaultConfigSnapshotGate(), {
      ...(await resolutionWrites(laneOfId, positional[0]!, dryRun)),
      now: new Date(),
    });
    if (flags["json"]) {
      okJson({
        id: res.id,
        path: res.path,
        status: dryRun ? "would-reject" : "rejected",
        reason,
      });
    } else {
      ok(`${dryRun ? "would reject" : "rejected"}: ${res.id} -> ${res.path}`);
    }
    return 0;
  } catch (exc) {
    if (exc instanceof PendingSignalNotFoundError) {
      process.stderr.write(`${exc.message}\n`);
      return 2;
    }
    const message = `brain pending reject failed: ${(exc as Error).message}`;
    if (flags["json"]) {
      okJson({ ok: false, message });
      return 1;
    }
    return fail(message);
  }
}
