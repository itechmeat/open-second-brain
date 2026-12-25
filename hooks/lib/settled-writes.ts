/**
 * What the `session-resume` hook says of the staged writes of this agent
 * that settled since its last session (change session-start-context, design
 * D7). Loaded only while the owner asks for the reports
 * (`write_approval.report_settled`); the ledger is opened only with an
 * interest of this agent on this device.
 */

import { readdirSync } from "node:fs";

import { openNotes, type SettledRow, type SettledWrite } from "../../src/core/brain/notes/index.ts";
import { discoverConfig, resolveAgentName } from "../../src/core/config.ts";
import { deriveRuntimeAgentName, INSTALL_TARGET_ID } from "../../src/core/paths/index.ts";
import { storesStateDir } from "../../src/core/store/store-paths.ts";
import { detectHookRuntime } from "./host-context-ceiling.ts";
import { resolveHookTarget } from "./hook-vault.ts";
import type { HookPayloadBase } from "./stdin.ts";

/** A report this start has taken. */
interface SettledWrites {
  readonly text: string;
  /** To be called once the text is written; without the call a later start says it again. */
  told(): void;
}

/** The report the start of `payload` is to give, or `null` when nothing settled. */
export async function takeSettledWrites(payload: HookPayloadBase): Promise<SettledWrites | null> {
  const agent = stagingAgentOf(payload);
  const target = resolveHookTarget();
  if (agent === null || target === null) return null;
  const { interestFolder, settledWriteReport } = await openNotes().settlement();
  const folder = interestFolder(storesStateDir(), target.vault, agent);
  if (!hasFiles(folder)) return null;

  const { openPolicy } = await import("../../src/core/brain/policy/index.ts");
  const vault = target.hasVault ? target.vault : null;
  const ledger = await openPolicy({ vault, configPath: "unused" }).ledger();
  let isPrivate = (_: SettledWrite): boolean => true;
  const report = settledWriteReport({
    folder,
    rows: (since): ReadonlyArray<SettledRow> =>
      ledger.queryDecisionLedger({ action: "resolution", since: since.toISOString() }),
    now: () => new Date(),
    private: (write) => isPrivate(write),
  });
  for (let at = report.next(); at.done !== true; at = report.next()) {
    if (at.value.step === "print") return { text: at.value.text, told: () => void report.next() };
    if (at.value.step === "looked") {
      // Something settled: only then is there a page to judge.
      const { settledEntryIsPrivate } = await openNotes().pending();
      isPrivate = (write) => settledEntryIsPrivate(target.vault, write);
    }
  }
  return null;
}

/**
 * The name the tool servers of this host stage writes under. Grok's hooks
 * carry the name its servers were installed with, and the servers of Claude
 * Code resolve theirs as this process does. The Codex adapter installs the
 * servers with a name of Codex's own, made from `agent_name`
 * (`install/adapters/codex.ts`), and nothing hands it to the hooks, so it is
 * made here from the same value. Codex names no transcript for a session it
 * does not keep; such a start cannot be told from another host's and takes
 * nothing, so no agent reads a report of another.
 */
function stagingAgentOf(payload: HookPayloadBase): string | null {
  if (payload.transcript_path === null) return null;
  if (detectHookRuntime(payload) !== INSTALL_TARGET_ID.codex) return resolveAgentName();
  const operator = discoverConfig().data["agent_name"] || process.env["VAULT_AGENT_NAME"];
  return deriveRuntimeAgentName(INSTALL_TARGET_ID.codex, operator);
}

function hasFiles(folder: string): boolean {
  try {
    return readdirSync(folder).length > 0;
  } catch {
    // Nothing was ever staged here with the reports asked for.
    return false;
  }
}
