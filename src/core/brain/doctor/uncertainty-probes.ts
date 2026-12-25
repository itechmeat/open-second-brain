/**
 * What the doctor attempted but cannot claim it verified.
 *
 * These four write into the `uncertain` stream rather than into
 * warnings or errors, and for one shared reason: each names a place
 * where the doctor's own reading of the store may be incomplete. A
 * frontmatter line the scanner dropped, a ledger that no longer hashes
 * to what was written, a root with no identity marker, a lock whose
 * owner cannot be established - none is a defect in the data, and every
 * one of them makes a clean report mean less than it says.
 */

import { basename, dirname, join, resolve } from "node:path";
import { existsSync } from "node:fs";

import type { DegradationNotice } from "../../integrity/index.ts";
import { BRAIN_ROOT_REL } from "../../fs/index.ts";
import { listVaultPages } from "../../vault.ts";
import { verifyLineageLedger } from "../../audit/lineage/verify.ts";
import { syncConflictOriginalName } from "../ledger-shards.ts";
import { BRAIN_CONFIG_FILE } from "../path-constants.ts";
import { brainDirs } from "../paths.ts";
import { scanStaleLocks } from "../sync-lockfile.ts";
import { storeSetAside, unmarkedBesideStore } from "../../store/store-only.ts";
import { vaultMarkerAbsentNotice } from "../vault-identity.ts";
import type { DoctorCheck } from "./check.ts";
import { withholdsPrivate } from "./store-check.ts";
import { pushUncertain } from "../../integrity/index.ts";
import { MAINTENANCE_LANE_REACH } from "../../paths/index.ts";

/** Site recorded on the notices the doctor's Brain-tree sweep collects. */
const DOCTOR_FRONTMATTER_SITE = "brain.doctor";

/**
 * Sweep every Markdown file under `Brain/` for frontmatter the line
 * scanner could not express, and fold each notice into the doctor's
 * `uncertain` stream.
 *
 * Unit F: reported as UNCERTAINTY, not as a warning or an error: the
 * note is still on disk and still indexes, but the doctor cannot claim
 * it verified every field it declared, because a field it could not read
 * is indistinguishable from a field that is absent. (That ambiguity is
 * exactly what produced the spurious `missing field: tags` errors fixed
 * in 426d06f8.)
 *
 * One walk, through the same shared helper every other converted site
 * uses ({@link listVaultPages} with its opt-in notice sink), so there is
 * no second definition of "what counts as a dropped line".
 *
 * Unlike an index run - which reads only the files whose mtime or size
 * moved - this sweep is unconditional, which is what makes the doctor
 * the complete view of the condition.
 */
export const frontmatterUncertaintyProbe: DoctorCheck = {
  failSoft: true,
  run({ vault }, { uncertain }) {
    const dirs = brainDirs(vault);
    if (!existsSync(dirs.brain)) return;
    const notices: DegradationNotice[] = [];
    listVaultPages(dirs.brain, {
      notices,
      site: DOCTOR_FRONTMATTER_SITE,
      reach: MAINTENANCE_LANE_REACH,
    });
    for (const notice of notices) {
      // Through the shared stream, not straight onto the array: this
      // walk covers the same Brain/ subtrees the hand-written sweeps do,
      // so an unreadable directory is observed here AND by each of them.
      pushUncertain(uncertain, {
        code: notice.code,
        ...(notice.path !== undefined ? { path: notice.path } : {}),
        message: notice.detail,
      });
    }
  },
};

/**
 * Fold every session-lineage ledger finding into the doctor's
 * `uncertain` stream: a line edited after it was written, a line removed
 * from the middle, or an observation the writer could not append.
 *
 * Unit D: uncertainty rather than an error because continuity still
 * resolves from this ledger, but the doctor cannot claim the history it
 * read is the history that was written. The verifier is read-only and
 * never throws, so this needs no guard of its own beyond the pass's
 * blanket one.
 */
export const lineageLedgerProbe: DoctorCheck = {
  failSoft: true,
  run({ vault }, { uncertain }) {
    const report = verifyLineageLedger(vault);
    for (const notice of report.notices) {
      pushUncertain(uncertain, {
        code: notice.code,
        path: notice.path ?? report.path,
        message: notice.detail,
      });
    }
  },
};

/**
 * Report a resolved root that carries no vault identity marker.
 *
 * Unit J: an absent marker cannot tell an old vault from a wrong one, so
 * it is uncertainty rather than a warning - but it is the exact shape a
 * mis-resolved root takes, and the doctor reporting such a root clean is
 * what let one pass the single command an operator runs to check the
 * store.
 *
 * The producer is pure, throws nothing, and treats a corrupt marker as
 * absent - the same collapse `readVaultIdentity` performs, because a
 * truncated sync must not be reported as a wrong vault.
 */
export const vaultMarkerProbe: DoctorCheck = {
  failSoft: true,
  run(ctx, { uncertain }) {
    const { vault, configPath } = ctx;
    const notice = vaultMarkerAbsentNotice(vault);
    if (notice === null) return;
    // Below local reach only that the marker is missing, and the store is not
    // asked: a finding left out would tell of it as well.
    const plain = withholdsPrivate(ctx);
    // A folder without settings beside a store has its own finding, whose
    // command writes the marker too (`config-checks.ts`).
    if (
      !plain &&
      !existsSync(join(vault, BRAIN_ROOT_REL, BRAIN_CONFIG_FILE)) &&
      storeSetAside({ vault, configPath }) !== null
    ) {
      return;
    }
    const beside = plain ? null : unmarkedBesideStore({ vault, configPath });
    const message = beside === null ? notice.detail : beside.detail;
    if (message === null) return;
    pushUncertain(uncertain, {
      code: notice.code,
      ...(notice.path !== undefined ? { path: notice.path } : {}),
      message,
    });
  },
};

/** Code for a `.lock` file the doctor found in one of O2B's vault directories. */
const STALE_LOCK_CODE = "stale-lock";

/**
 * Report every `.lock` file in the directories O2B writes into the vault.
 *
 * The scan takes the VAULT and enumerates its own roots
 * ({@link scanStaleLocks}). This probe used to pass `brainDirs(vault).brain`
 * and so walked `Brain/` alone, which silently missed the content manifest
 * and the ingest checkpoint in `.open-second-brain/` - the two locks a
 * crashed parallel ingest is most likely to leave behind, and the ones the
 * retry docblock points an operator here to find.
 *
 * Deliberately NOT age-filtered and deliberately not removed. The lock
 * primitive is a single-attempt exclusive create with no breaker, by
 * design: no timeout can distinguish a crashed writer from a slow live
 * one, and killing a live writer's lock corrupts what it protects. So
 * this reports the condition and leaves the judgment to the operator -
 * which is the whole reason a lock a crash left behind must be nameable
 * at all. A lock held by a healthy concurrent writer shows up here too,
 * and is uncertainty rather than a warning for exactly that reason.
 */
export const staleLockProbe: DoctorCheck = {
  failSoft: true,
  run({ vault, host, policy, configPath }, { uncertain }) {
    // On a store-only machine this path resolves under the device-local
    // state root, which the scan does not walk, and that is deliberate: no
    // writer of this release claims the upgrade lock there. The upgrade
    // and its claim run only before the switch (ensure-current's step 1 on
    // an unswitched machine, the migration worker's legacy branch, the
    // worker those spawn), and they write the vault's own folder. The
    // migration does not carry the lock over (a rebuildable surface), and
    // the one-time seed of a bare vault's folder (`machine-state.ts`) can
    // only copy a dead claim of a vault that never ran the upgrade. So
    // nothing at the relocated path can hold or block anything.
    const here = host.migrationSite(configPath);
    const upgradeLock = policy.selfHealUpgradeLockPath(vault, here);
    for (const lockPath of scanStaleLocks(vault)) {
      // The automatic upgrade's own claim names its machine and process:
      // the doctor says who holds it, in the words the migration's status
      // uses, rather than the line for a lock nobody can attribute.
      if (resolve(lockPath) === resolve(upgradeLock)) {
        pushUncertain(uncertain, {
          code: STALE_LOCK_CODE,
          path: lockPath,
          message: host.selfHealUpgradeLockAdvice(
            policy.readSelfHealUpgradeLock(vault, here, new Date()),
          ),
        });
        continue;
      }
      // A sync tool's conflict copy of that claim is no lock: the upgrade
      // claims and reads its lock by its exact name, never a copy.
      if (
        dirname(resolve(lockPath)) === dirname(resolve(upgradeLock)) &&
        syncConflictOriginalName(basename(lockPath)) === basename(upgradeLock)
      ) {
        pushUncertain(uncertain, {
          code: STALE_LOCK_CODE,
          path: lockPath,
          message:
            `a sync-conflict copy of the automatic Brain upgrade's lock (${basename(upgradeLock)}). ` +
            "No process holds a copy and nothing reads it, so it guards nothing and blocks " +
            "nothing: delete the copy. The lock itself, when present, is reported on its own line",
        });
        continue;
      }
      pushUncertain(uncertain, {
        code: STALE_LOCK_CODE,
        path: lockPath,
        message:
          "a writer lock is present; while it is held every write it guards is refused. " +
          "If no process owns it (a crash leaves one behind) remove the file by hand - " +
          "nothing breaks it automatically, because a live writer cannot be told from a dead one",
      });
    }
  },
};
