/**
 * The tables of board pairs of the notification rule (design D14; D6 of
 * change pulse-notices). {@link NOTIFY_CASES} is shared by the test of
 * the pure function and the test that the page's script raises the same
 * notifications. {@link NEWS_NOTIFY_CASES} holds the pairs of a notice,
 * which the pure function is held to; the page's script takes them once
 * it carries the rule of the news set (lane C of change pulse-notices
 * adds them to the test of the two agreeing).
 */
import type { PulseWebBoard, PulseWebItem } from "../../../../src/core/pages/pulse/web-page.ts";
import { change, oneProject, webBoard, webGroup, webItem } from "./web-boards.ts";

export interface NotifyCase {
  readonly name: string;
  readonly previous: PulseWebBoard | null;
  readonly next: PulseWebBoard;
  /** The change ids raised, in order. */
  readonly expected: ReadonlyArray<string>;
  /** The titles raised, in order, where the case pins them. */
  readonly titles?: ReadonlyArray<string>;
  /** The bodies raised, in order, where the case pins them. */
  readonly bodies?: ReadonlyArray<string>;
}

const first = webItem({
  id: "i1",
  token: "o2b1",
  last_change: change("rec-raise-1", "raised", "Which schema do we keep"),
});

/** Summaries an earlier release stored, longer than a new one may be, and what a notification shows of each. */
export const LONG_SUMMARIES: ReadonlyArray<
  readonly [name: string, summary: string, shown: string]
> = [
  // Seven times sixteen characters and the word that still fits: 117 with the ellipsis.
  ["cut inside a word", "Le texte entier ".repeat(25).trim(), `${"Le texte entier ".repeat(7)}Le…`],
  // Five phrases of 24 characters, the space behind the last one given to the ellipsis.
  [
    "cut right behind a word",
    "Une phrase qui continue ".repeat(20).trim(),
    `${"Une phrase qui continue ".repeat(5).trim()}…`,
  ],
  ["without white space", "\u00e9".repeat(400), `${"\u00e9".repeat(119)}…`],
  ["of signs of two units", "\u{1F600}".repeat(400), `${"\u{1F600}".repeat(119)}…`],
];

const edited = (id: string, text: string, over: Partial<PulseWebItem> = {}): PulseWebItem => ({
  ...first,
  last_change: change(id, "edited", text),
  ...over,
});

const closedAs = (op: "closed" | "withdrawn"): PulseWebItem => ({
  ...first,
  section: "closed",
  state: op === "closed" ? "done" : "withdrawn",
  withdrawn: op === "withdrawn",
  needs_owner: false,
  closed_at: "2026-11-30T11:00:00.000Z",
  last_change: change(`rec-${op}`, op, `The item was ${op} with a reason`),
});

const withLines = (board: PulseWebBoard, now: string): PulseWebBoard => ({
  ...board,
  groups: board.groups.map((g) => ({
    ...g,
    sessions: [{ label: "claude-agent", tag: null, lines: { now, recent: [now], next: [] } }],
  })),
});

const several = (withNew: boolean): PulseWebBoard =>
  webBoard([
    webGroup({
      id: "p-o2b",
      name: "open-second-brain",
      items: [
        webItem({
          id: "o10",
          token: "o2b10",
          last_change: change(withNew ? "c10b" : "c10", "edited", "ten"),
        }),
        webItem({
          id: "o2",
          token: "o2b2",
          last_change: change(withNew ? "c2b" : "c2", "edited", "two"),
        }),
        webItem({
          id: "o9",
          token: "o2b9",
          last_change: change(withNew ? "c9b" : "c9", "edited", "nine"),
        }),
      ],
    }),
    webGroup({
      id: "p-ab",
      name: "alpha-beta",
      letters: "ab",
      items: [
        webItem({
          id: "a3",
          token: "ab3",
          last_change: change(withNew ? "c3b" : "c3", "edited", "three"),
        }),
      ],
    }),
  ]);

const outside = (items: ReadonlyArray<PulseWebItem>): PulseWebBoard =>
  webBoard([
    webGroup({ id: "outside", name: "Hors des projets", kind: "outside", letters: "q", items }),
  ]);

export const NOTIFY_CASES: ReadonlyArray<NotifyCase> = [
  { name: "first load", previous: null, next: oneProject([first]), expected: [] },
  { name: "same board", previous: oneProject([first]), next: oneProject([first]), expected: [] },
  {
    name: "work lines only",
    previous: withLines(oneProject([first]), "Reading the spec"),
    next: withLines(oneProject([first]), "Writing the tests"),
    expected: [],
  },
  {
    name: "reconnect with a new revision",
    previous: oneProject([first]),
    next: { ...oneProject([first]), revision: 0, generated_at: "2026-11-30T12:00:00.000Z" },
    expected: [],
  },
  {
    name: "new item for the owner",
    previous: oneProject([first]),
    next: oneProject([
      first,
      webItem({
        id: "i2",
        token: "o2b2",
        last_change: change("rec-raise-2", "raised", "Need your choice between the two schemas"),
      }),
    ]),
    expected: ["rec-raise-2"],
  },
  {
    name: "an edit",
    previous: oneProject([first]),
    next: oneProject([edited("rec-edit-2", "Deadline moved to Friday so the review fits")]),
    expected: ["rec-edit-2"],
  },
  {
    name: "two edits between two fetches",
    previous: oneProject([edited("rec-edit-0", "The first wording")]),
    next: oneProject([edited("rec-edit-2", "Deadline moved to Friday so the review fits")]),
    expected: ["rec-edit-2"],
  },
  {
    name: "starts blocking",
    previous: oneProject([first]),
    next: oneProject([
      edited("rec-block", "Stopped until the schema is chosen", {
        blocked: true,
        waiting: "blocked",
      }),
    ]),
    expected: ["rec-block"],
  },
  {
    name: "reopened for the owner",
    previous: oneProject([closedAs("closed")]),
    next: oneProject([
      { ...first, last_change: change("rec-reopen", "reopened", "Reopened: the fix did not hold") },
    ]),
    expected: ["rec-reopen"],
  },
  {
    name: "a close",
    previous: oneProject([first]),
    next: oneProject([closedAs("closed")]),
    expected: [],
  },
  {
    name: "a withdrawal",
    previous: oneProject([first]),
    next: oneProject([closedAs("withdrawn")]),
    expected: [],
  },
  {
    name: "an archive",
    previous: oneProject([closedAs("closed")]),
    next: oneProject([]),
    expected: [],
  },
  {
    name: "no change entry",
    previous: oneProject([
      webItem({ id: "n1", token: "o2b5", needs_owner: false, state: "answered" }),
    ]),
    next: oneProject([webItem({ id: "n1", token: "o2b5" }), webItem({ id: "n2", token: "o2b6" })]),
    expected: [],
  },
  {
    name: "several changes",
    previous: several(false),
    next: several(true),
    expected: ["c3b", "c2b", "c9b", "c10b"],
  },
  {
    name: "outside projects",
    previous: outside([]),
    next: outside([
      webItem({
        id: "x1",
        token: "q1",
        last_change: change("rec-q1", "raised", "One-off question"),
      }),
    ]),
    expected: ["rec-q1"],
  },
  {
    name: "a named project",
    previous: webBoard([
      webGroup({ id: "p-my-app", name: "My-App", display_name: "My App", items: [first] }),
    ]),
    next: webBoard([
      webGroup({
        id: "p-my-app",
        name: "My-App",
        display_name: "My App",
        items: [
          first,
          webItem({
            id: "i2",
            token: "ma2",
            last_change: change("rec-ma2", "raised", "Which host?"),
          }),
        ],
      }),
    ]),
    expected: ["rec-ma2"],
  },
  {
    name: "an answer",
    previous: oneProject([first]),
    next: oneProject([
      {
        ...first,
        section: "answered",
        state: "answered",
        needs_owner: false,
        answer: "Keep the second",
        last_change: change("rec-answer", "answered", "Answered by the owner from a terminal."),
      },
    ]),
    expected: ["rec-answer"],
  },
];

/** An open notice of the news block, raised with its change text. */
const notice = (over: Partial<PulseWebItem> = {}): PulseWebItem =>
  webItem({
    id: "n7",
    token: "o2b7",
    kind: "notice",
    section: "news",
    waiting: null,
    needs_owner: false,
    summary: "Merged: the import fix",
    last_change: change("rec-notice-raise", "raised", "The import fix is merged"),
    ...over,
  });

/** That notice ended: by the owner's mark, or withdrawn. */
const endedNotice = (id: string, text: string): PulseWebItem =>
  notice({
    section: "closed",
    state: "done",
    closed_at: "2026-11-30T11:00:00.000Z",
    last_change: change(id, "closed", text),
  });

/** The notice {@link notice} as a predecessor replaced by `successor` (change pulse-notices, design D9.2). */
const replacedBy = (successor: string): PulseWebItem =>
  notice({
    section: "closed",
    state: "withdrawn",
    withdrawn: true,
    closed_at: "2026-11-30T11:00:00.000Z",
    replaced_by: successor,
    last_change: change("rec-replaced", "withdrawn", "The fix grew its tests."),
  });

/** A successor of the notice {@link notice}: a notice or an ask, raised with `replaces`. */
const successorOf = (over: Partial<PulseWebItem>): PulseWebItem =>
  webItem({
    id: "n9",
    token: "o2b9",
    replaces: [
      {
        token: "o2b7",
        summary: "Merged: the import fix",
        details: null,
        replaced_at: "2026-11-30T11:00:00.000Z",
      },
    ],
    ...over,
  });

/**
 * The pairs of a notice (design D6 of change pulse-notices): a notice
 * that becomes news is titled "news" and never "needs you"; every other
 * change of one is titled by its op; its end raises nothing.
 */
export const NEWS_NOTIFY_CASES: ReadonlyArray<NotifyCase> = [
  {
    name: "first load with news",
    previous: null,
    next: oneProject([first, notice()]),
    expected: [],
    titles: [],
  },
  {
    name: "a raised notice",
    previous: oneProject([first]),
    next: oneProject([first, notice()]),
    expected: ["rec-notice-raise"],
    titles: ["Pulse: open-second-brain: news"],
  },
  {
    name: "the same board with news",
    previous: oneProject([first, notice()]),
    next: oneProject([first, notice()]),
    expected: [],
    titles: [],
  },
  {
    name: "an edit of an open notice",
    previous: oneProject([notice()]),
    next: oneProject([
      notice({
        summary: "False alarm: the nightly import passed",
        last_change: change("rec-notice-edit", "edited", "The failure was a false alarm"),
      }),
    ]),
    expected: ["rec-notice-edit"],
    titles: ["Pulse: open-second-brain: edited"],
  },
  {
    name: "an answer on an open notice",
    previous: oneProject([notice()]),
    next: oneProject([
      notice({
        section: "answered",
        state: "answered",
        answer: "revert it",
        last_change: change("rec-notice-answer", "answered", "The owner asked to revert it"),
      }),
    ]),
    expected: ["rec-notice-answer"],
    titles: ["Pulse: open-second-brain: answered"],
  },
  {
    name: "a rename of the letters of a project with news",
    previous: oneProject([notice()]),
    next: oneProject([
      notice({
        token: "ob7",
        last_change: change("rec-rename", "renamed", "Given new letters for its project."),
      }),
    ]),
    expected: ["rec-rename"],
    titles: ["Pulse: open-second-brain: renamed"],
  },
  {
    name: "a notice marked seen",
    previous: oneProject([notice()]),
    next: oneProject([endedNotice("rec-seen", "Marked as seen by the owner on the page.")]),
    expected: [],
    titles: [],
  },
  {
    name: "a notice marked seen in another tab and gone from the document",
    previous: oneProject([first, notice()]),
    next: oneProject([first]),
    expected: [],
    titles: [],
  },
  {
    name: "an ask turned into a notice",
    previous: oneProject([first]),
    next: oneProject([
      {
        ...first,
        kind: "notice",
        section: "news",
        waiting: null,
        needs_owner: false,
        last_change: change("rec-to-notice", "edited", "The question became a fact"),
      },
    ]),
    expected: ["rec-to-notice"],
    titles: ["Pulse: open-second-brain: news"],
  },
  {
    name: "a notice reopened",
    previous: oneProject([endedNotice("rec-seen", "Marked as seen by the owner on the page.")]),
    next: oneProject([
      notice({ last_change: change("rec-notice-reopen", "reopened", "The merge was reverted") }),
    ]),
    expected: ["rec-notice-reopen"],
    titles: ["Pulse: open-second-brain: news"],
  },
  {
    name: "a notice and an ask raised in one revision",
    previous: oneProject([first]),
    next: oneProject([
      first,
      webItem({
        id: "i8",
        token: "o2b8",
        last_change: change("rec-raise-8", "raised", "Need your choice of the host"),
      }),
      notice(),
    ]),
    expected: ["rec-notice-raise", "rec-raise-8"],
    titles: ["Pulse: open-second-brain: news", "Pulse: open-second-brain needs you"],
  },
  {
    name: "a notice with no change entry",
    previous: oneProject([first]),
    next: oneProject([first, notice({ last_change: null })]),
    expected: [],
    titles: [],
  },
  {
    name: "a notice of a named project",
    previous: webBoard([
      webGroup({ id: "p-my-app", name: "My-App", display_name: "My App", items: [first] }),
    ]),
    next: webBoard([
      webGroup({
        id: "p-my-app",
        name: "My-App",
        display_name: "My App",
        items: [first, notice()],
      }),
    ]),
    expected: ["rec-notice-raise"],
    titles: ["Pulse: My App: news"],
  },
  {
    name: "a notice outside projects",
    previous: outside([]),
    next: outside([notice({ token: "q2" })]),
    expected: ["rec-notice-raise"],
    titles: ["Pulse: Outside projects: news"],
  },
  {
    name: "a notice replaced by a new notice",
    previous: oneProject([notice()]),
    next: oneProject([
      successorOf({
        kind: "notice",
        section: "news",
        waiting: null,
        needs_owner: false,
        summary: "Merged: the import fix and its tests",
        last_change: change("rec-successor", "raised", "The fix grew its tests"),
      }),
      replacedBy("o2b9"),
    ]),
    expected: ["rec-successor"],
    titles: ["Pulse: open-second-brain: news"],
  },
  {
    name: "a notice replaced by an ask",
    previous: oneProject([notice()]),
    next: oneProject([
      successorOf({
        kind: "approval",
        last_change: change("rec-successor-ask", "raised", "The import fix needs your approval"),
      }),
      replacedBy("o2b9"),
    ]),
    expected: ["rec-successor-ask"],
    titles: ["Pulse: open-second-brain needs you"],
  },
  {
    name: "an open notice edited into the successor of another",
    previous: oneProject([notice(), notice({ id: "n9", token: "o2b9" })]),
    next: oneProject([
      notice({
        id: "n9",
        token: "o2b9",
        replaces: [
          {
            token: "o2b7",
            summary: "Merged: the import fix",
            details: null,
            replaced_at: "2026-11-30T11:00:00.000Z",
          },
        ],
        last_change: change("rec-successor-edit", "edited", "The import fix is folded in"),
      }),
      replacedBy("o2b9"),
    ]),
    expected: ["rec-successor-edit"],
    titles: ["Pulse: open-second-brain: edited"],
  },
];

const targetGroup = (items: ReadonlyArray<PulseWebItem>, displayName: string | null = null) =>
  webGroup({
    id: "p-fx",
    name: "fx-app",
    display_name: displayName,
    letters: "fx",
    items,
  });

/**
 * The pairs of a moved item (change pulse-notices, design D10.1 point 8):
 * kept in a table of its own beside `NEWS_NOTIFY_CASES` until the page's
 * script mirrors the `moved` body rule.
 */
export const MOVED_NOTIFY_CASES: ReadonlyArray<NotifyCase> = [
  ...LONG_SUMMARIES.map(([name, summary, body]): NotifyCase => ({
    name: `a moved item with a summary longer than a new write may hold: ${name}`,
    previous: webBoard([
      webGroup({ id: "p-o2b", name: "open-second-brain", items: [{ ...first, summary }] }),
      targetGroup([]),
    ]),
    next: webBoard([
      webGroup({ id: "p-o2b", name: "open-second-brain", items: [] }),
      targetGroup([
        {
          ...first,
          summary,
          token: "fx45",
          last_change: change("rec-move-0", "moved", "Moved to another project by the owner."),
        },
      ]),
    ]),
    expected: ["rec-move-0"],
    titles: ["Pulse: fx-app: moved"],
    bodies: [body],
  })),
  {
    name: "an open ask moved to another project",
    previous: webBoard([
      webGroup({ id: "p-o2b", name: "open-second-brain", items: [first] }),
      targetGroup([]),
    ]),
    next: webBoard([
      webGroup({ id: "p-o2b", name: "open-second-brain", items: [] }),
      targetGroup([
        {
          ...first,
          token: "fx46",
          last_change: change("rec-move-1", "moved", "Moved to another project by the owner."),
        },
      ]),
    ]),
    expected: ["rec-move-1"],
    titles: ["Pulse: fx-app: moved"],
    bodies: [first.summary],
  },
  {
    name: "an open notice moved to a named project",
    previous: webBoard([
      webGroup({ id: "p-o2b", name: "open-second-brain", items: [notice()] }),
      targetGroup([], "FX Service"),
    ]),
    next: webBoard([
      webGroup({ id: "p-o2b", name: "open-second-brain", items: [] }),
      targetGroup(
        [
          notice({
            token: "fx47",
            last_change: change("rec-move-2", "moved", "Moved to another project by the owner."),
          }),
        ],
        "FX Service",
      ),
    ]),
    expected: ["rec-move-2"],
    titles: ["Pulse: FX Service: moved"],
    bodies: ["Merged: the import fix"],
  },
  {
    name: "an ask and a notice raised and moved since the page last looked",
    previous: webBoard([targetGroup([])]),
    next: webBoard([
      targetGroup([
        {
          ...first,
          token: "fx48",
          last_change: change("rec-move-4", "moved", "Moved to another project by the owner."),
        },
        notice({
          token: "fx49",
          last_change: change("rec-move-5", "moved", "Moved to another project by the owner."),
        }),
      ]),
    ]),
    expected: ["rec-move-4", "rec-move-5"],
    titles: ["Pulse: fx-app: moved", "Pulse: fx-app: moved"],
    bodies: [first.summary, "Merged: the import fix"],
  },
  {
    name: "an item moved into Outside projects",
    previous: webBoard([
      webGroup({ id: "p-o2b", name: "open-second-brain", items: [first] }),
      webGroup({
        id: "outside",
        name: "Outside projects",
        kind: "outside",
        letters: "q",
        items: [],
      }),
    ]),
    next: webBoard([
      webGroup({ id: "p-o2b", name: "open-second-brain", items: [] }),
      webGroup({
        id: "outside",
        name: "Outside projects",
        kind: "outside",
        letters: "q",
        items: [
          {
            ...first,
            token: "q1",
            last_change: change("rec-move-3", "moved", "Moved to another project by the owner."),
          },
        ],
      }),
    ]),
    expected: ["rec-move-3"],
    titles: ["Pulse: Outside projects: moved"],
    bodies: [first.summary],
  },
  {
    name: "same board after a move raises nothing",
    previous: webBoard([
      targetGroup([
        {
          ...first,
          token: "fx46",
          last_change: change("rec-move-1", "moved", "Moved to another project by the owner."),
        },
      ]),
    ]),
    next: webBoard([
      targetGroup([
        {
          ...first,
          token: "fx46",
          last_change: change("rec-move-1", "moved", "Moved to another project by the owner."),
        },
      ]),
    ]),
    expected: [],
    titles: [],
    bodies: [],
  },
];
