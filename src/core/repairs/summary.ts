/**
 * What the session start says about content repairs, from a small
 * device-local summary the worker keeps (`repairs/summary.json`); the
 * session start never reads the store for it.
 *
 *  - Once per release, and only when a repair of that release changed
 *    what a page shows on this machine: how many targets each rule
 *    changed, where the detail is, and how the owner undoes it. The agent
 *    is asked to raise one notice for the owner on the pulse board, in the
 *    board language: the product writes no board text itself, since a
 *    board text is in the owner's language and the product hard-wires
 *    none but English.
 *  - Once per device and version: a device that runs an older version of
 *    the product (`requirements.ts`), so the owner updates it.
 *
 * Each line is said once (`told.json`); `o2b brain doctor` says the
 * standing facts every time.
 */

import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import { readJsonObject, repairsPath, toldOnce, writeJsonObject } from "./local-state.ts";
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
      if (r.wrote > 0) changed[r.rule] = (changed[r.rule] ?? 0) + r.wrote;
    }
  }
  const summary: RepairSummary = { version: OPEN_SECOND_BRAIN_VERSION, changed, older: [...older] };
  writeJsonObject(repairsPath(deviceStateDir, SUMMARY_FILE), { ...summary });
  return summary;
}

/** The lines a session start shows, each once; marks them said. */
export function repairSessionLines(deviceStateDir: string): string[] {
  const summary = readRepairSummary(deviceStateDir);
  if (summary === null || summary.version !== OPEN_SECOND_BRAIN_VERSION) return [];
  const lines: string[] = [];
  const changed = Object.entries(summary.changed).filter(([, n]) => n > 0);
  if (changed.length > 0 && !toldOnce(deviceStateDir, `release:${summary.version}`, true)) {
    const counts = changed.map(([rule, n]) => `${rule}: ${n}`).join(", ");
    lines.push(
      `Content repairs of release ${summary.version} changed what the owner's pages show (${counts}); ` +
        "nothing was deleted. Raise one pulse notice for the owner, in the board language, with these " +
        "counts, the detail (o2b brain repair status) and the undo (o2b brain repair undo --rule <rule>).",
    );
  }
  for (const d of summary.older) {
    const key = `older:${d.device}:${d.version ?? "none"}`;
    if (toldOnce(deviceStateDir, key, true)) continue;
    lines.push(
      d.version === null
        ? `Device ${d.device} writes to this brain with a version of Open Second Brain from before ${summary.version}'s content repairs; tell the owner to update it there.`
        : `Device ${d.device} runs Open Second Brain ${d.version}, older than ${summary.version}; tell the owner to update it there.`,
    );
  }
  return lines;
}
