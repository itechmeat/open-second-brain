/**
 * The causal scope of a change of the change command (change
 * pulse-causal-scope): every change has one cause, and is made at the
 * scope of that cause, once.
 *
 *  - A record that names an item (a raise, a change of it, a move, a
 *    renumber, an archive) makes at most one change, of that item.
 *  - A record of a project or of the board (a rename of letters, an
 *    adoption, a declared checkpoint, a new project, a display name, the
 *    order of the projects) makes at most one project change, taken from
 *    the project state of the two snapshots and never from the items, or
 *    none: what it did to the items (a token rewritten, an item carried
 *    into the project, a close archived) stays in each item's recent
 *    changes and on the page, and is no change of its own.
 *  - A time boundary makes at most one change of its own scope: an
 *    agent's three days of silence in a project one `agent_stale` project
 *    change, made only by time passing over it.
 *  - The board's housekeeping makes no change at all: an item that leaves
 *    the board (its retention ended, a checkpoint was reached, an archive
 *    record came from this machine or another) is not something the owner
 *    must learn. The board, its counts and the item's history show it.
 *  - What is over makes no change from another's cause: an item first
 *    seen already closed or withdrawn, a renumber of a closed item, the
 *    notices a successor's record ended.
 *
 * Nothing here caps, counts or collapses a step by its size: each rule
 * says what a cause makes, whatever the number of items it touched. What
 * a rule leaves out is counted by reason, and the trigger log names it.
 *
 * The same rules compact a queue before it is sent: a queue an earlier
 * release left (one `renamed` change per item of a rename, say) is sent
 * as the changes this release makes for the same causes, and an item
 * raised inside the queue and ended at its end is sent as nothing (a
 * later reopen keeps it live, and its changes go).
 */

import {
  PULSE_OUTSIDE_GROUP,
  PULSE_OUTSIDE_LETTERS,
  type PulseAuthority,
  type PulseChangeActor,
} from "./constants.ts";
import type { FoldedRecordRef, PulseFold } from "./fold.ts";
import { pulseSentenced, type PulseSentenced } from "./sentences.ts";
import type {
  PulseChanges,
  PulseItemChange,
  PulseProjectChange,
  PulseSnapshot,
  SnapshotItem,
  SnapshotProject,
} from "./types.ts";

/** The sentence of a 2.2.0 group a project took: named when the group is known. */
const groupAdoptedSentence = (group: string | null): PulseSentenced =>
  group === null
    ? pulseSentenced("project.group_adopted_unnamed")
    : pulseSentenced("project.group_adopted", { group });

/** The sentence of an agent that owes news in a group: named when the agent is known. */
const agentStaleSentence = (agent: string | null, spokenName: string): PulseSentenced =>
  agent === null
    ? pulseSentenced("project.agent_stale_unnamed", { project_spoken_name: spokenName })
    : pulseSentenced("project.agent_stale", { agent, project_spoken_name: spokenName });

/** Why a change of an item was left out of a rebuild or of a queue (change pulse-causal-scope). */
export type LeftOutReason =
  | "letters"
  | "adoption"
  | "replacement"
  | "checkpoint"
  | "first-seen-ended"
  | "ended-renumber"
  | "stale"
  | "raised-and-ended"
  | "archive";

/** What each reason says in the trigger log, after the count of item changes. */
const LEFT_OUT_WORDS: Readonly<Record<LeftOutReason, string>> = {
  letters: "of a letters rename",
  adoption: "of an adoption of a 2.2.0 group",
  replacement: "of notices their successor ended",
  checkpoint: "of archives a reached checkpoint made",
  "first-seen-ended": "of items first seen already closed or withdrawn",
  "ended-renumber": "of renumbers of closed or withdrawn items",
  stale: "of stale marks, told once per agent and project",
  "raised-and-ended": "of items raised and ended before sending",
  archive: "of archives the board's housekeeping made",
};

/** The item changes left out, by reason; a reason with none is absent. */
export type LeftOut = Partial<Record<LeftOutReason, number>>;

/** Count one more change left out for `reason`. */
export function leaveOut(left: LeftOut, reason: LeftOutReason, count = 1): void {
  if (count > 0) left[reason] = (left[reason] ?? 0) + count;
}

/**
 * The trigger log's line for what a rebuild left out, or `null` when it
 * left out nothing: every suppression is named, with its count, so a
 * change that should have been made and was not can be found.
 */
export function leftOutLine(left: LeftOut): string | null {
  const parts = (Object.keys(LEFT_OUT_WORDS) as LeftOutReason[])
    .filter((reason) => (left[reason] ?? 0) > 0)
    .map((reason) => `${left[reason]} ${LEFT_OUT_WORDS[reason]}`);
  if (parts.length === 0) return null;
  return `left out item changes made by another cause or of items already over: ${parts.join("; ")}`;
}

/** The project state of a snapshot: letters by project key, and the 2.2.0 groups each took. */
interface ProjectState {
  readonly letters: ReadonlyMap<string, string>;
  /** Each adopted 2.2.0 group key, with the key of the project it joined. */
  readonly adopted: ReadonlyMap<string, string>;
}

/**
 * The project state of a fold, as the snapshot writes it (change
 * pulse-causal-scope): every project, empty ones included, with its
 * letters and the 2.2.0 groups bound to it; outside projects only when a
 * 2.2.0 group was bound to them.
 */
export function snapshotProjects(fold: PulseFold): SnapshotProject[] {
  const keyOfId = new Map<string, string>();
  for (const project of fold.projects.values()) keyOfId.set(project.id, project.key);
  const adoptedBy = new Map<string, string[]>();
  for (const [group, target] of fold.adoptions) {
    const key = keyOfId.get(target) ?? (target === "outside" ? PULSE_OUTSIDE_GROUP : null);
    if (key === null) continue;
    const bucket = adoptedBy.get(key);
    if (bucket === undefined) adoptedBy.set(key, [group]);
    else bucket.push(group);
  }
  const out: SnapshotProject[] = [...fold.projects.values()].map((p) => ({
    project: p.key,
    letters: p.letters,
    adopted: (adoptedBy.get(p.key) ?? []).toSorted(),
  }));
  const outside = adoptedBy.get(PULSE_OUTSIDE_GROUP);
  if (outside !== undefined) {
    out.push({
      project: PULSE_OUTSIDE_GROUP,
      letters: PULSE_OUTSIDE_LETTERS,
      adopted: outside.toSorted(),
    });
  }
  return out;
}

/** The project state `snapshot` holds, and whether it holds it whole. */
function projectState(snapshot: PulseSnapshot): ProjectState & { readonly whole: boolean } {
  if (snapshot.projects !== undefined) {
    const adopted = new Map<string, string>();
    for (const p of snapshot.projects) for (const g of p.adopted) adopted.set(g, p.project);
    return {
      letters: new Map(snapshot.projects.map((p) => [p.project, p.letters])),
      adopted,
      whole: true,
    };
  }
  // A snapshot of an earlier release holds no project state: its project
  // groups name their letters, and a 2.2.0 group still shown under its old
  // label is one no adoption took yet. A project with no group is not known.
  return {
    letters: new Map(
      snapshot.groups.flatMap((g) =>
        g.kind === "project" && g.letters !== null ? [[g.project, g.letters] as const] : [],
      ),
    ),
    adopted: new Map(),
    whole: false,
  };
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** The actor of a change a record made, by the record's own authority. */
const actorOf = (authority: PulseAuthority): PulseChangeActor =>
  authority === "human" ? "owner" : "agent";

/** What {@link projectChanges} takes beside the two snapshots. */
export interface ProjectChangeContext {
  readonly device: string;
  readonly now: number;
  /** The display name in force of a group, `null` for none. */
  readonly nameOf: (project: string) => string | null;
  /** What a voice says for a group: the label the page shows for it. */
  readonly spokenOf: (project: string) => string;
}

/**
 * The project changes from `previous` to `next` (change
 * pulse-causal-scope): a `letters_changed` for each project whose letters
 * differ, a `group_adopted` for each 2.2.0 group a project took (or that
 * a sync bound to another project than `previous` showed), each with the
 * record the fold names for it, and an `agent_stale` for each agent and
 * project whose open items turned stale. A project that `previous` does
 * not know (new to the board) makes none: its first item tells of it.
 */
export function projectChanges(
  previous: PulseSnapshot,
  next: PulseSnapshot,
  fold: PulseFold,
  context: ProjectChangeContext,
): PulseProjectChange[] {
  const before = projectState(previous);
  const after = projectState(next);
  const out: PulseProjectChange[] = [];
  const recorded = (
    by: FoldedRecordRef | undefined,
  ): Pick<PulseProjectChange, "actor" | "origin" | "at" | "id"> =>
    by === undefined
      ? { actor: "product", origin: "time", at: iso(context.now), id: null }
      : {
          actor: actorOf(by.authority),
          origin: by.device === context.device ? "local" : "sync",
          at: iso(by.at),
          id: by.id,
        };
  const common = (project: string) => ({
    project,
    project_name: context.nameOf(project),
    project_spoken_name: context.spokenOf(project),
  });
  // A snapshot of an earlier release showed a project with no item and no
  // session no group, so its letters are not in it. When the project was
  // made before that snapshot was built, the letters it held then are the
  // ones the first rename applied after it renamed from; with no such
  // rename it held the ones it holds. A project made after it is new to
  // the board and makes none.
  const parsedAt = Date.parse(previous.built_at);
  const lettersAtPrevious = (project: string): string | undefined => {
    if (before.whole || Number.isNaN(parsedAt)) return undefined;
    const history = fold.projectHistory.get(project);
    if (history === undefined || history.since > parsedAt) return undefined;
    return history.renames.find((r) => r.at > parsedAt)?.was;
  };
  for (const [project, letters] of after.letters) {
    const was = before.letters.get(project) ?? lettersAtPrevious(project);
    if (was === undefined || was === letters) continue;
    out.push({
      op: "letters_changed",
      ...common(project),
      letters,
      previous_letters: was,
      group: null,
      agent: null,
      ...recorded(fold.lettersSetBy.get(project)),
      ...pulseSentenced("project.letters_changed", { previous_letters: was, letters }),
      spoken_text: null,
      // The plain fact, for the page and a text feed: no voice says it,
      // whoever renamed (the owner's decision on this change).
      spoken: null,
      // The tag an agent stated with a rename through its tool (change
      // pulse-writing-language); `null` for the owner's.
      language: fold.lettersSetBy.get(project)?.language ?? null,
    });
  }
  // A snapshot of an earlier release names no adoption: a 2.2.0 group it
  // still showed under its old label is the one a new adoption took.
  const oldGroups = new Set(previous.groups.filter((g) => g.kind === "old").map((g) => g.project));
  // A group the previous snapshot showed bound to the same project makes
  // none; one a sync bound to another project (an earlier adoption won)
  // makes the adoption that now holds.
  for (const [group, project] of after.adopted) {
    if (before.whole ? before.adopted.get(group) === project : !oldGroups.has(group)) continue;
    out.push({
      op: "group_adopted",
      ...common(project),
      letters: after.letters.get(project) ?? null,
      previous_letters: null,
      group,
      agent: null,
      ...recorded(fold.adoptedBy.get(group)),
      ...groupAdoptedSentence(group),
      spoken_text: null,
      spoken: null,
      // An adoption carries its fixed sentence alone: no agent wrote words.
      language: null,
    });
  }
  out.push(...staleChanges(previous, next, fold, context));
  return out;
}

/** `project\0agent` of a stale item of a group. */
const staleKey = (project: string, agent: string): string => `${project}\u0000${agent}`;

/** Whether an item's state is live: an ask or an answer that stands, so its agent owes news. */
const isLive = (state: string): boolean => state === "open" || state === "answered";

/**
 * Whether an item live at `from` was still live at `at`: no close or
 * withdrawal of its recent changes after `from` and up to `at` stands
 * without a reopen or an answer after it, by the records' clocks. An
 * answer that orders after a close brings the round back as answered
 * with no reopen (a device that answered before the close reached it),
 * so it makes the item live as a reopen does; the recent changes are in
 * the fold's order, the order that decides the round.
 */
function liveAt(item: SnapshotItem, from: number, at: number): boolean {
  let live = true;
  for (const entry of item.diff) {
    const when = Date.parse(entry.at);
    if (!(when > from) || when > at) continue;
    if (entry.op === "closed" || entry.op === "withdrawn") live = false;
    else if (entry.op === "reopened" || entry.op === "answered") live = true;
  }
  return live;
}

/**
 * The `agent_stale` changes (change pulse-causal-scope): one for each
 * agent and group whose silence boundary time passed over in the step.
 * Every open item an agent raised in a group turns stale at the same
 * instant, three days after the agent's last board record there, so the
 * cause is the agent's silence in the group, and it is told once.
 *
 * The rule, in one sentence: an `agent_stale` for an agent and a project
 * is made only when time passed over the agent's silence boundary in this
 * step for an item the previous snapshot already showed live, not stale
 * and in that project (or in a 2.2.0 group adopted into it), that was
 * still live when the boundary passed, and only when the previous
 * snapshot showed no stale item of that agent there.
 *
 * So a record that changes which items exist or where they are makes
 * none, whenever the boundary fell: an owner's reopen of a closed item,
 * a move of an item into a group its agent went silent in, an item first
 * seen by a sync (an old raise, or a late raise of an agent whose silence
 * was told already) and an adoption of a group whose items were stale;
 * that record's own change tells of the item. And a silence already told
 * is not told again while it lasts.
 */
function staleChanges(
  previous: PulseSnapshot,
  next: PulseSnapshot,
  fold: PulseFold,
  context: ProjectChangeContext,
): PulseProjectChange[] {
  // Where each 2.2.0 group the next snapshot shows adopted now stands.
  const adoptedInto = projectState(next).adopted;
  const groupNow = (group: string): string => adoptedInto.get(group) ?? group;
  // Each item of the previous snapshot by its immutable id, with the
  // group it stood in; and the agents whose silence a group showed.
  const was = new Map<string, { readonly group: string; readonly item: SnapshotItem }>();
  const told = new Set<string>();
  for (const g of previous.groups) {
    for (const i of g.items) {
      was.set(i.id, { group: g.project, item: i });
      if (i.stale && isLive(i.state)) told.add(staleKey(g.project, i.agent));
    }
  }
  // A snapshot with no readable clock bounds nothing: every boundary not
  // shown passed before counts as passed in the step.
  const parsed = Date.parse(previous.built_at);
  const builtAt = Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
  const found = new Map<string, { project: string; agent: string; at: number }>();
  for (const g of next.groups) {
    for (const i of g.items) {
      if (!i.stale) continue;
      const key = staleKey(g.project, i.agent);
      if (told.has(key)) continue;
      // Already there, live, not stale and in this project: only time moved it.
      const before = was.get(i.id);
      if (before === undefined || before.item.stale || !isLive(before.item.state)) continue;
      if (before.group !== g.project && groupNow(before.group) !== g.project) continue;
      const staleAt = fold.items.get(i.id)?.staleAt ?? null;
      if (staleAt === null || !(staleAt > builtAt)) continue;
      // Live at the boundary too, not only at both rebuilds: an item the
      // step closed before its boundary and reopened after it was not live
      // when the boundary passed, and its reopen tells of it.
      if (!liveAt(i, builtAt, staleAt)) continue;
      const at = Math.min(staleAt, context.now);
      const held = found.get(key);
      if (held === undefined) found.set(key, { project: g.project, agent: i.agent, at });
      else if (at < held.at) held.at = at;
    }
  }
  return [...found.values()].map(({ project, agent, at }) => {
    const spokenName = context.spokenOf(project);
    const sentence = agentStaleSentence(agent, spokenName);
    return {
      op: "agent_stale",
      project,
      project_name: context.nameOf(project),
      project_spoken_name: spokenName,
      letters: next.groups.find((g) => g.project === project)?.letters ?? null,
      previous_letters: null,
      group: null,
      agent,
      actor: "product",
      origin: "time",
      at: new Date(at).toISOString(),
      id: null,
      ...sentence,
      spoken_text: null,
      // The product's act: its fixed sentence is never spoken (change
      // pulse-writing-language); a consumer speaks its own for the key.
      spoken: null,
      language: null,
    };
  });
}

// ---------------------------------------------------------------------------
// The queue, compacted to its causes before it is sent
// ---------------------------------------------------------------------------

/** The letters of a token as the page shows it; "" for a 2.2.0 number. */
export const lettersOfToken = (token: string): string =>
  /^([a-z0-9]*[a-z])[1-9][0-9]*$/.exec(token)?.[1] ?? "";

/** What {@link compactQueue} answers: the changes to send, and what it left out or made. */
export interface CompactedQueue {
  readonly changes: PulseChanges;
  /** The trigger log's line, `null` when the queue was sent as it was. */
  readonly line: string | null;
}

/** The states of an item that is over. */
const ENDED_STATES: ReadonlySet<string> = new Set(["done", "withdrawn"]);

/**
 * The changes of a queue as the dispatcher sends them (change
 * pulse-causal-scope). A queue this release wrote holds no change by
 * another's cause; one an earlier release left may, and each is sent as
 * this release makes it for the same cause:
 *
 *  - the `renamed` changes of one rename record, one per item, as one
 *    `letters_changed` (its letters read from the tokens);
 *  - the `adopted` changes of one adoption record as one `group_adopted`
 *    (the group named where `snapshot` knows it, else `null`);
 *  - the `stale` changes of one agent's silence in a group (its items, its
 *    instant) as one `agent_stale`, the agent of an item that left the
 *    board read from the board's records (`context.agentOf`); a change
 *    whose agent no record names stays its own `agent_stale`;
 *  - each of those three whatever became of the item whose change
 *    carried it: they are taken before an ended item's changes are left
 *    out;
 *  - a `withdrawn` change that shares its record with a change of another
 *    item (a notice its successor ended) is left out, and so is a
 *    `renumbered` change of a closed or withdrawn item;
 *  - an `archived` change is left out: the board's housekeeping is no
 *    change the owner must learn;
 *  - a `renumbered` change is never spoken, nor is `agent_stale` (no
 *    fixed sentence is spoken, change pulse-writing-language).
 *
 * And for any queue: an item with a `raised` change in it whose last
 * change in it leaves it closed, withdrawn or archived, or that
 * `snapshot` shows withdrawn by a successor's `replaces` (an end that
 * makes no change of its own), is over before it was sent, and none of
 * its changes is sent. It goes by the item's last
 * state: an item a later reopen brought back is live, and every change of
 * it is sent, the reopen that carries the ask included. A project change
 * of the queue is sent as it is. Every change left out or made is named
 * in one log line.
 */
export function compactQueue(
  queued: PulseChanges,
  snapshot: PulseSnapshot | null,
  context: {
    readonly spokenOf: (project: string) => string;
    /**
     * The agent that raised an item the snapshot no longer shows (one that
     * left the board), from the board's records; `null` when none names it.
     */
    readonly agentOf?: (item: string) => string | null;
  },
): CompactedQueue {
  const left: LeftOut = {};
  const made: Record<"letters" | "adoption" | "stale", number> = {
    letters: 0,
    adoption: 0,
    stale: 0,
  };
  const project = [...queued.project_changes];
  const knownIds = new Set(project.flatMap((c) => (c.id === null ? [] : [c.id])));
  // The items raised inside the queue and ended at its end: none of their
  // changes goes. It goes by the item's last change in the queue, which
  // carries the state the item was left in: a close a later reopen undid
  // ends nothing, and the reopen, which carries the ask, goes with the
  // item's other changes.
  const raised = new Set<string>();
  const last = new Map<string, PulseItemChange>();
  for (const c of queued.changes) {
    if (c.op === "raised") raised.add(c.item);
    last.set(c.item, c);
  }
  // A notice its successor ended makes no change of its own (its end is
  // the successor's change), so its last queued change still shows it
  // live: the snapshot the queue is sent against tells that a successor
  // ended it. A reopen after that end shows it live there, and keeps it.
  const replacedNow = new Set(
    (snapshot?.groups ?? []).flatMap((g) =>
      g.items.flatMap((i) =>
        i.state === "withdrawn" && (i.replaced_by ?? null) !== null ? [i.id] : [],
      ),
    ),
  );
  const over = new Set<string>();
  for (const [item, c] of last) {
    if (!raised.has(item)) continue;
    if (c.op === "archived" || ENDED_STATES.has(c.state) || replacedNow.has(item)) over.add(item);
  }
  // Record ids that more than one item's change carries.
  const itemsOfId = new Map<string, Set<string>>();
  for (const c of queued.changes) {
    if (c.id === null) continue;
    itemsOfId.set(c.id, (itemsOfId.get(c.id) ?? new Set()).add(c.item));
  }
  const agentOnBoard = new Map(
    (snapshot?.groups ?? []).flatMap((g) => g.items.map((i) => [i.id, i.agent] as const)),
  );
  const agentOf = (item: string): string | null =>
    agentOnBoard.get(item) ?? context.agentOf?.(item) ?? null;
  const groupOfAdoption = new Map(
    (snapshot?.projects ?? []).flatMap((p) => p.adopted.map((g) => [g, p.project] as const)),
  );
  const staleDone = new Set<string>();
  const kept: PulseItemChange[] = [];
  let silenced = 0;
  // A project's record (a rename, an adoption) and an agent's silence are
  // causes of their own, whatever became of the item whose row carried
  // them: they are taken before the item's rows are left out.
  for (const c of queued.changes) {
    if (c.op === "renamed") {
      leaveOut(left, "letters");
      const key = c.id ?? `${c.project}\u0000${c.at}`;
      if (knownIds.has(key)) continue;
      knownIds.add(key);
      made.letters += 1;
      const letters = lettersOfToken(c.token);
      project.push({
        op: "letters_changed",
        project: c.project,
        project_name: c.project_name ?? null,
        project_spoken_name: c.project_spoken_name ?? context.spokenOf(c.project),
        letters: letters === "" ? null : letters,
        previous_letters:
          c.previous_token === null ? null : lettersOfToken(c.previous_token) || null,
        group: null,
        agent: null,
        actor: c.actor ?? (c.id === null ? "product" : "agent"),
        origin: c.origin,
        at: c.at,
        id: c.id,
        ...pulseSentenced("project.letters_changed", {
          previous_letters: c.previous_token === null ? "" : lettersOfToken(c.previous_token),
          letters,
        }),
        spoken_text: null,
        spoken: null,
        language: c.language ?? null,
      });
      continue;
    }
    if (c.op === "adopted") {
      leaveOut(left, "adoption");
      const key = c.id ?? `${c.project}\u0000${c.at}`;
      if (knownIds.has(key)) continue;
      knownIds.add(key);
      made.adoption += 1;
      // The group is named only where the snapshot shows the project took
      // exactly one: a positional guess could name another group.
      const groups = [...groupOfAdoption.entries()].filter(([, p]) => p === c.project);
      const group = groups.length === 1 ? groups[0]![0] : null;
      project.push({
        op: "group_adopted",
        project: c.project,
        project_name: c.project_name ?? null,
        project_spoken_name: c.project_spoken_name ?? context.spokenOf(c.project),
        letters: lettersOfToken(c.token) || null,
        previous_letters: null,
        group,
        agent: null,
        actor: c.actor ?? (c.id === null ? "product" : "agent"),
        origin: c.origin,
        at: c.at,
        id: c.id,
        ...groupAdoptedSentence(group),
        spoken_text: null,
        spoken: null,
        language: null,
      });
      continue;
    }
    if (c.op === "stale") {
      leaveOut(left, "stale");
      const agent = agentOf(c.item);
      // One agent's silence in a project at one instant is one cause. An
      // item no record names an agent of shows no shared cause: its row
      // stays its own change.
      const key =
        agent === null
          ? `${c.project}\u0001${c.item}\u0000${c.at}`
          : `${c.project}\u0000${agent}\u0000${c.at}`;
      if (staleDone.has(key)) continue;
      staleDone.add(key);
      made.stale += 1;
      const spokenName = c.project_spoken_name ?? context.spokenOf(c.project);
      const sentence = agentStaleSentence(agent, spokenName);
      project.push({
        op: "agent_stale",
        project: c.project,
        project_name: c.project_name ?? null,
        project_spoken_name: spokenName,
        letters: lettersOfToken(c.token) || null,
        previous_letters: null,
        group: null,
        agent,
        actor: "product",
        origin: "time",
        at: c.at,
        id: null,
        ...sentence,
        spoken_text: null,
        spoken: null,
        language: null,
      });
      continue;
    }
    if (over.has(c.item)) {
      leaveOut(left, "raised-and-ended");
      continue;
    }
    if (c.op === "withdrawn" && c.id !== null && (itemsOfId.get(c.id)?.size ?? 0) > 1) {
      leaveOut(left, "replacement");
      continue;
    }
    if (c.op === "renumbered" && ENDED_STATES.has(c.state)) {
      leaveOut(left, "ended-renumber");
      continue;
    }
    if (c.op === "archived") {
      leaveOut(left, "archive");
      continue;
    }
    if (c.op === "renumbered" && c.spoken !== null) {
      silenced += 1;
      kept.push({ ...c, spoken: null, spoken_summary: null });
      continue;
    }
    kept.push(c);
  }
  const parts: string[] = [];
  const byCause = (left.letters ?? 0) + (left.adoption ?? 0) + (left.stale ?? 0);
  if (byCause > 0) {
    const causes: string[] = [];
    if (made.letters > 0) causes.push(`${made.letters} letters rename`);
    if (made.adoption > 0) causes.push(`${made.adoption} adoption`);
    if (made.stale > 0) causes.push(`${made.stale} agent's silence`);
    const sent = made.letters + made.adoption + made.stale;
    parts.push(
      `${byCause} item changes of ${causes.length > 0 ? causes.join(", ") : "causes already queued"} ` +
        `sent as ${sent} project change${sent === 1 ? "" : "s"}`,
    );
  }
  for (const reason of ["replacement", "ended-renumber", "archive"] as const) {
    if ((left[reason] ?? 0) > 0) parts.push(`${left[reason]} ${LEFT_OUT_WORDS[reason]} left out`);
  }
  if ((left["raised-and-ended"] ?? 0) > 0) {
    parts.push(
      `${left["raised-and-ended"]} item changes of ${over.size} item${over.size === 1 ? "" : "s"} ` +
        "raised and ended before sending left out",
    );
  }
  if (silenced > 0) parts.push(`${silenced} renumbers sent without a spoken sentence`);
  return {
    changes: {
      changes: kept,
      line_changes: queued.line_changes,
      project_changes: project,
    },
    line: parts.length === 0 ? null : `compacted the queue before sending it: ${parts.join("; ")}`,
  };
}
