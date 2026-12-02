/**
 * The table of board pairs of the notification rule (design D14), shared
 * by the test of the pure function and the test that the page's script
 * raises the same notifications.
 */
import type { PulseWebBoard, PulseWebItem } from "../../../../src/core/pulse/web-page.ts";
import { change, oneProject, webBoard, webGroup, webItem } from "./web-boards.ts";

export interface NotifyCase {
  readonly name: string;
  readonly previous: PulseWebBoard | null;
  readonly next: PulseWebBoard;
  /** The change ids raised, in order. */
  readonly expected: ReadonlyArray<string>;
}

const first = webItem({
  id: "i1",
  token: "osb1",
  last_change: change("rec-raise-1", "raised", "Which schema do we keep"),
});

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
      id: "p-osb",
      name: "open-second-brain",
      items: [
        webItem({
          id: "o10",
          token: "osb10",
          last_change: change(withNew ? "c10b" : "c10", "edited", "ten"),
        }),
        webItem({
          id: "o2",
          token: "osb2",
          last_change: change(withNew ? "c2b" : "c2", "edited", "two"),
        }),
        webItem({
          id: "o9",
          token: "osb9",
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
    webGroup({ id: "outside", name: "Вне проектов", kind: "outside", letters: "q", items }),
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
        token: "osb2",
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
      webItem({ id: "n1", token: "osb5", needs_owner: false, state: "answered" }),
    ]),
    next: oneProject([webItem({ id: "n1", token: "osb5" }), webItem({ id: "n2", token: "osb6" })]),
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
