/**
 * The deadlines of the page's requests (the acceptance pass of change
 * pulse-project-order in a real browser, defect 3; spec `pulse-web` "A
 * request that waits too long says so"). A browser keeps at most six
 * connections to one host over HTTP/1.1, and every open tab of the page
 * holds one for its stream: with six tabs a save or a fetch of the board
 * waits without end. The save, the fetch and the opening of the stream
 * each get ten seconds, on the clock of the fakes, which runs only when
 * the test runs it.
 */
import { describe, expect, test } from "bun:test";

import { START, byId, chipNames, html, nudgeLeft, open } from "./fixtures/web-chips.ts";
import { runShell } from "./fixtures/web-dom.ts";

const status = (b: Awaited<ReturnType<typeof open>>) => ({
  state: byId(b, "stream").fakeAttributes.get("data-state"),
  word: byId(b, "stream-word").textContent,
  line: byId(b, "connection").hidden ? null : byId(b, "connection").textContent,
});

const STUCK = {
  state: "down",
  word: "not connected",
  line: "The page could not connect to the service. Several open tabs of this page in one browser can cause it: close the ones you do not need.",
};

describe("deadlines (acceptance pass, defect 3)", () => {
  test("a save not answered within ten seconds puts the order back and says it was not saved", async () => {
    const b = await open();
    b.holdPosts = true;
    nudgeLeft(b, "beta");
    await b.flush();
    expect(chipNames(b)[0]).toBe("beta");
    expect(b.timers()).toContain(10_000);
    b.runTimers();
    await b.flush();
    expect(chipNames(b)).toEqual(START);
    const note = byId(b, "order-note");
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe(
      "The order could not be saved: the service did not answer within 10 seconds.",
    );
  });

  test("a fetch of the board that does not come within ten seconds says the page could not connect and why", async () => {
    const b = await open();
    b.holdBoards = true;
    b.board = { ...(b.board as object), revision: 2 };
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(status(b)).toEqual({ state: "wait", word: "updating", line: null });
    b.runTimers();
    await b.flush();
    expect(status(b)).toEqual(STUCK);
    // A connection frees up: the next try brings the board, and the page is live again.
    b.holdBoards = false;
    b.runTimers();
    await b.flush();
    expect(status(b)).toEqual({ state: "live", word: "live", line: null });
  });

  test("a stream that does not open within ten seconds says the same, until it opens", async () => {
    const b = runShell(html(), { board: { schema: 1, groups: [] } });
    await b.flush();
    expect(status(b)).toEqual({ state: "wait", word: "connecting", line: null });
    b.runTimers();
    await b.flush();
    expect(status(b)).toEqual(STUCK);
    b.sources.at(-1)?.fakeOpen();
    expect(status(b)).toEqual({ state: "live", word: "live", line: null });
  });

  test("answered requests leave no deadline behind", async () => {
    const b = await open();
    nudgeLeft(b, "notes");
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(b.timers()).toEqual([]);
  });
});
