/**
 * The browser notification rule of the pulse page (design D14) as a pure
 * comparison of two board documents. `web-shell.test.ts` proves that the
 * page's own script raises exactly the same notifications for the same
 * table of cases.
 */
import { describe, expect, test } from "bun:test";

import { pulseNotifications } from "../../../src/core/pulse/web-notify.ts";
import { NOTIFY_CASES, type NotifyCase } from "./fixtures/web-notify-cases.ts";

const byName = (name: string): NotifyCase => {
  const found = NOTIFY_CASES.find((c) => c.name === name);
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
        token: "osb2",
        title: "Open Second Brain: open-second-brain needs you",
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
          token: "osb1",
          title: "Open Second Brain: open-second-brain: edited",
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
        token: "osb1",
        title: "Open Second Brain: open-second-brain needs you",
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
    expect(raised[0]?.title).toBe("Open Second Brain: open-second-brain needs you");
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
    expect(raised.map((n) => n.token)).toEqual(["ab3", "osb2", "osb9", "osb10"]);
    expect(new Set(raised.map((n) => n.change)).size).toBe(raised.length);
  });

  test("the project of Outside projects is named in English whatever the stored name", () => {
    const c = byName("outside projects");
    const raised = pulseNotifications(c.previous, c.next);
    expect(raised.map((n) => n.title)).toEqual(["Open Second Brain: Outside projects needs you"]);
  });

  test("a named project is titled by its display name (change pulse-project-names, D6)", () => {
    const c = byName("a named project");
    expect(pulseNotifications(c.previous, c.next).map((n) => n.title)).toEqual([
      "Open Second Brain: My App needs you",
    ]);
  });

  test("an answer by the owner is a change like any other", () => {
    const c = byName("an answer");
    expect(pulseNotifications(c.previous, c.next).map((n) => n.title)).toEqual([
      "Open Second Brain: open-second-brain: answered",
    ]);
  });

  test("every case of the shared table has the expected notification ids", () => {
    for (const c of NOTIFY_CASES) {
      expect({
        name: c.name,
        ids: pulseNotifications(c.previous, c.next).map((n) => n.change),
      }).toEqual({ name: c.name, ids: [...c.expected] });
    }
  });
});
