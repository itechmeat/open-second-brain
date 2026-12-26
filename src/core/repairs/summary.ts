/**
 * What the session start says about content repairs, from a small
 * device-local summary the worker keeps (`repairs/summary.json`); the
 * session start never reads the store for it.
 *
 *  - Once per release, and only when a repair of that release changed
 *    what a page shows on this machine: how many targets each rule
 *    changed, where the detail is, and how the owner undoes it. The agent
 *    is asked to raise one notice for the owner on the pulse board, in the
 *    language it speaks with the owner: the product writes no board text
 *    itself, since the board has no language of its own and the product
 *    hard-wires none but English.
 *  - Once per device and version: a device that runs an older version of
 *    the product (`requirements.ts`), so the owner updates it.
 *
 * Each line is said once (`told.json`), marked only once it reached the
 * session; `o2b brain doctor` says the standing facts every time.
 */

import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import { OWNER_STATEMENT_FLAG } from "../store/constants.ts";
import { readJsonObject, repairsPath } from "../store/device-state-files.ts";
import { toldOnce, writeJsonObject } from "./local-state.ts";
import type { OlderDevice } from "./requirements.ts";
import type { RunReport } from "./runner.ts";

export const SUMMARY_FILE = "summary.json";

export interface RepairSummary {
  readonly version: string;
  /** Targets each rule changed on this machine with this release (records written). */
  readonly changed: Readonly<Record<string, number>>;
  readonly older: ReadonlyArray<OlderDevice>;
}

export function readRepairSummary(deviceStateDir: string): RepairSummary | null {
  const raw = readJsonObject(repairsPath(deviceStateDir, SUMMARY_FILE));
  if (raw === null || typeof raw["version"] !== "string") return null;
  const changed =
    typeof raw["changed"] === "object" && raw["changed"] !== null
      ? (raw["changed"] as Record<string, number>)
      : {};
  const older = Array.isArray(raw["older"]) ? (raw["older"] as OlderDevice[]) : [];
  return { version: raw["version"], changed, older };
}

/** Fold a pass into the summary of this release. */
export function writeRepairSummary(
  deviceStateDir: string,
  report: RunReport | null,
  older: ReadonlyArray<OlderDevice>,
): RepairSummary {
  const held = readRepairSummary(deviceStateDir);
  const changed: Record<string, number> =
    held !== null && held.version === OPEN_SECOND_BRAIN_VERSION ? { ...held.changed } : {};
  if (report !== null && !report.dry) {
    for (const r of report.results) {
      // Only what changes a page is the owner's to hear about.
      if (r.visible > 0) changed[r.rule] = (changed[r.rule] ?? 0) + r.visible;
    }
  }
  const summary: RepairSummary = { version: OPEN_SECOND_BRAIN_VERSION, changed, older: [...older] };
  writeJsonObject(repairsPath(deviceStateDir, SUMMARY_FILE), { ...summary });
  return summary;
}

/** The lines a session start shows, each with the key it is said once under. */
function sessionLines(deviceStateDir: string): Array<{ key: string; message: string }> {
  const summary = readRepairSummary(deviceStateDir);
  if (summary === null || summary.version !== OPEN_SECOND_BRAIN_VERSION) return [];
  const lines: Array<{ key: string; message: string }> = [];
  const changed = Object.entries(summary.changed).filter(([, n]) => n > 0);
  const release = `release:${summary.version}`;
  if (changed.length > 0 && !toldOnce(deviceStateDir, release, false)) {
    const counts = changed.map(([rule, n]) => `${rule}: ${n}`).join(", ");
    lines.push({
      key: release,
      message:
        `Content repairs of release ${summary.version} changed what the owner's pages show (${counts}); ` +
        "nothing was deleted. Raise one pulse notice for the owner, in the language you speak with them, with these " +
        "counts, the detail (o2b brain repair status) and the undo, a command only the owner types " +
        `(o2b brain repair undo --rule <rule> ${OWNER_STATEMENT_FLAG}).`,
    });
  }
  for (const d of summary.older) {
    const key = `older:${d.device}:${d.version ?? "none"}`;
    if (toldOnce(deviceStateDir, key, false)) continue;
    lines.push({
      key,
      message:
        d.version === null
          ? `Device ${d.device} writes to this brain with a version of Open Second Brain from before ${summary.version}'s content repairs; tell the owner to update it there.`
          : `Device ${d.device} runs Open Second Brain ${d.version}, older than ${summary.version}; tell the owner to update it there.`,
    });
  }
  return lines;
}

/**
 * The lines a session start may show, each not yet said. Reading them marks
 * nothing: the caller marks what reached the session
 * ({@link markRepairLinesTold}), so a line a cut digest left out is said at
 * the next start.
 */
export function repairSessionLines(deviceStateDir: string): string[] {
  return sessionLines(deviceStateDir).map((l) => l.message);
}

/** Mark said every line whose text `delivered` (what reached the session) holds. */
export function markRepairLinesTold(deviceStateDir: string, delivered: string): void {
  if (delivered === "") return;
  for (const line of sessionLines(deviceStateDir)) {
    if (delivered.includes(line.message)) toldOnce(deviceStateDir, line.key, true);
  }
}
