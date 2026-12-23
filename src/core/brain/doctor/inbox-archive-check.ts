/**
 * `inbox-archivable` (issue #195): how many inbox signals can no longer
 * become candidates.
 *
 * The dream pass archives an inbox signal once it is older than
 * `dream.contradiction_window_days` and was never consumed
 * (`signal-archive.ts`). Until a pass runs, those signals sit in the inbox
 * and every capture's dedup walk pays for them. This check states the inbox
 * size and the archivable count, and names the pass that clears them.
 *
 * A WARNING, not an error: nothing is broken, and the next dream pass fixes
 * it without a decision from anyone. Silent when nothing is archivable, when
 * the archive is switched off (`dream.archive_stale_signals: false`), and
 * when `_brain.yaml` could not be loaded (the config check reports that).
 *
 * The selection is the pass's own (`selectArchivableSignals` over the
 * records `scanInboxForArchive` reads the way the scan does), so the count
 * here is exactly what `o2b brain dream --dry-run` would archive less the
 * signals that pass consumes instead. Tombstoned and unparseable inbox files
 * and signals whose archive name is taken are never archived, so they are
 * never counted either, and the warning clears once a pass has run. A file
 * that cannot be read or parsed is skipped on its own; it does not take the
 * check down with it.
 */

import { join } from "node:path";

import { vaultRelative } from "../../path-safety.ts";
import { brainDirs } from "../paths.ts";
import { scanInboxForArchive } from "../../dream/dream-scan.ts";
import { archiveEnabled, selectArchivableSignals } from "../../rules/signal-archive.ts";
import { readableBelowLocal } from "./store-check.ts";
import type { DoctorIssue } from "../types.ts";
import type { DoctorCheck, DoctorCheckContext, DoctorFindings } from "./check.ts";
import { daysBehind, readConfiguredReplay } from "../../dream/replay/behind.ts";
import { windowBounds } from "../../dream/replay/records.ts";

/** The instant the next dream window is judged at: the end of the first day behind, or now. */
function nextWindowInstant(vault: string, now: Date, configPath?: string): Date {
  let behind: string[] = [];
  try {
    behind = daysBehind(readConfiguredReplay(vault, configPath), now);
  } catch {
    behind = [];
  }
  return behind.length > 0 ? new Date(windowBounds(behind[0]!).to) : now;
}

/** Inbox signals that left the contradiction window unconsumed. */
export const INBOX_ARCHIVABLE_CODE = "inbox-archivable";

export const inboxArchivableCheck: DoctorCheck = {
  failSoft: true,
  run(ctx: DoctorCheckContext, out: DoctorFindings): void {
    const cfg = ctx.config;
    if (cfg === undefined || !archiveEnabled(cfg)) return;
    const windowDays = cfg.dream.contradiction_window_days;
    const scan = scanInboxForArchive(ctx.vault, ctx.policy, ctx.configPath);
    // On a brain the replay serves, the next pass judges the next window
    // first (dream replay design D10), so the count is that window's.
    // Both figures stand in the message with no page beside them, so they
    // are taken over the pages the reader may read.
    const readable = readableBelowLocal(ctx);
    const counted = (path: string): boolean =>
      readable === undefined || readable(vaultRelative(path, ctx.vault));
    const archived = brainDirs(ctx.vault).archived;
    const archivable = selectArchivableSignals(
      scan.signals.filter((signal) => counted(signal.path)),
      readable === undefined
        ? scan.archivedNames
        : new Set([...scan.archivedNames].filter((name) => counted(join(archived, name)))),
      windowDays,
      nextWindowInstant(ctx.vault, ctx.now, ctx.configPath),
      new Date(),
    ).archivable.length;
    if (archivable === 0) return;
    const total = scan.inboxPaths.filter(counted).length;
    out.issues.push({
      severity: "warning",
      code: INBOX_ARCHIVABLE_CODE,
      path: brainDirs(ctx.vault).inbox,
      message:
        `Brain/inbox/ holds ${total} signal(s); ${archivable} of them are older than ` +
        `dream.contradiction_window_days (${windowDays}) and can no longer become candidates. ` +
        "The next dream pass moves them to Brain/inbox/archived/ unless a preference consumes " +
        "them first; nothing is deleted",
    } satisfies DoctorIssue);
  },
};
