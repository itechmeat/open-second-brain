/**
 * The content repairs (`src/core/repairs/`) in the doctor. Read-only, from
 * device-local files only (the journal, the back-offs, the requirements
 * and the summary the worker keeps); silent with no store, and silent on a
 * machine where no repair pass ran yet.
 *
 *  - `content-repairs` (one line): the last pass, how many targets this
 *    release changed here, and any rule that is off. The count is told at
 *    local reach alone: it covers both partitions;
 *  - `content-repairs-failing` (warning): a rule that failed and waits in
 *    its back-off, with its error. At local reach alone: the back-off does
 *    not record which partition the rule failed on;
 *  - `store-requirement-update` (warning): this version must not write a
 *    record kind a newer version reserved; update this machine;
 *  - `store-requirement-ignored` (warning): a requirement record the
 *    fold ignored (not written by a release, a version that does not parse
 *    or lies above the release that wrote it, a kind never gated); it
 *    blocks nothing, and the owner withdraws it;
 *  - `device-older-version` (warning): another device writes to the store
 *    with an older version of the product.
 */

import { repairsOff } from "../../repairs/kill-switch.ts";
import { readBackoffs, readJournal } from "../../repairs/local-state.ts";
import { OWNER_STATEMENT_FLAG } from "../../store/constants.ts";
import { readBlockedKinds } from "../../store/requirement-gate.ts";
import { keptIgnoredRequirements } from "../../repairs/requirements.ts";
import { readRepairSummary } from "../../repairs/summary.ts";
import { configuredStore } from "../../store/read/store-entities.ts";
import { deviceStateDirFor } from "../../store/store-paths.ts";
import { withholdsPrivate } from "./store-check.ts";
import type { DoctorFindings, StoreSideCheckContext, StoreSideDoctorCheck } from "./check.ts";

export const CONTENT_REPAIRS_CODE = "content-repairs";
export const CONTENT_REPAIRS_FAILING_CODE = "content-repairs-failing";
export const STORE_REQUIREMENT_UPDATE_CODE = "store-requirement-update";
export const STORE_REQUIREMENT_IGNORED_CODE = "store-requirement-ignored";
export const DEVICE_OLDER_VERSION_CODE = "device-older-version";

export const repairsCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run(ctx: StoreSideCheckContext, out: DoctorFindings): void {
    const store = configuredStore(ctx.configPath);
    if (store === null) return;
    const dir = deviceStateDirFor(store.storeId);
    const journal = readJournal(dir);
    const off = repairsOff(store.root);
    const summary = readRepairSummary(dir);
    if (journal.length > 0 || off.all || off.rules.size > 0) {
      const last = journal.at(-1);
      const changed = Object.values(summary?.changed ?? {}).reduce((a, b) => a + b, 0);
      const offText = off.all
        ? "; every rule is off (repairs.off or O2B_REPAIRS_OFF)"
        : off.rules.size > 0
          ? `; off: ${[...off.rules].toSorted().join(", ")}`
          : "";
      out.uncertain.push({
        code: CONTENT_REPAIRS_CODE,
        message:
          (last === undefined
            ? "content repairs have not run on this machine"
            : `content repairs last ran ${last.at}` +
              (withholdsPrivate(ctx)
                ? ""
                : `; ${changed} target(s) changed by this release here`)) +
          `${offText}; o2b brain repair status shows the rules and the journal`,
      });
    }
    const now = ctx.now.getTime();
    // A rule may have failed on a record of the `private` partition alone.
    const backoffs = withholdsPrivate(ctx) ? [] : [...readBackoffs(dir)];
    for (const [rule, b] of backoffs.toSorted(([a], [z]) => (a < z ? -1 : 1))) {
      if (b.until <= now) continue;
      out.issues.push({
        severity: "warning",
        code: CONTENT_REPAIRS_FAILING_CODE,
        message:
          `content repair ${rule} failed ${b.failures} time(s) in a row (${b.error}); it runs again ` +
          `after ${new Date(b.until).toISOString()}, and the other rules go on`,
      });
    }
    for (const [kind, line] of [...readBlockedKinds(dir)].toSorted(([a], [z]) =>
      a < z ? -1 : 1,
    )) {
      out.issues.push({
        severity: "warning",
        code: STORE_REQUIREMENT_UPDATE_CODE,
        message: `this version must not write ${kind} records to this store (${line}); update Open Second Brain on this machine`,
      });
    }
    for (const i of keptIgnoredRequirements(dir)) {
      out.issues.push({
        severity: "warning",
        code: STORE_REQUIREMENT_IGNORED_CODE,
        message:
          `store requirement record ${i.record}${i.rule !== "" ? ` (rule ${i.rule})` : ""} is ` +
          `ignored: ${i.reason}; it blocks nothing. The owner removes it from the report with ` +
          `o2b brain repair withdraw ${i.rule !== "" ? i.rule : "<rule>"} ${OWNER_STATEMENT_FLAG}`,
      });
    }
    for (const d of summary?.older ?? []) {
      out.issues.push({
        severity: "warning",
        code: DEVICE_OLDER_VERSION_CODE,
        message:
          d.version === null
            ? `device ${d.device} writes to this store with a version from before the content repairs; update Open Second Brain there`
            : `device ${d.device} runs Open Second Brain ${d.version}, older than another device of this store; update it there`,
      });
    }
  },
};
