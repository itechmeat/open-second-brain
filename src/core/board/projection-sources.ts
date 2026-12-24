/**
 * The sources the board projection reads (change task-board, WP3; design
 * D4 "Local reach only", "Whole reads", L5).
 *
 *  - **Local audience.** Pledges and obligations through their own readers
 *    at local reach (`listPledges`, `listObligations`), each page the
 *    caller's predicate refuses left out; a folder that cannot be listed
 *    makes the answer partial, naming the source.
 *  - **Vault audience** (L5). The human view's own lane rule over the store
 *    handle in use, as `lanePages` applies it: the `shared` partition's
 *    lane records of the kinds `LANE_ENTRY_KIND` and
 *    `LANE_ENTRY_REMOVE_KIND` only, a record whose value carries a private
 *    region dropped, the rest folded with `foldLaneEntries`, an entry whose
 *    fields are private skipped. On a vault that has not switched the
 *    pledge and obligation pages are files: a page whose frontmatter is
 *    private or whose text carries a private region is skipped. Milestones
 *    come from the `shared` topic records without a private region. No
 *    `board` record and nothing of the `private` partition is read, and
 *    nothing of the configured store when another handle is given.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { listObligations, obligationStemRel } from "../commitments/obligations.ts";
import { laneTarget, quarantinedTargets } from "../store/repair-records.ts";
import { laneStoreFold } from "../store/lane-fold-cache.ts";
import { obligationsDir, pledgesDir } from "../brain/paths.ts";
import { listPledges, pledgeRel } from "../commitments/pledges.ts";
import {
  SETTING_BOARD_DONE_WINDOW_DAYS,
  SETTING_BOARD_OBLIGATION_LEAD_DAYS,
} from "../store/constants.ts";
import type { StorePartition } from "../store-engine/index.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { lanePagesInStore, laneVaultRoot } from "../store/lane-pages.ts";
import { foldLaneEntries, LANE_ENTRY_KIND, LANE_ENTRY_REMOVE_KIND } from "../store/lane-records.ts";
import { isPrivateFrontmatter } from "../store/private-page.ts";
import { textCarriesPrivateRegion, valueCarriesPrivateRegion } from "../store/private-region.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { TopicFold } from "../topics/index.ts";
import { TOPIC_STREAM } from "./constants.ts";
import type { BoardTopicFold } from "./fold-types.ts";
import { parseFrontmatterText } from "../vault.ts";
import { BOARD_SETTINGS, MissingOperationError } from "../paths/index.ts";
import { configPathOption } from "./read.ts";
import type { ObligationSource, PledgeSource, ProjectionWindows } from "./projection-rows.ts";

/** A store the projection reads: its root and the partitions this machine holds. */
export interface ProjectionStore {
  readonly root: string;
  readonly partitions: ReadonlySet<StorePartition>;
}

/** The projected sources of one audience, and the sources not read whole. */
export interface ProjectedSources {
  readonly pledges: ReadonlyArray<PledgeSource>;
  readonly obligations: ReadonlyArray<ObligationSource>;
  readonly partial: ReadonlyArray<string>;
}

const PLEDGES_SOURCE = "pledges";
const OBLIGATIONS_SOURCE = "obligations";
/** The source named when the `shared` partition's records were not read whole. */
export const SHARED_SOURCE = "shared";

function settingDefault(key: string): number {
  const value = BOARD_SETTINGS.find((setting) => setting.key === key)?.default;
  return typeof value === "number" ? value : 0;
}

/** The two windows of the projection from the `shared` settings of `store`, defaults otherwise. */
export function projectionWindows(store: ProjectionStore | null): ProjectionWindows {
  const settings =
    store !== null && store.partitions.has("shared")
      ? foldSettings(readStreamRecords(store.root, "shared", { stream: "settings" }).records)
      : null;
  const value = (key: string): number => {
    const set = settings === null ? undefined : settingValue(settings, key);
    return typeof set === "number" ? set : settingDefault(key);
  };
  return {
    doneDays: value(SETTING_BOARD_DONE_WINDOW_DAYS),
    leadDays: value(SETTING_BOARD_OBLIGATION_LEAD_DAYS),
  };
}

function msOf(stamp: string): number | undefined {
  const ms = Date.parse(stamp);
  return Number.isNaN(ms) ? undefined : ms;
}

/** The pledges and obligations of a caller at local reach, through their own readers. */
export function localProjectedSources(
  vault: string | null,
  now: Date,
  readable: (rel: string) => boolean,
  configPath: string | undefined,
): ProjectedSources {
  const root = laneVaultRoot(vault);
  const partial: string[] = [];
  // A pledge or an obligation a content repair holds in quarantine (a
  // test run's sample) is not projected (`repairs/records.ts`).
  const quarantined = laneQuarantine(configPath);
  let pledges: PledgeSource[] = [];
  try {
    pledges = listPledges(root, {
      now,
      readable,
      includeFulfilled: true,
      ...configPathOption(configPath),
    })
      .filter((item) => !quarantined.has(laneTarget("pledges", item.slug)))
      .map((item) => ({
        slug: item.slug,
        title: item.title,
        due: item.due,
        fulfilled: item.fulfilled,
      }));
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    partial.push(PLEDGES_SOURCE);
  }
  let obligations: ObligationSource[] = [];
  try {
    obligations = listObligations(root, { now, ...configPathOption(configPath) })
      .filter((item) => readable(obligationStemRel(item.slug)))
      .filter((item) => !quarantined.has(laneTarget("obligations", item.slug)))
      .map((item) => {
        const createdMs = msOf(item.createdAt);
        return {
          slug: item.slug,
          title: item.title,
          nextDue: item.nextDue,
          lastDone: item.lastDone,
          lastDue: item.lastDue,
          ...(createdMs !== undefined ? { createdMs } : {}),
        };
      });
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    partial.push(OBLIGATIONS_SOURCE);
  }
  return { pledges, obligations, partial };
}

/** The lane targets held in quarantine, from the cached lane fold; none when it cannot be read. */
function laneQuarantine(configPath: string | undefined): ReadonlySet<string> {
  try {
    return laneStoreFold(configPath).quarantined ?? new Set();
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return new Set();
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function orNull(value: unknown): string | null {
  const v = text(value);
  return v === "" ? null : v;
}

function pledgeOf(slug: string, fields: Readonly<Record<string, unknown>>): PledgeSource {
  const evidence = fields["evidence"];
  return {
    slug,
    title: text(fields["title"]) || slug,
    due: text(fields["due"]),
    fulfilled: orNull(fields["fulfilled"]),
    evidence: Array.isArray(evidence)
      ? evidence.filter((quote): quote is string => typeof quote === "string")
      : [],
  };
}

function obligationOf(slug: string, fields: Readonly<Record<string, unknown>>): ObligationSource {
  const lastDue = orNull(fields["last_due"]);
  return {
    slug,
    title: text(fields["title"]) || slug,
    nextDue: text(fields["next_due"]) || text(fields["anchor"]),
    lastDone: orNull(fields["last_done"]),
    lastDue: lastDue !== null && /^\d{4}-\d{2}-\d{2}$/u.test(lastDue) ? lastDue : null,
  };
}

/** The pages of one lane folder as files: name and text, a folder that cannot be listed `null`. */
function pageFiles(dir: string): Array<{ slug: string; text: string }> | null {
  if (!existsSync(dir)) return [];
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".md"));
  } catch {
    return null;
  }
  const out: Array<{ slug: string; text: string }> = [];
  for (const name of names.toSorted()) {
    try {
      out.push({ slug: name.slice(0, -3), text: readFileSync(join(dir, name), "utf8") });
    } catch {
      continue;
    }
  }
  return out;
}

/** The shared pledges and obligations of an unswitched vault, from its page files (L5). */
function vaultPageSources(vault: string, readable: (rel: string) => boolean): ProjectedSources {
  const partial: string[] = [];
  const shared = (dir: string, source: string) => {
    const files = pageFiles(dir);
    if (files === null) {
      partial.push(source);
      return [];
    }
    return files.flatMap(({ slug, text: page }) => {
      if (textCarriesPrivateRegion(page)) return [];
      const [meta] = parseFrontmatterText(page);
      return isPrivateFrontmatter(meta) ? [] : [{ slug, fields: meta }];
    });
  };
  const pledges = shared(pledgesDir(vault), PLEDGES_SOURCE)
    .filter(({ slug }) => readable(pledgeRel(slug)))
    .map(({ slug, fields }) => pledgeOf(slug, fields));
  const obligations = shared(obligationsDir(vault), OBLIGATIONS_SOURCE)
    .filter(({ slug }) => readable(obligationStemRel(slug)))
    .map(({ slug, fields }) => obligationOf(slug, fields));
  return { pledges, obligations, partial };
}

/** The shared pledges and obligations of `store`'s lane records, by the view's lane rule (L5). */
function vaultLaneSources(
  store: ProjectionStore,
  readable: (rel: string) => boolean,
): ProjectedSources {
  if (!store.partitions.has("shared")) return { pledges: [], obligations: [], partial: [] };
  const read = readStreamRecords(store.root, "shared", { stream: "events" });
  const usable = read.records.filter(
    (record) =>
      (record.kind === LANE_ENTRY_KIND || record.kind === LANE_ENTRY_REMOVE_KIND) &&
      !valueCarriesPrivateRegion(record.body),
  );
  const pledges: PledgeSource[] = [];
  const obligations: ObligationSource[] = [];
  const quarantined = quarantinedTargets(read.records);
  for (const state of foldLaneEntries(usable).entries.values()) {
    const value = state.value;
    if (value === null || value.entry.includes("/") || isPrivateFrontmatter(value.fields)) continue;
    if (quarantined.has(laneTarget(value.lane, value.entry))) continue;
    if (value.lane === "pledges" && readable(pledgeRel(value.entry))) {
      pledges.push(pledgeOf(value.entry, value.fields));
    } else if (value.lane === "obligations" && readable(obligationStemRel(value.entry))) {
      obligations.push(obligationOf(value.entry, value.fields));
    }
  }
  return { pledges, obligations, partial: read.unreadable.length > 0 ? [SHARED_SOURCE] : [] };
}

/**
 * The shared pledges and obligations for the vault audience: the page files
 * of a vault that has not switched, else the lane records of `store`.
 */
export function vaultProjectedSources(
  vault: string | null,
  store: ProjectionStore | null,
  readable: (rel: string) => boolean,
  configPath: string | undefined,
): ProjectedSources {
  if (vault !== null && !lanePagesInStore(vault, configPath))
    return vaultPageSources(vault, readable);
  return store === null
    ? { pledges: [], obligations: [], partial: [] }
    : vaultLaneSources(store, readable);
}

/** The topics of `store`'s `shared` topic records without a private region (L5). */
export function sharedTopics(
  store: ProjectionStore | null,
  foldTopics: BoardTopicFold["foldTopics"],
): {
  readonly fold: TopicFold;
  readonly partial: ReadonlyArray<string>;
} {
  if (store === null || !store.partitions.has("shared")) {
    return { fold: foldTopics([]), partial: [] };
  }
  const read = readStreamRecords(store.root, "shared", { stream: TOPIC_STREAM });
  const records: StoreRecord[] = read.records.filter((r) => !valueCarriesPrivateRegion(r.body));
  return { fold: foldTopics(records), partial: read.unreadable.length > 0 ? [SHARED_SOURCE] : [] };
}
