/**
 * The browser notification rule of the pulse page (design D14) as a pure
 * comparison of two board documents. `web-shell.test.ts` proves that the
 * page's own script raises exactly the same notifications for the same
 * table of cases.
 */
import { describe, expect, test } from "bun:test";

import {
  notifiedSummary,
  PULSE_NOTIFY_HEAD,
  pulseNotifications,
} from "../../../src/core/pages/pulse/web-notify.ts";
import {
  MOVED_NOTIFY_CASES,
  NEWS_NOTIFY_CASES,
  NOTIFY_CASES,
  type NotifyCase,
} from "./fixtures/web-notify-cases.ts";

const ALL_CASES = [...NOTIFY_CASES, ...NEWS_NOTIFY_CASES, ...MOVED_NOTIFY_CASES];

const byName = (name: string): NotifyCase => {
  const found = ALL_CASES.find((c) => c.name === name);
  if (found === undefined) throw new Error(`no case ${name}`);
  return found;
};

describe("pulseNotifications", () => {
  test("the first load raises nothing", () => {
    const c = byName("first load");
    expect(pulseNotifications(c.previous, c.next)).toEqual([]);
  });

  test("a reconnect with nothing new raises nothing", () => {
    for (const name of ["same board", "work lines only", "reconnect with a new revision"]) {
      const c = byName(name);
      expect(pulseNotifications(c.previous, c.next)).toEqual([]);
    }
  });

  test("a new item for the owner raises one, titled with the project and its change text as body", () => {
    const c = byName("new item for the owner");
    expect(pulseNotifications(c.previous, c.next)).toEqual([
      {
        change: "rec-raise-2",
        item: "i2",
        token: "o2b2",
        title: "Pulse: open-second-brain needs you",
        body: "Need your choice between the two schemas",
        tag: "rec-raise-2",
      },
    ]);
  });

  test("an edit raises one titled with the op, and two edits raise one for the newest", () => {
    for (const name of ["an edit", "two edits between two fetches"]) {
      const c = byName(name);
      expect(pulseNotifications(c.previous, c.next)).toEqual([
        {
          change: "rec-edit-2",
          item: "i1",
          token: "o2b1",
          title: "Pulse: open-second-brain: edited",
          body: "Deadline moved to Friday so the review fits",
          tag: "rec-edit-2",
        },
      ]);
    }
  });

  test("an item that starts blocking raises one for its edit alone, titled needs you", () => {
    const c = byName("starts blocking");
    expect(pulseNotifications(c.previous, c.next)).toEqual([
      {
        change: "rec-block",
        item: "i1",
        token: "o2b1",
        title: "Pulse: open-second-brain needs you",
        body: "Stopped until the schema is chosen",
        tag: "rec-block",
      },
    ]);
  });

  test("an item that comes to need the owner and changes in one revision raises one", () => {
    const c = byName("reopened for the owner");
    const raised = pulseNotifications(c.previous, c.next);
    expect(raised).toHaveLength(1);
    expect(raised[0]?.change).toBe("rec-reopen");
    expect(raised[0]?.title).toBe("Pulse: open-second-brain needs you");
  });

  test("a close, a withdrawal and an archive raise nothing", () => {
    for (const name of ["a close", "a withdrawal", "an archive"]) {
      const c = byName(name);
      expect(pulseNotifications(c.previous, c.next)).toEqual([]);
    }
  });

  test("an item with no change entry in either board raises nothing", () => {
    const c = byName("no change entry");
    expect(pulseNotifications(c.previous, c.next)).toEqual([]);
  });

  test("several changes in one revision come in token order, one per change id", () => {
    const c = byName("several changes");
    const raised = pulseNotifications(c.previous, c.next);
    expect(raised.map((n) => n.token)).toEqual(["ab3", "o2b2", "o2b9", "o2b10"]);
    expect(new Set(raised.map((n) => n.change)).size).toBe(raised.length);
  });

  test("the project of Outside projects is named in English whatever the stored name", () => {
    const c = byName("outside projects");
    const raised = pulseNotifications(c.previous, c.next);
    expect(raised.map((n) => n.title)).toEqual(["Pulse: Outside projects needs you"]);
  });

  test("a named project is titled by its display name (change pulse-project-names, D6)", () => {
    const c = byName("a named project");
    expect(pulseNotifications(c.previous, c.next).map((n) => n.title)).toEqual([
      "Pulse: My App needs you",
    ]);
  });

  test("an answer by the owner is a change like any other", () => {
    const c = byName("an answer");
    expect(pulseNotifications(c.previous, c.next).map((n) => n.title)).toEqual([
      "Pulse: open-second-brain: answered",
    ]);
  });

  test("every case of the tables has the expected notification ids", () => {
    for (const c of ALL_CASES) {
      expect({
        name: c.name,
        ids: pulseNotifications(c.previous, c.next).map((n) => n.change),
      }).toEqual({ name: c.name, ids: [...c.expected] });
    }
  });
});

describe("the title's head (the owner's decision, change pulse-notices)", () => {
  test("every title starts with the word Pulse once, and none names the product", () => {
    expect(PULSE_NOTIFY_HEAD).toBe("Pulse");
    const titles = ALL_CASES.flatMap((c) =>
      pulseNotifications(c.previous, c.next).map((n) => n.title),
    );
    expect(titles.length).toBeGreaterThan(20);
    for (const title of titles) {
      expect(title.startsWith("Pulse: ")).toBe(true);
      expect(title.match(/Pulse/g)).toHaveLength(1);
      expect(title).not.toContain("Open Second Brain");
    }
  });

  test("the head is the same word whatever the board language", () => {
    const c = byName("a raised notice");
    const inAnother = { ...c.next, language: "fr" };
    expect(pulseNotifications({ ...c.previous!, language: "fr" }, inAnother)[0]?.title).toBe(
      "Pulse: open-second-brain: news",
    );
  });
});

describe("a notice in the rule (change pulse-notices, design D6)", () => {
  test("a raised notice is titled with the project and news, never needs you, its change text as body", () => {
    const c = byName("a raised notice");
    expect(pulseNotifications(c.previous, c.next)).toEqual([
      {
        change: "rec-notice-raise",
        item: "n7",
        token: "o2b7",
        title: "Pulse: open-second-brain: news",
        body: "The import fix is merged",
        tag: "rec-notice-raise",
      },
    ]);
  });

  test("no notification of a notice is ever titled needs you", () => {
    const ofNotices = NEWS_NOTIFY_CASES.flatMap((c) => {
      const notices = new Set(
        c.next.groups.flatMap((g) => g.items.filter((i) => i.kind === "notice").map((i) => i.id)),
      );
      return pulseNotifications(c.previous, c.next)
        .filter((n) => notices.has(n.item))
        .map((n) => n.title);
    });
    expect(ofNotices.length).toBeGreaterThan(5);
    expect(ofNotices.filter((title) => title.includes("needs you"))).toEqual([]);
  });

  test("an edit of an open notice is edited, an answer on one is answered, a rename is renamed and never news", () => {
    const names = [
      "an edit of an open notice",
      "an answer on an open notice",
      "a rename of the letters of a project with news",
    ];
    expect(
      names.map((name) => {
        const c = byName(name);
        return pulseNotifications(c.previous, c.next).map((n) => n.title);
      }),
    ).toEqual([
      ["Pulse: open-second-brain: edited"],
      ["Pulse: open-second-brain: answered"],
      ["Pulse: open-second-brain: renamed"],
    ]);
  });

  test("a notice marked seen raises none, in this tab or in another", () => {
    for (const name of [
      "a notice marked seen",
      "a notice marked seen in another tab and gone from the document",
    ]) {
      const c = byName(name);
      expect(pulseNotifications(c.previous, c.next)).toEqual([]);
    }
  });

  test("an ask turned into a notice and a notice reopened are news", () => {
    for (const name of ["an ask turned into a notice", "a notice reopened"]) {
      const c = byName(name);
      expect(pulseNotifications(c.previous, c.next).map((n) => n.title)).toEqual([
        "Pulse: open-second-brain: news",
      ]);
    }
  });

  test("one notification per change id, the ask titled needs you beside the notice titled news", () => {
    const c = byName("a notice and an ask raised in one revision");
    const raised = pulseNotifications(c.previous, c.next);
    expect(raised.map((n) => [n.token, n.title])).toEqual([
      ["o2b7", "Pulse: open-second-brain: news"],
      ["o2b8", "Pulse: open-second-brain needs you"],
    ]);
    expect(new Set(raised.map((n) => n.change)).size).toBe(raised.length);
  });

  test("every case of the table of notices has the titles it names", () => {
    for (const c of NEWS_NOTIFY_CASES) {
      expect({
        name: c.name,
        titles: pulseNotifications(c.previous, c.next).map((n) => n.title),
      }).toEqual({ name: c.name, titles: [...(c.titles ?? [])] });
    }
  });
});

describe("a notice that replaces notices (change pulse-notices, design D9.2 point 5)", () => {
  test("the successor notifies as its kind does, and the replaced notice raises none", () => {
    const titles = (name: string) => {
      const c = byName(name);
      return pulseNotifications(c.previous, c.next).map((n) => [n.token, n.title]);
    };
    expect(titles("a notice replaced by a new notice")).toEqual([
      ["o2b9", "Pulse: open-second-brain: news"],
    ]);
    expect(titles("a notice replaced by an ask")).toEqual([
      ["o2b9", "Pulse: open-second-brain needs you"],
    ]);
  });

  test("an edit of an open notice that replaces is titled edited, with no cooldown rule", () => {
    const c = byName("an open notice edited into the successor of another");
    expect(pulseNotifications(c.previous, c.next).map((n) => [n.token, n.title])).toEqual([
      ["o2b9", "Pulse: open-second-brain: edited"],
    ]);
  });
});

describe("a moved item in the notification rule (change pulse-notices, design D10.1 point 8)", () => {
  test("titles the notification under the target project with moved and uses the item's summary as its body", () => {
    for (const c of MOVED_NOTIFY_CASES) {
      const raised = pulseNotifications(c.previous, c.next);
      expect({
        name: c.name,
        ids: raised.map((n) => n.change),
        titles: raised.map((n) => n.title),
        bodies: raised.map((n) => n.body),
      }).toEqual({
        name: c.name,
        ids: [...c.expected],
        titles: [...(c.titles ?? [])],
        bodies: [...(c.bodies ?? [])],
      });
    }
  });
});

describe("the summary in a notification (change pulse-short-titles, D2)", () => {
  test("one within the limit of a new write is whole, a longer one is cut at a word", () => {
    const whole = "\u00e9".repeat(120);
    expect(notifiedSummary(whole)).toBe(whole);
    // Five phrases of 24 characters, the space behind the last one given to the ellipsis.
    const phrase = "Une phrase qui continue ";
    expect(notifiedSummary(phrase.repeat(20).trim())).toBe(`${phrase.repeat(5).trim()}…`);
    expect(notifiedSummary("\u00e9".repeat(400))).toBe(`${"\u00e9".repeat(119)}…`);
  });
});
