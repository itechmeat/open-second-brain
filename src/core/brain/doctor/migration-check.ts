/**
 * Doctor finding: a migration into the brain store is available on this
 * machine (design D11, task 2.12, spec "Upgrade on a legacy install").
 *
 * The answer is `store/migration-availability.ts`, the same one the
 * `store` status block gives: the vault still holds the legacy `Brain/`
 * tree and the store holds no `device-switched` record of this device.
 * The finding names the commands to run, in order (`o2b store init` first
 * when there is no store yet), and says that nothing moves until the user
 * runs the migration. Silent once this device has switched, and on a vault
 * with no legacy tree. Read-only.
 *
 * The migration ships, so the finding shows on every legacy vault that
 * has not switched and holds something to move, whether or not this
 * machine uses the store yet; a freshly bootstrapped tree (its settings,
 * manual, identity marker and Bases views only) has nothing to migrate and
 * stays silent. It is advice: it goes to the doctor's non-counting
 * channel (`uncertain`, which the report prints and `--strict` and the
 * trust verdict do not count), never to the warnings.
 *
 * The same check reports the transition (task 2.12, design D11a): on a
 * switched machine, each cohort device as switched, pending with its last
 * evidence, or retired by silence with the date and the threshold (change
 * stale-device-retirement, `store-migration/cohort-status.ts`); while one
 * is pending the advice names it, and once none is the advice says the
 * legacy tree can leave the vault and names the command (both in the same
 * channel); and a legacy directory that is back in the vault after the
 * tree was removed (a warning, with the writer its files name).
 *
 * Once this device switched, one advice names the sync conflict copies
 * its migration kept in the backup and did not import (change
 * migration-sync-conflict-copies): versions of a record or of a single
 * document that differ from the original, which the person may want to
 * look at. It never stops anything, and it goes away once the person
 * removes the list the migration wrote.
 */

import { pathPresent } from "../../fs/index.ts";
import { closeSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { join } from "node:path";

import type { AutoMigrationReport, CohortStatus } from "../../store-migration/index.ts";
import type { StoreHandle } from "../../store/store-open.ts";
import {
  describeStoreSetAside,
  deviceSwitchedHere,
  storeSetAside,
} from "../../store/store-only.ts";
import { STORE_SET_ASIDE_CODE } from "../../paths/index.ts";
import { withholdsPrivate } from "./store-check.ts";
import { readVaultIdentity } from "../vault-identity.ts";

import {
  MIGRATE_STORE_COMMAND,
  migrationAvailability,
} from "../../store/migration-availability.ts";
import { BRAIN_ROOT_REL } from "../../fs/index.ts";
import { BRAIN_CONFIG_FILE, DERIVED_STORE_DIR } from "../path-constants.ts";
import type {
  DoctorCheck,
  DoctorCheckContext,
  DoctorFindings,
  DoctorPolicy,
  StoreSideCheckContext,
  StoreSideDoctorCheck,
} from "./check.ts";
import { withoutSeenRecording } from "../../store/seen-shards.ts";

/** The legacy tree is in the vault and this device has not switched to the store. */
export const MIGRATION_AVAILABLE_CODE = "migration-available";

/** This device switched, and devices of the cohort still write the legacy tree (D11a). */
export const LEGACY_DEVICES_PENDING_CODE = "legacy-devices-pending";

/** This device switched and no cohort device is pending: the legacy tree can leave the vault. */
export const LEGACY_TREE_CAN_LEAVE_CODE = "legacy-tree-can-leave";

/** The command that moves the legacy tree out of the vault. */
export const REMOVE_LEGACY_COMMAND = "o2b brain migrate-store --remove-legacy";

/**
 * The legacy Brain/ tree left this vault, and this machine's own legacy
 * folder (`.open-second-brain/`: the search index, caches) is still in it:
 * files the vault's sync never carried, so the deletion that took the tree
 * away did not reach them.
 */
export const LEGACY_LOCAL_FILES_LEFT_CODE = "legacy-local-files-left";

/** A legacy directory is back in the vault after the legacy tree was removed. */
export const LEGACY_TREE_REAPPEARED_CODE = "legacy-tree-reappeared";

/** The last automatic store migration attempt on this machine failed (change auto-store-migration). */
export const STORE_MIGRATION_FAILED_CODE = "store-migration-failed";

/** The migration kept sync conflict copies in its backup, not imported (advice). */
export const SYNC_COPIES_KEPT_CODE = "sync-conflict-copies-kept";

/** Files of the vault that an import found older than what the store holds (advice). */
export const FILES_OLDER_THAN_STORE_CODE = "files-older-than-store";

/** Files of the vault that wait for a text of the store that has not arrived (advice). */
export const FILES_WAIT_FOR_STORE_CODE = "files-wait-for-store";

/** Two devices each ran the first migration of this vault (D11: one first machine). */
export const MIGRATION_DONE_TWICE_CODE = "migration-done-twice";

const AGENT_RE = /(?:^|\n)agent:\s*"?([^"\n]+)"?|"agent"\s*:\s*"([^"]+)"/;

/** The first agent name a file below `dir` carries, scanning at most `budget` files. */
function writerIn(dir: string, budget = 200): string | null {
  let left = budget;
  const walk = (current: string): string | null => {
    let names: string[];
    try {
      names = readdirSync(current).toSorted();
    } catch {
      return null;
    }
    for (const name of names) {
      if (left <= 0) return null;
      const path = join(current, name);
      let isDir = false;
      try {
        isDir = lstatSync(path).isDirectory();
      } catch {
        continue;
      }
      if (isDir) {
        const found = walk(path);
        if (found !== null) return found;
        continue;
      }
      left -= 1;
      try {
        const match = AGENT_RE.exec(headOf(path, 4096));
        const agent = (match?.[1] ?? match?.[2])?.trim();
        if (agent !== undefined && agent !== "") return agent;
      } catch {
        // unreadable: try the next file
      }
    }
    return null;
  };
  return walk(dir);
}

/** The first bytes of a file, without reading the rest of it. */
function headOf(path: string, bytes: number): string {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const read = readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, read).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/**
 * More than one device recorded `migration-done` for this vault: each
 * imported the legacy tree as the first machine, because neither saw the
 * other's completion record before it started (the sync window).
 */
function doubleFirstFinding(ctx: DoctorCheckContext, out: DoctorFindings): void {
  const store = ctx.policy.migrationStoreHere(ctx.host.migrationSite(ctx.configPath));
  if (store === null) return;
  const vaultId = ctx.policy.knownVaultId(ctx.vault, store);
  // Only completions still standing (a run a later rollback of its device
  // undid duplicated nothing) and only this vault's: a record names its
  // vault by id, and a vault with no identity marker matches only the
  // records that named none, never another vault's, as the removal
  // finding below matches only this vault's records.
  const devices = [
    ...new Set(
      ctx.policy
        .standingDoneRecords(store)
        .filter((r) => (r.body["vault_id"] ?? null) === vaultId)
        .map((r) => r.device),
    ),
  ].toSorted();
  if (devices.length < 2) return;
  out.issues.push({
    severity: "warning",
    code: MIGRATION_DONE_TWICE_CODE,
    path: join(ctx.vault, BRAIN_ROOT_REL),
    message:
      `${devices.join(" and ")} each recorded the first migration of this vault, so the legacy ` +
      "items both imported before either saw the other's completion record are in the store " +
      "twice (nothing was lost; duplicated log events and ledger rows show twice). Keep both " +
      "records; for every other machine, run the first migration on one machine and wait for " +
      "its completion record to sync before migrating the others.",
  });
}

/** The advice on the conflict copies this device's migration kept, once it switched. */
function keptCopiesFinding(ctx: DoctorCheckContext, out: DoctorFindings): void {
  const store = ctx.policy.migrationStoreHere(ctx.host.migrationSite(ctx.configPath));
  if (store === null || !deviceSwitchedHere(store, store.device)) return;
  const dir = ctx.policy.migrationDir(store);
  const kept = ctx.policy.readSyncCopiesArchive(dir);
  if (kept === null) return;
  // Below local reach a copy's path can name a private page, and the count
  // and the device-local archive say what the caller cannot read: the
  // advice keeps its code and points at this machine's own doctor.
  if (withholdsPrivate(ctx)) {
    out.uncertain.push({
      code: SYNC_COPIES_KEPT_CODE,
      message:
        "the migration to the brain store kept sync conflict copies that differ from their " +
        "originals and imported none of them. Run `o2b brain doctor` on this machine to see " +
        "which and where they are kept; nothing is waiting on them.",
    });
    return;
  }
  const n = kept.copies.length;
  const named = kept.copies
    .slice(0, 5)
    .map((c) => c.path)
    .join(", ");
  out.uncertain.push({
    code: SYNC_COPIES_KEPT_CODE,
    path: kept.dir,
    message:
      `the migration to the brain store kept ${n} sync conflict ${n === 1 ? "copy" : "copies"} ` +
      `that ${n === 1 ? "differs" : "differ"} from ${n === 1 ? "its original" : "their originals"} ` +
      `and imported none of them (${named}${n > 5 ? ", ..." : ""}): another version of a record ` +
      `or of a single document such as the pinned context. They are kept in ${kept.dir}; look at ` +
      "them and copy what you want into the brain. Nothing is waiting on them; remove " +
      `${ctx.policy.syncCopiesListPath(dir)} once you have looked, and this advice goes away.`,
  });
}

/** How many of the files left in the vault one finding names. */
const LEFT_FILES_NAMED = 5;

/** The advice on the files the imports of this machine left beside what the store holds. */
function leftFilesFinding(ctx: DoctorCheckContext, out: DoctorFindings): void {
  const store = ctx.policy.migrationStoreHere(ctx.host.migrationSite(ctx.configPath));
  if (store === null || !deviceSwitchedHere(store, store.device)) return;
  const left = ctx.policy.readLeftFiles(ctx.policy.migrationDir(store), ctx.vault);
  // Below local reach a path can name a private page, and the count says
  // what the caller cannot read.
  const which = (files: ReadonlyArray<string>): string => {
    if (withholdsPrivate(ctx)) return "";
    const more = files.length > LEFT_FILES_NAMED ? ", ..." : "";
    return ` (${files.length}: ${files.slice(0, LEFT_FILES_NAMED).join(", ")}${more})`;
  };
  if (left.older.length > 0) {
    out.uncertain.push({
      code: FILES_OLDER_THAN_STORE_CODE,
      message:
        "files of the vault are older than what the brain store holds, so the text of the store " +
        `stands and theirs is kept there as an earlier version${which(left.older)}. Run ` +
        `\`${MIGRATE_STORE_COMMAND}\` on this machine to list them all; the advice goes away with it.`,
    });
  }
  if (left.waiting.length > 0) {
    out.uncertain.push({
      code: FILES_WAIT_FOR_STORE_CODE,
      message:
        "files of the vault wait outside the brain store, because a text the store names has not " +
        `arrived on this machine${which(left.waiting)}. Run \`${MIGRATE_STORE_COMMAND}\` on this ` +
        "machine to list them all and to try again.",
    });
  }
}

/** The two transition findings: devices still on the legacy layout, and a tree that came back. */
function transitionFindings(ctx: DoctorCheckContext, out: DoctorFindings): void {
  const store = ctx.policy.migrationStoreHere(ctx.host.migrationSite(ctx.configPath));
  if (store === null) return;
  const brain = join(ctx.vault, BRAIN_ROOT_REL);
  if (!pathPresent(ctx.vault, brain)) return;
  const vaultId = ctx.policy.knownVaultId(ctx.vault, store);
  const removedHere = ctx.policy.readRemovalMarker(store, ctx.vault) !== null;
  // A record of another vault's removal must not match a tree with no
  // identity marker (the marker sat in the removed tree): with no id, only
  // this vault's own removal marker counts.
  const removedAnywhere =
    vaultId !== null &&
    ctx.policy.legacyTreeRemovedRecords(store).some((r) => r.body["vault_id"] === vaultId);
  if (removedHere || removedAnywhere) {
    // Until this machine migrates, these files are its memory.
    if (!deviceSwitchedHere(store, store.device)) return;
    const returning = retiredBySilenceWriting(ctx.vault, store, vaultId, ctx.policy);
    if (returning !== null) {
      out.issues.push({
        severity: "warning",
        code: LEGACY_TREE_REAPPEARED_CODE,
        path: brain,
        message: returningMessage(returning),
      });
      return;
    }
    const writer = writerIn(brain);
    out.issues.push({
      severity: "warning",
      code: LEGACY_TREE_REAPPEARED_CODE,
      path: brain,
      message:
        "the legacy Brain/ tree was removed from this vault after the migration to the brain " +
        "store, and a Brain/ directory is back" +
        (writer !== null ? `; its files name the writer ${writer}` : "; no file names its writer") +
        ". An agent or tool still follows instructions that write the legacy layout; nothing " +
        "reads these files, so stop that writer and move the directory out of the vault.",
    });
    return;
  }
  // The devices the legacy shards name, as the transition pass counts
  // them, beside the cohort record: a device that joined after it still
  // writes the tree. Retired by silence is derived here, never recorded.
  const cohort = ctx.policy.cohortStatusHere(
    ctx.vault,
    ctx.host.migrationSite(ctx.configPath),
    ctx.now,
  );
  if (cohort === null) return;
  const states = cohortStates(cohort);
  // The tree leaves on its own unless this machine turned that off
  // (`auto_legacy_removal`, `store-migration/auto-removal.ts`).
  const automaticRemoval = ctx.host.resolveAutoLegacyRemoval(ctx.configPath ?? undefined);
  if (cohort.pending.length > 0) {
    const pending = cohort.pending.map((d) => d.device);
    out.uncertain.push({
      code: LEGACY_DEVICES_PENDING_CODE,
      path: brain,
      message:
        `this machine switched to the brain store; ${pending.join(", ")} still ` +
        `${pending.length === 1 ? "writes" : "write"} the legacy Brain/ tree, so it stays in the ` +
        `vault and their writes are imported as they arrive. Cohort devices: ${states}. Upgrade ` +
        "and migrate each pending one, or retire the ones that are gone with " +
        "`o2b store device retire <device-id>`" +
        (automaticRemoval
          ? "; the tree then leaves the vault by itself."
          : `, then run \`${REMOVE_LEGACY_COMMAND}\`.`),
    });
    return;
  }
  // No cohort at all (no migration recorded one, no device shard names a
  // device): nothing to say about it.
  if (cohort.devices.length === 0) return;
  out.uncertain.push({
    code: LEGACY_TREE_CAN_LEAVE_CODE,
    path: brain,
    message:
      "every device of the migration cohort switched to the brain store or is retired " +
      `(${states}), so the legacy Brain/ tree can leave the vault` +
      (automaticRemoval
        ? `; a session start moves it out by itself (at most an hour after its last try), or run \`${REMOVE_LEGACY_COMMAND}\` now.`
        : `: run \`${REMOVE_LEGACY_COMMAND}\`. The automatic removal is off on this machine ` +
          "(`auto_legacy_removal` or `auto_store_migration`), so nothing is removed until you run it."),
  });
}

/** How many leftover entries the advice names before it counts the rest. */
const LEFTOVERS_SHOWN = 5;

/**
 * The advice for a switched machine whose vault holds no Brain/ tree any
 * more but still holds its legacy device-local folder: nothing reads it
 * after the switch, and only the removal command takes it out (it moves
 * what cannot be rebuilt into the archive and deletes the rest). Read-only.
 */
export const legacyLocalFilesCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run(ctx: StoreSideCheckContext, out: DoctorFindings): void {
    if (ctx.vault === null) return;
    // Only where the tree has left: with Brain/ there, the transition
    // findings speak, and the removal moves both folders together.
    if (pathPresent(ctx.vault, join(ctx.vault, BRAIN_ROOT_REL))) return;
    const store = withoutSeenRecording(() =>
      ctx.policy.migrationStoreHere(ctx.host.migrationSite(ctx.configPath)),
    );
    if (store === null || !deviceSwitchedHere(store, store.device)) return;
    leftoverLocalFinding(ctx.vault, out, ctx);
  },
};

function leftoverLocalFinding(
  vault: string,
  out: DoctorFindings,
  ctx: StoreSideCheckContext,
): void {
  const folder = join(vault, DERIVED_STORE_DIR);
  let names: string[];
  try {
    if (!lstatSync(folder).isDirectory()) return;
    names = readdirSync(folder);
  } catch {
    return;
  }
  const entries = names
    .map((name) => ({ name, bytes: ctx.policy.treeBytes(join(folder, name)) }))
    .toSorted((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  if (entries.length === 0) return;
  const total = entries.reduce((sum, e) => sum + e.bytes, 0);
  const named = entries
    .slice(0, LEFTOVERS_SHOWN)
    .map((e) => `${DERIVED_STORE_DIR}/${e.name} (${ctx.policy.describeBytes(e.bytes)})`)
    .join(", ");
  const more =
    entries.length > LEFTOVERS_SHOWN ? ` and ${entries.length - LEFTOVERS_SHOWN} more` : "";
  const count = `${entries.length} entr${entries.length === 1 ? "y" : "ies"}, ${ctx.policy.describeBytes(total)}`;
  const remedy =
    "The vault's sync never carried them, so the deletion that took the tree away did not " +
    "reach them, and nothing reads them since this machine switched to the brain store. Run " +
    `\`${REMOVE_LEGACY_COMMAND}\` to clear them: it moves what cannot be rebuilt into this ` +
    "machine's legacy archive and deletes the rebuildable rest (the search index, caches). " +
    "Nothing is removed until you run it.";
  // Below local reach the names and the folder are withheld, as the kept
  // conflict copies are: the count and the size say what is there.
  if (withholdsPrivate(ctx)) {
    out.uncertain.push({
      code: LEGACY_LOCAL_FILES_LEFT_CODE,
      message:
        "the legacy Brain/ tree is no longer in this vault, but this machine's legacy folder " +
        `still is (${count}; run \`o2b brain doctor\` on this machine to see which). ${remedy}`,
    });
    return;
  }
  out.uncertain.push({
    code: LEGACY_LOCAL_FILES_LEFT_CODE,
    path: folder,
    message:
      `the legacy Brain/ tree is no longer in this vault, but this machine's legacy folder ` +
      `${DERIVED_STORE_DIR}/ still is: ${count} (${named}${more}). ${remedy}`,
  });
}

/** Devices retired by silence when the tree left that write the reappeared tree, with the threshold. */
interface Returning {
  readonly devices: ReadonlyArray<string>;
  readonly thresholdDays: number | null;
}

/**
 * The devices the reappeared tree's shards name that a removal of this
 * vault retired by silence (the `legacy-tree-removed` records, or this
 * machine's removal marker), or null when none.
 */
function retiredBySilenceWriting(
  vault: string,
  store: StoreHandle,
  vaultId: string | null,
  policy: Pick<
    DoctorPolicy,
    "legacyDeviceEvidence" | "legacyTreeRemovedRecords" | "readRemovalMarker"
  >,
): Returning | null {
  const retired = new Map<string, number | null>();
  const note = (list: unknown, days: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      const device = (entry as { device?: unknown } | null)?.device;
      if (typeof device === "string") retired.set(device, typeof days === "number" ? days : null);
    }
  };
  if (vaultId !== null) {
    for (const r of policy.legacyTreeRemovedRecords(store)) {
      if (r.body["vault_id"] === vaultId) {
        note(r.body["retired_by_silence"], r.body["silence_threshold_days"]);
      }
    }
  }
  note(policy.readRemovalMarker(store, vault)?.retired_by_silence, null);
  const writing = [...policy.legacyDeviceEvidence(vault).keys()]
    .filter((d) => retired.has(d))
    .toSorted();
  if (writing.length === 0) return null;
  return { devices: writing, thresholdDays: retired.get(writing[0]!) ?? null };
}

function returningMessage(r: Returning): string {
  const names = r.devices.join(", ");
  const one = r.devices.length === 1;
  const days = r.thresholdDays !== null ? ` for more than ${r.thresholdDays} days` : "";
  return (
    "the legacy Brain/ tree was removed from this vault after the migration to the brain " +
    `store, and a Brain/ directory is back: its files are written by ${names}, which ` +
    `${one ? "was" : "were"} retired by silence when the tree left (no evidence of life${days}). ` +
    `${one ? "That machine still runs" : "Those machines still run"} a release that writes the ` +
    `legacy layout: update Open Second Brain on that machine; its migration then imports its ` +
    "legacy records into the brain store as a later machine (switched machines import what it " +
    "writes here meanwhile). Once it has switched, remove the tree again with " +
    `\`${REMOVE_LEGACY_COMMAND}\`.`
  );
}

/** A date of a finding, as a day. */
function dayOf(iso: string | null): string {
  return iso === null ? "none" : iso.slice(0, 10);
}

/** Each cohort device and its state, for a finding. */
function cohortStates(cohort: CohortStatus): string {
  return cohort.devices
    .map((d) => {
      switch (d.state) {
        case "switched":
          return `${d.device} switched`;
        case "retired":
          return `${d.device} retired`;
        case "pending":
          return `${d.device} pending (last evidence ${dayOf(d.last_evidence)})`;
        case "silent":
          return (
            `${d.device} retired by silence (last evidence ${dayOf(d.last_evidence)}, more than ` +
            `${cohort.threshold_days} days before ${dayOf(cohort.as_of)})`
          );
      }
    })
    .join("; ");
}

/**
 * The doctor's finding for a report: a failure (a refusal, a stopped
 * gate, a failed attempt) is a warning that counts; nothing to migrate or
 * a finished switch is no finding; anything else is advice.
 */
export function migrationFindingKind(
  report: AutoMigrationReport,
  states: DoctorPolicy["AUTO_MIGRATION_STATE"],
): "warning" | "advice" | null {
  if (report.state === states.failed) return "warning";
  if (report.state === states.notNeeded || report.state === states.done) {
    return null;
  }
  return "advice";
}

/** Doctor code: the store sits outside the vault, where no other machine receives it (patch 2.0.1). */
export const STORE_OUTSIDE_VAULT_CODE = "store-outside-vault";

/** Doctor code: an older process wrote to the old root after the store moved (patch 2.0.1). */
export const STORE_LATE_WRITES_CODE = "store-late-writes";

/**
 * A store left outside the vault by 2.0.0, or late writes waiting in its
 * old root (`move-into-vault.ts`): a warning that counts, since no other
 * machine receives those records until a person runs the command. A
 * marker that cannot be read is the store check's (`store-root-invalid`).
 */
function relocationFinding(ctx: DoctorCheckContext, out: DoctorFindings): void {
  const surface = ctx.policy.relocationSurface(ctx.host.migrationSite(ctx.configPath));
  if (surface?.code === "store_outside_vault") {
    out.issues.push({
      severity: "warning",
      code: STORE_OUTSIDE_VAULT_CODE,
      path: surface.from,
      message: surface.text,
    });
  } else if (surface?.code === "store_late_writes") {
    out.issues.push({
      severity: "warning",
      code: STORE_LATE_WRITES_CODE,
      path: surface.from,
      message: surface.text,
    });
  }
}

export const migrationCheck: DoctorCheck = {
  failSoft: true,
  run(ctx: DoctorCheckContext, out: DoctorFindings): void {
    // Read-only: no shard is recorded as seen (`seen-shards.ts`).
    withoutSeenRecording(() => {
      doubleFirstFinding(ctx, out);
      transitionFindings(ctx, out);
      keptCopiesFinding(ctx, out);
      leftFilesFinding(ctx, out);
    });
    relocationFinding(ctx, out);
    const m = migrationAvailability({ vault: ctx.vault, configPath: ctx.configPath });
    const unreadable =
      m.error !== null
        ? ` The store could not be read (${m.error}), so a switch may be missed.`
        : "";
    const brain = join(ctx.vault, BRAIN_ROOT_REL);
    // The automatic migration's state words the rest (change
    // auto-store-migration, design D6): the same report the status block
    // and `o2b brain upgrade --dry-run` carry, the gate decision's answer.
    // It is read first, whatever is left to migrate: a stopped run's gate
    // closes the vault with nothing left to move, and a switch an attempt
    // did not finish is reported as that, bound or not, before anything
    // below would call it an unimported vault.
    const auto = ctx.policy.autoMigrationReport({
      vault: ctx.vault,
      at: ctx.host.migrationSite(ctx.configPath),
      availability: m,
      now: ctx.now,
    });
    if (migrationFindingKind(auto, ctx.policy.AUTO_MIGRATION_STATE) === "warning") {
      // A failure is something to act on, so it counts.
      out.issues.push({
        severity: "warning",
        code: STORE_MIGRATION_FAILED_CODE,
        path: brain,
        message: `${auto.message}.${unreadable}`,
      });
      return;
    }
    if (!m.available) {
      // A tree of only what a bootstrap writes: nothing to migrate, but it
      // keeps this machine off the records of a store beside it. Without its
      // settings file the settings check has said so.
      const aside =
        !withholdsPrivate(ctx) &&
        m.legacyTreePresent &&
        !m.legacyDataPresent &&
        pathPresent(ctx.vault, join(brain, BRAIN_CONFIG_FILE))
          ? storeSetAside({ vault: ctx.vault, configPath: ctx.configPath })
          : null;
      if (aside !== null) {
        out.issues.push({
          severity: "warning",
          code: STORE_SET_ASIDE_CODE,
          path: aside,
          message: describeStoreSetAside(aside),
        });
      }
      return;
    }
    const steps = m.nextCommands.map((command) => `\`${command}\``).join(", then ");
    if (m.switched) {
      if (
        ctx.policy.interruptedSwitch(
          ctx.policy.ownMigrationRunRead(ctx.host.migrationSite(ctx.configPath)),
        )
      ) {
        out.uncertain.push({
          code: MIGRATION_AVAILABLE_CODE,
          path: brain,
          message:
            `${auto.message[0]!.toUpperCase()}${auto.message.slice(1)}; the next start ` +
            `${auto.nextStart}, or run \`${auto.manualCommand ?? MIGRATE_STORE_COMMAND}\`.`,
        });
        return;
      }
      if (m.nextCommands.length === 0) {
        // The vault binding cannot be read: the repair, not an import.
        out.uncertain.push({
          code: MIGRATION_AVAILABLE_CODE,
          path: brain,
          message: `${auto.message[0]!.toUpperCase()}${auto.message.slice(1)}.`,
        });
        return;
      }
      out.uncertain.push({
        code: MIGRATION_AVAILABLE_CODE,
        path: brain,
        message:
          "this machine writes to the brain store, but this vault's legacy Brain/ tree was " +
          "never imported (the vault was configured after the switch), so a migration is " +
          `available. Run ${steps} to import it; nothing moves until you run it.${unreadable}`,
      });
      return;
    }
    const lead =
      "this machine still keeps its brain in the legacy Brain/ tree of the vault and has " +
      "not switched to the brain store, so a migration is available.";
    let tail: string;
    if (
      auto.state === ctx.policy.AUTO_MIGRATION_STATE.running ||
      auto.state === ctx.policy.AUTO_MIGRATION_STATE.waiting
    ) {
      tail = ` ${auto.message[0]!.toUpperCase()}${auto.message.slice(1)}.`;
    } else if (auto.state === ctx.policy.AUTO_MIGRATION_STATE.rolledBack) {
      tail =
        " This machine was rolled back to the legacy layout, and the automatic migration " +
        `does not redo a rollback. Run ${steps} to see what it would move, then run the ` +
        "migration itself when you want the brain store again.";
    } else if (auto.settingsMissing) {
      tail =
        ` No start migrates it on its own while ${BRAIN_ROOT_REL}/${BRAIN_CONFIG_FILE} is ` +
        `missing. Run ${steps} to see what it would move.`;
    } else if (auto.automatic) {
      tail =
        (auto.waitsFor !== null ? ` The migration waits for ${auto.waitsFor}.` : "") +
        ` Open Second Brain migrates it on its own: the next start ${auto.nextStart} ` +
        "(to stop that, set `auto_store_migration: false` in the machine config). Run " +
        `${steps} to see what it would move.`;
    } else {
      tail =
        ` Run ${steps} to see what it would move; nothing moves until you run the migration ` +
        "itself (the automatic migration is off on this machine" +
        (auto.settingProblem !== null ? `: ${auto.settingProblem}` : "") +
        ").";
    }
    // Reported, never counted: an available migration is advice, so it
    // neither fails `--strict` nor moves the trust verdict on its own.
    out.uncertain.push({
      code: MIGRATION_AVAILABLE_CODE,
      path: brain,
      message: `${lead}${tail}${unreadable}`,
    });
  },
};
