/**
 * The restore of one rule the nightly pass retired: what its records say of
 * the retirement and of the life before it, and the write that ends it. Which
 * rules come back is decided by the pass (`core/dream`, the restore plan).
 *
 * The write holds the rule's state and none of its words. Two records, in this
 * order:
 *
 *  - at the owner's authority, `retired_at` cleared, in a record of the state
 *    alone. An agent's authority does not end a retirement
 *    (`store/fold-preferences.ts`), and a record of the state is no claim on
 *    the rule as a whole, so who may remove it is as before;
 *  - at an agent's authority, as the pass writes, the status with the time it
 *    began (for a trial its end as well) and the other fields of the retirement cleared, so that a later
 *    pass can retire the rule again.
 *
 * Without the second record the rule still reads as retired.
 */

import { appendLogEvent } from "../brain/log.ts";
import { preferencePathOf, validateSlug } from "../brain/paths.ts";
import { acquireLockSync } from "../brain/sync-lockfile.ts";
import {
  BRAIN_PREFERENCE_STATUS,
  type BrainPreference,
  type BrainPreferenceStatus,
} from "../brain/types.ts";
import { BRAIN_LOG_EVENT_KIND, isoSecond, type PlatformDirsEnv } from "../paths/index.ts";
import { PREFERENCE_SET_KIND } from "../store/constants.ts";
import { preferenceSetRecord } from "../store/dual-write-records.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import {
  foldPreferences,
  preferenceRecordAuthority,
  RETIRE_ONLY_FIELDS,
} from "../store/fold-preferences.ts";
import { withOperationPrivacy } from "../store/operation-scope.ts";
import type { StorePreference } from "../store/read/store-entities.ts";
import { storeWrite } from "../store/store-write.ts";
import { isRetiredEntry, preferenceLockTarget, retiredReason } from "./preference-store.ts";
import { preferenceFromStoreEntry } from "./preference.ts";
import {
  asStateRecord,
  currentEntry,
  currentIncarnation,
  withRuleState,
} from "./rule-state-place.ts";

/** What the records of a retired rule say of its retirement. */
export interface RuleRetirement {
  /** The record the rule is read as retired by. */
  readonly record: string;
  readonly reason: string | null;
  readonly at: string | null;
  /** The last use the retirement recorded. */
  readonly lastUse: string | null;
  readonly byOwner: boolean;
  /** The rule names a successor. */
  readonly replaced: boolean;
  /** The rule as it stood before the retirement, `null` when no record says so. */
  before(): BrainPreference | null;
}

const textOf = (value: unknown): string | null => (typeof value === "string" ? value : null);

const fieldsOf = (record: { readonly body: Readonly<Record<string, unknown>> }) =>
  record.body["fields"] as Readonly<Record<string, unknown>>;

/** The retirement of the rule `entry` holds, or `null` when it is not retired. */
export function readRetirement(
  vault: string | null,
  slug: string,
  entry: StorePreference,
): RuleRetirement | null {
  const { exists, fields, fieldWinners, history } = entry.state;
  const record = history.find((each) => each.id === fieldWinners["status"]);
  if (!exists || !isRetiredEntry(entry) || record === undefined) return null;
  // What the record itself says: a register can hold a value of another life.
  const said = { ...fields, ...fieldsOf(record) };
  return {
    record: record.id,
    reason: textOf(retiredReason(entry)),
    at: textOf(said["retired_at"]),
    lastUse: textOf(said["last_evidence_at"]),
    byOwner: preferenceRecordAuthority(record) === "human",
    replaced: (fields["superseded_by"] ?? null) !== null,
    before: () => lifeBefore(vault, slug, entry),
  };
}

/**
 * The rule without the retirements that ended its last life: its records up to
 * the first of them, and of the later ones those that retire nothing, such as
 * a deadline the owner moved on another machine.
 */
function lifeBefore(
  vault: string | null,
  slug: string,
  entry: StorePreference,
): BrainPreference | null {
  const sets = currentIncarnation(entry.state).filter((each) => each.kind === PREFERENCE_SET_KIND);
  const read = (records: typeof sets) => foldPreferences(records).preferences.get(entry.state.id);
  let live = sets.length;
  for (; live > 0; live -= 1) {
    const state = read(sets.slice(0, live));
    if (state?.exists === true && state.fields["status"] !== "retired") break;
  }
  if (live === 0) return null;
  const state = read(
    sets.filter((each, at) => at < live || fieldsOf(each)["status"] !== "retired"),
  )!;
  try {
    return preferenceFromStoreEntry(vault, slug, { ...entry, state });
  } catch {
    // Records that do not make up a rule do not say what it was.
    return null;
  }
}

/** One rule to bring back, and as what. */
export interface RuleRestore {
  /** `pref-<slug>` */
  readonly preference: string;
  /** The record that retired it. */
  readonly retirement: string;
  readonly status: BrainPreferenceStatus;
  /** When the new trial ends, for a rule that returns to one. */
  readonly until?: string;
}

export interface RestoreRuleOptions {
  readonly configPath: string;
  readonly platformDirsEnv: PlatformDirsEnv;
  /** When its confirmation begins. */
  readonly now: Date;
  readonly agent: string;
}

/** `changed`: another retirement holds, or none. `locked`: another writer has the rule. */
export type RestoreOutcome = "restored" | "changed" | "locked";

/**
 * End the retirement `rule` names, under the lock of the rule and only while
 * the rule still reads as retired by it. The rule keeps the partition it is
 * read from: a record without words does not say that it is private.
 */
export function restoreRule(
  vault: string | null,
  rule: RuleRestore,
  opts: RestoreRuleOptions,
): RestoreOutcome {
  const { configPath, now } = opts;
  const slug = rule.preference.slice("pref-".length);
  validateSlug(slug);
  let lock: ReturnType<typeof acquireLockSync>;
  try {
    lock = acquireLockSync(
      preferenceLockTarget(preferencePathOf(vault, slug), slug, true, opts.platformDirsEnv),
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ELOCKED") return "locked";
    throw err;
  }
  try {
    const entry = currentEntry(rule.preference, configPath);
    if (entry === undefined) return "changed";
    if (readRetirement(vault, slug, entry)?.record !== rule.retirement) return "changed";
    return withOperationPrivacy(entry.private, () => {
      storeWrite(
        () => withRuleState(rule.preference, restoreRecords(rule, entry, now), configPath),
        { vault, configPath },
      );
      appendLogEvent(
        vault,
        {
          timestamp: isoSecond(now),
          eventType: BRAIN_LOG_EVENT_KIND.restore,
          body: { preference: `[[${rule.preference}]]`, agent: opts.agent },
        },
        { storePrivate: entry.private, configPath },
      );
      return "restored" as const;
    });
  } finally {
    lock.release();
  }
}

/** The two records of the module's head, the owner's first. */
function restoreRecords(rule: RuleRestore, entry: StorePreference, now: Date): DualWriteRecord[] {
  const { fields } = entry.state;
  // On a trial the time says when it began: the pass confirms the rule no
  // earlier than that, whatever older use it finds (`decideStatus`).
  const state: Record<string, unknown> = { status: rule.status, confirmed_at: isoSecond(now) };
  if (rule.status === BRAIN_PREFERENCE_STATUS.unconfirmed) state["unconfirmed_until"] = rule.until;
  for (const name of RETIRE_ONLY_FIELDS) {
    if (name !== "retired_at" && (fields[name] ?? null) !== null) state[name] = null;
  }
  // The tag the retirement put in the place of the rule's own.
  const tags = fields["tags"];
  if (Array.isArray(tags) && tags.includes("brain/retired")) {
    state["tags"] = tags.map((tag) => (tag === "brain/retired" ? "brain/preference" : tag));
  }
  const place = { id: rule.preference, private: entry.private };
  const scope = textOf(fields["scope"])?.trim() || null;
  const ended = preferenceSetRecord({
    ...place,
    frontmatter: { retired_at: null },
    authority: "human",
  })!;
  const again = preferenceSetRecord({ ...place, frontmatter: state, authority: "agent" })!;
  return [asStateRecord({ ...ended, scope }), { ...again, scope }];
}
