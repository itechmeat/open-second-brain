/**
 * The board document of the live web page (design D13.8, D15): what
 * `/board.json` serves, built by one function from the same snapshot as
 * the Markdown page, in the same order, so the browser computes none of
 * the order, the groups, the marks or the counts itself.
 *
 * The groups come in the page's order: the projects and the 2.2.0 groups
 * nobody adopted yet in the snapshot's order, then "Outside projects"
 * last, present also while it holds nothing, as the page shows its
 * heading then. Inside a group the items come as the page lists them:
 * open and answered items, then the three most recently closed, with the
 * count of the rest. Each item names the section it is shown in, whether
 * it needs the owner, and its newest change alone (`last_change`, for the
 * browser notification and never shown); the blocks of work lines carry
 * their label, tag and lines.
 *
 * Left out, under every name: the device ids of the items and of the
 * blocks, the session stamps, the shard paths and stats of `source`, the
 * store id and the device of the snapshot, the generation stamp, the
 * agents' open counts, and every other change of an item. The one path is
 * `markdown_page`, which the caller gives as the page's place in the
 * vault, never a path of the machine. `outdated_servers` is the count of
 * this machine's outdated servers that cannot write the board (change
 * stale-session-after-update, design D7.5), which the page words itself,
 * and `outdated_servers_at_least` says the check stopped at its bounds.
 */

import { PULSE_OUTSIDE_GROUP, PULSE_OUTSIDE_ID, PULSE_OUTSIDE_LETTERS } from "./constants.ts";
import { orderPulseGroups } from "./group-order.ts";
import { pulseShownName } from "./name-rule.ts";
import type { PulseSnapshot, SnapshotGroup, SnapshotItem, SnapshotSession } from "./types.ts";
import { PULSE_WEB_OUTSIDE_NAME } from "./web-notify.ts";
import {
  PULSE_WEB_SCHEMA,
  type PulseWebBoardBody,
  type PulseWebGroup,
  type PulseWebItem,
  type PulseWebLastChange,
  type PulseWebSection,
  type PulseWebSession,
} from "./web-page.ts";

/** The most closed items a group shows, as on the Markdown page (design D7.3). */
export const PULSE_WEB_CLOSED_SHOWN = 3;

/** What {@link boardForBrowser} takes beside the snapshot. */
export interface BrowserBoardOptions {
  /**
   * The Markdown page's place in the vault (for example
   * `o2b-memory/pulse.md`), or `null` when this machine writes no page.
   */
  readonly markdownPage: string | null;
  /**
   * How many outdated servers of this machine cannot write the board (the
   * live marks, change stale-session-after-update, design D7.5); absent: 0.
   */
  readonly outdatedServers?: number;
  /** Whether the check of the marks stopped at its bounds; absent: false. */
  readonly outdatedServersAtLeast?: boolean;
}

const isClosed = (item: SnapshotItem): boolean =>
  item.state === "done" || item.state === "withdrawn";

function sectionOf(item: SnapshotItem): PulseWebSection {
  if (isClosed(item)) return "closed";
  return item.state === "answered" ? "answered" : "open";
}

/** The newest change entry of an item (design D15), `null` when it holds none. */
function lastChangeOf(item: SnapshotItem): PulseWebLastChange | null {
  const newest = item.diff.at(-1);
  return newest === undefined
    ? null
    : { id: newest.id, at: newest.at, op: newest.op, text: newest.text };
}

function itemOf(item: SnapshotItem): PulseWebItem {
  const live = !isClosed(item);
  return {
    id: item.id,
    token: item.number,
    former_token: item.was,
    was_until: item.was_until,
    number_changing: item.displaced,
    section: sectionOf(item),
    kind: item.kind,
    state: item.state,
    waiting: item.waiting,
    // The header's count of what blocks work counts the same items (design D7.1).
    blocked: live && item.waiting === "blocked",
    stale: item.stale,
    agent: item.agent,
    raised_at: item.raised_at,
    updated_at: item.updated_at,
    deadline: item.deadline,
    summary: item.summary,
    details: item.details,
    meanwhile: item.meanwhile,
    answer: item.answers.at(-1)?.text ?? null,
    closed_at: item.closed_at,
    withdrawn: item.state === "withdrawn",
    needs_owner: item.state === "open",
    archived: false,
    last_change: lastChangeOf(item),
  };
}

/** A block of work lines without its session stamp, agent and device; `null` when it shows no line. */
function sessionOf(block: SnapshotSession): PulseWebSession | null {
  const { now, recent, next } = block.lines;
  if (now === null && recent.length === 0 && next.length === 0) return null;
  return {
    label: block.label,
    tag: block.tag,
    lines: { now, recent: [...recent], next: [...next] },
  };
}

function groupOf(group: SnapshotGroup): PulseWebGroup {
  const live = group.items.filter((item) => !isClosed(item));
  const closed = group.items.filter(isClosed);
  const outside = group.project === PULSE_OUTSIDE_GROUP;
  return {
    id: outside ? PULSE_OUTSIDE_ID : (group.id ?? `old:${group.project}`),
    name: outside ? PULSE_WEB_OUTSIDE_NAME : (group.name ?? group.project),
    // The display name through the board's one defensive rule (change
    // pulse-project-names, D6): the page puts it in a text node as it is.
    display_name: group.kind === "project" ? pulseShownName(group.display_name) : null,
    letters: outside ? PULSE_OUTSIDE_LETTERS : group.letters,
    kind: outside ? "outside" : group.kind,
    sessions: group.sessions
      .map(sessionOf)
      .filter((block): block is PulseWebSession => block !== null),
    more_sessions: group.more_sessions,
    items: [...live, ...closed.slice(0, PULSE_WEB_CLOSED_SHOWN)].map(itemOf),
    closed_count: Math.max(0, closed.length - PULSE_WEB_CLOSED_SHOWN),
  };
}

/** The empty "Outside projects" group the page shows while nothing is outside a project. */
const EMPTY_OUTSIDE: PulseWebGroup = Object.freeze({
  id: PULSE_OUTSIDE_ID,
  name: PULSE_WEB_OUTSIDE_NAME,
  display_name: null,
  letters: PULSE_OUTSIDE_LETTERS,
  kind: "outside",
  sessions: [],
  more_sessions: 0,
  items: [],
  closed_count: 0,
});

/** The board document of `snapshot`, without the revision the server adds (design D13.8). */
export function boardForBrowser(
  snapshot: PulseSnapshot,
  options: BrowserBoardOptions,
): PulseWebBoardBody {
  // The groups in the board's order, "Outside projects" (empty while
  // nothing is outside a project) where the owner's order puts it, else
  // last (change pulse-project-order, design D2).
  const outside = snapshot.groups.find((g) => g.project === PULSE_OUTSIDE_GROUP);
  const groups = orderPulseGroups(
    [
      ...snapshot.groups.filter((g) => g.project !== PULSE_OUTSIDE_GROUP).map(groupOf),
      outside === undefined ? EMPTY_OUTSIDE : groupOf(outside),
    ],
    snapshot.project_order,
  );
  const c = snapshot.counts;
  return {
    schema: PULSE_WEB_SCHEMA,
    language: snapshot.language,
    generated_at: snapshot.built_at,
    last_change_at: snapshot.last_change_at,
    markdown_page: options.markdownPage,
    notice: snapshot.notice,
    outdated_servers: Math.max(0, Math.floor(options.outdatedServers ?? 0)),
    outdated_servers_at_least: options.outdatedServersAtLeast === true,
    counts: { waiting_for_owner: c.open, blocking_work: c.blocked, closed_recently: c.closed },
    groups,
  };
}
