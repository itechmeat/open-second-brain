/**
 * The display names of the projects on the pulse board (change
 * pulse-project-names, design D1 to D6).
 *
 * A display name is an entry `<key> <name>` of the shared setting
 * `pulse.project_names`, which folds per entry with the project's key as
 * its slot, so two machines that name two projects before they sync keep
 * both names. It is cosmetic and never an address: no command resolves a
 * project by it. Only the owner writes it: `o2b brain pulse name`, an
 * agent's relay of the owner's own words (`brain_pulse`'s `name` change),
 * or the settings command from the owner's terminal.
 *
 * The rule of an entry and of a name, and the one function every human
 * reader passes a stored name through, live in the leaf `name-rule.ts`,
 * which the settings fold imports too.
 */

import { join } from "node:path";

import { SETTING_PULSE_PROJECT_NAMES } from "../store/constants.ts";
import { LockBusyError } from "../store-engine/index.ts";
import { withLocalLock } from "../store/local-lock.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { PULSE_STATE_DIR, PULSE_WRITE_LOCK } from "./constants.ts";
import { readPulseRecords } from "./fold.ts";
import { pulseNameEntry, pulseNameRefusal } from "./name-rule.ts";
import { pulseNameProblem, pulseTrimName } from "../store/setting-grammar.ts";
import { pulseProjectNamesOf } from "./project-name-read.ts";
import { pulseOwnerSettingsContext, settingsWriteTo } from "./project-order.ts";
import type { PulseSettingsOperations } from "./settings-operations.ts";
import { readSettingsRecords } from "./snapshot.ts";
import { requireMembers } from "./view-operations.ts";
import { pokePulseWake } from "./wake-signal.ts";

export {
  PULSE_NAME_MARKS_MAX,
  PULSE_NAME_MAX,
  PULSE_NAMES_MAX,
  pulseNameEntryProblem,
  pulseNameProblem,
  pulseNamesValueProblem,
  pulseTrimName,
  splitPulseNameEntry,
} from "../store/setting-grammar.ts";
export { pulseNameEntry, pulseShownName } from "./name-rule.ts";
export { pulseProjectNamesOf } from "./project-name-read.ts";

/** Who writes a name: the owner, through the settings commit (design D5). */
export interface PulseNameContext {
  readonly vault: string | null;
  readonly configPath: string;
  /** The name stamped on the settings record. */
  readonly agent: string;
  /** The settings writes bound to the store the board was read from. */
  readonly settings: PulseNameSettings;
}

/** The settings operations a write of a name uses. */
export type PulseNameSettings = Pick<
  PulseSettingsOperations,
  "writeStoreSettingEntries" | "storeSettingEntriesPrivate" | "BrainSettingError"
>;

/** Refuse, by name and before any read, settings operations a write of a name lacks. */
export function requirePulseNameSettings(
  operation: string,
  settings: PulseNameSettings | undefined,
): void {
  requireMembers(operation, settings, [
    "writeStoreSettingEntries",
    "storeSettingEntriesPrivate",
    "BrainSettingError",
  ]);
}

/** What a write of a display name did; nothing is written unless `saved` or `cleared`. */
export type PulseNameWrite =
  | { readonly kind: "saved"; readonly key: string; readonly name: string }
  | { readonly kind: "cleared"; readonly key: string }
  /** The name asked for is the one in force (`null`: a clear of a project with no name). */
  | { readonly kind: "unchanged"; readonly key: string; readonly name: string | null }
  /** The name breaks the rule of a name, or holds a private region (design D3, D4.4). */
  | { readonly kind: "invalid"; readonly field: "name"; readonly problem: string }
  /** A shard of the board or of the settings could not be read whole. */
  | { readonly kind: "incomplete"; readonly shards: ReadonlyArray<string> }
  /** The settings path names another store than the one given. */
  | { readonly kind: "other-store" }
  /** The operation privacy verdict over the name is private (`private_setting_value`). */
  | { readonly kind: "private"; readonly message: string }
  /** Another process holds the board's write lock past the store lock wait. */
  | { readonly kind: "busy" };

/** The settings change of one entry of `pulse.project_names`. */
const entryChange = (entry: string, present: boolean) => ({
  name: SETTING_PULSE_PROJECT_NAMES,
  entry,
  present,
});

/**
 * What a name write would do, judged before anything is written
 * (design D5 steps 2 and 3, D4.4): the whole reads, the name in force,
 * the store, the private verdict. `null` when the entry is to be written.
 * `staged` is the name the earlier `name` changes of one call staged
 * (design D8), against which `name` is judged in place of the name in
 * force; absent: the name in force.
 */
export function pulseNameWriteCheck(
  store: StoreHandle,
  key: string,
  name: string | null,
  ctx: PulseNameContext,
  staged?: string | null,
): Exclude<PulseNameWrite, { kind: "saved" | "cleared" | "busy" }> | null {
  if (name !== null) {
    const problem = pulseNameRefusal(name);
    if (problem !== null) return { kind: "invalid", field: "name", problem };
  }
  // The project of the key, or the name in force, may be in a shard that
  // cannot be read: nothing is judged from a partial view.
  const board = readPulseRecords(store);
  if (board.unreadable.length > 0) return { kind: "incomplete", shards: board.unreadable };
  const records = readSettingsRecords(store);
  if (records === null) return { kind: "incomplete", shards: ["shared/settings"] };
  const inForce = staged !== undefined ? staged : (pulseProjectNamesOf(records).get(key) ?? null);
  if (inForce === name) return { kind: "unchanged", key, name };
  if (!settingsWriteTo(store, ctx)) return { kind: "other-store" };
  const change = entryChange(name === null ? key : pulseNameEntry(key, name), name !== null);
  if (ctx.settings.storeSettingEntriesPrivate(pulseOwnerSettingsContext(store, ctx), [change])) {
    return {
      kind: "private",
      message:
        "the name names a private page or carries a <private> region; the names of the " +
        "projects are read by every machine",
    };
  }
  return null;
}

/**
 * Set (`name`) or clear (`null`) the display name of the project of
 * `key` while the caller holds the board's write lock (design D5): the
 * checks of {@link pulseNameWriteCheck}, then one `setting-entry` record
 * with human authority appended to `store` itself, then a poke of the
 * wake channel. `name` is trimmed once first. Throws what a failed append
 * throws, a `private_setting_value` refusal aside.
 */
export function pulseNameWriteLocked(
  store: StoreHandle,
  key: string,
  name: string | null,
  ctx: PulseNameContext,
): Exclude<PulseNameWrite, { kind: "busy" }> {
  const trimmed = name === null ? null : pulseTrimName(name);
  const refused = pulseNameWriteCheck(store, key, trimmed, ctx);
  if (refused !== null) return refused;
  const change = entryChange(
    trimmed === null ? key : pulseNameEntry(key, trimmed),
    trimmed !== null,
  );
  try {
    ctx.settings.writeStoreSettingEntries(pulseOwnerSettingsContext(store, ctx), [change]);
  } catch (err) {
    if (err instanceof ctx.settings.BrainSettingError && err.code === "private_setting_value") {
      return { kind: "private", message: err.message };
    }
    throw err;
  }
  pokePulseWake(store.deviceStateDir);
  return trimmed === null ? { kind: "cleared", key } : { kind: "saved", key, name: trimmed };
}

/** What the append of one relayed name did: written, or already in force when it was rechecked. */
export type PulseNameOutcome = "recorded" | "already_recorded";

/**
 * What {@link pulseNamesWriteLocked} did: the outcome of each name in call
 * order, the entries written (`saved`) or none to write (`unchanged`); or
 * the refusal of a name that no longer passes, when nothing is written.
 */
export type PulseNamesWrite =
  | {
      readonly kind: "saved" | "unchanged";
      readonly key: string;
      /** The name in force after the append. */
      readonly name: string;
      readonly outcomes: ReadonlyArray<PulseNameOutcome>;
    }
  | Exclude<PulseNameWrite, { kind: "saved" | "cleared" | "unchanged" | "busy" }>;

/**
 * Append the relayed names `names` of the project of `key` while the
 * caller holds the board's write lock (design D8): the `name` changes of
 * one call that were recorded, in call order, each judged again against
 * the name the one before it staged (the name in force before the first
 * one written). A name already in force when it is judged again (an entry
 * another device wrote arrived since the call was planned) is
 * `already_recorded` and stages nothing; the rest of the batch goes on
 * (second review of the project names, finding 4). One `setting-entry`
 * record for each name still to write, with human authority, in one
 * settings operation appended to `store` itself, so the last one holds;
 * then a poke of the wake channel. Nothing is written when one of them no
 * longer passes otherwise. Throws what a failed append throws, a
 * `private_setting_value` refusal aside.
 */
export function pulseNamesWriteLocked(
  store: StoreHandle,
  key: string,
  names: ReadonlyArray<string>,
  ctx: PulseNameContext,
): PulseNamesWrite {
  const trimmed = names.map(pulseTrimName);
  const outcomes: PulseNameOutcome[] = [];
  const written: string[] = [];
  let staged: string | undefined;
  for (const name of trimmed) {
    const refused = pulseNameWriteCheck(store, key, name, ctx, staged);
    if (refused === null) {
      written.push(name);
      staged = name;
      outcomes.push("recorded");
    } else if (refused.kind === "unchanged") {
      outcomes.push("already_recorded");
    } else {
      return refused;
    }
  }
  const inForce = staged ?? trimmed.at(-1) ?? "";
  if (written.length === 0) return { kind: "unchanged", key, name: inForce, outcomes };
  try {
    ctx.settings.writeStoreSettingEntries(
      pulseOwnerSettingsContext(store, ctx),
      written.map((name) => entryChange(pulseNameEntry(key, name), true)),
    );
  } catch (err) {
    if (err instanceof ctx.settings.BrainSettingError && err.code === "private_setting_value") {
      return { kind: "private", message: err.message };
    }
    throw err;
  }
  pokePulseWake(store.deviceStateDir);
  return { kind: "saved", key, name: inForce, outcomes };
}

/** {@link pulseNameWriteLocked} under the board's write lock. */
function underWriteLock(
  store: StoreHandle,
  key: string,
  name: string | null,
  ctx: PulseNameContext,
): PulseNameWrite {
  requirePulseNameSettings("writePulseProjectName", ctx.settings);
  try {
    return withLocalLock(join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_WRITE_LOCK), () =>
      pulseNameWriteLocked(store, key, name, ctx),
    );
  } catch (err) {
    if (err instanceof LockBusyError) return { kind: "busy" };
    throw err;
  }
}

/** The owner names the project of `key` `name`, trimmed once (design D5, D7). */
export const writePulseProjectName = (
  store: StoreHandle,
  key: string,
  name: string,
  ctx: PulseNameContext,
): PulseNameWrite => underWriteLock(store, key, name, ctx);

/** The owner removes the display name of the project of `key` (design D5, D7). */
export const clearPulseProjectName = (
  store: StoreHandle,
  key: string,
  ctx: PulseNameContext,
): PulseNameWrite => underWriteLock(store, key, null, ctx);
