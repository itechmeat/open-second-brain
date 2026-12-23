/**
 * Semantic repair work handed to agents in bounded batches: the rules no
 * subject classifies (`rules/rules-without-subject.ts`), through the tool
 * that exists, `brain_rules` (actions `batch` and `classify` with `batch`).
 *
 *  - The deterministic pre-filter runs first: a rule it can classify by
 *    shape is never offered (the worker classifies it).
 *  - A batch is small ({@link BATCH_SIZE}) and has a closed answer set:
 *    `person` (with a facet), `project` (with its name), `environment`,
 *    or `uncertain`. An uncertain rule is not offered again for
 *    {@link UNCERTAIN_DAYS} days and writes nothing.
 *  - A validator rejects the whole batch when its ids do not match the
 *    batch one to one, when its answers collapse to one label (at least
 *    {@link COLLAPSE_MIN} answers, all the same subject, facet and
 *    project), or when it contradicts
 *    the pre-filter (a `person` answer for words that name a known
 *    project or hold machine text).
 *  - After {@link BREAKER_BAD_BATCHES} rejected batches in a row the
 *    breaker holds for {@link BREAKER_HOLD_MS}: no batch is offered.
 *  - An accepted batch is written with the agent's authority and the
 *    rule's repair provenance (run: the batch id), so the owner's undo
 *    of the rule takes it back like any repair.
 *
 * The session start points at most one batch (`rule-subject-summary.ts`),
 * and tells the agent to take it at a pause, never in the middle of the
 * user's task; the tool itself hands out the next batch whenever the last
 * one is answered or dropped. A batch names the project names the store
 * knows, and a `project` answer that spells one of them another way is
 * filed under the store's spelling. When none is left, the answer says
 * how many rules rest as uncertain and how many the repair files by
 * shape. No configured model is assumed.
 */

import { personRuleProblem, PERSON_FACETS, RULE_ABOUT } from "../rules/rule-subject.ts";
import { ClassifyError, ownerWordsOf } from "../rules/rule-classify.ts";
import type { ClassifyItem } from "../rules/index.ts";
import { projectKey } from "../rules/rule-subject-place.ts";
import type { RuleSubjectRead } from "../rules/index.ts";
import { newUlid } from "../store/ulid.ts";
import { BATCHES_FILE, writeJsonObject } from "./local-state.ts";
import { readJsonObject, repairsPath } from "../store/device-state-files.ts";
import { foldRepairUndos } from "../store/repair-records.ts";
import { isExempt } from "./records.ts";
import {
  prefilterOf,
  prefTarget,
  RULES_WITHOUT_SUBJECT_RULE,
  rulesWithoutSubjectRule,
} from "./rules/rules-without-subject.ts";

export const BATCH_SIZE = 20;
export const UNCERTAIN_DAYS = 7;
export const COLLAPSE_MIN = 6;
export const BREAKER_BAD_BATCHES = 2;
export const BREAKER_HOLD_MS = 24 * 60 * 60_000;
/** The answers of a batch. */
export const BATCH_ANSWERS = Object.freeze([...RULE_ABOUT, "uncertain"] as const);

export interface BatchRule {
  readonly preference: string;
  readonly principle: string;
  readonly scope: string | null;
}

export interface OpenBatch {
  readonly id: string;
  readonly ids: ReadonlyArray<string>;
  readonly at: number;
}

interface BatchState {
  readonly open: OpenBatch | null;
  readonly bad: number;
  readonly breakerUntil: number;
  /** Rule id to the epoch ms until which it is not offered again. */
  readonly uncertain: Readonly<Record<string, number>>;
}

function readState(deviceStateDir: string): BatchState {
  const raw = readJsonObject(repairsPath(deviceStateDir, BATCHES_FILE)) ?? {};
  const open = raw["open"] as Record<string, unknown> | undefined;
  return {
    open:
      open !== undefined &&
      open !== null &&
      typeof open["id"] === "string" &&
      Array.isArray(open["ids"]) &&
      typeof open["at"] === "number"
        ? { id: open["id"], ids: open["ids"].map(String), at: open["at"] }
        : null,
    bad: typeof raw["bad"] === "number" ? raw["bad"] : 0,
    breakerUntil: typeof raw["breakerUntil"] === "number" ? raw["breakerUntil"] : 0,
    uncertain:
      typeof raw["uncertain"] === "object" && raw["uncertain"] !== null
        ? (raw["uncertain"] as Record<string, number>)
        : {},
  };
}

function writeState(deviceStateDir: string, state: BatchState): void {
  writeJsonObject(repairsPath(deviceStateDir, BATCHES_FILE), {
    open: state.open,
    bad: state.bad,
    breakerUntil: state.breakerUntil,
    uncertain: state.uncertain,
  });
}

function principleOf(read: RuleSubjectRead, id: string): string {
  const p = read.prefs.get(id)?.fields["principle"];
  return typeof p === "string" ? p : "";
}

function scopeOf(read: RuleSubjectRead, id: string): string | null {
  const s = read.prefs.get(id)?.fields["scope"];
  return typeof s === "string" ? s : null;
}

export type NextBatch =
  | {
      readonly status: "batch";
      readonly batch: OpenBatch;
      readonly rules: ReadonlyArray<BatchRule>;
      /** The project names the store knows, each once: the names a `project` answer uses. */
      readonly projects: ReadonlyArray<string>;
    }
  | {
      readonly status: "none";
      /** Unclassified rules answered uncertain lately, set aside until their week ends. */
      readonly uncertain: number;
      /** Unclassified rules the repair files by shape at its next pass, never offered. */
      readonly byShape: number;
    }
  | { readonly status: "breaker"; readonly until: number };

/** The project names a batch offers: the store's, each once by its key, sorted. */
export function batchProjects(read: RuleSubjectRead): string[] {
  return [...read.placement.projectNames].toSorted((a, b) => a.localeCompare(b));
}

/** A project key with its words run together (`hidden-lab` and `hiddenlab` alike). */
function runTogether(key: string): string {
  return key.replaceAll("-", "");
}

/**
 * The name a `project` answer is filed under: the known name of the same
 * key (case and separators: `atlas` for `Atlas`), else the one known name
 * whose words, joined, are the answer's (`HiddenLab` for `Hidden Lab`),
 * else the answer as given.
 */
export function filedProject(known: ReadonlyArray<string>, answer: string): string {
  const name = answer.trim();
  const key = projectKey(name);
  if (key === "") return name;
  const same = known.find((n) => projectKey(n) === key);
  if (same !== undefined) return same;
  const close = known.filter((n) => runTogether(projectKey(n)) === runTogether(key));
  return close.length === 1 ? close[0]! : name;
}

/**
 * The next batch: the rules no subject classifies, that the pre-filter
 * cannot classify, that the owner did not exempt and that were not
 * answered uncertain lately, oldest id first.
 */
export function nextBatch(
  read: RuleSubjectRead,
  deviceStateDir: string,
  now: number,
  unclassified: ReadonlyArray<string>,
): NextBatch {
  const state = readState(deviceStateDir);
  if (state.breakerUntil > now) return { status: "breaker", until: state.breakerUntil };
  const undos = foldRepairUndos(read.records);
  const projects = [...read.projects];
  const open = unclassified.filter(
    (id) => !isExempt(undos, RULES_WITHOUT_SUBJECT_RULE, prefTarget(id)),
  );
  // The worker's own test: a rule it leaves (the owner's words) is offered.
  const byShape = (id: string): boolean => {
    const rule = read.prefs.get(id);
    return rule !== undefined && prefilterOf(rule, projects) !== null;
  };
  const resting = (id: string): boolean => (state.uncertain[id] ?? 0) > now;
  const ids = open.filter((id) => !resting(id) && !byShape(id)).slice(0, BATCH_SIZE);
  if (ids.length === 0) {
    return {
      status: "none",
      uncertain: open.filter((id) => resting(id) && !byShape(id)).length,
      byShape: open.filter(byShape).length,
    };
  }
  const batch: OpenBatch = { id: newUlid(now), ids, at: now };
  writeState(deviceStateDir, { ...state, open: batch });
  return {
    status: "batch",
    batch,
    rules: ids.map((id) => ({
      preference: id,
      principle: principleOf(read, id),
      scope: scopeOf(read, id),
    })),
    projects: batchProjects(read),
  };
}

/** One answer of a batch. */
export interface BatchAnswer {
  readonly preference: string;
  readonly about: (typeof BATCH_ANSWERS)[number];
  readonly facet?: string | null;
  readonly project?: string | null;
}

/** Why the batch is rejected, or `null` when it passes. */
export function batchProblem(
  batch: OpenBatch,
  answers: ReadonlyArray<BatchAnswer>,
  read: RuleSubjectRead,
): string | null {
  const given = answers.map((a) => a.preference);
  if (
    new Set(given).size !== given.length ||
    given.length !== batch.ids.length ||
    given.some((id) => !batch.ids.includes(id))
  ) {
    return `the answers must name exactly the ${batch.ids.length} rules of batch ${batch.id}, each once`;
  }
  for (const a of answers) {
    if (!(BATCH_ANSWERS as ReadonlyArray<string>).includes(a.about)) {
      return `${a.preference}: the answer must be one of ${BATCH_ANSWERS.join(", ")}`;
    }
    if (a.about === "person" && !(PERSON_FACETS as ReadonlyArray<string>).includes(a.facet ?? "")) {
      return `${a.preference}: a rule about the person needs a facet, one of ${PERSON_FACETS.join(", ")}`;
    }
    if (a.about === "project" && (a.project ?? "").trim() === "") {
      return `${a.preference}: a rule about a project needs the project's name`;
    }
  }
  const decided = answers.filter((a) => a.about !== "uncertain");
  // A label is the whole answer: whom, and the facet or the project, the
  // project by the key of the name it is filed under (`atlas`, `ATLAS` and,
  // for a known `Hidden Lab`, `HiddenLab` are each one project, one label).
  const known = read.placement.projectNames;
  const labels = decided.map(
    (a) =>
      `${a.about}/${a.facet ?? ""}/${
        a.about === "project" ? projectKey(filedProject(known, a.project ?? "")) : ""
      }`,
  );
  if (decided.length >= COLLAPSE_MIN && new Set(labels).size === 1) {
    return `all ${decided.length} answers are ${labels[0]!.replace(/\/+$/u, "")}: a batch of different rules does not collapse to one label`;
  }
  const projects = [...read.projects];
  for (const a of decided) {
    if (a.about !== "person") continue;
    // What the owner wrote is never checked.
    const state = read.prefs.get(a.preference);
    if (state !== undefined && ownerWordsOf(state)) continue;
    const problem = personRuleProblem(
      [principleOf(read, a.preference), scopeOf(read, a.preference) ?? ""],
      (a.facet ?? null) as (typeof PERSON_FACETS)[number] | null,
      projects,
    );
    if (problem !== null) return `${a.preference} is answered person, but ${problem}`;
  }
  return null;
}

export interface BatchVerdict {
  /** The batch the verdict answers. */
  readonly batch: string;
  /** The items to classify (the uncertain ones left out). */
  readonly items: ReadonlyArray<ClassifyItem>;
  readonly uncertain: number;
  /** The rules answered uncertain, set aside once the batch closes. */
  readonly uncertainIds: ReadonlyArray<string>;
  /** The repair provenance the written subjects carry. */
  readonly repair: {
    readonly rule: string;
    readonly version: string;
    readonly run: string;
  };
}

/**
 * Check `answers` against the open batch `batchId`. A rejection counts
 * toward the breaker and closes the batch (throws {@link ClassifyError}).
 * An accepted batch stays open until {@link closeBatch}, which the caller
 * runs once the classification is written, so a write that fails leaves
 * the batch to be answered again.
 */
export function acceptBatch(
  read: RuleSubjectRead,
  deviceStateDir: string,
  batchId: string,
  answers: ReadonlyArray<BatchAnswer>,
  now: number,
): BatchVerdict {
  const state = readState(deviceStateDir);
  if (state.breakerUntil > now) {
    throw new ClassifyError(
      `batches are held until ${new Date(state.breakerUntil).toISOString()} after ${BREAKER_BAD_BATCHES} rejected batches`,
    );
  }
  if (state.open === null || state.open.id !== batchId) {
    throw new ClassifyError(`no open batch ${batchId}; take one with action batch`);
  }
  const problem = batchProblem(state.open, answers, read);
  if (problem !== null) {
    const bad = state.bad + 1;
    writeState(deviceStateDir, {
      ...state,
      open: null,
      bad: bad >= BREAKER_BAD_BATCHES ? 0 : bad,
      breakerUntil: bad >= BREAKER_BAD_BATCHES ? now + BREAKER_HOLD_MS : state.breakerUntil,
    });
    throw new ClassifyError(`batch ${batchId} rejected, nothing written: ${problem}`);
  }
  const uncertainIds: string[] = [];
  const items: ClassifyItem[] = [];
  // A project the store knows is filed under the name it knows, whatever
  // the case and separators of the answer (`atlas`, `Atlas`, `HiddenLab`
  // for `Hidden Lab`): one section.
  const known = read.placement.projectNames;
  for (const a of answers) {
    if (a.about === "uncertain") {
      uncertainIds.push(a.preference);
      continue;
    }
    items.push({
      preference: a.preference,
      about: a.about,
      ...(a.about === "person" ? { facet: a.facet as ClassifyItem["facet"] } : {}),
      ...(a.about === "project" ? { project: filedProject(known, a.project ?? "") } : {}),
    });
  }
  return {
    batch: batchId,
    items,
    uncertain: answers.length - items.length,
    uncertainIds,
    repair: {
      rule: RULES_WITHOUT_SUBJECT_RULE,
      version: rulesWithoutSubjectRule.since,
      run: batchId,
    },
  };
}

/**
 * Close the batch `verdict` accepted, once its classification is written:
 * its uncertain rules are set aside for {@link UNCERTAIN_DAYS} days and the
 * count of rejected batches starts over.
 */
export function closeBatch(deviceStateDir: string, verdict: BatchVerdict, now: number): void {
  const state = readState(deviceStateDir);
  const uncertain = { ...state.uncertain };
  for (const [id, until] of Object.entries(uncertain)) if (until <= now) delete uncertain[id];
  for (const id of verdict.uncertainIds) uncertain[id] = now + UNCERTAIN_DAYS * 86_400_000;
  writeState(deviceStateDir, {
    open: state.open !== null && state.open.id === verdict.batch ? null : state.open,
    bad: 0,
    breakerUntil: state.breakerUntil,
    uncertain,
  });
}
