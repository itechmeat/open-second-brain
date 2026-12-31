/**
 * The `--remove-legacy [--force]`, `--rollback` and `--force-release-gate`
 * forms of `o2b brain migrate-store` (tasks 2.5 and 2.6), kept apart from
 * the migration and dry-run forms in `migrate-store.ts`.
 *
 * Exit codes: 0 when the tree was removed, the rollback finished or the
 * gate is open, 1 when the cohort keeps the tree in place, the rollback is
 * refused or the gate's holder is still running.
 */

import {
  openStoreMigration,
  type SilenceReport,
  type StoreMigrationGroupsOf,
} from "../../../core/store-migration/index.ts";
import {
  removalOperations,
  rollbackOperations,
  storeMigrationSite,
} from "../../store-migration-host.ts";
import { failWith, writeJson } from "../helpers.ts";

/** Release a migration gate a run that is gone left on this machine. */
export async function runForceReleaseGate(json: boolean): Promise<number> {
  const { forceReleaseGate, MigrationGateBusyError } = await openStoreMigration().gate();
  let result;
  try {
    result = forceReleaseGate(storeMigrationSite());
  } catch (exc) {
    if (exc instanceof MigrationGateBusyError) {
      process.stderr.write(`error: ${exc.message}\n`);
      return 1;
    }
    return failWith("release the migration gate", exc);
  }
  if (json) {
    writeJson(result);
    return 0;
  }
  if (result.kind === "none") {
    process.stdout.write("No migration gate is held on this machine; nothing was changed.\n");
  } else if (result.kind === "damaged") {
    process.stdout.write("Removed a damaged migration gate file; content writers write again.\n");
  } else {
    const { gate } = result;
    process.stdout.write(
      `Released the migration gate of run ${gate.run_id} (process ${gate.pid}) on ${gate.vault}; ` +
        "content writers on this machine write again. Run the migration again with `--resume` " +
        "to finish the interrupted run, or with `--rollback` to undo it.\n",
    );
  }
  return 0;
}

export async function runRemoveLegacy(
  vault: string,
  configPath: string,
  force: boolean,
  json: boolean,
): Promise<number> {
  const { removeLegacy, describeBytes, RemovalStoppedError } = await openStoreMigration().groups(
    "removal",
    "sizes",
  );
  let result;
  try {
    result = removeLegacy(vault, {
      at: storeMigrationSite(configPath),
      force,
      ...(await removalOperations()),
    });
  } catch (exc) {
    const code = failWith("remove the legacy tree", exc);
    // The message goes to places where a file may not be named, so the names stand apart.
    const waiting = exc instanceof RemovalStoppedError ? exc.waiting : [];
    if (waiting.length > 0) {
      process.stderr.write(`${waiting.length} file(s) wait:\n  ${waiting.join("\n  ")}\n`);
    }
    return code;
  }
  // Nothing of the tree is left to remove: the state the command exists
  // for holds, so it succeeds, and names the cohort as a removal does.
  if (json) {
    writeJson(result);
    return result.removed || result.reason === "no-legacy-tree" ? 0 : 1;
  }
  if (!result.removed && result.reason === "no-legacy-tree") {
    process.stdout.write(
      [
        "The legacy tree is not in this vault and this machine left no legacy files in it; " +
          "nothing was moved.",
        ...cohortLines(result),
      ].join("\n") + "\n",
    );
    return 0;
  }
  if (!result.removed) {
    const cohort = result.reason === "cohort-pending" ? cohortLines(result) : [];
    process.stdout.write(
      [`The legacy tree stays in the vault: ${keptBecause(result)}.`, ...cohort].join("\n") + "\n",
    );
    return 1;
  }
  process.stdout.write(`${removedLines(result, { describeBytes }).join("\n")}\n`);
  return 0;
}

/** A date of the report, as a day. */
function dayOf(iso: string | null): string {
  return iso === null ? "none" : iso.slice(0, 10);
}

/**
 * The devices that switched (every one with a switch record, a later
 * machine's too), those retired by hand, and those retired by silence.
 */
export function cohortLines(
  result: Pick<
    SilenceReport,
    "switched" | "retired" | "retired_by_silence" | "silence_threshold_days" | "as_of"
  >,
): string[] {
  const lines: string[] = [];
  if (result.switched.length > 0) lines.push(`switched: ${result.switched.join(", ")}`);
  if (result.retired.length > 0) lines.push(`retired by hand: ${result.retired.join(", ")}`);
  if (result.retired_by_silence.length > 0) {
    const listed = result.retired_by_silence
      .map((d) => `${d.device} (last evidence ${dayOf(d.last_evidence)})`)
      .join(", ");
    lines.push(
      `retired by silence (no evidence of life for more than ${result.silence_threshold_days} ` +
        `days before ${dayOf(result.as_of)}): ${listed}`,
    );
  }
  return lines;
}

/** The warning line for ledger rows the legacy ledgers do not get back, or none. */
function ledgerWarning(kept: Readonly<Record<string, number>>): string[] {
  const entries = Object.entries(kept);
  if (entries.length === 0) return [];
  const listed = entries.map(([ledger, n]) => `${ledger} ${n}`).join(", ");
  return [
    `warning: ledger rows written after the switch stay in the brain store only, and the ` +
      `legacy release does not see them: ${listed}`,
  ];
}

/** The warning line for the pinned notes of projects the legacy page cannot hold, or none. */
function projectNotesWarning(projects: number): string[] {
  if (projects === 0) return [];
  return [
    `warning: the pinned notes of ${projects} project(s) stay in the brain store only: ` +
      "Brain/pinned.md holds the one note all projects share",
  ];
}

/** The records a rollback could only name: another process wrote them after its last read. */
export function onlyInStoreWarning(
  records: ReadonlyArray<{ readonly id: string; readonly kind: string }> | null,
): string[] {
  if (records === null) {
    return [
      "warning: the store could not be read once more to look for records written while the " +
        "rollback finished; one written then is in the brain store only",
    ];
  }
  if (records.length === 0) return [];
  return [
    `warning: ${records.length} record(s) written while the rollback finished are in the brain ` +
      `store only: ${summariseList(records.map((r) => `${r.id} ${r.kind}`))}. Write them again, ` +
      "or run `o2b brain migrate-store`, which reads the brain from the store again",
  ];
}

type Removal = StoreMigrationGroupsOf<"removal" | "sizes">;
type KeptResult = Extract<ReturnType<Removal["removeLegacy"]>, { readonly removed: false }>;

/** Why the legacy tree stayed, one sentence per reason; a new reason fails the type check. */
function keptBecause(result: KeptResult): string {
  switch (result.reason) {
    case "cohort-pending": {
      const verb = result.pending.length === 1 ? "writes" : "write";
      const dated =
        result.pending_evidence.length === 1
          ? dayOf(result.pending_evidence[0]!.last_evidence)
          : result.pending_evidence.map((d) => `${d.device} ${dayOf(d.last_evidence)}`).join(", ");
      return (
        `${result.pending.join(", ")} still ${verb} the legacy layout (last evidence ${dated}); ` +
        "upgrade and migrate each one, retire the ones that are gone with " +
        "`o2b store device retire <device-id>`, or pass --force"
      );
    }
    case "held-back":
      return (
        `${result.held_back} legacy item(s) belong to the ${result.missing.join(", ")} ` +
        "partition of the brain store, which this machine does not hold, and the legacy tree " +
        "is their only copy; nothing was moved, even with --force. Bring that partition here, " +
        "or remove the tree on a machine that holds it" +
        (result.replaced === undefined
          ? ""
          : `. Versions of files an interrupted removal replaced are kept in ${result.replaced}`)
      );
    case "not-switched":
      return "this machine has not switched to the brain store; run the migration first";
    case "no-legacy-tree":
      return "nothing of the legacy tree is in the vault";
    default: {
      const unknown: never = result;
      return String((unknown as KeptResult).reason);
    }
  }
}

export async function runRollback(
  vault: string,
  configPath: string,
  json: boolean,
): Promise<number> {
  const { rollback, RollbackRefusedError } = await openStoreMigration().rollback();
  let result;
  try {
    result = rollback(vault, {
      at: storeMigrationSite(configPath),
      ...(await rollbackOperations()),
    });
  } catch (exc) {
    if (exc instanceof RollbackRefusedError) {
      process.stderr.write(`error: ${exc.message}\n`);
      return 1;
    }
    return failWith("roll back the brain store migration", exc);
  }
  if (json) {
    writeJson(result);
    return 0;
  }
  const kept = Object.entries(result.no_legacy_form)
    .map(([kind, n]) => `${kind} ${n}`)
    .join(", ");
  process.stdout.write(
    [
      `Device ${result.device} is back on the legacy layout.`,
      `restored: ${result.restored_files} Brain entr(ies) from the migration snapshot, ${result.restored_backups} backed-up file(s)`,
      `written back into the legacy tree: ${result.replayed.length} record(s), in fold order`,
      `kept in the store only (no legacy form): ${kept || "none"}`,
      `refused (a path that leaves the brain tree): ${result.refused.length} record(s)`,
      ...result.refused.map((r) => `  ${r.id} ${r.kind}: ${r.reason}`),
      ...projectNotesWarning(result.project_notes_kept),
      ...ledgerWarning(result.ledger_rows_kept),
      ...onlyInStoreWarning(result.only_in_store),
      ...(result.device_tokens_aside === null
        ? []
        : [
            "warning: the MCP token map changed in the vault and on this machine since the " +
              `switch; the vault's counts again, this machine's is kept at ${result.device_tokens_aside}. ` +
              "Revoke again any token you revoked on this machine since then",
          ]),
      ...(result.legacy_tree_kept === null
        ? []
        : [
            "warning: some legacy files could not be read, an interrupted rollback had left " +
              "them cut short, they were changed since, the brain store held a later text, or they " +
              "waited for a text of the brain store and were never imported; what stood there is " +
              `kept in ${result.legacy_tree_kept} ` +
              "(a later copy, if one was needed, is beside it with a number added)",
          ]),
    ].join("\n") + "\n",
  );
  return 0;
}

/** How many entries a long list names before it counts the rest. */
const LIST_SHOWN = 5;

/** A list as "a, b, c, d, e and N more" (`--json` carries every entry). */
export function summariseList(items: ReadonlyArray<string>, shown: number = LIST_SHOWN): string {
  if (items.length <= shown) return items.join(", ");
  return `${items.slice(0, shown).join(", ")} and ${items.length - shown} more`;
}

/** The files an import put below what the store holds, or nothing. */
export function renderOlder(older: ReadonlyArray<string> = []): string[] {
  if (older.length === 0) return [];
  return [
    `${older.length} file(s) are older than what the store holds of the page, the rule or the ` +
      "pinned context. What the store holds stays, and the text of the file is kept in the store " +
      "as an earlier version. Saving such a file again does not make its text the current one; " +
      "write the text into the page instead:",
    ...older.map((path) => `  ${path}`),
  ];
}

/** The open files an import took in as private, or nothing. */
export function renderKeptPrivate(files: ReadonlyArray<string> = []): string[] {
  if (files.length === 0) return [];
  return [
    `${files.length} file(s) have no mark that makes them private, and their page is private in ` +
      "the store. The text of the file is the current one and the page stays private:",
    ...files.map((path) => `  ${path}`),
  ];
}

type RemovedResult = Extract<ReturnType<Removal["removeLegacy"]>, { readonly removed: true }>;

/** The text report of a removal that moved the tree, one line per fact. */
export function removedLines(
  result: RemovedResult,
  { describeBytes }: Pick<Removal, "describeBytes">,
): string[] {
  const dropped = result.skipped_sizes;
  const lines = [
    result.tree_already_left
      ? `The legacy tree had already left the vault; moved this machine's leftover ` +
        `${result.moved.join(", ")} out of the vault into ${result.archive}.`
      : `Moved ${result.moved.join(", ")} out of the vault into ${result.archive}.`,
    dropped.length > 0
      ? `Deleted ${dropped.length} rebuildable file(s) instead of archiving them (index, caches, ` +
        `generated pages; ${describeBytes(result.skipped_bytes)}, recreated by a rebuild): ` +
        `${summariseList(dropped.map((d) => `${d.path} (${describeBytes(d.bytes)})`))}. ` +
        "Everything else was moved into the archive, not deleted."
      : "Nothing was deleted: everything was moved into the archive.",
    `late legacy writes imported first: ${result.imported}`,
  ];
  if (result.replaced !== undefined) {
    lines.push(
      "warning: the archive already held other versions of some files; they are kept in " +
        `${result.replaced}, and what only they say may not be in the brain store`,
    );
  }
  const waiting = result.waiting_for_store ?? [];
  if (waiting.length > 0) {
    lines.push(
      `warning: ${waiting.length} file(s) were not imported, because a text of the brain store ` +
        "they wait for has not arrived; they are in the archive only:",
      ...waiting.map((path) => `  ${path}`),
    );
  }
  lines.push(...renderOlder(result.older_than_store), ...renderKeptPrivate(result.kept_private));
  lines.push(...cohortLines(result));
  if (result.forced && result.stopped.length > 0) {
    lines.push(
      `forced: ${result.stopped.join(", ")} will no longer reach the brain store until migrated`,
    );
  }
  return lines;
}
