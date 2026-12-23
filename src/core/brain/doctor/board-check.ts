/**
 * The task board's doctor checks (change task-board, WP10; design D6.9,
 * L4.6; spec board-capture "Capture health is shown"). WP15 adds
 * `board-name-taken` here.
 *
 * `board-name-taken` (WP15, design D13 "A name already taken", the
 * uncertain stream): with `board.vault_board` on, every name of the vault
 * board, plain and prefixed, is a file of the user's in the view folder and
 * no render record of this store names one, so there is no vault board on
 * this machine (`boardNameTaken`, a function of its own).
 *
 * `board-capture-silent` (advice, the uncertain stream): sessions were seen
 * in the last seven days and nothing was captured in fourteen, with capture
 * on (`captureHealth`). The check returns at once, before anything is read,
 * when the caller is below local reach (`withholdsPrivate`), as the
 * discipline check returns; a read that is not whole reports nothing, since
 * the shard it missed may hold a capture. The finding holds dates, counts
 * and host names only. It is one entry of `STORE_SIDE_CHECKS` and of the
 * vault pass, so every pass reports it at most once.
 */

import { readdirSync } from "node:fs";

import { captureHealth } from "../../board/capture-health.ts";
import { TRANSPORT_REACH } from "../../graph/transport-reach.ts";
import { SETTING_BOARD_VAULT_BOARD } from "../../store/constants.ts";
import { foldSettings, settingValue } from "../../store/fold-settings.ts";
import { readStreamRecords } from "../../store/read/stream-read.ts";
import { inspectStore } from "../../store/store-open.ts";
import { resolveConfiguredStoreRoot } from "../../store/store-paths.ts";
import { resolveViewTarget } from "../../config.ts";
import { VIEW_RENDER_KIND } from "../../board/index.ts";
import { requirePolicyOperations } from "../../paths/index.ts";
import type {
  DoctorBoardNames,
  DoctorFindings,
  StoreSideCheckContext,
  StoreSideDoctorCheck,
} from "./check.ts";
import { withholdsPrivate } from "./store-check.ts";

/** Capture has been silent while sessions ran (design D6.9). */
export const BOARD_CAPTURE_SILENT_CODE = "board-capture-silent";

/** Every name of the vault board, plain and prefixed, is a file of the user's (design D13). */
export const BOARD_NAME_TAKEN_CODE = "board-name-taken";

/** Refuse a pass whose caller left out what this check chooses the names with; its own run is fail-soft. */
export function requireBoardNames(policy: Partial<DoctorBoardNames>, consumer: string): void {
  requirePolicyOperations(policy, ["chooseBoardFamilyNames", "entryTaking"], consumer);
}

/** The names the view folder `dir` holds; none when it cannot be listed. */
function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * Whether the vault board has no name it may use on this machine: the
 * family is on, a view folder is configured, no render record of this
 * store names a family file, and both name sets are taken in the view
 * folder. Silent when the store, its settings or its render records cannot
 * be read whole. Read-only.
 */
export function boardNameTaken(ctx: StoreSideCheckContext): boolean {
  const store = inspectStore(resolveConfiguredStoreRoot(ctx.configPath).root);
  if (store === null || !store.partitions.has("shared")) return false;
  const settings = readStreamRecords(store.root, "shared", { stream: "settings" });
  if (settings.unreadable.length > 0) return false;
  if (settingValue(foldSettings(settings.records), SETTING_BOARD_VAULT_BOARD) !== "on")
    return false;
  const target = resolveViewTarget(store.root, ctx.configPath, ctx.vault);
  if (target === null) return false;
  const renders = readStreamRecords(
    store.root,
    "shared",
    { stream: "log" },
    { keep: (record) => record.kind === VIEW_RENDER_KIND },
  );
  if (renders.unreadable.length > 0) return false;
  const pages = renders.records
    .map((record) => record.body["page"])
    .filter((page): page is string => typeof page === "string");
  // Taken as the family takes it: by the owned-path predicate's comparison.
  const taking = ctx.policy.entryTaking(entriesOf(target.dir));
  return ctx.policy.chooseBoardFamilyNames(pages, (name) => taking(name) !== null) === null;
}

export const boardCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run(ctx: StoreSideCheckContext, out: DoctorFindings): void {
    if (withholdsPrivate(ctx)) return;
    let taken = false;
    try {
      taken = boardNameTaken(ctx);
    } catch {
      // The store and view sections report a store or a view folder they cannot use.
    }
    if (taken) {
      out.uncertain.push({
        code: BOARD_NAME_TAKEN_CODE,
        message:
          "The vault board has no name to use: board.md and o2b-board.md (or their folders) are " +
          "files of the user's in the view folder. Rename one, then run o2b view render.",
      });
    }
    if (ctx.board === undefined) return;
    const health = captureHealth(ctx.vault, {
      reach: TRANSPORT_REACH.local,
      now: ctx.now,
      source: ctx.board,
    });
    if (!health.silent || health.line === null) return;
    out.uncertain.push({
      code: BOARD_CAPTURE_SILENT_CODE,
      message: `${health.line}. Capture is the agent's call; see o2b brain board show.`,
    });
  },
};
