/**
 * "Show the board" through the tool starts an opener at most once per
 * reuse window per surface (review of WP18, finding 1; lead ruling 1): an
 * agent's `new: true` is ignored inside the window, the vault surface is
 * under the same stamp as the HTML page, and a person at the command line
 * keeps `--new`. No tool argument sets or changes the opener (coverage
 * note 9, lead ruling 10). A fake opener only; nothing real is started.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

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

describe("an agent's open starts an opener at most once per window per surface", () => {
  test.skipIf(windows)(
    "ten tool calls of the HTML page with new: true start one program",
    async () => {
      const m = (machine = showMachine("o2b-open-limit-html-"));
      writeSource(m.e.vault);
      card(m.e.vault, "Pay the bill");
      const answers: Answer[] = [];
      for (let i = 0; i < 10; i++)
        answers.push(
          await call(m, { action: "open", board: "common", surface: "html", new: true }),
        );
      expect(m.opener.runs().length).toBe(1);
      expect(answers[0]!.answer).toMatchObject({ action_taken: "opened-html" });
      for (const later of answers.slice(1)) {
        expect(later.answer).toMatchObject({ action_taken: "refreshed-html" });
      }
    },
  );

  test.skipIf(windows)("ten tool calls of the vault surface start one program", async () => {
    const m = (machine = showMachine("o2b-open-limit-vault-"));
    writeSource(m.e.vault);
    obsidianHere(m);
    vaultBoard(m, "on");
    writeVaultPage(m);
    const answers: Answer[] = [];
    for (let i = 0; i < 10; i++)
      answers.push(await call(m, { action: "open", board: "common", surface: "vault", new: true }));
    expect(m.opener.runs().length).toBe(1);
    expect(answers[0]!.answer).toMatchObject({ action_taken: "opened-vault" });
    for (const later of answers.slice(1)) {
      expect(later.answer).toMatchObject({ action_taken: "recently-opened" });
    }
  });

  test.skipIf(windows)(
    "a person at the command line keeps --new: each open --new starts the program",
    () => {
      const m = (machine = showMachine("o2b-open-limit-person-"));
      writeSource(m.e.vault);
      card(m.e.vault, "Pay the bill");
      for (let i = 0; i < 3; i++) {
        expect(said(open(m, { board: "common", surface: "html", new: true }))).toMatchObject({
          actionTaken: "opened-html",
        });
      }
      expect(m.opener.runs().length).toBe(3);
    },
  );

  test.skipIf(windows)("no tool argument sets or changes the opener", async () => {
    const m = (machine = showMachine("o2b-open-limit-command-"));
    writeSource(m.e.vault);
    card(m.e.vault, "Pay the bill");
    const other = fakeOpener(join(m.e.parent, "other-bin"), "other-open");
    const command = JSON.stringify([other.path, "{target}"]);
    const answer = await call(m, {
      action: "open",
      board: "common",
      surface: "html",
      board_open_command: command,
      open_command: command,
      command,
    });
    expect(other.runs()).toEqual([]);
    expect(answer.answer === null || answer.answer["action_taken"] === "opened-html").toBe(true);
    expect(m.opener.runs().length).toBeLessThanOrEqual(1);
  });
});
