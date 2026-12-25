/**
 * What a transcript shows of the work (change board-observed-work, decisions
 * 1, 2 and 4): which tools and commands are work, which line names the card,
 * and that a transcript read in parts gives the card it gives in one look.
 * All of it is asked through the group, as a worker asks.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync } from "node:fs";
import * as fc from "fast-check";

import { withoutDiskSync } from "../../helpers/without-disk-sync.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { cards } from "./fixtures/capture.ts";
import {
  Clock,
  deviceRecords,
  MemoryGit,
  observedContext,
  Repository,
  Session,
} from "./fixtures/observed-session.ts";

// Every generated case writes a store; what is asked here does not depend on a flush.
let putBack = (): void => {};
beforeAll(() => {
  putBack = withoutDiskSync();
});
afterAll(() => putBack());

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup() {
  const e = makeStoreEnv("o2b-observed-turns-");
  env = e;
  const clock = new Clock();
  const repository = new Repository(e, clock);
  const session = new Session(e, clock, "s-1", repository.top);
  return { e, clock, repository, session };
}

const titles = (): string[] => cards().map((card) => card.title);
const quotes = (): Array<string | undefined> =>
  cards().map((card) => card.evidence[0]?.entry.quote as string | undefined);

describe("which calls are work", () => {
  test("each tool that changes a file, by the field that names it", async () => {
    for (const [name, field] of [
      ["Edit", "file_path"],
      ["MultiEdit", "file_path"],
      ["Write", "file_path"],
      ["NotebookEdit", "notebook_path"],
    ] as const) {
      const at = setup();
      at.session.ask("change the notebook");
      at.session.call(name, { [field]: at.repository.path("n.ipynb") });
      // oxlint-disable-next-line no-await-in-loop -- one store after the other
      await at.session.event("turn-over");
      expect([name, titles()]).toEqual([name, ["change the notebook"]]);
      at.e.cleanup();
    }
  });

  test("a delegated agent's edit in the same transcript is no work of the session", async () => {
    const at = setup();
    const edit = { type: "tool_use", id: "x", name: "Edit" };
    at.session.ask("ask the other agent");
    at.session.line("assistant", [{ ...edit, input: { file_path: at.repository.path("a.ts") } }], {
      isSidechain: true,
    });
    at.session.line("user", [{ type: "tool_result", tool_use_id: "x", content: "" }], {
      isSidechain: true,
    });
    await at.session.event("turn-over");
    expect(titles()).toEqual([]);
  });

  test("git commit under options, in a chain and with .exe; no other command that names it", async () => {
    for (const [command, counts] of [
      ["git -C sub commit -m x", true],
      ["git -c user.name=a commit", true],
      ["git --no-pager commit -am x", true],
      ["npm test && git commit -m x", true],
      ["git.exe commit -m x", true],
      ["git add a.ts; git commit", true],
      ["git commit-tree abc", false],
      ["git log --grep commit", false],
      ["echo commit", false],
      ["mygit commit", false],
      ['git -c user.name="First Last" commit -m x', true],
      ["git -c 'user.name=First Last' -C sub commit", true],
      ["/usr/bin/git commit -m x", true],
      ['& "C:\\Program Files\\Git\\cmd\\git.exe" commit -m x', true],
      ["& 'C:\\Program Files\\Git\\cmd\\git.exe' commit -m x", true],
      ['"git" commit -m x', true],
      ['grep "git commit -m" docs', false],
      ['grep "git commit" docs', false],
      ['grep -c "git commit" docs', false],
      ['bash -c "git commit -m x"', true],
      ["sh -c 'git commit --amend'", true],
      ['bash -c "git commit"', true],
      ['cd sub && /bin/bash -euo pipefail -lc "git -C lib commit -m x"', true],
      ['& "C:\\Program Files\\Git\\bin\\bash.exe" -lc "git commit -m x"', true],
      ["pwsh -NoProfile -Command 'git commit -m x'", true],
      ['bash -c "git log --grep commit"', false],
      ['bash -x "git commit"', false],
      ["/opt/mygit commit", false],
      ['git -c alias.x="log commit" status', false],
    ] as const) {
      const at = setup();
      at.session.ask("save the work");
      at.session.call("Bash", { command }, "ok", () => {
        at.repository.write("a.ts", "new");
        at.repository.commit("saved", ["a.ts"]);
      });
      // oxlint-disable-next-line no-await-in-loop -- one store after the other
      await at.session.event("turn-over");
      expect([command, titles().length]).toEqual([command, counts ? 1 : 0]);
      at.e.cleanup();
    }
  });
});

test("a command is searched for git commit in time that grows with its length", async () => {
  const at = setup();
  at.session.ask("read the history");
  const long = [
    `git --no-pager log ${"--option ".repeat(20_000)}`,
    `git ${"-c a=b ".repeat(20_000)}log`,
    "git -a ".repeat(20_000),
    `git -c "${"git -a ".repeat(20_000)}`,
    `git${" ".repeat(100_000)}log`,
    `${"/".repeat(100_000)}log`,
    `"${"/ ".repeat(50_000)}log`,
    `${' "/'.repeat(50_000)}log`,
    "bash -a ".repeat(20_000),
    `bash ${"-a b ".repeat(20_000)}`,
    `${'bash -c "'.repeat(20_000)}log`,
  ];
  for (const command of long) at.session.call("Bash", { command });
  const began = performance.now();
  expect(await at.session.event("turn-over")).toMatchObject({ looked: 1, failed: [] });
  expect(performance.now() - began).toBeLessThan(2000);
});

describe("which line names the card", () => {
  const titled = async (text: string): Promise<void> => {
    const at = setup();
    at.session.ask(text);
    at.session.edit(at.repository);
    const answer = await at.session.event("turn-over");
    expect(answer.failed).toEqual([]);
  };

  test("a long line is cut between two words", async () => {
    const word = "settings";
    await titled(`fix ${`${word} `.repeat(40)}`);
    const [title] = titles();
    expect(title!.length).toBeLessThanOrEqual(200);
    expect(title!.length).toBeGreaterThan(200 - word.length - 2);
    expect(new Set(title!.split(" "))).toEqual(new Set(["fix", word]));
    expect(quotes()).toEqual([title]);
  });

  test("a line that names a card of a board is passed over for the next one", async () => {
    await titled("c-1a2b3c4d is the card\nfix the port");
    expect([titles(), quotes()]).toEqual([["fix the port"], ["fix the port"]]);
  });

  test("the mark of a list or of a quoted line is no part of the request", async () => {
    for (const [text, title] of [
      ["- fix the port", "fix the port"],
      ["1. fix the port\n2. then the timeout", "fix the port"],
      ["> fix the port", "fix the port"],
      ["  * [ ] fix the port", "[ ] fix the port"],
      ["fix - the port", "fix - the port"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one store after the other
      await titled(text);
      expect([text, titles(), quotes()]).toEqual([text, [title], [title]]);
      env!.cleanup();
    }
  });

  test("a pair of marks the cut takes apart leaves a quote that is found", async () => {
    await titled(`fix **the${" port".repeat(60)}** now`);
    expect(titles()).toHaveLength(1);
    expect(quotes()[0]).toStartWith("fix the port port");
  });

  test("a line whose private region takes a pair of marks apart is passed over", async () => {
    await titled("**the port <private>of the house</private> now**\nset the timeout");
    expect([titles(), quotes()]).toEqual([["set the timeout"], ["set the timeout"]]);
  });

  test("a line whose first word is over the limit is passed over for the next one", async () => {
    await titled(`${"a".repeat(250)} <private>x</private> fix the port\nset the timeout`);
    expect([titles(), quotes()]).toEqual([["set the timeout"], ["set the timeout"]]);
  });

  test("an identity of a board behind the cut of the title is no quote either", async () => {
    await titled(
      `${"a".repeat(190)} <private>x</private> see c-1a2b3c4d and pledge:x\nset the timeout`,
    );
    expect([titles(), quotes()]).toEqual([["set the timeout"], ["set the timeout"]]);
  });

  test("a prompt of one word: no card alone, and the request before it names one", async () => {
    await titled("continue");
    expect(titles()).toEqual([]);
    env!.cleanup();
    const at = setup();
    at.session.ask("fix the port");
    at.session.ask("continue");
    at.session.edit(at.repository);
    await at.session.event("turn-over");
    expect(titles()).toEqual(["fix the port"]);
  });
});

test("a first look at a file larger than one look: the card is made, its quote without a place", async () => {
  const at = setup();
  at.session.line("assistant", "x".repeat(8 * 1024 * 1024));
  at.session.ask("fix the port");
  at.session.edit(at.repository);
  const answer = await at.session.event("turn-over");
  expect(answer.failed).toEqual([]);
  expect(cards().map((card) => card.evidence[0]?.entry)).toMatchObject([
    { quote: "fix the port", turn: null, checked: true },
  ]);
});

// ----- In parts and in one look ----------------------------------------------

type Part =
  | { readonly kind: "ask"; readonly words: number }
  | { readonly kind: "note" }
  | { readonly kind: "headless" }
  | { readonly kind: "edit"; readonly file: number; readonly outcome: "ok" | "failed" | "none" };

const part: fc.Arbitrary<Part> = fc.oneof(
  fc.record({ kind: fc.constant("ask" as const), words: fc.integer({ min: 1, max: 4 }) }),
  fc.constant({ kind: "note" as const }),
  fc.constant({ kind: "headless" as const }),
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("edit" as const),
      file: fc.integer({ min: 0, max: 3 }),
      outcome: fc.constantFrom("ok" as const, "ok" as const, "failed" as const, "none" as const),
    }),
  },
);

test("a transcript read in parts gives the card and the record of one look", async () => {
  const seen = { card: 0, insideLine: 0, callWithoutItsAnswer: 0, joined: 0 };
  await fc.assert(
    fc.asyncProperty(
      fc.array(part, { minLength: 1, maxLength: 14 }),
      fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 4 }),
      async (parts, cuts) => {
        const e = makeStoreEnv("o2b-observed-parts-", { legacyTree: false });
        try {
          const git = new MemoryGit(e);
          const begun = new Clock();
          const lines = (id: string): { session: Session; rows: string } => {
            const clock = new Clock(begun.now);
            const session = new Session(e, clock, id, git.top);
            const rows: string[] = [];
            session.sink = (row) => rows.push(row);
            let word = 0;
            for (const p of parts) {
              if (p.kind === "ask") {
                session.ask(Array.from({ length: p.words }, () => `word${++word}`).join(" "));
              } else if (p.kind === "note") {
                session.line("user", "it is done", { origin: { kind: "task-notification" } });
              } else if (p.kind === "headless") {
                session.line("user", "a brief for you", { entrypoint: "sdk-cli" });
              } else {
                session.call("Edit", { file_path: git.path(`f${p.file}`) }, p.outcome);
              }
            }
            return { session, rows: rows.join("") };
          };
          const recordOf = (id: string) =>
            JSON.parse(deviceRecords(e).find((text) => text.includes(`"session":"${id}"`))!) as {
              turns: { calls: ReadonlyArray<unknown> };
              piece: { readonly first: number; readonly last: number } | null;
            };
          const looksAt = async (id: string, at: ReadonlyArray<number>) => {
            const { session, rows } = lines(id);
            const bytes = Buffer.from(rows);
            let from = 0;
            for (const to of [
              ...at.map((cut) => Math.floor((cut * bytes.length) / 1000)),
              bytes.length,
            ]) {
              const added = bytes.subarray(from, to);
              if (added.length > 0 && added.at(-1) !== 0x0a) seen.insideLine++;
              appendFileSync(session.transcript, added);
              from = to;
              // oxlint-disable-next-line no-await-in-loop -- one look after the other
              const answer = await session.event("turn-over", {
                host: { ...observedContext(session.clock).host, git },
              });
              expect(answer.failed).toEqual([]);
              if (to < bytes.length && recordOf(id).turns.calls.length > 0) {
                seen.callWithoutItsAnswer++;
              }
            }
            const record = recordOf(id);
            return {
              cards: cards()
                .filter((card) => card.source === `session:${id}`)
                .map((card) => [card.title, card.column, card.evidence[0]?.entry]),
              turns: { ...record.turns, calls: record.turns.calls.length },
              piece: record.piece === null ? null : { ...record.piece, key: "" },
            };
          };
          const whole = await looksAt("session-whole", []);
          const inParts = await looksAt(
            "session-parts",
            cuts.toSorted((a, b) => a - b),
          );
          const text = JSON.stringify(whole).replaceAll("session-whole", "session-parts");
          expect(JSON.stringify(inParts)).toBe(text);
          if (whole.cards.length > 0) seen.card++;
          if (whole.piece !== null && whole.piece.first !== whole.piece.last) seen.joined++;
        } finally {
          e.cleanup();
        }
      },
    ),
    { numRuns: 200, seed: 20261225 },
  );
  for (const [name, count] of Object.entries(seen)) {
    expect([name, count >= 10]).toEqual([name, true]);
  }
}, 60_000);
