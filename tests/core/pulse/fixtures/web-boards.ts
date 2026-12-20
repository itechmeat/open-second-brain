/**
 * Hand-built board documents of the web page (design D13.8) for the tests
 * of the server, the page shell and the notifications. The board builder
 * is a later task; these documents stand in for its output.
 */
import {
  PULSE_WEB_SCHEMA,
  type PulseWebBoard,
  type PulseWebBoardBody,
  type PulseWebGroup,
  type PulseWebItem,
  type PulseWebLastChange,
} from "../../../../src/core/pages/pulse/web-page.ts";
import { rightToLeftLetters } from "../../../helpers/unicode-samples.ts";

/** Two words of right-to-left letters, built from Unicode properties. */
const RIGHT_TO_LEFT = rightToLeftLetters(8);
const RTL_FIRST = RIGHT_TO_LEFT.slice(0, 4).join("");
const RTL_SECOND = RIGHT_TO_LEFT.slice(4).join("");

export type { PulseWebItem, PulseWebLastChange };

/** An item with sensible defaults: open, needs the owner, continuing. */
export function webItem(
  over: Partial<PulseWebItem> & { readonly id: string; readonly token: string },
): PulseWebItem {
  return {
    former_token: null,
    was_until: null,
    number_changing: false,
    section: "open",
    kind: "question",
    state: "open",
    waiting: "continuing",
    blocked: false,
    stale: false,
    agent: "claude-agent",
    raised_at: "2026-11-30T10:00:00.000Z",
    updated_at: "2026-11-30T10:00:00.000Z",
    deadline: null,
    summary: `Summary of ${over.token}`,
    details: null,
    meanwhile: null,
    answer: null,
    closed_at: null,
    withdrawn: false,
    needs_owner: true,
    archived: false,
    last_change: null,
    replaces: [],
    replaced_by: null,
    ...over,
  };
}

/** A change entry. */
export function change(
  id: string,
  op: PulseWebLastChange["op"],
  text: string,
  at = "2026-11-30T10:00:00.000Z",
): PulseWebLastChange {
  return { id, at, op, text };
}

/** A project group with defaults. */
export function webGroup(
  over: Partial<PulseWebGroup> & { readonly id: string; readonly name: string },
): PulseWebGroup {
  return {
    display_name: null,
    letters: "o2b",
    kind: "project",
    sessions: [],
    more_sessions: 0,
    items: [],
    closed_count: 0,
    ...over,
  };
}

/** A board body (no revision) from groups. */
export function webBody(
  groups: ReadonlyArray<PulseWebGroup>,
  over: Partial<PulseWebBoardBody> = {},
): PulseWebBoardBody {
  return {
    schema: PULSE_WEB_SCHEMA,
    language: "en",
    generated_at: "2026-11-30T10:05:00.000Z",
    last_change_at: "2026-11-30T10:00:00.000Z",
    markdown_page: "Brain/views/pulse.md",
    notice: false,
    outdated_servers: 0,
    outdated_servers_at_least: false,
    outdated_server_list: [],
    counts: { waiting_for_owner: 0, news: 0, blocking_work: 0, closed_recently: 0 },
    groups,
    ...over,
  };
}

/** A whole board document. */
export function webBoard(
  groups: ReadonlyArray<PulseWebGroup>,
  over: Partial<PulseWebBoard> = {},
): PulseWebBoard {
  return { ...webBody(groups), revision: 1, ...over };
}

/** A board of one project group holding `items`. */
export function oneProject(items: ReadonlyArray<PulseWebItem>, name = "open-second-brain") {
  return webBoard([webGroup({ id: "p-o2b", name, items })]);
}

/**
 * Texts that must stay text (design A18): a script end tag, markup with an
 * event handler, an image address, Markdown, and mixed right-to-left text
 * with a direction override.
 */
export const HOSTILE = Object.freeze([
  "</script><script>globalThis.pwned = 1</script>",
  '<img src="https://pulse.example.org/x.png" onerror="globalThis.pwned = 1">',
  '<a href="javascript:globalThis.pwned=1" onclick="globalThis.pwned = 1">go</a>',
  "**bold** [link](https://pulse.example.org/) ![image](https://pulse.example.org/i.png)",
  `${RTL_FIRST} world ${RTL_SECOND} \u202ereversed\u202c end`,
]);

/** One hostile text marked with the field it fills. */
export const hostile = (field: string, n = 0): string => `${field}: ${HOSTILE[n % HOSTILE.length]}`;

/** A hostile item: every record-derived text field holds hostile text. */
export function hostileItem(id: string, n: number, over: Partial<PulseWebItem> = {}): PulseWebItem {
  return webItem({
    id,
    token: hostile("token", n),
    former_token: hostile("former_token", n + 1),
    was_until: hostile("was_until", n + 2),
    agent: hostile("agent", n + 3),
    raised_at: hostile("raised_at", n + 4),
    updated_at: hostile("updated_at", n),
    deadline: hostile("deadline", n + 1),
    summary: hostile("summary", n + 2),
    details: hostile("details", n + 3),
    meanwhile: hostile("meanwhile", n + 4),
    answer: hostile("answer", n),
    closed_at: hostile("closed_at", n + 1),
    last_change: change(hostile("change-id", n), "edited", hostile("change-text", n)),
    ...over,
  });
}

/** A board where every record-derived field of every kind of block holds hostile text. */
export function hostileBoard(): PulseWebBoard {
  const items = [
    hostileItem("i-open", 0, { blocked: true, waiting: "blocked", stale: true }),
    hostileItem("i-answered", 1, { section: "answered", state: "answered", needs_owner: false }),
    hostileItem("i-closed", 2, { section: "closed", state: "done", needs_owner: false }),
  ];
  const lines = (n: number) => ({
    now: hostile("now", n),
    recent: [hostile("recent", n + 1), hostile("recent", n + 2)],
    next: [hostile("next", n + 3)],
  });
  return webBoard(
    [
      webGroup({
        id: hostile("group-id", 0),
        name: hostile("group-name", 1),
        letters: hostile("letters", 2),
        sessions: [
          { label: hostile("label", 3), tag: hostile("tag", 4), lines: lines(0) },
          { label: null, tag: null, lines: lines(1) },
        ],
        more_sessions: 2,
        items,
        closed_count: 4,
      }),
      webGroup({
        id: "outside",
        name: hostile("outside-name", 2),
        kind: "outside",
        letters: "q",
        items: [hostileItem("i-outside", 3)],
      }),
    ],
    {
      language: "fr",
      generated_at: hostile("generated_at", 0),
      last_change_at: hostile("last_change_at", 1),
      markdown_page: hostile("markdown_page", 2),
      notice: true,
      counts: { waiting_for_owner: 2, news: 0, blocking_work: 1, closed_recently: 1 },
    },
  );
}

/**
 * A realistic board with every kind of block: a project with a blocked
 * item, a stale one, an answered one, two session blocks and a closed
 * tail; a project whose number is changing; an unadopted 2.2.0 group; and
 * "Outside projects". Also what a person serves to look at the page.
 */
export function sampleBoard(): PulseWebBoard {
  const o2b = [
    webItem({
      id: "s-o2b4",
      token: "o2b4",
      kind: "approval",
      waiting: "blocked",
      blocked: true,
      summary: "Publish the release notes for the pulse page now, or wait for the review?",
      details:
        "The notes are ready in the chat.\nyes: they go out now and the release follows.\nno: they wait until the review ends.",
      deadline: "2026-12-02",
      last_change: change("c-o2b4", "raised", "Need your word on the release notes"),
    }),
    webItem({
      id: "s-o2b5",
      token: "o2b5",
      stale: true,
      summary: "Keep the old snapshot format for one more release?",
      meanwhile: "I keep both formats and write only the new one.",
      raised_at: "2026-11-26T09:12:00.000Z",
      last_change: change("c-o2b5", "raised", "A question about the snapshot format"),
    }),
    webItem({
      id: "s-o2b3",
      token: "o2b3",
      section: "answered",
      state: "answered",
      needs_owner: false,
      summary: "Which port should the page use by default?",
      answer: "7857, and move when it is taken.",
      last_change: change("c-o2b3", "answered", "Answered by the owner from a terminal."),
    }),
    webItem({
      id: "s-o2b2",
      token: "o2b2",
      section: "closed",
      state: "done",
      needs_owner: false,
      summary: "Merge the board fold fixes?",
      answer: "Yes, merged.",
      closed_at: "2026-11-30T09:40:00.000Z",
    }),
    webItem({
      id: "s-o2b1",
      token: "o2b1",
      section: "closed",
      state: "withdrawn",
      withdrawn: true,
      needs_owner: false,
      kind: "notice",
      summary: "The nightly pass was slow on Monday.",
      closed_at: "2026-11-29T18:02:00.000Z",
    }),
  ];
  return webBoard(
    [
      webGroup({
        id: "p-o2b",
        name: "open-second-brain",
        items: o2b,
        closed_count: 4,
        sessions: [
          {
            label: "claude-agent",
            tag: null,
            lines: {
              now: "Building the live page of the pulse board",
              recent: ["Port rule and proof", "Server headers and the event stream"],
              next: ["Board document from the snapshot", "Watch loop"],
            },
          },
          {
            label: "codex-agent",
            tag: "a1b2c3",
            lines: { now: "Reviewing the fold", recent: [], next: [] },
          },
        ],
        more_sessions: 1,
      }),
      webGroup({
        id: "p-ab",
        name: "alpha-beta",
        letters: "ab",
        items: [
          webItem({
            id: "s-ab2",
            token: "ab2",
            kind: "notice",
            section: "news",
            needs_owner: false,
            number_changing: true,
            former_token: "ab1",
            was_until: "2026-12-07T00:00:00.000Z",
            summary: "Two machines raised at once: this item gets a new number.",
          }),
        ],
      }),
      webGroup({
        id: "old-notes",
        name: "notes",
        letters: null,
        kind: "old",
        items: [
          webItem({ id: "s-12", token: "12", kind: "action", summary: "Rotate the backup key" }),
        ],
      }),
      webGroup({
        id: "outside",
        name: "Outside projects",
        letters: "q",
        kind: "outside",
        items: [
          webItem({
            id: "s-q1",
            token: "q1",
            agent: "claude-agent",
            summary: "Reboot the build machine tonight for the new kernel?",
          }),
        ],
        sessions: [
          {
            label: null,
            tag: null,
            lines: { now: "Weekly updates done", recent: ["Packages updated"], next: [] },
          },
        ],
      }),
    ],
    {
      notice: false,
      counts: { waiting_for_owner: 3, news: 1, blocking_work: 1, closed_recently: 2 },
      last_change_at: "2026-11-30T10:00:00.000Z",
    },
  );
}

/** Every string a board document holds, keys excluded. */
export function recordStrings(board: unknown): string[] {
  const out: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) for (const v of value) walk(v);
    else if (value !== null && typeof value === "object")
      for (const v of Object.values(value)) walk(v);
  };
  walk(board);
  return out;
}
