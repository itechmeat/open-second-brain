/**
 * What a session start, a status and a doctor say about a brain store
 * that sits outside the vault, and the device-local record of the last run
 * of `o2b store move-into-vault` they add to it. A file of its own, so that
 * those readers load none of the move (`move-into-vault.ts`).
 */

import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { requireMembers } from "../paths/index.ts";
import { MOVE_INTO_VAULT_COMMAND } from "../store/constants.ts";
import { STORE_VAULT_DIR } from "../fs/index.ts";
import { readRelocationMarker, relocationUnavailableReason } from "../store/relocation-target.ts";
import { defaultStoreRoot, storesStateDir } from "../store/store-paths.ts";
import {
  lateWritesPending,
  pendingRelocation,
  RELOCATION_MEMBERS,
  type RelocationPlace,
} from "../store/store-relocation.ts";
import type { StatePlace } from "./place.ts";

/** The flag that runs only the carry of late writes. */
export const MOVE_INTO_VAULT_CARRY_COMMAND = `${MOVE_INTO_VAULT_COMMAND} --carry`;

/** What the person is told to do before a run, in every refusal and line. */
const CLOSE_SESSIONS =
  "close every agent session on this machine (Claude Code, Codex, Hermes, OpenClaw and any " +
  "other client that runs Open Second Brain) and wait for running o2b commands to finish";

/** {@link CLOSE_SESSIONS} at the start of a sentence. */
const CLOSE_SESSIONS_SENTENCE = `C${CLOSE_SESSIONS.slice(1)}`;

// ----- The device-local record ---------------------------------------------

/** Device-local record of the command's last refusal or failure, or of a carry that did not finish. */
export const RELOCATION_STATE_FILE = "relocation-state.json";

export interface RelocationState {
  /** `refused`/`failed`: the last move; `carry-failed`: the last carry of late writes. */
  readonly kind: "refused" | "failed" | "carry-failed";
  readonly from: string | null;
  readonly to: string | null;
  readonly reason: string;
  readonly at: string;
}

export function relocationStatePath(at: StatePlace): string {
  requireMembers(at, ["dirs"], "the record of the store's move");
  return join(storesStateDir(at.dirs), RELOCATION_STATE_FILE);
}

/** The record, or null when there is none (or it cannot be read). */
export function readRelocationState(at: StatePlace): RelocationState | null {
  const path = relocationStatePath(at);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as RelocationState;
    if (
      (parsed.kind === "refused" || parsed.kind === "failed" || parsed.kind === "carry-failed") &&
      typeof parsed.reason === "string"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeRelocationState(at: StatePlace, state: RelocationState): void {
  const path = relocationStatePath(at);
  try {
    mkdirSync(dirname(path), { recursive: true });
    atomicWriteFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
  } catch {
    // The record is for the surfaces; the relocation's own state is the marker.
  }
}

/** Drop the record when it is of one of `kinds` (a later run settled it). */
export function clearRelocationState(
  at: StatePlace,
  kinds: ReadonlyArray<RelocationState["kind"]>,
): void {
  const state = readRelocationState(at);
  if (state === null || !kinds.includes(state.kind)) return;
  try {
    rmSync(relocationStatePath(at), { force: true });
  } catch {
    // left for the next run
  }
}

// ----- The line ---------------------------------------------------------------

/** One line every surface shows while the store needs the command (or cannot be opened). */
export interface RelocationSurface {
  /**
   * Notice code (session start and status). Doctor names the first two as
   * `store-outside-vault` and `store-late-writes` (`migration-check.ts`);
   * the third is the store check's `store-root-invalid`.
   */
  readonly code: "store_outside_vault" | "store_late_writes" | "store_relocation_unreadable";
  readonly text: string;
  readonly from: string;
  readonly to: string | null;
  /** The command that settles it, or null when only a person's decision does. */
  readonly command: string | null;
}

/** What the person is told when the store sits outside the vault. */
export function storeOutsideVaultText(
  from: string,
  to: string,
  last: RelocationState | null,
): string {
  const stopped =
    last !== null && (last.kind === "refused" || last.kind === "failed")
      ? ` The last run of the command stopped: ${last.reason}.`
      : "";
  return (
    `This machine's brain store is at ${from}, outside the vault, so no other machine can ` +
    "receive its records (Open Second Brain 2.0.0 put it there). To move it into the vault's " +
    `hidden ${STORE_VAULT_DIR}/ folder, ${CLOSE_SESSIONS}, then run ${MOVE_INTO_VAULT_COMMAND}. ` +
    `It keeps ${from} as a recovery copy, and nothing moves it by itself.${stopped}`
  );
}

/** What the person is told when late writes wait in the old root. */
export function lateWritesText(from: string, last: RelocationState | null): string {
  const stopped =
    last !== null && last.kind === "carry-failed"
      ? ` The last carry did not finish: ${last.reason}.`
      : "";
  return (
    `A process of an older Open Second Brain release wrote to this machine's old brain store ` +
    `folder ${from} after the store moved into the vault; those records wait there and no ` +
    `other machine receives them. ${CLOSE_SESSIONS_SENTENCE}, ` +
    `then run ${MOVE_INTO_VAULT_COMMAND} again to carry them over.${stopped}`
  );
}

/**
 * The relocation line for this machine, or null when there is nothing to
 * say: the store is outside the vault, late writes wait in the old root,
 * or the old root's marker cannot be read. Cheap when nothing is owed (two
 * `stat`s and one small read); a walk of this device's folders in the old
 * root after a move. Never throws.
 */
export function relocationSurface(at: RelocationPlace): RelocationSurface | null {
  requireMembers(at, RELOCATION_MEMBERS, "the line about the store's move");
  try {
    const from = defaultStoreRoot(at.dirs);
    const read = readRelocationMarker(from);
    if (read.kind === "unreadable") {
      return {
        code: "store_relocation_unreadable",
        text: `${relocationUnavailableReason(from, {
          kind: "unreadable",
          marker: read.path,
          why: read.why,
        })}.`,
        from,
        to: null,
        command: null,
      };
    }
    const pending = pendingRelocation(at);
    const last = readRelocationState(at);
    if (pending !== null) {
      return {
        code: "store_outside_vault",
        text: storeOutsideVaultText(pending.from, pending.to, last),
        from: pending.from,
        to: pending.to,
        command: MOVE_INTO_VAULT_COMMAND,
      };
    }
    if (read.kind === "valid" && lateWritesPending(at)) {
      return {
        code: "store_late_writes",
        text: lateWritesText(from, last),
        from,
        to: read.marker.to,
        command: MOVE_INTO_VAULT_CARRY_COMMAND,
      };
    }
    return null;
  } catch {
    return null;
  }
}
