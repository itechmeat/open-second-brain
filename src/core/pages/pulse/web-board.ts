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
 * the open asks, the answered items and the open notices from the newest
 * to the oldest (`listing.ts`), then the three most recently closed, with
 * the count of the rest. Each item names the section it is shown in
 * (`news` for an open notice), whether it needs the owner (a notice never
 * does), and its newest change alone (`last_change`, for the browser
 * notification and the owner's mark of a notice, never shown); a notice
 * carries no deadline and no stale mark, and the counts hold the news
 * apart from what waits for the owner (change pulse-notices, design D6).
 * The blocks of work lines carry their label, tag and lines.
 *
 * Left out, under every name: the device ids of the items and of the
 * blocks, the session stamps, the shard paths and stats of `source`, the
 * store id and the device of the snapshot, the generation stamp, the
 * agents' open counts, and every other change of an item. The one path is
 * `markdown_page`, which the caller gives as the page's place in the
 * vault, never a path of the machine. `outdated_servers` is the count of
 * this machine's outdated servers that cannot write the board (change
 * stale-session-after-update, design D7.5), which the page words itself,
 * and `outdated_servers_at_least` says the check stopped at its bounds;
 * `outdated_server_list` names those servers by host, project, folder,
 * process id, versions and start, never by a path.
 */

import { scopedRuleKey } from "../../rules/scoped-rule-key.ts";
import {
  PULSE_OUTSIDE_GROUP,
  PULSE_OUTSIDE_ID,
  PULSE_OUTSIDE_LETTERS,
} from "../../pulse/constants.ts";
import { orderPulseGroups } from "../../pulse/group-order.ts";
import { PULSE_FIXED_LANGUAGE } from "../../pulse/i18n.ts";
import {
  pulseReplaces,
  pulseSections,
  pulseShownDeadline,
  pulseShownStale,
  pulseTally,
} from "../../pulse/listing.ts";
import { pulseShownName } from "../../pulse/name-rule.ts";
import type {
  PulseSnapshot,
  SnapshotGroup,
  SnapshotItem,
  SnapshotSession,
} from "../../pulse/index.ts";
import { PULSE_WEB_OUTSIDE_NAME } from "./web-notify.ts";
import {
  PULSE_WEB_SCHEMA,
  type PulseWebBoardBody,
  type PulseWebGroup,
  type PulseWebItem,
  type PulseWebLastChange,
  type PulseWebOutdatedServer,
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
  /** The servers the check named (`OutdatedServerCount.servers`); absent: none. */
  readonly outdatedServerList?: ReadonlyArray<PulseWebOutdatedServer>;
}

/** The fields of a named server the page shows, and nothing else of what the caller passed. */
/**
 * The row of an outdated server, its project named as the board names it:
 * by the display name the owner gave the project of the same key in
 * `shownNames`, else by its own name.
 */
function outdatedServerOf(
  row: PulseWebOutdatedServer,
  shownNames: ReadonlyMap<string, string>,
): PulseWebOutdatedServer {
  const key = row.project === null ? null : scopedRuleKey(row.project);
  return {
    pid: row.pid,
    host: row.host,
    project: (key === null ? undefined : shownNames.get(key)) ?? row.project,
    folder: row.folder,
    running: row.running,
    installed: row.installed,
    started: row.started,
    refused_at: row.refused_at,
  };
}

const isClosed = (item: SnapshotItem): boolean =>
  item.state === "done" || item.state === "withdrawn";

/** The newest change entry of an item (design D15), `null` when it holds none. */
function lastChangeOf(item: SnapshotItem): PulseWebLastChange | null {
  const newest = item.diff.at(-1);
  return newest === undefined
    ? null
    : { id: newest.id, at: newest.at, op: newest.op, text: newest.text };
}

function itemOf(
  item: SnapshotItem,
  section: PulseWebSection,
  items: ReadonlyArray<SnapshotItem>,
): PulseWebItem {
  const live = !isClosed(item);
  return {
    // The notices it replaced, with their frozen texts (design D9.2 point 2).
    replaces: pulseReplaces(items, item),
    replaced_by: item.replaced_by ?? null,
    id: item.id,
    token: item.number,
    former_token: item.was,
    was_until: item.was_until,
    number_changing: item.displaced,
    section,
    kind: item.kind,
    state: item.state,
    waiting: item.waiting,
    // The header's count of what blocks work counts the same items (design D7.1).
    blocked: live && item.waiting === "blocked",
    // A notice waits for no agent and carries no deadline, whatever the snapshot holds.
    stale: pulseShownStale(item),
    agent: item.agent,
    raised_at: item.raised_at,
    updated_at: item.updated_at,
    deadline: pulseShownDeadline(item),
    summary: item.summary,
    details: item.details,
    meanwhile: item.meanwhile,
    answer: item.answers.at(-1)?.text ?? null,
    closed_at: item.closed_at,
    withdrawn: item.state === "withdrawn",
    // An open ask alone: a notice asks nothing of the owner.
    needs_owner: section === "open",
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

function groupOf(group: SnapshotGroup, allItems: ReadonlyArray<SnapshotItem>): PulseWebGroup {
  // The order and the sections of every listing (`listing.ts`), whatever
  // order the snapshot stores its items in.
  const sections = pulseSections(group.items);
  const closed = sections.closed;
  const listed = (item: SnapshotItem, section: PulseWebSection): PulseWebItem =>
    itemOf(item, section, allItems);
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
    items: [
      ...sections.asks.map((item) => listed(item, "open")),
      ...sections.answered.map((item) => listed(item, "answered")),
      ...sections.news.map((item) => listed(item, "news")),
      ...closed.slice(0, PULSE_WEB_CLOSED_SHOWN).map((item) => listed(item, "closed")),
    ],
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
  const allItems = snapshot.groups.flatMap((g) => g.items);
  const outside = snapshot.groups.find((g) => g.project === PULSE_OUTSIDE_GROUP);
  const groups = orderPulseGroups(
    [
      ...snapshot.groups
        .filter((g) => g.project !== PULSE_OUTSIDE_GROUP)
        .map((g) => groupOf(g, allItems)),
      outside === undefined ? EMPTY_OUTSIDE : groupOf(outside, allItems),
    ],
    snapshot.project_order,
  );
  // Counted from the items, so a snapshot an earlier release built counts the same.
  const tally = pulseTally(snapshot);
  // The display names the owner gave projects, by project key.
  const shownNames = new Map<string, string>();
  for (const group of snapshot.groups) {
    const shown = group.kind === "project" ? pulseShownName(group.display_name) : null;
    if (shown !== null) shownNames.set(group.project, shown);
  }
  return {
    schema: PULSE_WEB_SCHEMA,
    language: PULSE_FIXED_LANGUAGE,
    generated_at: snapshot.built_at,
    last_change_at: snapshot.last_change_at,
    markdown_page: options.markdownPage,
    notice: snapshot.notice,
    outdated_servers: Math.max(0, Math.floor(options.outdatedServers ?? 0)),
    outdated_servers_at_least: options.outdatedServersAtLeast === true,
    outdated_server_list: (options.outdatedServerList ?? []).map((row) =>
      outdatedServerOf(row, shownNames),
    ),
    counts: {
      waiting_for_owner: tally.waiting,
      news: tally.news,
      blocking_work: tally.blocking,
      closed_recently: tally.closed,
    },
    groups,
  };
}
