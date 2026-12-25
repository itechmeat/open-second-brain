/**
 * Cards from observed work (change board-observed-work; spec
 * board-observed-work). Every test runs the group as a worker does after a
 * captured event: a real transcript, a real repository, the real board.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import {
  openBoard,
  type ObservedContext,
  type ObservedGit,
} from "../../../src/core/board/index.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { linkProject } from "../../helpers/link-project.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { ok } from "./fixtures/actions.ts";
import { capture, captured, cards, privateBoard } from "./fixtures/capture.ts";
import {
  Clock,
  DAY,
  deviceRecords,
  HOUR,
  observedContext,
  otherEvent,
  REAL_GIT,
  Repository,
  SECOND,
  Session,
  setBoardCapture,
} from "./fixtures/observed-session.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(options: Parameters<typeof makeStoreEnv>[1] = {}) {
  const e = makeStoreEnv("o2b-observed-", options);
  env = e;
  const clock = new Clock();
  const repository = new Repository(e, clock);
  const session = new Session(e, clock, "s-1", repository.top);
  return { e, clock, repository, session };
}

/** The board as title and column. */
const board = (): Array<[string, string | null]> => cards().map((c) => [c.title, c.column]);
const only = () => {
  const all = cards();
  if (all.length !== 1) throw new Error(`${all.length} cards`);
  return all[0]!;
};

/** A session that was seen, asked for one thing and changed one file. */
async function worked(at: ReturnType<typeof setup>, text = "fix the port in the settings") {
  at.session.ask(text);
  await at.session.event("prompt");
  at.session.edit(at.repository);
}

describe("observed work becomes a card", () => {
  test("a request and an edit: a card in Doing with the title, the quote and the session", async () => {
    const at = setup();
    await worked(at);
    const answer = await at.session.event("turn-over");
    expect(answer.failed).toEqual([]);
    expect(answer.made).toEqual([only().id]);
    expect(only()).toMatchObject({
      title: "fix the port in the settings",
      column: "doing",
      origin: "request",
      source: "session:s-1",
      debtor: "user",
      project: "project",
    });
    expect(only().evidence.map((e) => e.entry)).toMatchObject([
      { quote: "fix the port in the settings", turn: 0, role: "user", checked: true },
    ]);
  });

  test("behind an entry longer than one look the evidence names no place among the turns", async () => {
    const at = setup();
    at.session.ask("read the whole log");
    await at.session.event("prompt");
    at.session.line("user", "x".repeat(8 * 1024 * 1024));
    await at.session.event("turn-over");
    await worked(at);
    const answer = await at.session.event("turn-over");
    expect(answer.failed).toEqual([]);
    expect(only().evidence.map((e) => e.entry)).toMatchObject([
      { quote: "fix the port in the settings", turn: null },
    ]);
  });

  test("a question, a failed edit, an edit without an answer and one outside git: no card", async () => {
    const at = setup();
    const file = { file_path: at.repository.path("a.ts") };
    at.session.ask("what does it do here");
    await at.session.event("prompt");
    at.session.call("Read", file);
    at.session.call("Edit", file, "failed");
    at.session.call("Edit", file, "none");
    at.session.call("Write", { file_path: join(at.e.parent, "outside.txt") });
    const answer = await at.session.event("turn-over");
    expect([answer.failed, answer.made, board()]).toEqual([[], [], []]);
  });

  test("the card of a running turn is made at the event of another session", async () => {
    const at = setup();
    await worked(at);
    at.clock.tick(60_000);
    const other = new Session(at.e, at.clock, "s-2", at.repository.top);
    await other.event("prompt");
    expect(board()).toEqual([["fix the port in the settings", "doing"]]);
  });

  test("later work of the session joins the open card", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    at.session.ask("and now the second part");
    await at.session.event("prompt");
    at.session.edit(at.repository, "b.ts");
    await at.session.event("turn-over");
    expect(board()).toEqual([["fix the port in the settings", "doing"]]);
  });

  test("a headless session and a turn nobody typed: no card; a notification works on the last request", async () => {
    const at = setup();
    at.session.line("user", "a brief for the executor", { entrypoint: "sdk-cli" });
    await at.session.event("prompt");
    at.session.edit(at.repository);
    await at.session.event("turn-over");
    expect(board()).toEqual([]);
    at.session.ask("start the long check");
    at.session.line("user", "the check is done", { origin: { kind: "task-notification" } });
    at.session.edit(at.repository);
    await at.session.event("turn-over");
    expect(board()).toEqual([["start the long check", "doing"]]);
  });

  test("the private part of a request and a line with a credential are in no card and no record", async () => {
    const at = setup();
    const secret = "password: zq7secretzq9";
    await worked(at, `${secret}\nfix <private>zqhiddenzq</private> the port now`);
    await at.session.event("turn-over");
    expect(board()).toEqual([["fix the port now", "doing"]]);
    expect(only().evidence.map((e) => e.entry.quote)).toEqual(["the port now"]);
    expect(deviceRecords(at.e)).toHaveLength(1);
    for (const text of [JSON.stringify(only()), ...deviceRecords(at.e)]) {
      expect(text).not.toMatch(/zqhiddenzq|zq7secretzq9/);
    }
    expect(deviceRecords(at.e)[0]).not.toContain("the port");
  });
});

describe("the card follows the work", () => {
  test("committed work is Done with the commit's subject, at the end of the turn and not before", async () => {
    const at = setup();
    await worked(at);
    at.session.commit(at.repository, "fix: the port");
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    expect(board()).toEqual([["fix the port in the settings", "doing"]]);
    const answer = await at.session.event("turn-over");
    expect([answer.failed, answer.moved]).toEqual([[], [only().id]]);
    expect([only().column, only().closeReason]).toEqual(["done", "done"]);
    expect(privateBoard(at.e.storeRoot).at(-1)?.record.body["evidence"]).toBe("fix: the port");
  });

  test("after Done, the next work of the session is a card of its own, also with the same title", async () => {
    const at = setup();
    for (const subject of ["one", "two"]) {
      // oxlint-disable-next-line no-await-in-loop -- one request after the other
      await worked(at);
      at.session.commit(at.repository, subject);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await at.session.event("turn-over");
    }
    expect(board()).toEqual([
      ["fix the port in the settings", "done"],
      ["fix the port in the settings", "done"],
    ]);
  });

  test("a commit of one of two files and the end of the session: To do, and the note counts one", async () => {
    const at = setup();
    await worked(at);
    at.session.edit(at.repository, "b.ts");
    at.session.commit(at.repository, "half", ["a.ts"]);
    await at.session.event("end");
    expect(only()).toMatchObject({ column: "todo" });
    expect(JSON.stringify(only())).toContain("1 changed file is not committed");
    // The person commits the rest the next day.
    at.clock.tick(DAY);
    at.repository.commit("the rest", ["b.ts"]);
    await otherEvent(at.e, at.clock);
    expect(only()).toMatchObject({ column: "done" });
  });

  test("a killed session: To do after twelve silent hours, and Doing again when it works on", async () => {
    const at = setup();
    await worked(at);
    at.clock.tick(HOUR);
    await otherEvent(at.e, at.clock);
    expect(only().column).toBe("doing");
    at.clock.tick(12 * HOUR);
    await otherEvent(at.e, at.clock);
    expect(only().column).toBe("todo");
    at.session.ask("go on with it");
    await at.session.event("prompt");
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    // It was only asked: no work yet.
    expect(only().column).toBe("todo");
    at.session.edit(at.repository, "b.ts");
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    expect(only().column).toBe("doing");
  });

  test("a session killed after its first edit, with no event on the device meanwhile: a card in To do", async () => {
    const at = setup();
    await worked(at);
    at.clock.tick(13 * HOUR);
    await otherEvent(at.e, at.clock);
    expect(board()).toEqual([["fix the port in the settings", "todo"]]);
  });

  test("the end of a session whose run got no answer from git is judged by the next run", async () => {
    const at = setup();
    await worked(at);
    const { host } = observedContext(at.clock);
    const readWorkCheckout = () => Promise.reject(new Error("no answer"));
    const answer = await at.session.event("end", {
      host: { ...host, git: { ...REAL_GIT, readWorkCheckout } },
    });
    expect([answer.failed.length, board()]).toEqual([1, []]);
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    expect(board()).toEqual([["fix the port in the settings", "todo"]]);
  });

  test("an ended session whose transcript was read in part is read on", async () => {
    const at = setup();
    at.session.ask("what does it do here");
    await at.session.event("turn-over");
    await worked(at);
    const { host } = observedContext(at.clock);
    const readTranscript: typeof host.readTranscript = async (path, place) => {
      const read = await host.readTranscript(path, place);
      return read.state === "read" ? { ...read, whole: false, turns: [], place: place! } : read;
    };
    await at.session.event("end", { host: { ...host, readTranscript } });
    expect(board()).toEqual([]);
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    expect(board()).toEqual([["fix the port in the settings", "todo"]]);
  });

  test("a resumed session is looked at again while its turn runs", async () => {
    const at = setup();
    at.session.ask("what does it do here");
    await at.session.event("end");
    at.clock.tick(HOUR);
    const [idle] = deviceRecords(at.e);
    await otherEvent(at.e, at.clock);
    // An ended session that was read to its end is left alone.
    expect(deviceRecords(at.e)).toEqual([idle!]);
    await worked(at);
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    expect(board()).toEqual([["fix the port in the settings", "doing"]]);
  });

  test("a rebase of older work closes nothing; an amended commit of the session does", async () => {
    const at = setup();
    const old = at.clock.now - 2 * HOUR;
    await worked(at);
    // Older work lands with a new committer's date, and the own change is gone.
    at.repository.commit("older work", ["a.ts"], { authorAt: old });
    await at.session.event("turn-over");
    expect(only().column).toBe("doing");
    at.session.edit(at.repository);
    at.session.call("Bash", { command: "git commit --amend -m amended a.ts" }, "ok", () => {
      at.repository.commit("amended", ["a.ts"], { authorAt: old });
    });
    await at.session.event("turn-over");
    expect(only().column).toBe("done");
  });

  describe("a linked working tree that is removed before anybody looks again", () => {
    /** The work is seen in the tree, committed there and merged; the tree goes. */
    async function removed(at: ReturnType<typeof setup>, commits: boolean): Promise<void> {
      const tree = at.repository.linked("tree");
      at.session.ask("fix the port in the settings");
      await at.session.event("prompt");
      at.session.edit(tree);
      await at.session.event("turn-over");
      expect(only().column).toBe("doing");
      if (commits) {
        at.session.commit(tree, "fix: the port");
        at.session.call("Bash", { command: "git merge tree" }, "ok", () =>
          at.repository.git(["merge", "-q", "tree"]),
        );
      }
      at.repository.git(["worktree", "remove", "--force", tree.top]);
      at.repository.git(["branch", "-D", "tree"]);
    }

    test("a commit of the repository holds the work: Done with its subject", async () => {
      const at = setup();
      await removed(at, true);
      const answer = await at.session.event("turn-over");
      expect([answer.failed, only().column]).toEqual([[], "done"]);
      expect(privateBoard(at.e.storeRoot).at(-1)?.record.body["evidence"]).toBe("fix: the port");
    });

    test("no commit holds it: To do at the end, and the note says that the folder is gone", async () => {
      const at = setup();
      await removed(at, false);
      await at.session.event("turn-over");
      expect(only().column).toBe("doing");
      const answer = await at.session.event("end");
      expect([answer.failed, only().column]).toEqual([[], "todo"]);
      expect(JSON.stringify(only().notes)).toContain("its working folder is gone");
      // The work lands later all the same.
      at.repository.write("a.ts", "from elsewhere");
      at.repository.commit("fix: the port at last", ["a.ts"]);
      at.clock.tick(HOUR);
      await otherEvent(at.e, at.clock);
      expect(only().column).toBe("done");
    });

    test("files left in the folder do not make it a working tree again", async () => {
      const at = setup();
      const tree = at.repository.linked("tree");
      at.session.ask("fix the port in the settings");
      at.session.edit(tree);
      await at.session.event("turn-over");
      tree.commit("fix: the port", ["a.ts"]);
      rmSync(join(tree.top, ".git"));
      const answer = await at.session.event("end");
      expect([answer.failed, only().column]).toEqual([[], "done"]);
    });

    test("all of it inside one turn: the commits the session ran make the card, and close it", async () => {
      const at = setup();
      const tree = at.repository.linked("tree");
      at.session.ask("fix the port in the settings");
      await at.session.event("prompt");
      at.session.edit(tree);
      at.session.commit(tree, "fix: the port");
      at.repository.git(["merge", "-q", "tree"]);
      at.repository.git(["worktree", "remove", "--force", tree.top]);
      const answer = await at.session.event("turn-over");
      expect([answer.failed, board()]).toEqual([[], [["fix the port in the settings", "done"]]]);
    });
  });

  test("the whole repository is gone when the session ends: To do, and the note says so", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    rmSync(at.repository.top, { recursive: true, force: true, maxRetries: 5 });
    const answer = await at.session.event("end");
    expect([answer.failed, only().column]).toEqual([[], "todo"]);
    expect(JSON.stringify(only().notes)).toContain("its working folder is gone");
  });

  test("more files than a record names: Done only when nothing in the checkout is uncommitted", async () => {
    const at = setup();
    at.session.ask("rename it in every file");
    await at.session.event("prompt");
    const names = Array.from({ length: 70 }, (_, n) => `many/f${n}.ts`);
    for (const name of names) at.session.edit(at.repository, name);
    at.session.commit(at.repository, "most", names.slice(0, 69));
    await at.session.event("turn-over");
    const [record] = deviceRecords(at.e);
    expect((JSON.parse(record!) as { piece: { paths: string[] } }).piece.paths).toHaveLength(64);
    expect(only().column).toBe("doing");
    at.session.commit(at.repository, "the last", [names[69]!]);
    await at.session.event("turn-over");
    expect(only().column).toBe("done");
  });

  test("a secret in the commit's subject is hidden in the evidence", async () => {
    const at = setup();
    await worked(at);
    at.session.commit(at.repository, "fix: the port, password=zq7secretzq9");
    await at.session.event("turn-over");
    const evidence = String(privateBoard(at.e.storeRoot).at(-1)?.record.body["evidence"]);
    expect(evidence).toStartWith("fix: the port, password=");
    expect(evidence).not.toContain("zq7secretzq9");
  });

  test("a transcript that is not there yet at the first request: a long first turn still gets its card", async () => {
    const at = setup();
    rmSync(at.session.transcript);
    // The host writes the line of the first request after its hooks ran.
    const answer = await at.session.event("prompt");
    expect([answer.looked, answer.failed, board()]).toEqual([1, [], []]);
    at.session.ask("fix the port in the settings");
    at.clock.tick(HOUR);
    at.session.edit(at.repository);
    await at.session.event("turn-over");
    expect(board()).toEqual([["fix the port in the settings", "doing"]]);
  });

  test("a transcript that was written anew: its record goes, its card stays, and the next work is seen", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    writeFileSync(at.session.transcript, "");
    const answer = await at.session.event("end");
    expect([answer.failed, answer.moved, deviceRecords(at.e)]).toEqual([[], [], []]);
    expect(only().column).toBe("doing");
    await worked(at, "another thing altogether");
    await at.session.event("turn-over");
    expect(board()).toEqual([
      ["fix the port in the settings", "doing"],
      ["another thing altogether", "doing"],
    ]);
  });

  test("one run looks at sixteen sessions, and the next one begins with the others", async () => {
    const at = setup();
    for (let n = 0; n < 18; n += 1) {
      const session = new Session(at.e, at.clock, `m-${n}`, at.repository.top);
      session.ask(`the task number ${n}`);
      // oxlint-disable-next-line no-await-in-loop -- one session after the other
      await session.event("prompt");
      session.edit(at.repository, `m-${n}.ts`);
      at.clock.tick(-2 * SECOND);
    }
    at.clock.tick(HOUR);
    const first = await otherEvent(at.e, at.clock);
    expect([first.failed, first.looked, first.made.length]).toEqual([[], 16, 16]);
    at.clock.tick();
    const second = await otherEvent(at.e, at.clock);
    expect([second.looked, second.made.length]).toEqual([2, 2]);
  });

  test("a checkout that takes names without case knows a file a tool named in another case", async () => {
    const at = setup();
    at.repository.git(["config", "core.ignorecase", "true"]);
    at.session.ask("fix the port in the settings");
    await at.session.event("prompt");
    at.session.call("Edit", { file_path: at.repository.path("A.TS") }, "ok", () =>
      at.repository.write("a.ts", "new"),
    );
    await at.session.event("turn-over");
    at.session.call("Edit", {
      file_path: at.repository.path("b.ts").replace("project", "PROJECT"),
    });
    at.repository.write("b.ts", "new");
    at.repository.commit("half", ["a.ts"]);
    await at.session.event("turn-over");
    expect(only().column).toBe("doing");
    at.repository.commit("done", ["b.ts"]);
    await at.session.event("turn-over");
    expect(only().column).toBe("done");
  });
});

describe("a card another hand moved is left alone", () => {
  test("cancelled by the person: no move, and no further card for that request", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    ok(at.e.vault, { action: "close", id: only().identity, reason: "cancelled" });
    at.session.edit(at.repository, "b.ts");
    await at.session.event("turn-over");
    expect(cards().map((c) => c.closeReason)).toEqual(["cancelled"]);
    // A turn nobody typed works on the cancelled request still.
    at.session.line("user", "the check is done", { origin: { kind: "task-notification" } });
    at.session.edit(at.repository, "b.ts");
    await at.session.event("turn-over");
    expect(cards().map((c) => c.closeReason)).toEqual(["cancelled"]);
    at.session.ask("another thing altogether");
    at.session.edit(at.repository, "c.ts");
    await at.session.event("turn-over");
    expect(board().map(([title]) => title)).toEqual([
      "fix the port in the settings",
      "another thing altogether",
    ]);
  });

  test("an ended session is looked at no more once its card was seen closed", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("end");
    ok(at.e.vault, { action: "close", id: only().identity, reason: "cancelled" });
    const looked: number[] = [];
    for (let run = 0; run < 2; run += 1) {
      at.clock.tick(60_000);
      // oxlint-disable-next-line no-await-in-loop -- one run after the other
      looked.push((await otherEvent(at.e, at.clock)).looked);
    }
    expect(looked).toEqual([1, 0]);
  });

  test("Done undone by the person: a further commit moves nothing, and later work makes no second card", async () => {
    const at = setup();
    await worked(at);
    at.session.commit(at.repository, "one");
    await at.session.event("turn-over");
    expect(only().column).toBe("done");
    ok(at.e.vault, { action: "undo", id: only().identity });
    expect(only().column).toBe("doing");
    at.session.ask("and the rest of it");
    at.session.edit(at.repository);
    at.session.commit(at.repository, "two");
    const answer = await at.session.event("end");
    expect([answer.failed, answer.moved, only().column]).toEqual([[], [], "doing"]);
  });

  test.each(["move", "claim"] as const)(
    "taken back to Doing by another hand after the end (%s): the looks that cannot move it do not keep its record",
    async (action) => {
      const at = setup();
      await worked(at);
      await at.session.event("end");
      const id = only().identity;
      ok(at.e.vault, action === "move" ? { action, id, column: "doing" } : { action, id });
      for (let day = 0; day < 8; day += 1) {
        at.clock.tick(DAY);
        // oxlint-disable-next-line no-await-in-loop -- one run after the other
        expect((await otherEvent(at.e, at.clock)).failed).toEqual([]);
      }
      expect([only().column, deviceRecords(at.e)]).toEqual(["doing", []]);
    },
  );

  test("a card the person set to Waiting is still open: later work joins it, and it stays there", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    ok(at.e.vault, {
      action: "move",
      id: only().identity,
      column: "waiting",
      waitingFor: "the answer of the vendor",
    });
    at.session.ask("and the second part");
    at.session.edit(at.repository);
    at.session.commit(at.repository, "both");
    await at.session.event("end");
    expect(only().column).toBe("waiting");
  });

  test("a session that captured its card with the tool gets no second one", async () => {
    const at = setup();
    capture(at.e.vault, [captured("next-step", "fix the port in the settings")]);
    at.session.ask("fix the port in the settings");
    at.session.call("mcp__board__brain_board", { action: "capture" });
    at.session.edit(at.repository);
    await at.session.event("turn-over");
    expect(cards()).toHaveLength(1);
    expect(only().column).toBe("todo");
  });
});

/** What the notes of the only card say. */
const said = (): string =>
  only()
    .notes.map((note) => note.remainder)
    .join("; ");

describe("work in more than one checkout", () => {
  test("a changed file of a second repository: never Done, and To do with a note at the end", async () => {
    const at = setup();
    const server = new Repository(at.e, at.clock, "server");
    await worked(at, "rename the field in the client and the server");
    at.session.edit(server);
    at.session.commit(at.repository, "rename the field");
    await at.session.event("turn-over");
    expect(only().column).toBe("doing");
    await at.session.event("end");
    expect([only().column, said()]).toEqual([
      "todo",
      "the session ended and work in another repository was not checked",
    ]);
    at.repository.write("a.ts", "one more");
    at.repository.commit("one more", ["a.ts"]);
    at.clock.tick(HOUR);
    await otherEvent(at.e, at.clock);
    expect(only().column).toBe("todo");
  });

  test("a later request that works in a second repository alone is not lost: the open card stays open", async () => {
    const at = setup();
    const server = new Repository(at.e, at.clock, "server");
    await worked(at, "fix the port in the client");
    await at.session.event("turn-over");
    at.session.ask("now add a timeout to the server");
    at.session.edit(server);
    at.repository.commit("fix: the port", ["a.ts"]);
    await at.session.event("end");
    expect([board(), said()]).toEqual([
      [["fix the port in the client", "todo"]],
      "the session ended and work in another repository was not checked",
    ]);
  });

  test("a commit alone in a second repository is work there: never Done", async () => {
    const at = setup();
    const server = new Repository(at.e, at.clock, "server");
    await worked(at, "fix the port in the client");
    at.session.commit(at.repository, "fix: the port");
    at.session.cwd = server.top;
    at.session.ask("now add a timeout to the server");
    await at.session.event("prompt");
    server.write("a.ts", "with a timeout");
    at.session.commit(server, "feat: a timeout");
    await at.session.event("end");
    expect([board(), said()]).toEqual([
      [["fix the port in the client", "todo"]],
      "the session ended and work in another repository was not checked",
    ]);
  });

  test("one call that commits in two repositories the session works in: never Done", async () => {
    const at = setup();
    const server = new Repository(at.e, at.clock, "server");
    await worked(at, "fix the port in the client and the server");
    at.session.cwd = server.top;
    await at.session.event("prompt");
    server.write("a.ts", "the port");
    const command = "git -C ../project commit -am 'the client' && git commit -am 'the server'";
    at.session.call("Bash", { command }, "ok", () => {
      at.repository.commit("the client", ["a.ts"]);
      server.commit("the server", ["a.ts"]);
    });
    await at.session.event("end");
    expect([only().column, said()]).toEqual([
      "todo",
      "the session ended and work in another repository was not checked",
    ]);
  });

  test("a commit in the one repository of the session is asked for without another look for its top", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    at.session.cwd = dirname(at.repository.path("lib/a.ts"));
    mkdirSync(at.session.cwd);
    at.session.commit(at.repository, "fix: the port");
    const asked: string[] = [];
    const { host } = observedContext(at.clock);
    const git: ObservedGit = {
      ...REAL_GIT,
      readWorkCheckout: (dir, limit) => {
        asked.push("checkout");
        return REAL_GIT.readWorkCheckout(dir, limit);
      },
      commitsSince: (dir, since, limit) => {
        asked.push("commits");
        return REAL_GIT.commitsSince(dir, since, limit);
      },
    };
    await at.session.event("turn-over", { host: { ...host, git } });
    // One look for the work, one for the column.
    expect([only().column, asked]).toEqual(["done", ["commits", "commits"]]);
  });

  test.each([
    ["after", "a linked working tree could not be checked"],
    ["before", "work in another repository was not checked"],
  ] as const)(
    "a linked tree git does not know any more, %s the first look at it: To do, not Done",
    async (when, cause) => {
      const at = setup();
      const tree = at.repository.linked("side");
      await worked(at);
      at.session.edit(tree, "b.ts");
      if (when === "after") await at.session.event("turn-over");
      rmSync(join(at.repository.top, ".git", "worktrees"), { recursive: true });
      at.session.commit(at.repository, "fix: the port");
      await at.session.event("turn-over");
      expect(only().column).toBe("doing");
      await at.session.event("end");
      expect([only().column, said()]).toEqual(["todo", `the session ended and ${cause}`]);
    },
  );

  test("a file in no repository changes nothing about the card", async () => {
    const at = setup();
    await worked(at);
    at.session.call("Write", { file_path: join(at.e.parent, "notes", "plan.md") });
    at.session.commit(at.repository, "fix: the port");
    await at.session.event("turn-over");
    expect(only().column).toBe("done");
  });

  test("a repository inside the checkout is another one", async () => {
    const at = setup();
    const nested = new Repository({ parent: at.repository.top }, at.clock, "nested");
    await worked(at);
    at.session.edit(nested);
    at.session.commit(at.repository, "fix: the port");
    await at.session.event("end");
    expect([only().column, said()]).toEqual([
      "todo",
      "the session ended and work in another repository was not checked",
    ]);
  });

  test("a linked tree of the same repository is asked too, beside the checkout and inside it", async () => {
    for (const name of ["linked", "project/.trees/linked"]) {
      const at = setup();
      await worked(at);
      at.session.commit(at.repository, "the first half");
      at.repository.git(["worktree", "add", "-q", "-b", "side", join(at.e.parent, name)]);
      const linked = new Repository(at.e, at.clock, name, false);
      at.session.edit(linked, "b.ts");
      // oxlint-disable-next-line no-await-in-loop -- one store after the other
      await at.session.event("turn-over");
      expect([name, only().column]).toEqual([name, "doing"]);
      at.session.commit(linked, "the second half", ["b.ts"]);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await at.session.event("turn-over");
      expect([name, only().column]).toEqual([name, "done"]);
      at.e.cleanup();
    }
  });

  test("git is asked for a checkout once in a run, whatever number of files a turn changed", async () => {
    const at = setup();
    at.session.ask("rename it in every file");
    for (let n = 0; n < 5; n++) {
      at.session.call("Write", { file_path: join(at.e.parent, `plain${n}`, "a.md") });
      at.session.edit(at.repository, `d${n}/a.ts`);
    }
    const asked: string[] = [];
    const { host } = observedContext(at.clock);
    const readWorkCheckout: ObservedGit["readWorkCheckout"] = (dir, limit) => {
      asked.push(dir);
      return REAL_GIT.readWorkCheckout(dir, limit);
    };
    await at.session.event("turn-over", {
      host: { ...host, git: { ...REAL_GIT, readWorkCheckout } },
    });
    expect([only().column, asked.length]).toEqual(["doing", 1]);
  });

  test("a session that went on in another folder: a commit alone is found there and where it was before", async () => {
    for (const inNew of [true, false]) {
      const at = setup();
      const server = new Repository(at.e, at.clock, "server");
      at.session.ask("save what is there");
      // oxlint-disable-next-line no-await-in-loop -- one store after the other
      await at.session.event("prompt");
      const where = inNew ? server : at.repository;
      where.write("a.ts", "by hand");
      at.session.commit(where, "saved");
      at.session.cwd = server.top;
      // oxlint-disable-next-line no-await-in-loop -- as above
      await at.session.event("turn-over");
      expect([inNew, board()]).toEqual([inNew, [["save what is there", "done"]]]);
      at.e.cleanup();
    }
  });

  test("a commit was not read yet when the whole repository is gone: To do at the end", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    at.session.ask("save it now");
    at.session.commit(at.repository, "fix: the port");
    rmSync(at.repository.top, { recursive: true, force: true, maxRetries: 5 });
    const answer = await at.session.event("end");
    expect([answer.failed, only().column]).toEqual([[], "todo"]);
    expect(said()).toContain("its working folder is gone");
  });
});

test("the project of a card is that of the folder of the first changed file, else of the top", async () => {
  for (const [removed, project] of [
    [false, "shop"],
    [true, "project"],
  ] as const) {
    const at = setup();
    at.repository.write("packages/shop/port.ts", "old");
    const shop = at.repository.path("packages/shop");
    linkProject(shop, at.e.vault);
    at.session.ask("fix the port of the shop");
    at.session.edit(at.repository, "packages/shop/port.ts");
    if (removed) rmSync(shop, { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- one store after the other
    await at.session.event("turn-over");
    expect([removed, only().project]).toEqual([removed, project]);
    at.e.cleanup();
  }
});

test("the project of a card is asked of the vault of its session, not of the one that is looking", async () => {
  for (const [settings, project, looking] of [
    [{}, "shop", null],
    [{ standIn: true }, null, "/vault/other"],
  ] as const) {
    const at = setup();
    at.repository.write("packages/shop/port.ts", "old");
    linkProject(at.repository.path("packages/shop"), at.e.vault);
    at.session.ask("fix the port of the shop");
    at.session.edit(at.repository, "packages/shop/port.ts");
    // oxlint-disable-next-line no-await-in-loop -- one store after the other
    await at.session.event("prompt", {
      settings: { vault: at.e.vault, config: "config", ...settings },
    });
    at.clock.tick(HOUR);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await otherEvent({ vault: looking }, at.clock);
    expect(only().project ?? null).toBe(project);
    at.e.cleanup();
  }
});

test("a card with an open child is not closed; it is once the child is", async () => {
  const at = setup();
  await worked(at);
  await at.session.event("turn-over");
  const parent = only().identity;
  const request = "write the page about the port";
  capture(at.e.vault, [captured("request", request)]);
  const child = cards()[1];
  ok(at.e.vault, { action: "edit", id: child!.identity, parent });
  expect(cards()[0]!.openChildren).toEqual([child!.id]);
  at.repository.commit("fix: the port", ["a.ts"]);
  expect((await at.session.event("turn-over")).failed).toEqual([]);
  expect(cards()[0]!.column).toBe("doing");
  expect((await at.session.event("end")).failed).toEqual([]);
  expect([cards()[0]!.column, cards()[0]!.notes.map((note) => note.remainder)]).toEqual([
    "todo",
    ["the session ended and a child card is open"],
  ]);
  ok(at.e.vault, { action: "close", id: child!.identity, reason: "done" });
  at.clock.tick(HOUR);
  await otherEvent(at.e, at.clock);
  expect(cards()[0]!.column).toBe("done");
});

type Host = ReturnType<typeof observedContext>["host"];
/** A host that has read `what` and gives the answer when the test lets it go. */
function held(clock: Clock, what: "transcript" | "commits") {
  let letGo!: () => void;
  let reached!: () => void;
  const asked = new Promise<void>((resolve) => (reached = resolve));
  const free = new Promise<void>((resolve) => (letGo = resolve));
  const wait = async <T>(answer: T | Promise<T>): Promise<T> => {
    const read = await answer;
    reached();
    await free;
    return read;
  };
  const { host } = observedContext(clock);
  const slow: Host =
    what === "transcript"
      ? { ...host, readTranscript: (...args) => wait(host.readTranscript(...args)) }
      : {
          ...host,
          git: { ...REAL_GIT, commitsSince: (...args) => wait(REAL_GIT.commitsSince(...args)) },
        };
  return { host: slow, asked, letGo };
}

/** Change the one device record there is. */
function changeRecord(
  e: StoreEnv,
  change: (record: Record<string, Record<string, unknown>>) => unknown,
): void {
  const file = recordFile(e);
  writeFileSync(file, JSON.stringify(change(JSON.parse(deviceRecords(e)[0]!))));
}

/** The path of the first device record there is. */
function recordFile(e: StoreEnv): string {
  const state = join(e.parent, "state");
  const names = readdirSync(state, { recursive: true, encoding: "utf8" });
  return join(
    state,
    names.find((name) => /observed-work[\\/].+\.json$/.test(name))!,
  );
}

describe("a record that was not changed for seven days", () => {
  test("a session resumed then, with a turn longer than a minute, gets its card", async () => {
    const at = setup();
    at.session.ask("what does it do here");
    await at.session.event("end");
    at.clock.tick(8 * DAY);
    await worked(at);
    at.clock.tick(HOUR);
    await at.session.event("turn-over");
    expect(board()).toEqual([["fix the port in the settings", "doing"]]);
  });

  test("a session killed in its turn gets one last look: To do, or Done with the commit made since", async () => {
    for (const committed of [false, true]) {
      const at = setup();
      // oxlint-disable-next-line no-await-in-loop -- one store after the other
      await worked(at);
      if (committed) at.repository.commit("fix: the port", ["a.ts"]);
      at.clock.tick(8 * DAY);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await otherEvent(at.e, at.clock);
      expect([committed, only().column]).toEqual([committed, committed ? "done" : "todo"]);
      at.clock.tick(8 * DAY);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await otherEvent(at.e, at.clock);
      expect([committed, deviceRecords(at.e)]).toEqual([committed, []]);
      at.e.cleanup();
    }
  });

  test("git that never answers leaves no card in Doing: the last look takes it to To do", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    const { host } = observedContext(at.clock);
    const silent = (): never => {
      throw new Error("no answer");
    };
    const git = { readWorkCheckout: silent, commitsSince: silent, uncommittedPaths: silent };
    at.session.edit(at.repository, "b.ts");
    at.clock.tick(DAY);
    const early = await otherEvent(at.e, at.clock, { host: { ...host, git } });
    expect([early.failed.length, only().column]).toEqual([1, "doing"]);
    at.clock.tick(8 * DAY);
    await otherEvent(at.e, at.clock, { host: { ...host, git } });
    expect([only().column, said()]).toEqual([
      "todo",
      "the session ended and git gave no answer about its work",
    ]);
  });

  test("git that does not answer about work without a card yet: the last look is tried again", async () => {
    const at = setup();
    await worked(at);
    const { host } = observedContext(at.clock);
    const silent = (): never => {
      throw new Error("no answer");
    };
    const git = { readWorkCheckout: silent, commitsSince: silent, uncommittedPaths: silent };
    at.clock.tick(8 * DAY);
    const first = await otherEvent(at.e, at.clock, { host: { ...host, git } });
    expect([first.failed.length, deviceRecords(at.e).length, board()]).toEqual([1, 1, []]);
    at.clock.tick(HOUR);
    await otherEvent(at.e, at.clock);
    expect(board()).toEqual([["fix the port in the settings", "todo"]]);
  });

  test("a worker killed before it moved the card to To do: the last look moves it", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    // What such a worker leaves: the end is read and the card noted as parked.
    changeRecord(at.e, ({ piece, ...record }) => ({
      ...record,
      idle: true,
      ended: at.clock.now,
      piece: { ...piece, parked: piece?.["worked"] },
    }));
    at.clock.tick(8 * DAY);
    await otherEvent(at.e, at.clock);
    expect(only().column).toBe("todo");
    at.clock.tick(8 * DAY);
    await otherEvent(at.e, at.clock);
    expect(deviceRecords(at.e)).toEqual([]);
  });

  test("a last look that lost its record to another worker leaves it to that one", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    at.clock.tick(8 * DAY);
    const first = held(at.clock, "transcript");
    const early = otherEvent(at.e, at.clock, { host: first.host });
    await first.asked;
    at.clock.tick(HOUR);
    const second = held(at.clock, "transcript");
    const late = otherEvent(at.e, at.clock, { host: second.host });
    await second.asked;
    first.letGo();
    expect((await early).failed).toEqual([]);
    second.letGo();
    await late;
    expect(only().column).toBe("todo");
    at.clock.tick(8 * DAY);
    await otherEvent(at.e, at.clock);
    expect(deviceRecords(at.e)).toEqual([]);
  });

  test("a last look that fails is tried again, and after seven days more the record goes", async () => {
    const at = setup();
    await worked(at);
    const { host } = observedContext(at.clock);
    const broken = { ...host, readTranscript: () => Promise.reject(new Error("no reading")) };
    for (const [days, left] of [
      [8, 1],
      [2, 1],
      [6, 0],
    ] as const) {
      at.clock.tick(days * DAY);
      // oxlint-disable-next-line no-await-in-loop -- one run after the other
      await otherEvent(at.e, at.clock, { host: broken });
      expect([days, deviceRecords(at.e).length]).toEqual([days, left]);
    }
  });
});

test("a record that cannot be removed or is damaged holds no other back", async () => {
  const at = setup();
  await at.session.event("prompt");
  const file = recordFile(at.e);
  const record = JSON.parse(deviceRecords(at.e)[0]!) as Record<string, unknown>;
  const settled = { ...record, idle: true, changed: 0, piece: null };
  // It expired, and a folder that is not empty stands where its file is to be removed.
  rmSync(file);
  mkdirSync(join(file, "x"), { recursive: true });
  writeFileSync(join(dirname(file), "1.json"), JSON.stringify(settled));
  writeFileSync(
    join(dirname(file), "0.json"),
    JSON.stringify({ ...settled, session: "s-0", piece: undefined }),
  );
  const other = new Session(at.e, at.clock, "s-2", at.repository.top);
  other.ask("fix the port in the settings");
  other.edit(at.repository);
  const answer = await other.event("turn-over");
  expect(answer.failed.map(({ session }) => session)).toEqual(["s-1"]);
  expect(board()).toEqual([["fix the port in the settings", "doing"]]);
});

test.each([
  ["strict", "open", []],
  ["open", "strict", [["fix the port in the settings", "doing"]]],
] as const)(
  "the messages of a session are judged by the settings it was captured under: %s ones, looked at under %s ones",
  async (own, looking, shownBoard) => {
    const at = setup();
    const { host } = observedContext(at.clock);
    const judging = {
      ...host,
      shownLines: async ({ vault }: { readonly vault: string }) =>
        vault === "strict" ? () => [] : host.shownLines({ vault, config: "" }),
    };
    const under = (vault: string) => ({ host: judging, settings: { vault, config: vault } });
    at.session.ask("fix the port in the settings");
    await at.session.event("prompt", under(own));
    at.session.edit(at.repository);
    at.clock.tick(HOUR);
    const other = new Session(at.e, at.clock, "s-2", at.repository.top);
    await other.event("prompt", under(looking));
    expect<unknown>(board()).toEqual(shownBoard);
  },
);

test.each(["noConfig", "noTree", "noSettings"] as const)(
  "an event whose settings are gone (%s) does not make earlier words readable; a session without them from its start is read",
  async (mark) => {
    const at = setup();
    const { host } = observedContext(at.clock);
    // The settings leave every message out, and without them nothing is.
    const judging = {
      ...host,
      shownLines: async (settings: ObservedContext["settings"]) =>
        settings[mark] === true ? host.shownLines(settings) : () => [],
    };
    const place = { vault: "own", config: "own" };
    const there = { host: judging, settings: place };
    const gone = { host: judging, settings: { ...place, [mark]: true as const } };
    // The second event comes within the minute: the request is read at the third one.
    await at.session.event("prompt", there);
    at.session.ask("fix the port in the settings");
    await at.session.event("prompt", there);
    at.session.edit(at.repository);
    await at.session.event("turn-over", gone);
    await at.session.event("end", gone);
    expect(board()).toEqual([]);
    const other = new Session(at.e, at.clock, "s-2", at.repository.top);
    other.ask("rename the field in the client");
    await other.event("prompt", gone);
    other.edit(at.repository, "b.ts");
    await other.event("turn-over", gone);
    expect(board()).toEqual([["rename the field in the client", "doing"]]);
    // Settings that are there are followed: they came after the session.
    other.commit(at.repository, "rename the field", ["b.ts"]);
    await other.event("turn-over", there);
    other.ask("and a second thing to do");
    other.edit(at.repository, "b.ts");
    await other.event("turn-over", there);
    await other.event("end", gone);
    expect(board()).toEqual([["rename the field in the client", "done"]]);
  },
);

describe("two workers, one of them judged dead while it runs", () => {
  test("the late one does not put its old record over the new one: a cancelled request stays without a card", async () => {
    const at = setup();
    await worked(at);
    // The first worker has read one turn.
    const { host, asked, letGo } = held(at.clock, "transcript");
    const late = at.session.event("turn-over", { host });
    await asked;
    // Meanwhile a second request is worked on, and another worker takes it in.
    at.session.ask("and now the second part");
    at.session.edit(at.repository, "b.ts");
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    ok(at.e.vault, { action: "close", id: only().identity, reason: "cancelled" });
    letGo();
    expect((await late).failed).toEqual([]);
    await at.session.event("turn-over");
    expect(cards().map((c) => c.closeReason)).toEqual(["cancelled"]);
  });

  test("the late one does not close the piece of work that came after its own", async () => {
    const at = setup();
    await worked(at);
    const { host, asked, letGo } = held(at.clock, "commits");
    const late = at.session.event("turn-over", { host });
    await asked;
    ok(at.e.vault, { action: "close", id: only().identity, reason: "cancelled" });
    at.session.ask("and now the second part");
    at.session.edit(at.repository, "b.ts");
    await at.session.event("end");
    letGo();
    expect((await late).failed).toEqual([]);
    at.repository.commit("feat: the second part", ["b.ts"]);
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    expect(cards().map((c) => c.closeReason)).toEqual(["cancelled", "done"]);
  });

  test("the late one does not forget that the card was parked: a question alone does not take it back", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    // One worker stands behind the read of git at the end of the session.
    const parking = held(at.clock, "commits");
    const parks = at.session.event("end", { host: parking.host });
    await parking.asked;
    // Another one begins its look, and the first parks the card meanwhile.
    at.clock.tick(60_000);
    const reading = held(at.clock, "transcript");
    const late = otherEvent(at.e, at.clock, { host: reading.host });
    await reading.asked;
    parking.letGo();
    await parks;
    expect(only().column).toBe("todo");
    reading.letGo();
    await late;
    at.session.ask("what does it do here");
    await at.session.event("turn-over");
    expect(only().column).toBe("todo");
  });

  test("an end reported while a look runs is kept, also when its own worker is stopped", async () => {
    const at = setup();
    await worked(at);
    const { host, asked, letGo } = held(at.clock, "transcript");
    at.clock.tick(60_000);
    const late = otherEvent(at.e, at.clock, { host });
    await asked;
    const stopped = { ...host, readTranscript: () => Promise.reject(new Error("stopped")) };
    await at.session.event("end", { host: stopped });
    letGo();
    await late;
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    expect(only().column).toBe("todo");
  });

  test("an event that comes while a look runs is not taken for seen", async () => {
    const at = setup();
    at.session.ask("what does it do here");
    await at.session.event("end");
    at.clock.tick(HOUR);
    const { host, asked, letGo } = held(at.clock, "transcript");
    const late = at.session.event("end", { host });
    await asked;
    // The session is resumed and killed inside its turn.
    await worked(at);
    letGo();
    await late;
    at.clock.tick(13 * HOUR);
    await otherEvent(at.e, at.clock);
    expect(board()).toEqual([["fix the port in the settings", "todo"]]);
  });
});

describe("one budget for what git is asked", () => {
  /** A git that takes `each` of a clock of its own and answers only within its limit. */
  function slowGit(each: number) {
    const given: number[] = [];
    let taken = 0;
    const now = performance.now.bind(performance);
    clockSpy = spyOn(performance, "now").mockImplementation(() => now() + taken);
    const slow =
      <A extends unknown[], R>(read: (...args: A) => R) =>
      (...args: A): R => {
        const { timeoutMs } = args.at(-1) as { timeoutMs: number };
        given.push(timeoutMs);
        taken += Math.min(each, timeoutMs);
        if (each >= timeoutMs) throw new Error("no answer");
        return read(...args);
      };
    const git: ObservedGit = {
      readWorkCheckout: slow(REAL_GIT.readWorkCheckout),
      commitsSince: slow(REAL_GIT.commitsSince),
      uncommittedPaths: slow(REAL_GIT.uncommittedPaths),
    };
    return { git, given };
  }
  let clockSpy: { mockRestore(): void } | undefined;
  afterEach(() => clockSpy?.mockRestore());

  test("a look whose second read finds the time used up moves nothing", async () => {
    const at = setup();
    await worked(at);
    at.repository.commit("fix: the port", ["a.ts"]);
    const { host } = observedContext(at.clock);
    const { git, given } = slowGit(29_995);
    const answer = await at.session.event("end", { host: { ...host, git } });
    expect([answer.failed.map((f) => f.reason), given.length]).toEqual([
      ["GitBudgetSpentError"],
      1,
    ]);
    expect(only().column).toBe("doing");
    at.clock.tick(60_000);
    await otherEvent(at.e, at.clock);
    expect(only().column).toBe("done");
  });

  test("a git that hangs in the first half of a last look leaves no card in Doing", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    at.session.ask("and commit it");
    at.session.commit(at.repository, "fix: the port");
    at.clock.tick(8 * DAY);
    const { host } = observedContext(at.clock);
    const { git, given } = slowGit(Number.POSITIVE_INFINITY);
    const answer = await otherEvent(at.e, at.clock, { host: { ...host, git } });
    expect([given.length, answer.failed, only().column, said()]).toEqual([
      1,
      [],
      "todo",
      "the session ended and git gave no answer about its work",
    ]);
  });

  test("a caller with less time gives git less, never more; with none left only the event is kept", async () => {
    const at = setup();
    await worked(at);
    const { host } = observedContext(at.clock);
    const { git, given } = slowGit(1);
    const spent = await at.session.event("turn-over", { host: { ...host, git }, gitBudgetMs: 0 });
    expect([spent.looked, spent.postponed, given, board()]).toEqual([0, 1, [], []]);
    await at.session.event("turn-over", { host: { ...host, git }, gitBudgetMs: 5_000 });
    expect(given[0]! > 4_000 && given[0]! <= 5_000).toBe(true);
    expect(only().column).toBe("doing");
    const before = given.length;
    await at.session.event("turn-over", { host: { ...host, git }, gitBudgetMs: 90_000 });
    expect(given[before]! > 29_000 && given[before]! <= 30_000).toBe(true);
  });

  test("each read gets what those before it left; used up, nothing moves, and the next run begins with the others", async () => {
    const at = setup();
    // A repository for each: what git said of one is not asked again in a run.
    for (const id of ["m-1", "m-2", "m-3"]) {
      const repository = new Repository(at.e, at.clock, id);
      const session = new Session(at.e, at.clock, id, repository.top);
      session.ask(`the task of ${id}`);
      // oxlint-disable-next-line no-await-in-loop -- one session after the other
      await session.event("prompt");
      session.edit(repository);
    }
    at.clock.tick(HOUR);
    const { host } = observedContext(at.clock);
    const { git, given } = slowGit(20_000);
    const first = await otherEvent(at.e, at.clock, { host: { ...host, git } });
    expect(given.map((ms) => Math.ceil(ms / 10_000))).toEqual([3, 1]);
    expect([first.made.length, first.looked, first.postponed]).toEqual([1, 2, 1]);
    expect(first.failed.map((f) => f.session)).toEqual(["m-2"]);
    expect(cards()).toHaveLength(1);
    // The session that got no look is the first one now, before the one that got no answer.
    at.clock.tick(60_000);
    const second = await otherEvent(at.e, at.clock);
    expect([second.failed, second.made.length]).toEqual([[], 2]);
    expect(cards().map((c) => c.title)).toEqual([
      "the task of m-1",
      "the task of m-3",
      "the task of m-2",
    ]);
  });
});

describe("observed work stays on the device", () => {
  test("without the private partition and below local reach nothing is written", async () => {
    const at = setup({ partitions: ["shared"] });
    await worked(at);
    await at.session.event("turn-over");
    expect(deviceRecords(at.e)).toEqual([]);
    env!.cleanup();
    const held = setup();
    await withPrivateWithheld(true, async () => {
      await worked(held);
      await held.session.event("turn-over");
    });
    expect([deviceRecords(held.e), board()]).toEqual([[], []]);
  });

  test("with board.capture off nothing is observed, and with it on again the work is", async () => {
    const at = setup();
    await setBoardCapture(at.e, "off");
    await worked(at);
    const answer = await at.session.event("turn-over");
    expect([answer.looked, deviceRecords(at.e), board()]).toEqual([0, [], []]);
    await setBoardCapture(at.e, "on");
    at.clock.tick(HOUR);
    at.session.ask("fix the port again");
    at.session.edit(at.repository);
    await at.session.event("turn-over");
    expect(board()).toEqual([["fix the port again", "doing"]]);
  });

  test("what is asked while board.capture is off is not observed later either", async () => {
    const at = setup();
    await worked(at);
    await setBoardCapture(at.e, "off");
    at.session.ask("a thing nobody is to see");
    await at.session.event("prompt");
    expect(deviceRecords(at.e)).toEqual([]);
    at.session.edit(at.repository, "b.ts");
    at.clock.tick(HOUR);
    await setBoardCapture(at.e, "on");
    await at.session.event("turn-over");
    expect(board()).toEqual([]);
  });

  test.skipIf(IS_WINDOWS)("a record is 0600 in a 0700 folder (POSIX only)", async () => {
    const at = setup();
    await at.session.event("prompt");
    const state = join(at.e.parent, "state");
    const file = readdirSync(state, { recursive: true, encoding: "utf8" }).find((name) =>
      /observed-work\/.+\.json$/.test(name),
    )!;
    const mode = (path: string): number => statSync(path).mode & 0o777;
    expect([mode(join(state, dirname(file))), mode(join(state, file))]).toEqual([0o700, 0o600]);
  });

  test("a record goes seven days after its last change", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("end");
    expect(deviceRecords(at.e)).toHaveLength(1);
    at.clock.tick(8 * DAY);
    await otherEvent(at.e, at.clock);
    expect(deviceRecords(at.e)).toEqual([]);
    expect(only().column).toBe("todo");
  });

  test("a git that does not answer: named, nothing kept, and the next run makes the card", async () => {
    const at = setup();
    await worked(at);
    class NoAnswer extends Error {
      override readonly name = "NoAnswer";
    }
    const git: ObservedGit = {
      ...REAL_GIT,
      readWorkCheckout: () => {
        throw new NoAnswer("zq");
      },
    };
    const { host } = observedContext(at.clock);
    const answer = await at.session.event("turn-over", { host: { ...host, git } });
    expect(answer.failed).toEqual([{ session: "s-1", reason: "NoAnswer" }]);
    expect(board()).toEqual([]);
    await at.session.event("turn-over");
    expect(board()).toEqual([["fix the port in the settings", "doing"]]);
  });

  test("a checkout behind a link and a folder that a tool names through it", async () => {
    const at = setup();
    const link = join(at.e.parent, "link");
    symlinkSync(at.repository.top, link, "junction");
    at.session.cwd = link;
    at.session.ask("fix the port in the settings");
    await at.session.event("prompt");
    at.session.call("Write", { file_path: join(link, "sub", "n.ts") }, "ok", () => {
      mkdirSync(join(link, "sub"), { recursive: true });
      writeFileSync(join(link, "sub", "n.ts"), "new");
    });
    at.repository.commit("new file", ["sub/n.ts"]);
    await at.session.event("turn-over");
    expect(board()).toEqual([["fix the port in the settings", "done"]]);
  });

  test("a card from observed work is a capture for the board's health line", async () => {
    const at = setup();
    await worked(at);
    await at.session.event("turn-over");
    const { captureHealth } = await openBoard().health();
    const madeAt = new Date(only().createdMs);
    const health = captureHealth(at.e.vault, {
      source: OWN_STORE,
      reach: TRANSPORT_REACH.local,
      now: madeAt,
    });
    expect(health.lastCapture).toBe(madeAt.toISOString().slice(0, 10));
  });
});
