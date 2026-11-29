/**
 * A launch that failed does not count as an opening (review of WP18,
 * finding 5; lead ruling 5): after the opener failed, the next request
 * inside the reuse window starts the opener again. A fake opener only.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { card, writeSource } from "./fixtures/projection.ts";
import {
  fakeOpener,
  open,
  restoreShowEnv,
  said,
  showMachine,
  type ShowMachine,
} from "./fixtures/show.ts";

let machine: ShowMachine | undefined;
afterEach(() => {
  restoreShowEnv();
  machine?.e.cleanup();
  machine = undefined;
});

describe("a failed launch and the reuse window", () => {
  test.skipIf(process.platform === "win32")(
    "the opener fails, is repaired, and a second request inside the window starts it",
    () => {
      const m = (machine = showMachine("o2b-open-failed-", { fail: true }));
      writeSource(m.e.vault);
      card(m.e.vault, "Pay the bill");
      expect(said(open(m, { board: "common", surface: "html" }))).toMatchObject({
        actionTaken: "opener-failed",
      });
      const repaired = fakeOpener(join(m.e.parent, "fixed-bin"), "fixed-open");
      process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = JSON.stringify([
        repaired.path,
        "{target}",
      ]);
      expect(said(open(m, { board: "common", surface: "html" }))).toMatchObject({
        actionTaken: "opened-html",
      });
      expect(repaired.runs().length).toBe(1);
      // Opened once: the next request inside the window refreshes.
      expect(said(open(m, { board: "common", surface: "html" }))).toMatchObject({
        actionTaken: "refreshed-html",
      });
      expect(repaired.runs().length).toBe(1);
    },
  );
});
