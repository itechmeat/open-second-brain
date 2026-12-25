/**
 * Cards from observed work (change board-observed-work; spec
 * board-observed-work). Every test runs the group as a worker does after a
 * captured event: a real transcript, a real repository, the real board.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { openBoard, type ObservedGit } from "../../../src/core/board/index.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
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

  test("the folder of the work is gone when the session ends: To do, and the note says so", async () => {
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
    const health = captureHealth(at.e.vault, {
      source: OWN_STORE,
      reach: TRANSPORT_REACH.local,
      now: new Date(),
    });
    expect(health.lastCapture).toBe(new Date().toISOString().slice(0, 10));
  });
});
