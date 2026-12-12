/**
 * Topic planning (design D9; spec `topics` "Automatic grouping during
 * dream", "Merges and splits are proposed", "Topic status lifecycle";
 * task 3.4): the pure decision of what the dream pass does with the
 * records no topic holds yet. No I/O and no model call: the same fold,
 * candidates and answers give the same plan on every machine. A closed
 * question is decided only by an answer; the plan lists what it still
 * asks.
 *
 *  - **Route.** An unassigned record is routed only by a model's answer
 *    (change `dream-closed-questions`): the active topics of the record's
 *    own scope (its project's, else `personal`) whose head (title,
 *    description, goal and item texts) shares the most subject words with
 *    it - at least two words and a fifth of the record's - are the options
 *    of its routing question (`asks.routes`), and until an answer names
 *    one of them the record stays as it is. A route the user took back
 *    (`blockedRoutes`) is never offered. A record that names its topic is
 *    never asked about. A question that waited past its life
 *    (`TOPIC_ROUTE_LIFE`) is dropped and not asked again: the record is
 *    free to group, as after a `none` answer.
 *  - **Create.** The records no topic holds, none ever held (`touched`)
 *    and no routing question waits for are grouped by theme across
 *    projects, sessions, machines and directories ({@link groups}); a
 *    group of at least `minRecords` records from at least `minSessions`
 *    sessions is asked about (`asks.groups`) and becomes a topic only with
 *    an approval and a wording (the title and goal the launched agent
 *    wrote, `asks.wordings` while it waits; the title drafted from its
 *    most frequent words is only part of the approval question). A
 *    record's project is an attribute, never a condition: a topic made of
 *    records that name one project (and records that name none) is scoped
 *    to it, any other is `personal` (no project). Shared and private
 *    records group apart, so a private record never shapes a shared
 *    topic; a topic of private records is private.
 *  - **Leave out.** A signal the regex fact extraction wrote (`extracted`)
 *    is never routed or grouped; a note the history step hid (`hidden`)
 *    is never grouped.
 *  - **Propose.** Two active topics of one scope whose heads share half
 *    their words are proposed for a merge; a topic whose records fall into
 *    two groups that would each make a topic is proposed for a split.
 *    Nothing proposed is applied.
 *  - **Ask.** An active topic with no record for `quietDays` is offered to
 *    the user for a status decision; its status does not change.
 */

import { compareCodeUnits } from "../store/compare.ts";
import { DAY_MS } from "../store/constants.ts";
import {
  TOPIC_DORMANT_STATUS,
  TOPIC_PERSONAL_SCOPE,
  TOPIC_PROJECT_SCOPE_PREFIX,
} from "./constants.ts";
import { subjectTokens, type TopicCandidate, type TopicCandidateKind } from "./candidates.ts";
import { canonicalTopicScope, TOPIC_TITLE_MAX } from "./records.ts";
import { routeKey, type TopicFold, type TopicHeadField, type TopicState } from "./fold.ts";
import {
  grewPastVeto,
  legacyTopicGroupKey,
  topicGroupKey,
  type TopicVerdictBody,
  type TopicVerdicts,
} from "./verdicts.ts";

const NO_RULES: ReadonlySet<string> = new Set();

/** At least this many shared subject words route a record to a topic. */
const MIN_SHARED = 2;
/** And at least this share of the record's words. */
const MIN_ROUTE_SHARE = 0.2;
/** At least this many shared signature words join a record to a group. */
const MIN_JOIN = 3;
/** At least this many shared core words fold a group into an earlier one. */
const MIN_FOLD = 2;
/** A word more than this share of the grouped records say is common: it joins nothing. */
const COMMON_SHARE = 0.01;
/** A word at most this many records say is never common: a small pool cannot tell. */
const COMMON_FLOOR = 20;
/** Two topic heads that share this much (Jaccard) are proposed for a merge. */
const MERGE_JACCARD = 0.5;
/** Words in a drafted title. */
const TITLE_WORDS = 3;
/** The rarest words of a record that relate it to a group (its signature). */
const SIGNATURE_WORDS = 20;

export interface PlanSettings {
  readonly minRecords: number;
  readonly minSessions: number;
  readonly quietDays: number;
  /** Notes and decision events a group needs before a new topic is asked about. */
  readonly minNotes: number;
  /** Sessions those notes and decisions come from. */
  readonly minNoteSessions: number;
  /** Distinct UTC days they were written on. */
  readonly minNoteDays: number;
}

export interface PlannedRoute {
  readonly record: string;
  readonly topic: string;
  readonly private: boolean;
  /** Set when a model verdict chose this route in enforce (design D10): the assign carries it, with `authority: "model"`. */
  readonly verdict?: TopicVerdictBody;
}

export interface PlannedCreate {
  readonly title: string;
  readonly goal: string;
  readonly scope: string;
  readonly private: boolean;
  /** Record ids the topic is made from, in record order. */
  readonly members: ReadonlyArray<string>;
  readonly sessions: number;
  /** Set when the model was asked about this group and let it through (`topic_new`): the create record carries it. */
  readonly verdict?: TopicVerdictBody;
  /** Who wrote the title and goal (the launched agent's wording answer). */
  readonly author?: { readonly agent: string; readonly model: string; readonly item: string };
}

export interface MergeProposal {
  readonly topics: readonly [string, string];
  readonly score: number;
  /** Set when the model judged this pair (`topic_same`, design D10): a Jaccard proposal it called `different` is listed last; a pair it called `same` is added. Never applied. */
  readonly verdict?: TopicVerdictBody;
  /** What the model judged the pair, with {@link verdict}. */
  readonly judged?: string;
}

export interface SplitProposal {
  readonly topic: string;
  readonly groups: ReadonlyArray<ReadonlyArray<string>>;
}

export interface QuietPrompt {
  readonly topic: string;
  readonly days: number;
}

export interface TopicReview {
  readonly merges: ReadonlyArray<MergeProposal>;
  readonly quiet: ReadonlyArray<QuietPrompt>;
}

/**
 * Why the records no topic holds got no topic this pass: the counts a
 * person needs to tell a threshold not yet reached from records held
 * back, without reading the store.
 */
export interface TopicShortfall {
  /** Records no topic holds, none ever held and no route took. */
  readonly free: number;
  /**
   * The group of those records closest to a topic (the fewest records and
   * sessions short of the thresholds, then the most records): its size,
   * sessions and kinds. Zero records when none is free.
   */
  readonly closest: {
    readonly records: number;
    readonly sessions: number;
    readonly kinds: Readonly<Record<TopicCandidateKind, number>>;
  };
  /**
   * Records no topic holds that an `assign`, `unassign` or `split` once
   * named (an undone topic, a record taken back): routed when a topic
   * fits, never grouped again.
   */
  readonly heldBack: number;
  /** Groups that qualified and a decision model vetoed (`topic_new`). */
  readonly vetoed: number;
  /** Groups that qualified and wait for an answer (`topic_new`). */
  readonly asked: number;
  /**
   * Groups with the records and sessions a topic needs that are below the
   * bar for opening one ({@link opensTopic}): too few notes and decisions,
   * spread over too few sessions or days, or none of them recent.
   */
  readonly belowBar: number;
}

/** A closed question the plan cannot decide without an answer. */
export interface PlanAsks {
  /** Unassigned records and the topics their routing question offers, best first. */
  readonly routes: ReadonlyArray<{
    readonly record: string;
    readonly topics: ReadonlyArray<string>;
  }>;
  /** Qualifying groups that wait for an approval or a veto. */
  readonly groups: ReadonlyArray<PlanAskedGroup>;
  /** Approved groups that wait for the wording of their topic (`topic-wording`). */
  readonly wordings: ReadonlyArray<PlanAskedGroup>;
}

export interface PlanAskedGroup {
  readonly key: string;
  readonly members: ReadonlyArray<string>;
  readonly title: string;
  readonly scope: string;
  readonly private: boolean;
}

export interface TopicPlan extends TopicReview {
  readonly routes: ReadonlyArray<PlannedRoute>;
  readonly creates: ReadonlyArray<PlannedCreate>;
  readonly splits: ReadonlyArray<SplitProposal>;
  /** Why the records no topic holds got no topic, when this pass made none and some are free; else `null`. */
  readonly shortfall: TopicShortfall | null;
  /** What the plan asks and cannot decide without an answer. */
  readonly asks: PlanAsks;
}

const isActive = (t: TopicState): boolean => t.mergedInto === null && t.status === "active";

/**
 * The subject words of a topic's head. Private text decides only a route
 * that lands in `private` (a private record, or a private topic): a
 * private item, or a title, description or goal whose winning record is
 * private, would otherwise let private words pull a shared record into a
 * topic by a shared assign. An item a model derived from a rule (its id is
 * one of `rules`, the signal captures) gives no word: the topic page never
 * shows it, and a rule's words would pull records toward a topic that
 * holds no such work.
 */
function headTokens(
  topic: TopicState,
  withPrivate: boolean,
  rules: ReadonlySet<string>,
): Set<string> {
  // A topic's head is tokenized once per fold, not once per record asked
  // about it: a plan over 14,680 records and 65 topics spent its twelve
  // seconds here.
  let kept = HEAD_TOKENS.get(topic);
  if (kept === undefined || kept.rules !== rules) {
    kept = { rules };
    HEAD_TOKENS.set(topic, kept);
  }
  return withPrivate
    ? (kept.withPrivate ??= headTokensOf(topic, true, rules))
    : (kept.shared ??= headTokensOf(topic, false, rules));
}

/** The head words of a fold's topic state (states are not changed once folded), per rule set. */
const HEAD_TOKENS = new WeakMap<
  TopicState,
  { rules: ReadonlySet<string>; shared?: Set<string>; withPrivate?: Set<string> }
>();

function headTokensOf(
  topic: TopicState,
  withPrivate: boolean,
  rules: ReadonlySet<string>,
): Set<string> {
  const field = (name: TopicHeadField, value: string | null): string =>
    topic.privateFields[name] && !withPrivate ? "" : (value ?? "");
  const parts = [
    field("title", topic.title),
    field("description", topic.description),
    field("goal", topic.goal),
    ...topic.items
      .filter((i) => (withPrivate || !i.private) && !rules.has(i.id))
      .map((i) => i.text),
  ];
  return subjectTokens(parts.join(" "));
}

function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
}

/**
 * The scope of a topic made of `members`: the project every member that
 * names one names (a record that names none does not change it), else
 * `personal` (no project, or records of several). Never a condition of
 * grouping: only the attribute the topic carries.
 */
function scopeOfGroup(members: ReadonlyArray<TopicCandidate>): string {
  const projects = new Set(members.flatMap((m) => (m.project === null ? [] : [m.project])));
  return projects.size === 1
    ? `${TOPIC_PROJECT_SCOPE_PREFIX}${[...projects][0]!}`
    : TOPIC_PERSONAL_SCOPE;
}

/**
 * The scope a record belongs to: its project's, else `personal`. A routing
 * question offers only topics of this scope.
 */
export function candidateScope(candidate: TopicCandidate): string {
  return candidate.project === null
    ? TOPIC_PERSONAL_SCOPE
    : canonicalTopicScope(`${TOPIC_PROJECT_SCOPE_PREFIX}${candidate.project}`);
}

/** The canonical topic that holds `candidate`, or `null`. */
function holder(fold: TopicFold, candidate: TopicCandidate): string | null {
  if (fold.assignments.has(candidate.id)) return fold.assignments.get(candidate.id)!;
  return candidate.topic === null ? null : fold.canonical(candidate.topic);
}

/**
 * The topics a routing question may offer for `candidate` (design D10,
 * `topic_route`): the active topics, of any scope (a topic groups a theme,
 * not a project), that the deterministic rule would not refuse - never a
 * blocked route - the deterministic best
 * first, then by shared-word count, then by creation. Empty when the
 * deterministic rule routes nowhere.
 */
export function rankedRouteTopics(
  fold: TopicFold,
  candidate: TopicCandidate,
  rules: ReadonlySet<string> = NO_RULES,
): string[] {
  const words = subjectTokens(candidate.text);
  if (words.size === 0) return [];
  const scope = candidateScope(candidate);
  return [...fold.topics.values()]
    .filter(isActive)
    .filter((topic) => topic.scope === scope)
    .filter((topic) => !fold.blockedRoutes.has(routeKey(candidate.id, topic.id)))
    .map((topic) => ({
      id: topic.id,
      createdAt: topic.createdAt,
      n: shared(
        words,
        candidate.private || topic.private
          ? headTokens(topic, true, rules)
          : headTokens(topic, false, rules),
      ),
    }))
    .filter(({ n }) => n >= MIN_SHARED && n / words.size >= MIN_ROUTE_SHARE)
    .toSorted((a, b) => b.n - a.n || a.createdAt - b.createdAt || compareCodeUnits(a.id, b.id))
    .map((entry) => entry.id);
}

export interface Group {
  readonly members: TopicCandidate[];
  readonly words: Map<string, number>;
}

/**
 * The words of `tokens` that can relate records: said by at least two of
 * them and by no more than a common word's count. A word a large share of
 * the records say (`merged`, `branch`, `ready`, a busy project's name) is
 * workflow or setting, not a subject, so it joins nothing; the share is
 * read from the records themselves, in whatever language they are
 * written. A small pool cannot tell a common word from its subject:
 * below {@link COMMON_FLOOR} records a word is never common.
 */
function relatingWords(tokens: ReadonlyArray<ReadonlySet<string>>): Map<string, number> {
  const df = new Map<string, number>();
  for (const words of tokens) for (const w of words) df.set(w, (df.get(w) ?? 0) + 1);
  const common = Math.max(COMMON_FLOOR, tokens.length * COMMON_SHARE);
  for (const [w, n] of df) if (n < 2 || n > common) df.delete(w);
  return df;
}

/**
 * Grouping by theme, in record order: deterministic, and linear in the
 * records for a brain of any size. A record's signature is its
 * {@link SIGNATURE_WORDS} rarest relating words ({@link relatingWords}).
 * A record joins the earliest group whose first record (its leader)
 * shares the most signature words with it, at least {@link MIN_JOIN}
 * (all of them when either has fewer, never fewer than {@link MIN_SHARED});
 * else it leads a new group. A group is judged by its leader's words,
 * never by the union of its members', so a group does not drift from
 * theme to theme as it grows. Last, a group whose core (the words half
 * its members say) shares {@link MIN_FOLD} words with an earlier group's
 * core is folded into it: one theme, one group.
 */
export function groups(candidates: ReadonlyArray<TopicCandidate>): Group[] {
  const tokens = candidates.map((c) => subjectTokens(c.text));
  const df = relatingWords(tokens);
  const out: Group[] = [];
  /** Signature word -> the groups whose leader has it, earliest first. */
  const leaders = new Map<string, number[]>();
  /** The size of each group's leader signature. */
  const leads: number[] = [];
  candidates.forEach((candidate, i) => {
    const words = tokens[i]!;
    const signature = [...words]
      .filter((w) => df.has(w))
      .toSorted((a, b) => df.get(a)! - df.get(b)! || compareCodeUnits(a, b))
      .slice(0, SIGNATURE_WORDS);
    const hits = new Map<number, number>();
    for (const w of signature)
      for (const g of leaders.get(w) ?? []) hits.set(g, (hits.get(g) ?? 0) + 1);
    let home = -1;
    let best = 0;
    for (const [g, n] of hits) {
      // A record or leader with fewer relating words (a short line, a
      // script written without spaces) must share all of them.
      const need = Math.max(MIN_SHARED, Math.min(MIN_JOIN, signature.length, leads[g]!));
      if (n >= need && (n > best || (n === best && g < home))) [home, best] = [g, n];
    }
    if (home === -1) {
      home = out.length;
      out.push({ members: [], words: new Map<string, number>() });
      leads.push(signature.length);
      for (const w of signature) {
        const list = leaders.get(w) ?? [];
        list.push(home);
        leaders.set(w, list);
      }
    }
    const group = out[home]!;
    group.members.push(candidate);
    for (const w of words) group.words.set(w, (group.words.get(w) ?? 0) + 1);
  });
  return foldDuplicates(out, df);
}

/**
 * `made` with every group whose core (its relating words at least half
 * its members say) shares {@link MIN_FOLD} words with the core of an
 * earlier group folded into the earliest such group: the same theme led
 * twice is proposed once.
 */
function foldDuplicates(made: Group[], df: ReadonlyMap<string, number>): Group[] {
  const kept: Group[] = [];
  /** Core word -> the kept groups whose core has it, earliest first. */
  const cores = new Map<string, number[]>();
  for (const group of made) {
    const core = coreWords(group, df);
    const hits = new Map<number, number>();
    for (const w of core) for (const k of cores.get(w) ?? []) hits.set(k, (hits.get(k) ?? 0) + 1);
    let into = -1;
    for (const [k, n] of hits) if (n >= MIN_FOLD && (into === -1 || k < into)) into = k;
    if (into === -1) {
      for (const w of core) {
        const list = cores.get(w) ?? [];
        list.push(kept.length);
        cores.set(w, list);
      }
      kept.push(group);
      continue;
    }
    const target = kept[into]!;
    target.members.push(...group.members);
    for (const [w, n] of group.words) target.words.set(w, (target.words.get(w) ?? 0) + n);
  }
  return kept;
}

/** The relating words at least half of `group`'s members say (two at least). */
function coreWords(group: Group, df: ReadonlyMap<string, number>): Set<string> {
  const half = Math.max(2, group.members.length / 2);
  return new Set([...group.words].filter(([w, n]) => n >= half && df.has(w)).map(([w]) => w));
}

/**
 * The group closest to becoming a topic, summed up: the fewest records and
 * sessions short of `settings` (the two shortfalls added), then the most
 * records, then the most sessions, the first on a tie. Not simply the
 * largest: a 6-record group from one session is further from a topic at
 * 5/2 than a 4-record group from two sessions, which one more record makes.
 */
function closestGroup(
  made: ReadonlyArray<Group>,
  settings: PlanSettings,
): TopicShortfall["closest"] {
  let best: { short: number; records: number; sessions: number; group: Group | null } = {
    short: Number.POSITIVE_INFINITY,
    records: 0,
    sessions: 0,
    group: null,
  };
  for (const group of made) {
    const records = group.members.length;
    const sessions = new Set(group.members.map((m) => m.session)).size;
    const short =
      Math.max(0, settings.minRecords - records) + Math.max(0, settings.minSessions - sessions);
    if (
      short < best.short ||
      (short === best.short &&
        (records > best.records || (records === best.records && sessions > best.sessions)))
    ) {
      best = { short, records, sessions, group };
    }
  }
  const kinds: Record<TopicCandidateKind, number> = { note: 0, signal: 0, decision: 0 };
  for (const member of best.group?.members ?? []) kinds[member.kind] += 1;
  return { records: best.records, sessions: best.sessions, kinds };
}

/** Whether a group has the records and sessions a topic needs. */
export function qualifies(group: Group, settings: PlanSettings): boolean {
  return (
    group.members.length >= settings.minRecords &&
    new Set(group.members.map((m) => m.session)).size >= settings.minSessions
  );
}

/**
 * Whether a group that {@link qualifies} may open a new topic at `nowMs`
 * (the bar; spec `topics` "A new topic is opened only for lasting, living
 * work"). A topic is something large that grows over weeks, such as a
 * product feature, not one note's subject: its notes and decision events
 * (rule signals never count, and never open a topic by themselves)
 * number at least `minNotes`, come from at least `minNoteSessions`
 * sessions on at least `minNoteDays` distinct UTC days, and the newest of
 * them is no older than `quietDays`. A group below the bar is not frozen:
 * it is looked at again on every pass, as it gains records.
 */
export function opensTopic(group: Group, settings: PlanSettings, nowMs: number): boolean {
  if (!qualifies(group, settings)) return false;
  const work = group.members.filter((m) => m.kind !== "signal");
  if (work.length === 0 || work.length < settings.minNotes) return false;
  if (new Set(work.map((m) => m.session)).size < settings.minNoteSessions) return false;
  if (new Set(work.map((m) => Math.floor(m.at / DAY_MS))).size < settings.minNoteDays) {
    return false;
  }
  const newest = Math.max(...work.map((m) => m.at));
  return nowMs - newest <= settings.quietDays * DAY_MS;
}

/** A run of letters, marks and digits joined by hyphens, as the records write it. */
const WRITTEN_WORD_RE = /[\p{L}\p{M}\p{N}]+(?:[-\u2010\u2011][\p{L}\p{M}\p{N}]+)*/gu;
const HYPHEN_RE = /[-\u2010\u2011]/u;

/**
 * How the group's records write each subject word: alone, or inside a
 * hyphenated compound ("alpha-two", "release-checklist"), counted over
 * every occurrence, a compound once for each distinct part it holds. Subject words split at hyphens, and a part shorter
 * than a subject word ("two") is not one, so a title built from subject
 * words alone cut a project name in half.
 */
function writtenForms(group: Group): {
  readonly alone: Map<string, number>;
  readonly compounds: Map<string, Map<string, number>>;
} {
  const alone = new Map<string, number>();
  const compounds = new Map<string, Map<string, number>>();
  for (const member of group.members) {
    const text = member.text.normalize("NFC").toLowerCase();
    for (const [written] of text.matchAll(WRITTEN_WORD_RE)) {
      if (!HYPHEN_RE.test(written)) {
        alone.set(written, (alone.get(written) ?? 0) + 1);
        continue;
      }
      // Once per distinct part: "peer-to-peer" writes "peer" in one place.
      for (const part of new Set(written.split(HYPHEN_RE))) {
        const forms = compounds.get(part) ?? new Map<string, number>();
        forms.set(written, (forms.get(written) ?? 0) + 1);
        compounds.set(part, forms);
      }
    }
  }
  return { alone, compounds };
}

/**
 * The group's most frequent subject words, a tie going to the word its
 * first record says first, each as the records write it: a word they
 * write inside one compound more often than alone is titled by that
 * compound ("Alpha-two release checklist", not "Alpha release checklist"),
 * named once even when two of its parts are subject words. A compound
 * that would repeat a word the title already has is not used; the word
 * stands alone then.
 */
function draftTitle(group: Group): string {
  const first = [...subjectTokens(group.members[0]!.text)];
  const rank = (w: string): number => (first.includes(w) ? first.indexOf(w) : first.length);
  const ranked = [...group.words]
    .toSorted(([a, na], [b, nb]) => nb - na || rank(a) - rank(b) || compareCodeUnits(a, b))
    .map(([w]) => w);
  const { alone, compounds } = writtenForms(group);
  const words: string[] = [];
  const named = new Set<string>();
  for (const word of ranked) {
    if (words.length === TITLE_WORDS) break;
    if (named.has(word)) continue;
    const [compound, count] = [...(compounds.get(word) ?? new Map<string, number>())].toSorted(
      ([a, na], [b, nb]) => nb - na || compareCodeUnits(a, b),
    )[0] ?? ["", 0];
    const parts = compound === "" ? [] : compound.split(HYPHEN_RE);
    if (count > (alone.get(word) ?? 0) && !parts.some((p) => named.has(p))) {
      words.push(compound);
      for (const part of parts) named.add(part);
    } else {
      words.push(word);
      named.add(word);
    }
  }
  // A word of a script written without spaces can be a whole sentence:
  // the title is cut to the longest a record may carry, in the unit the
  // record check counts (UTF-16 code units), after the capital letter
  // (which can grow: the German sharp s, U+00DF, becomes "SS"), never
  // inside a surrogate pair.
  const joined = words.join(" ");
  const [lead = ""] = joined;
  return clampUnits(lead.toUpperCase() + joined.slice(lead.length), TOPIC_TITLE_MAX).trim();
}

/** `text` cut to at most `max` UTF-16 code units, never splitting a surrogate pair. */
function clampUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  const end = code >= 0xd800 && code <= 0xdbff ? max - 1 : max;
  return text.slice(0, end);
}

const byRecordOrder = (a: TopicCandidate, b: TopicCandidate): number =>
  a.at - b.at || compareCodeUnits(a.id, b.id);

/**
 * Topic pairs of one scope whose head tokens share at least `minJaccard`
 * (design D10, `topic_same`), best score first (ids break ties), at most `maxPairs`.
 * The same head fields `reviewTopics` ranks merges by; `admit` leaves a
 * topic out before the cap (the decide pass: one the egress rule keeps home).
 */
export function topicPairsForSame(
  fold: TopicFold,
  minJaccard: number,
  maxPairs: number,
  admit: (topic: TopicState) => boolean = () => true,
): Array<{ readonly a: string; readonly b: string; readonly score: number }> {
  const active = [...fold.topics.values()]
    .filter((topic) => isActive(topic) && admit(topic))
    .toSorted((a, b) => compareCodeUnits(a.id, b.id));
  const heads = active.map((topic) => ({
    topic,
    tokens: subjectTokens([topic.title, topic.description ?? "", topic.goal ?? ""].join(" ")),
  }));
  const pairs: Array<{ a: string; b: string; score: number }> = [];
  for (let i = 0; i < heads.length; i++) {
    for (let j = i + 1; j < heads.length; j++) {
      const a = heads[i]!;
      const b = heads[j]!;
      if (a.topic.scope !== b.topic.scope) continue;
      const n = shared(a.tokens, b.tokens);
      const union = a.tokens.size + b.tokens.size - n;
      const score = union === 0 ? 0 : n / union;
      if (score >= minJaccard) pairs.push({ a: a.topic.id, b: b.topic.id, score });
    }
  }
  // The best-scoring pairs first, ids breaking ties: when more pairs
  // qualify than one pass asks, the likeliest merges are asked.
  return pairs
    .toSorted(
      (x, y) => y.score - x.score || compareCodeUnits(x.a, y.a) || compareCodeUnits(x.b, y.b),
    )
    .slice(0, maxPairs);
}

/** The most records a dormant topic holds and still counts as small (change topics-by-project). */
export const SMALL_TOPIC_MAX_RECORDS = 4;

/**
 * Pairs of small topics of one project, at least one of them dormant, whose
 * heads share subject words at `minJaccard` or more (change
 * topics-by-project, advice section 6): the first batch of topics left many
 * small ones that a repair later gave one project. They are only asked
 * about (`topic-same`); nothing merges them but a person or an agent. A
 * pair of active topics is {@link topicPairsForSame}'s, never this one's.
 */
export function smallTopicPairs(
  fold: TopicFold,
  minJaccard: number,
): Array<{ readonly a: string; readonly b: string; readonly score: number }> {
  const held = new Map<string, number>();
  for (const topic of fold.assignments.values()) {
    if (topic !== null) held.set(topic, (held.get(topic) ?? 0) + 1);
  }
  const small = [...fold.topics.values()]
    .filter(
      (t) =>
        t.mergedInto === null &&
        t.scope.startsWith(TOPIC_PROJECT_SCOPE_PREFIX) &&
        (t.status === "active" || t.status === TOPIC_DORMANT_STATUS) &&
        (held.get(t.id) ?? 0) <= SMALL_TOPIC_MAX_RECORDS,
    )
    .toSorted((a, b) => compareCodeUnits(a.id, b.id))
    .map((topic) => ({
      topic,
      tokens: subjectTokens([topic.title, topic.description ?? "", topic.goal ?? ""].join(" ")),
    }));
  const pairs: Array<{ a: string; b: string; score: number }> = [];
  for (let i = 0; i < small.length; i++) {
    for (let j = i + 1; j < small.length; j++) {
      const a = small[i]!;
      const b = small[j]!;
      if (a.topic.scope !== b.topic.scope) continue;
      if (a.topic.status !== TOPIC_DORMANT_STATUS && b.topic.status !== TOPIC_DORMANT_STATUS)
        continue;
      const n = shared(a.tokens, b.tokens);
      const union = a.tokens.size + b.tokens.size - n;
      const score = union === 0 ? 0 : n / union;
      if (score >= minJaccard) pairs.push({ a: a.topic.id, b: b.topic.id, score });
    }
  }
  return pairs.toSorted(
    (x, y) => y.score - x.score || compareCodeUnits(x.a, y.a) || compareCodeUnits(x.b, y.b),
  );
}

/**
 * Model merge verdicts (design D10, `topic_same`): a `same` at or above
 * the threshold joins the proposals (the model adds, never removes); a
 * `different` at or above it annotates its Jaccard proposal and lists it
 * last. Below the threshold, invalid, or on any failure today's
 * proposals stand unchanged.
 */
function mergePairKey(pair: readonly [string, string]): string {
  return [...pair].toSorted().join(",");
}

/** Open for a merge: not merged away, active or dormant. */
function mergeable(t: TopicState): boolean {
  return t.mergedInto === null && (t.status === "active" || t.status === TOPIC_DORMANT_STATUS);
}

function applySameVerdicts(
  fold: TopicFold,
  merges: MergeProposal[],
  same?: TopicVerdicts["sameTopics"],
): MergeProposal[] {
  if (same === undefined || same.length === 0) return merges;
  const keyOf = mergePairKey;
  const judged = new Map(same.map((entry) => [keyOf([entry.a, entry.b]), entry]));
  const kept: MergeProposal[] = [];
  const added: MergeProposal[] = [];
  const annotated: MergeProposal[] = [];
  for (const merge of merges) {
    const entry = judged.get(keyOf(merge.topics));
    // The decide pass keeps only verdicts at or above the stored `same_min`.
    if (entry !== undefined) {
      if (entry.option === "same") {
        kept.push({ ...merge, verdict: entry.verdict, judged: entry.option });
      } else annotated.push({ ...merge, verdict: entry.verdict, judged: entry.option });
      continue;
    }
    kept.push(merge);
  }
  // A model-only pair was judged before the planning lock: it is
  // proposed only while both topics are still open in one scope, active or
  // dormant (a small dormant topic is asked about with a like one of its
  // project, `smallTopicPairs`).
  const stillPair = (x: string, y: string): boolean => {
    const tx = fold.topics.get(x);
    const ty = fold.topics.get(y);
    return (
      tx !== undefined &&
      ty !== undefined &&
      mergeable(tx) &&
      mergeable(ty) &&
      tx.scope === ty.scope
    );
  };
  for (const entry of same) {
    if (entry.option !== "same") continue;
    if (!stillPair(entry.a, entry.b)) continue;
    const key = keyOf([entry.a, entry.b]);
    const present = (m: MergeProposal): boolean => keyOf(m.topics) === key;
    if (kept.some(present) || added.some(present) || annotated.some(present)) continue;
    added.push({ topics: [entry.a, entry.b], score: 0, verdict: entry.verdict, judged: "same" });
  }
  return [...kept, ...added, ...annotated];
}

/**
 * Merge proposals and quiet-topic prompts: what the brief and digest ask
 * the user. `hints` are the standing `topic-same` answers (read from the
 * dream work queue): a `same` adds or confirms a pair, a `different`
 * annotates one and lists it last.
 */
export function reviewTopics(
  fold: TopicFold,
  nowMs: number,
  quietDays: number,
  hints?: TopicVerdicts["sameTopics"],
): TopicReview {
  const active = [...fold.topics.values()]
    .filter(isActive)
    .toSorted((a, b) => compareCodeUnits(a.id, b.id));
  const merges: MergeProposal[] = [];
  const heads = active.map((topic) => ({
    topic,
    tokens: subjectTokens([topic.title, topic.description ?? "", topic.goal ?? ""].join(" ")),
  }));
  for (let i = 0; i < heads.length; i++) {
    for (let j = i + 1; j < heads.length; j++) {
      const a = heads[i]!;
      const b = heads[j]!;
      if (a.topic.scope !== b.topic.scope) continue;
      const n = shared(a.tokens, b.tokens);
      const union = a.tokens.size + b.tokens.size - n;
      const score = union === 0 ? 0 : n / union;
      if (score >= MERGE_JACCARD) merges.push({ topics: [a.topic.id, b.topic.id], score });
    }
  }
  const quiet = active
    .map((t) => ({ topic: t.id, days: Math.floor((nowMs - t.updatedAt) / DAY_MS) }))
    .filter((q) => q.days >= quietDays);
  return { merges: applySameVerdicts(fold, merges, hints), quiet };
}

/**
 * The plan for `candidates` against `fold`. `verdicts` are the answers
 * planning holds (accepted ones and standing ones, design D2): a verdict
 * is applied only when its subject still matches this fold - the record
 * is still unassigned, the topic still exists and is active, the route is
 * not blocked, the group has the same leader. Without a verdict
 * a routing question or a qualifying group waits: it is listed in `asks`
 * and nothing is decided for it.
 */
export function planTopics(
  fold: TopicFold,
  candidates: ReadonlyArray<TopicCandidate>,
  settings: PlanSettings,
  nowMs: number,
  verdicts?: TopicVerdicts,
): TopicPlan {
  const ordered = candidates.toSorted(byRecordOrder);
  // The signal captures: an item a model derived from one is a rule
  // re-labelled, never topic text.
  const rules = new Set(candidates.filter((c) => c.kind === "signal").map((c) => c.id));
  const active = [...fold.topics.values()]
    .filter(isActive)
    .toSorted((a, b) => a.createdAt - b.createdAt || compareCodeUnits(a.id, b.id))
    .map((topic) => ({ topic }));
  const routes: PlannedRoute[] = [];
  const askedRoutes: Array<{ record: string; topics: string[] }> = [];
  const askedGroups: PlanAskedGroup[] = [];
  const awaitingWording: PlanAskedGroup[] = [];
  const free: TopicCandidate[] = [];
  let heldBack = 0;
  for (const candidate of ordered) {
    if (candidate.extracted === true || holder(fold, candidate) !== null) continue;
    // A record that names its topic belongs to it: never asked about, never
    // grouped into another (a topic this read does not hold yet, or one
    // forgotten, leaves it where it is).
    if (candidate.topic !== null) continue;
    // The model's route (D10): a verdict that no longer matches this
    // fold - the record assigned meanwhile, the topic merged, closed or
    // of another scope, the route blocked - is ignored here, and the
    // record waits for an answer about the topics it has now.
    const routeVerdict = verdicts?.routes.get(candidate.id);
    let topic: string | null = null;
    let verdict: TopicVerdictBody | undefined;
    let privateInput = false;
    let modelNone = false;
    if (routeVerdict !== undefined) {
      if (routeVerdict.topic === null) {
        modelNone = true;
      } else {
        const target = fold.topics.get(routeVerdict.topic);
        if (
          target !== undefined &&
          isActive(target) &&
          target.scope === candidateScope(candidate) &&
          !fold.blockedRoutes.has(routeKey(candidate.id, target.id))
        ) {
          topic = routeVerdict.topic;
          verdict = routeVerdict.verdict;
          privateInput = routeVerdict.privateInput;
        }
      }
    }
    // A routing question dropped at the end of its life is not asked
    // again: the record is as free as after a `none` answer.
    if (topic === null && verdicts?.expiredRoutes?.has(candidate.id) === true) modelNone = true;
    if (topic === null && !modelNone) {
      const options = rankedRouteTopics(fold, candidate, rules);
      if (options.length > 0) {
        // A routing question waits: the record stays as it is.
        askedRoutes.push({ record: candidate.id, topics: options });
        continue;
      }
    }
    if (topic !== null) {
      const target = fold.topics.get(topic)!;
      routes.push({
        record: candidate.id,
        topic,
        // A model route whose question carried a private input is private too.
        private: candidate.private || target.private || privateInput,
        ...(verdict !== undefined ? { verdict } : {}),
      });
    } else if (!fold.touched.has(candidate.id)) {
      // A model `none` verdict also leaves the record free for grouping.
      free.push(candidate);
    } else {
      heldBack += 1;
    }
  }
  const creates: PlannedCreate[] = [];
  // Shared and private records group apart: a private record's words
  // never decide which shared records make a shared topic.
  // A note the history step hid (a machine line, a test) never groups,
  // and neither does one the accepted verdicts of this pass hide: the
  // hide is written after the plan, so the note would be in the topic
  // for ever.
  const grouped = free.filter((c) => c.hidden !== true && verdicts?.hidden.has(c.id) !== true);
  const made = [
    ...groups(grouped.filter((c) => !c.private)),
    ...groups(grouped.filter((c) => c.private)),
  ];
  let vetoed = 0;
  let asked = 0;
  let belowBar = 0;
  for (const group of made) {
    if (!qualifies(group, settings)) continue;
    if (!opensTopic(group, settings, nowMs)) {
      belowBar += 1;
      continue;
    }
    // `topic_new`: a group becomes a topic only with an approval, which
    // rides the create record as its verdict; a veto holds while the
    // group keeps its members, and a group with no answer waits. The
    // count and session thresholds hold either way: the model can
    // never create a group that does not qualify.
    // The group is known by its leader ({@link topicGroupKey}): an answer
    // stands while records join or leave it, and a veto holds until the
    // group grows by half.
    const ids = group.members.map((m) => m.id);
    const key = topicGroupKey(ids);
    const scope = scopeOfGroup(group.members);
    const isPrivate = group.members.some((m) => m.private);
    let verdictEntry = verdicts?.vetoes.get(key) ?? verdicts?.vetoes.get(legacyTopicGroupKey(ids));
    if (verdictEntry !== undefined && verdictEntry.veto) {
      if (!grewPastVeto(verdictEntry.members, group.members.length)) {
        vetoed += 1;
        continue;
      }
      verdictEntry = undefined;
    }
    const asking = {
      key,
      members: group.members.map((m) => m.id),
      title: draftTitle(group),
      scope,
      private: isPrivate,
    };
    if (verdictEntry === undefined) {
      asked += 1;
      askedGroups.push(asking);
      continue;
    }
    // The title and goal are the launched agent's (change
    // `dream-launched-agent`, design D6): an approved group with no
    // wording yet waits; no rule names it.
    const wording = verdicts?.wordings.get(key);
    if (wording === undefined) {
      asked += 1;
      awaitingWording.push(asking);
      continue;
    }
    creates.push({
      title: wording.title,
      goal: wording.goal,
      scope,
      private: isPrivate,
      members: group.members.map((m) => m.id),
      sessions: new Set(group.members.map((m) => m.session)).size,
      verdict: verdictEntry.verdict,
      author: { agent: wording.agent, model: wording.model, item: wording.item },
    });
  }
  const shortfall: TopicShortfall | null =
    creates.length === 0 && (free.length > 0 || heldBack > 0)
      ? {
          free: free.length,
          closest: closestGroup(made, settings),
          heldBack,
          vetoed,
          asked,
          belowBar,
        }
      : null;
  const splits: SplitProposal[] = [];
  for (const { topic } of active) {
    const members = ordered.filter((c) => holder(fold, c) === topic.id);
    // A topic holding only what it was made from (nothing newer than its
    // creation) is one group by construction: regrouping its own records
    // by their own word rarity would split what was just approved.
    if (!members.some((c) => c.at > topic.createdAt)) continue;
    const parts = groups(members).filter((g) => qualifies(g, settings));
    if (parts.length >= 2) {
      splits.push({ topic: topic.id, groups: parts.map((g) => g.members.map((m) => m.id)) });
    }
  }
  const review = reviewTopics(fold, nowMs, settings.quietDays);
  return {
    routes,
    creates,
    splits,
    shortfall,
    merges: applySameVerdicts(fold, [...review.merges], verdicts?.sameTopics),
    quiet: review.quiet,
    asks: { routes: askedRoutes, groups: askedGroups, wordings: awaitingWording },
  };
}
