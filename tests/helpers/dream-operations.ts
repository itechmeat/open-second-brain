/** The operations a dream pass and a scan take from their caller, loaded once for the test process. */
import {
  loadDreamOperations,
  loadDreamScanOperations,
  loadDreamStatusOperations,
} from "../../src/core/dream/pass-operations.ts";
import { openDream } from "../../src/core/dream/index.ts";
import * as scan from "../../src/core/dream/dream-scan.ts";
import * as window from "../../src/core/dream/replay/window.ts";
import type { ScanResult } from "../../src/core/dream/dream-plan.ts";

export const testDreamOperations = await loadDreamOperations();
export const testDreamScanOperations = await loadDreamScanOperations();
export const testDreamStatus = await loadDreamStatusOperations();
/** What the server of an agent session serves with. */
export const testDreamExecutor = await openDream().executor();

export function scanBrain(
  vault: string | null,
  options: Partial<scan.ScanBrainOptions> = {},
): ScanResult {
  return scan.scanBrain(vault, { operations: testDreamScanOperations, ...options });
}

export function scanInboxForArchive(
  vault: string | null,
  configPath?: string,
): scan.InboxArchiveScan {
  return scan.scanInboxForArchive(vault, testDreamScanOperations, configPath);
}

export function readWindowEvidence(
  vault: string | null,
  windowScan: window.WindowScan,
  checkpoint?: () => void,
): window.WindowEvidence {
  return window.readWindowEvidence(testDreamOperations, vault, windowScan, checkpoint);
}
