/**
 * The agent's launch limit at its edges (closure review of WP18, findings
 * 1, 2 and 5; lead rulings of 2026-11-28):
 *
 *  - a launch attempt of a caller that is not a person at the command line
 *    counts whether or not the opener succeeded, its launch time is not
 *    taken back, and its answer never tells it to use `--new` (a person at
 *    the command line keeps "a failed launch is not an opening");
 *  - with `board_html_reuse_minutes: 0` the agent's window is the default
 *    (a person keeps "0 opens on every request");
 *  - the stamp is never written where the publisher refuses the page, and
 *    an agent's vault request then starts nothing.
 *
 * A fake opener only; nothing real is started.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { BOARD_TOOLS } from "../../src/mcp/brain/board-tools.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { card, writeSource } from "../core/board/fixtures/projection.ts";
import {
  fakeOpener,
  obsidianHere,
  open,
  restoreShowEnv,
  said,
  showMachine,
  vaultBoard,
  writeVaultPage,
  type ShowMachine,
} from "../core/board/fixtures/show.ts";

let machine: ShowMachine | undefined;
afterEach(() => {
  restoreShowEnv();
  machine?.e.cleanup();
  machine = undefined;
});

const handler = BOARD_TOOLS[0]!.handler;

type Answer = { answer: Record<string, unknown> | null; refusal: unknown; text: string };

const call = (m: ShowMachine, args: Record<string, unknown>): Promise<Answer> =>
  handler(
    {
      vault: m.e.vault,
      configPath: m.e.configPath,
      repoRoot: null,
      reach: TRANSPORT_REACH.local,
      agentName: "agent-a",
    } as ServerContext,
    args,
  ) as unknown as Promise<Answer>;

const windows = process.platform === "win32";

/** The stamp's launch times as written, or `{}` without a stamp. */
function launches(m: ShowMachine): Record<string, unknown> {
  try {
    const stamp = JSON.parse(readFileSync(m.paths.stamp, "utf8")) as Record<string, unknown>;
    return { html: stamp["html_launched_at"], vault: stamp["vault_launched_at"] };
  } catch {
    return {};
  }
}

/** Every file under `dir`, relative to it, sorted. */
function filesUnder(dir: string): string[] {
  return (readdirSync(dir, { recursive: true, withFileTypes: true }) as import("node:fs").Dirent[])
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .toSorted();
}

function repair(m: ShowMachine) {
  const repaired = fakeOpener(join(m.e.parent, "fixed-bin"), "fixed-open");
  process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = JSON.stringify([repaired.path, "{target}"]);
  return repaired;
}

describe("a failed launch counts for an agent, not for a person (finding 1)", () => {
  test.skipIf(windows)(
    "the tool's HTML launch fails: html_launched_at stays, the answer says the page was not opened and how a person opens it, never to use new; the repaired opener is not started inside the window",
    async () => {
      const m = (machine = showMachine("o2b-limit-failed-html-", { fail: true }));
      writeSource(m.e.vault);
      card(m.e.vault, "Pay the bill");
      const first = await call(m, { action: "open", board: "common", surface: "html" });
      expect(first.answer).toMatchObject({ action_taken: "opener-failed" });
      expect(first.text).toContain("The HTML page was not opened");
      expect(first.text).toContain("a person can open it with o2b brain board open --new");
      expect(first.text).not.toContain("ask with open --new");
      expect(first.text).not.toContain("new: true");
      expect(m.opener.runs()).toHaveLength(1);
      const stamped = launches(m)["html"];
      expect(typeof stamped).toBe("string");
      const repaired = repair(m);
      const second = await call(m, { action: "open", board: "common", surface: "html", new: true });
      expect(second.answer).toMatchObject({ action_taken: "refreshed-html" });
      expect(second.text).toContain("a person can open another with o2b brain board open --new");
      expect(second.text).not.toContain("new: true");
      expect(repaired.runs()).toEqual([]);
      expect(launches(m)["html"]).toBe(stamped);
    },
  );

  test.skipIf(windows)(
    "the tool's vault launch fails: vault_launched_at stays and the next tool call inside the window starts nothing",
    async () => {
      const m = (machine = showMachine("o2b-limit-failed-vault-", { fail: true }));
      writeSource(m.e.vault);
      obsidianHere(m);
      vaultBoard(m, "on");
      writeVaultPage(m);
      const first = await call(m, { action: "open", board: "common", surface: "vault" });
      expect(first.answer).toMatchObject({ action_taken: "opener-failed" });
      expect(first.text).not.toContain("--new");
      const stamped = launches(m)["vault"];
      expect(typeof stamped).toBe("string");
      const repaired = repair(m);
      expect(
        (await call(m, { action: "open", board: "common", surface: "vault", new: true })).answer,
      ).toMatchObject({ action_taken: "recently-opened" });
      expect(repaired.runs()).toEqual([]);
      expect(launches(m)["vault"]).toBe(stamped);
    },
  );

  test.skipIf(windows)(
    "a person's failed launch is not an opening: the answer says to fix the opener and ask with open --new, and the next request starts the repaired opener",
    () => {
      const m = (machine = showMachine("o2b-limit-failed-person-", { fail: true }));
      writeSource(m.e.vault);
      card(m.e.vault, "Pay the bill");
      const first = open(m, { board: "common", surface: "html" });
      expect(said(first)).toMatchObject({ actionTaken: "opener-failed" });
      expect(first.text).toContain(
        "Fix the opener (board_open_command), then ask with open --new.",
      );
      const repaired = repair(m);
      expect(said(open(m, { board: "common", surface: "html" }))).toMatchObject({
        actionTaken: "opened-html",
      });
      expect(repaired.runs()).toHaveLength(1);
    },
  );
});

describe("board_html_reuse_minutes: 0 (finding 2)", () => {
  test.skipIf(windows)(
    "ten tool calls of the HTML page with new: true at reuse 0 start one program",
    async () => {
      const m = (machine = showMachine("o2b-limit-zero-html-"));
      process.env["OPEN_SECOND_BRAIN_BOARD_HTML_REUSE_MINUTES"] = "0";
      writeSource(m.e.vault);
      card(m.e.vault, "Pay the bill");
      const answers: Answer[] = [];
      for (let i = 0; i < 10; i++)
        answers.push(
          await call(m, { action: "open", board: "common", surface: "html", new: true }),
        );
      expect(m.opener.runs()).toHaveLength(1);
      expect(answers[0]!.answer).toMatchObject({ action_taken: "opened-html" });
      for (const later of answers.slice(1)) {
        expect(later.answer).toMatchObject({ action_taken: "refreshed-html" });
      }
    },
  );

  test.skipIf(windows)(
    "ten tool calls of the vault surface at reuse 0 start one program",
    async () => {
      const m = (machine = showMachine("o2b-limit-zero-vault-"));
      process.env["OPEN_SECOND_BRAIN_BOARD_HTML_REUSE_MINUTES"] = "0";
      writeSource(m.e.vault);
      obsidianHere(m);
      vaultBoard(m, "on");
      writeVaultPage(m);
      const answers: Answer[] = [];
      for (let i = 0; i < 10; i++)
        answers.push(
          await call(m, { action: "open", board: "common", surface: "vault", new: true }),
        );
      expect(m.opener.runs()).toHaveLength(1);
      expect(answers[0]!.answer).toMatchObject({ action_taken: "opened-vault" });
      for (const later of answers.slice(1)) {
        expect(later.answer).toMatchObject({ action_taken: "recently-opened" });
      }
    },
  );

  test.skipIf(windows)("a person at reuse 0 opens on every request", () => {
    const m = (machine = showMachine("o2b-limit-zero-person-"));
    process.env["OPEN_SECOND_BRAIN_BOARD_HTML_REUSE_MINUTES"] = "0";
    writeSource(m.e.vault);
    card(m.e.vault, "Pay the bill");
    for (let i = 0; i < 3; i++) {
      expect(said(open(m, { board: "common", surface: "html" }))).toMatchObject({
        actionTaken: "opened-html",
      });
    }
    expect(m.opener.runs()).toHaveLength(3);
  });
});

describe("the stamp where the page is refused (finding 5)", () => {
  test.skipIf(windows)(
    "the state folder inside the vault, a tool open with surface vault: no file appears under the vault and nothing is started",
    async () => {
      const m = (machine = showMachine("o2b-limit-stamp-vault-"));
      writeSource(m.e.vault);
      obsidianHere(m);
      vaultBoard(m, "on");
      writeVaultPage(m);
      const before = filesUnder(m.e.vault);
      const state = join(m.e.vault, "state-here");
      process.env["XDG_STATE_HOME"] = state;
      process.env["LOCALAPPDATA"] = state;
      const answer = await call(m, { action: "open", board: "common", surface: "vault" });
      const added = filesUnder(m.e.vault).filter((f) => !before.includes(f));
      // The store's own device state (its clock and its read cache) is written by any open of
      // the store in that folder; nothing of the board, not even its folder, appears there.
      expect(
        added.filter((f) => !/[/\\](?:clock[/\\][^/\\]+|seen-shards-[0-9a-f]+)\.json$/u.test(f)),
      ).toEqual([]);
      expect(
        (readdirSync(state, { recursive: true }) as string[]).filter((f) =>
          f.split(/[/\\]/u).includes("board"),
        ),
      ).toEqual([]);
      expect(m.opener.runs()).toEqual([]);
      expect(answer.answer).toMatchObject({ action_taken: "html-refused" });
      expect(answer.text).toContain("The vault board was not opened");
    },
  );
});
