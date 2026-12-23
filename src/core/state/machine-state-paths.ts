/**
 * Path builders of the machine-local state under the vault's Brain tree.
 *
 * Every builder here names a vault-relative location and resolves it through
 * `machineStatePath`: the vault on an unswitched machine, the device-local
 * state once switched (design D14 items 6, 9, 11 and 13). Derived graph JSON,
 * watermarks, artifacts, payloads, write images and snapshots are
 * device-local; machines need not agree on them.
 *
 * These builders compose the storage module's machine-state resolver, so they
 * live in the storage row beside it rather than in the kernel paths module:
 * a kernel file importing this storage behaviour made one of the remaining
 * closing edges of `core/paths`.
 */

import { join } from "node:path";

import {
  BRAIN_ARTIFACTS_REL,
  BRAIN_CAPTURES_REL,
  BRAIN_CLAIM_GRAPH_FILE,
  BRAIN_CROSS_TOPIC_LEDGER_FILE,
  BRAIN_PAYLOADS_REL,
  BRAIN_PROCEDURAL_MEMORY_REL,
  BRAIN_ROLLUP_LEDGER_FILE,
  BRAIN_SKILL_ACCEPT_JOURNAL_REL,
  BRAIN_SNAPSHOTS_REL,
  BRAIN_WRITE_IMAGES_REL,
  DERIVED_STORE_DIR,
  HOOK_AUDIT_DIR,
} from "../brain/path-constants.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import {
  SHA256_HEX_RE,
  SNAPSHOT_ARCHIVE_SUFFIX,
  SNAPSHOT_STORE_ARCHIVE_SUFFIX,
  validateRunId,
  validateSlug,
} from "../brain/paths.ts";
import { machineStatePath, machineStatePathIn, machineStateRoot } from "./machine-state.ts";

/**
 * The runtime hooks' audit root: `<vault>/.open-second-brain/hook-audit`,
 * or the same path under the device-local state once this machine is
 * switched (`state/machine-state.ts`, design D14 item 1).
 *
 * Outside `Brain/` deliberately - it is derived operational evidence, not
 * an authored artifact - and therefore not guarded by
 * {@link assertVaultIdentityForWrite}: the hooks append to it on a
 * fail-open path where a throw would cost the operator their prompt.
 */
export function hookAuditDir(vault: string): string {
  return machineStatePath(vault, DERIVED_STORE_DIR, HOOK_AUDIT_DIR);
}

/** Path of the persisted claim-graph projection: `Brain/claim-graph.json`. */
export function claimGraphPath(vault: string): string {
  return machineStatePath(vault, BRAIN_ROOT_REL, BRAIN_CLAIM_GRAPH_FILE);
}

/** Path of the rollup-ladder ledger: `Brain/rollup-ladder.json`. */
export function rollupLedgerPath(vault: string | null, configPath?: string): string {
  return machineStatePathIn(
    machineStateRoot(vault, configPath),
    BRAIN_ROOT_REL,
    BRAIN_ROLLUP_LEDGER_FILE,
  );
}

/** Path of the cross-topic rule ledger: `Brain/cross-topic-rules.json` (t_642bc2b8). */
export function crossTopicLedgerPath(vault: string | null, configPath?: string): string {
  return machineStatePathIn(
    machineStateRoot(vault, configPath),
    BRAIN_ROOT_REL,
    BRAIN_CROSS_TOPIC_LEDGER_FILE,
  );
}

/**
 * Content-addressed before-image store: `Brain/.state/write-images/`
 * (who-wrote-what, Task A).
 *
 * Holds the raw bytes each note write replaced, keyed by their sha256, so
 * a recorded write can be undone from the content it displaced rather
 * than from a whole-tree archive. Inside `Brain/`, so the snapshot region
 * already covers it.
 */
export function writeImagesDir(vault: string): string {
  return machineStatePath(vault, BRAIN_WRITE_IMAGES_REL);
}

/**
 * One before-image: `Brain/.state/write-images/<sha256>`.
 *
 * The digest is validated rather than trusted, because it reaches this
 * builder from a log payload an operator may have hand-edited and a
 * separator smuggled through it would be a traversal out of the store.
 */
export function writeImagePath(vault: string, sha256: string): string {
  if (!SHA256_HEX_RE.test(sha256)) {
    throw new Error(
      `writeImagePath: invalid before-image digest ${JSON.stringify(sha256)} - ` +
        "expected 64 lowercase hexadecimal characters",
    );
  }
  return join(writeImagesDir(vault), sha256);
}

/**
 * The payload registry's store: `Brain/.payloads/`. `configPath` names the
 * machine config the brain store is found by (default: the discovered one):
 * a caller that counts references under one config must list and remove
 * payloads under the same one.
 */
export function payloadsDir(vault: string, configPath?: string): string {
  return machineStatePathIn(machineStateRoot(vault, configPath), BRAIN_PAYLOADS_REL);
}

/**
 * One externalized payload: `Brain/.payloads/<sha256>.txt`.
 *
 * The digest is validated rather than trusted: it reaches this builder
 * from a payload ref (`osb-payload://` or `o2b-payload://`) a caller typed or a row an operator may
 * have hand-edited, and a separator smuggled through it would be a
 * traversal out of the store.
 */
export function payloadPath(vault: string, sha256: string, configPath?: string): string {
  if (!SHA256_HEX_RE.test(sha256)) {
    throw new Error(
      `payloadPath: invalid payload digest ${JSON.stringify(sha256)} - ` +
        "expected 64 lowercase hexadecimal characters",
    );
  }
  return join(payloadsDir(vault, configPath), `${sha256}.txt`);
}

/** Accept-journal path: `Brain/skill-proposals/accept-journal/<slug>.json`. */
export function skillAcceptJournalPath(vault: string, slug: string): string {
  const s = validateSlug(slug);
  return machineStatePath(vault, BRAIN_SKILL_ACCEPT_JOURNAL_REL, `${s}.json`);
}

/**
 * Prior-content copy for an in-flight rewrite accept:
 * `Brain/skill-proposals/accept-journal/<slug>.prior.md`.
 *
 * A scored rewrite OVERWRITES an incumbent SKILL.md, so the accept
 * sequence captures the incumbent bytes here before the overwrite and
 * the rollback restores content from it, not just existence. It is a
 * repair artifact like the marker beside it and is removed when the
 * journal is cleared.
 */
export function skillAcceptPriorContentPath(vault: string, slug: string): string {
  const s = validateSlug(slug);
  return machineStatePath(vault, BRAIN_SKILL_ACCEPT_JOURNAL_REL, `${s}.prior.md`);
}

/**
 * Procedural-memory usage counters: `Brain/procedural-memory/usage.jsonl`,
 * machine state (device-local once switched). They tick on every use, so a
 * synced record per tick would grow the store without bound (task 3.10).
 */
export function proceduralMemoryUsagePath(vault: string): string {
  return machineStatePath(vault, BRAIN_PROCEDURAL_MEMORY_REL, "usage.jsonl");
}

/** Procedural graph projection: `Brain/procedural-memory/graph.json`, machine state. */
export function proceduralGraphPath(vault: string): string {
  return machineStatePath(vault, BRAIN_PROCEDURAL_MEMORY_REL, "graph.json");
}

/** Prospective recall hints: `Brain/procedural-memory/hints.json`, machine state. */
export function proceduralHintsPath(vault: string): string {
  return machineStatePath(vault, BRAIN_PROCEDURAL_MEMORY_REL, "hints.json");
}

/** Proposal scan watermark path: `Brain/procedural-memory/proposal-watermark.json`. */
export function proposalWatermarkPath(vault: string): string {
  return machineStatePath(vault, BRAIN_PROCEDURAL_MEMORY_REL, "proposal-watermark.json");
}

/**
 * Catchup watermark sidecar: `Brain/captures/.catchup-watermark.json` (seam
 * 1). Dot-file so the vault walker never indexes it; records the id of the
 * last capture acknowledged by a `/catchup` reply.
 */
export function captureWatermarkPath(vault: string): string {
  return machineStatePath(vault, BRAIN_CAPTURES_REL, ".catchup-watermark.json");
}

/** Snapshots directory: `Brain/.snapshots/`. */
export function snapshotsDir(vault: string): string {
  return machineStatePath(vault, BRAIN_SNAPSHOTS_REL);
}

/**
 * Markdown-tree archive path: `Brain/.snapshots/<run_id>.tar.zst`.
 *
 * The run id is validated through {@link validateRunId} so it stays
 * inside the snapshots directory whatever a caller supplies.
 */
export function snapshotPath(vault: string, runId: string): string {
  const id = validateRunId(runId);
  return join(snapshotsDir(vault), `${id}${SNAPSHOT_ARCHIVE_SUFFIX}`);
}

/**
 * Derived-store archive path:
 * `Brain/.snapshots/<run_id>.store.sqlite.zst`.
 *
 * Built through the same run-id validation and vault containment as
 * {@link snapshotPath}, because it is written into the same directory
 * from the same caller-supplied id and deserves no weaker guard.
 */
export function snapshotStorePath(vault: string, runId: string): string {
  const id = validateRunId(runId);
  return join(snapshotsDir(vault), `${id}${SNAPSHOT_STORE_ARCHIVE_SUFFIX}`);
}

/** Artifacts root: `Brain/.artifacts/`. */
export function brainArtifactsDir(vault: string): string {
  return machineStatePath(vault, BRAIN_ARTIFACTS_REL);
}

/** Per-run artifact directory: `Brain/.artifacts/<run_id>/`. */
export function artifactRunDir(vault: string, runId: string): string {
  const id = validateRunId(runId);
  return join(brainArtifactsDir(vault), id);
}

/**
 * Single artifact path: `Brain/.artifacts/<run_id>/<artifact_id>.json`.
 * Both ids go through {@link validateRunId} (the same filesystem-safety
 * contract: no separators, no traversal, no Windows reservation), so a
 * malicious `artifact_id` from an MCP argument cannot escape the run dir.
 */
export function artifactPath(vault: string, runId: string, artifactId: string): string {
  const aid = validateRunId(artifactId);
  return join(artifactRunDir(vault, runId), `${aid}.json`);
}
