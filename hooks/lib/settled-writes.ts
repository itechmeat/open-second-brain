/**
 * What the `session-resume` hook says of the staged writes of this agent
 * that settled since its last session (change session-start-context, design
 * D7). Loaded only while the owner asks for the reports
 * (`write_approval.report_settled`); the ledger is opened only with an
 * interest of this agent on this device.
 */

import { readdirSync } from "node:fs";

import { openNotes, type SettledRow } from "../../src/core/brain/notes/index.ts";
import { resolveAgentName } from "../../src/core/config.ts";
import { storesStateDir } from "../../src/core/store/store-paths.ts";
import { resolveHookTarget } from "./hook-vault.ts";

/** A report this start has taken. */
interface SettledWrites {
  readonly text: string;
  /** To be called once the text is written; without the call a later start says it again. */
  told(): void;
}

/** The report this start is to give, or `null` when nothing settled. */
export async function takeSettledWrites(): Promise<SettledWrites | null> {
  const target = resolveHookTarget();
  if (target === null) return null;
  const { interestFolder, settledWriteReport } = await openNotes().settlement();
  const folder = interestFolder(storesStateDir(), target.vault, resolveAgentName());
  if (!hasFiles(folder)) return null;

  const { openPolicy } = await import("../../src/core/brain/policy/index.ts");
  const vault = target.hasVault ? target.vault : null;
  const ledger = await openPolicy({ vault, configPath: "unused" }).ledger();
  const report = settledWriteReport({
    folder,
    rows: (since): ReadonlyArray<SettledRow> =>
      ledger.queryDecisionLedger({ action: "resolution", since: since.toISOString() }),
    now: () => new Date(),
  });
  for (let at = report.next(); at.done !== true; at = report.next()) {
    if (at.value.step === "print") return { text: at.value.text, told: () => void report.next() };
  }
  return null;
}

function hasFiles(folder: string): boolean {
  try {
    return readdirSync(folder).length > 0;
  } catch {
    // Nothing was ever staged here with the reports asked for.
    return false;
  }
}
