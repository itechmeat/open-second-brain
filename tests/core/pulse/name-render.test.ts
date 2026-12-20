/**
 * Every human reader renders a stored display name defensively (change
 * pulse-project-names, design D6 "Defensive rendering"; spec
 * `pulse-board` "Every reader renders a stored name defensively"). The
 * fold refuses such names, so the snapshot on disk is given them directly,
 * as a build that skipped the rule would have written it: the Markdown
 * page holds it on one line with no link and no tag in a CommonMark
 * render, the web page shows it in a text node, and the listing, the
 * session block and the prompt hook's line print it on one line without
 * U+202E; a name with nothing visible left prints today's label.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_LINE_BREAK_RE } from "../../../src/core/pulse/constants.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import { renderReplyLines } from "../../../src/core/pulse/reply.ts";
import {
  pulseSnapshotPath,
  readPulseIndex,
  readPulseSnapshot,
} from "../../../src/core/pulse/snapshot.ts";
import type { PulseSnapshot } from "../../../src/core/pulse/types.ts";
import { boardForBrowser } from "../../../src/core/pages/pulse/web-board.ts";
import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pages/pulse/web-page.ts";
import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { commonMarkHtml } from "../../fixtures/pulse-render-cases.ts";
import { boardStore, BOARD_DEVICE, type BoardStore } from "./fixtures/board-store.ts";
import { namedBoardRecords } from "./fixtures/named-board.ts";
import { elementsOf, runShell } from "./fixtures/web-dom.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

/** Every character of the board's one rule of a line break, found by the rule itself. */
const LINE_BREAKS = Array.from({ length: 0x2030 }, (_, cp) => String.fromCodePoint(cp)).filter(
  (c) => PULSE_LINE_BREAK_RE.test(c),
);

let board: BoardStore;
beforeEach(() => {
  board = boardStore("o2b-pulse-name-render-");
  board.put(namedBoardRecords());
  // Refreshed now, so the listing's own refresh finds nothing due and keeps the file.
  board.refresh(Date.now());
});
afterEach(() => board.cleanup());

/** The snapshot on disk with `name` as the display name of `my-app`, its stamps untouched. */
function withStoredName(name: string): PulseSnapshot {
  const path = pulseSnapshotPath(board.handle);
  const snapshot = JSON.parse(readFileSync(path, "utf8")) as PulseSnapshot;
  const groups = snapshot.groups.map((g) =>
    g.project === "my-app" ? { ...g, display_name: name } : g,
  );
  writeFileSync(path, `${JSON.stringify({ ...snapshot, groups }, null, 2)}\n`);
  const read = readPulseSnapshot(board.handle);
  if (read === null) throw new Error("the snapshot on disk no longer reads");
  return read;
}

/** The fenced session block of a session in the repository `my-app`, its fence taken off. */
function sessionBlock(): string {
  const workspaceDir = join(dirname(board.root), "my-app");
  mkdirSync(join(workspaceDir, ".git"), { recursive: true });
  const fenced = withDeviceId(BOARD_DEVICE, () =>
    pulseSessionBlock({
      view: PULSE_VIEW_OPERATIONS,
      webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
      vault: null,
      workspaceDir,
    }),
  );
  return fenced.split("\n").slice(1, -1).join("\n");
}

/** The prompt hook's line for `=ma1` in a session of `site`. */
const hookLine = (snapshot: PulseSnapshot): string =>
  renderReplyLines(snapshot, readPulseIndex(board.handle), "site", [
    { spelling: "ma1", form: "reply" },
  ])[0]!;

/** The listing `o2b brain pulse` prints, in a process of this machine. */
async function listing(): Promise<string> {
  const result = await runCli(["brain", "pulse"], {
    env: { OPEN_SECOND_BRAIN_STORE_ROOT: board.root, O2B_DEVICE_ID: BOARD_DEVICE },
  });
  expect(result.returncode).toBe(0);
  return result.stdout;
}

/** The text of the chip and the card title of the web page for `snapshot`. */
async function webTexts(snapshot: PulseSnapshot): Promise<{ chip: string; tags: string[] }> {
  const body = boardForBrowser(snapshot, { markdownPage: null });
  const browser = runShell(readFileSync(PULSE_WEB_SHELL_PATH, "utf8"), {
    board: { ...body, revision: 1 },
  });
  await browser.flush();
  const nav = browser.document.fakeById.get("jump")!;
  const chip = elementsOf(nav).find((e) => e.tagName === "a")!.textContent;
  return { chip, tags: elementsOf(browser.document.body).map((e) => e.tagName) };
}

const HOSTILE = (brk: string) => `[x](http://e) <b>bold</b>${brk}next ‮evil`;

describe("a hostile stored display name", () => {
  for (const brk of LINE_BREAKS) {
    const label = `U+${brk.codePointAt(0)!.toString(16).padStart(4, "0")}`;
    test(`with a link, a tag, ${label} and U+202E stays one line of text on every reader`, async () => {
      const snapshot = withStoredName(HOSTILE(brk));
      const page = renderPulsePage(snapshot);
      const heading = page.split("\n").find((l) => l.startsWith("## ") && l.includes("bold"));
      expect(heading).toBeDefined();
      expect(heading).not.toContain("‮");
      expect(page).toContain(`${heading}\n\n`);
      const html = commonMarkHtml(page);
      expect(html).not.toContain("<a ");
      expect(html).not.toContain("<b>");

      const shown = boardForBrowser(snapshot, { markdownPage: null }).groups[0]!.display_name!;
      expect(PULSE_LINE_BREAK_RE.test(shown) || shown.includes("‮")).toBe(false);
      const web = await webTexts(snapshot);
      expect(web.chip).toContain("<b>bold</b>");
      expect(web.tags).not.toContain("b");

      const listed = (await listing()).split("\n");
      const groupLine = listed.find((l) => l.includes("bold"));
      expect(groupLine).toBe("[x](http://e) <b>bold</b> next evil");

      // The block's fence escapes tag-like text, as for every agent-written text.
      const header = sessionBlock().split("\n")[0]!;
      expect(header).toContain("project [x](http://e) &lt;b>bold&lt;/b> next evil:");
      expect(header).not.toContain("\u202E");

      const line = hookLine(snapshot);
      expect(line).toContain("belongs to project [x](http://e) <b>bold</b> next evil.");
      expect(line).not.toContain("‮");
    });
  }

  test("a name of two U+200E prints today's label on every reader", async () => {
    const snapshot = withStoredName("‎‎");
    expect(renderPulsePage(snapshot)).toContain("\n## my-app\n");
    expect(boardForBrowser(snapshot, { markdownPage: null }).groups[0]!.display_name).toBeNull();
    expect((await webTexts(snapshot)).chip.startsWith("My-App")).toBe(true);
    expect((await listing()).split("\n")).toContain("my-app");
    expect(sessionBlock().split("\n")[0]).toContain("project my-app:");
    expect(hookLine(snapshot)).toContain("belongs to project my-app.");
  });
});
