/**
 * The board's step in the dream pass, its parts one by one (task-board
 * WP12 12.2; design D8 the deterministic parts, "Quiet cards", "Fail
 * open", D6.7 item 7, D7.4, L7; spec board-dream "A quiet card raises a
 * question", "Deterministic board steps need no model", "Board work in the
 * dream fails open"; board-inbox, the expiry by the pass). The step inside
 * a whole pass: `dream-step-pass.test.ts`.
 *
 * Each test has one store environment; the clock is moved by days from
 * `T0` (`fixtures/dream.ts`).
 */
import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { chmodSync, cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import * as expire from "../../../src/core/board/expire.ts";
import {
  BOARD_STEP_FAILED,
  BOARD_TRIGGERS_WITHHELD,
  quietCardQuestions,
  runBoardDreamStep,
} from "../../../src/core/board/dream-step.ts";
import { readBoardFold } from "../../../src/core/board/read.ts";
import { readTriggers, transitionTrigger } from "../../../src/core/commitments/triggers/store.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { countOpens } from "../../helpers/read-counter.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { treeEntries } from "../../helpers/vault-digest.ts";
import { agentContext, ok, humanContext } from "./fixtures/actions.ts";
import {
  DAY,
  T0,
  claudeSession,
  dreamEnv,
  liveRequest,
  onDay,
  proposals,
  readsOf,
  type DreamEnv,
} from "./fixtures/dream.ts";
import { writeClaudeTranscript } from "./fixtures/intake.ts";
import { card, pledge, writeSource } from "./fixtures/projection.ts";
import { BOARD_FOLD, BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: DreamEnv | undefined;
const restores: Array<() => void> = [];
let locked: string[] = [];
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  for (const path of locked) chmodSync(path, 0o755);
  locked = [];
  setSystemTime();
  env?.e.cleanup();
  env = undefined;
});

const setup = (prefix: string): DreamEnv => {
  const d = (env = dreamEnv(prefix));
  writeSource(d.e.vault);
  return d;
};

/** One run of the step on `day`, as an owned brain's pass runs it. */
const step = (
  d: DreamEnv,
  day: number,
  over: Partial<Parameters<typeof runBoardDreamStep>[0]> = {},
) =>
  runBoardDreamStep({
    topics: BOARD_TOPICS,
    dream: TEST_DREAM,
    boardHost: BOARD_HOST,
    place: testPlace(),
    vault: d.e.vault,
    store: d.store(),
    nowMs: onDay(day).getTime(),
    owned: true,
    ...over,
  });

const stateOf = (d: DreamEnv, identity: string): string | null => {
  const read = readBoardFold(d.e.vault, { ...BOARD_FOLD, store: d.store() });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()].find((c) => c.identity === identity)?.state ?? null;
};

const cardIdOf = (d: DreamEnv, identity: string): string => {
  const read = readBoardFold(d.e.vault, { ...BOARD_FOLD, store: d.store() });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()].find((c) => c.identity === identity)!.id;
};

describe("expiry and quiet questions (12.2)", () => {
  test("an Inbox candidate past board.inbox_expiry_days is expired by the step", () => {
    const d = setup("o2b-dream-step-expiry-");
    const candidate = card(d.e.vault, "Old candidate", { column: "inbox", origin: "candidate" });
    expect(step(d, 31).warnings).toEqual([]);
    expect(stateOf(d, candidate)).toBe("expired");
  });

  test("a step with nothing to write looks at the store as often for nine cards as for two", () => {
    const d = setup("o2b-dream-step-looks-");
    const store = d.store();
    const looks = (): number =>
      countOpens("/store.json", () => expect(step(d, 1, { store }).warnings).toEqual([]));
    for (let i = 0; i < 2; i += 1) card(d.e.vault, `Card ${i}`);
    looks();
    const few = looks();
    for (let i = 2; i < 9; i += 1) card(d.e.vault, `Card ${i}`);
    looks();
    expect(few).toBeGreaterThan(0);
    expect(looks()).toBe(few);
  });

  test("a To do card quiet for 31 days gets one quiet proposal, its status unchanged; not asked the next day; after ack only after another full period", () => {
    const d = setup("o2b-dream-step-quiet-");
    const quiet = card(d.e.vault, "Quiet card");
    const id = cardIdOf(d, quiet);
    step(d, 30);
    expect(proposals(d.e)).toEqual([]);
    step(d, 31);
    expect(proposals(d.e)).toEqual([[id, "quiet"]]);
    expect(stateOf(d, quiet)).toBe("todo");
    step(d, 32);
    expect(proposals(d.e)).toEqual([[id, "quiet"]]);
    ok(d.e.vault, { action: "ack", id: quiet }, humanContext());
    step(d, 61);
    expect(proposals(d.e).length).toBe(1);
    step(d, 63);
    expect(proposals(d.e)).toEqual([
      [id, "quiet"],
      [id, "quiet"],
    ]);
    expect(stateOf(d, quiet)).toBe("todo");
  });

  test("activity after the question answers it: a move, an edit, a note with progress and a claim each drop the open quiet question, and a new quiet period starts at that record; a card with no activity keeps its question; an undo of an ack gives the question back", () => {
    const d = setup("o2b-dream-step-quiet-answered-");
    const moved = card(d.e.vault, "Moved card");
    const edited = card(d.e.vault, "Edited card");
    const noted = card(d.e.vault, "Noted card");
    const claimed = card(d.e.vault, "Claimed card");
    const still = card(d.e.vault, "Still card");
    const undone = card(d.e.vault, "Undone ack card");
    step(d, 31);
    expect(proposals(d.e).length).toBe(6);
    onDay(40);
    ok(d.e.vault, { action: "move", id: moved, column: "doing" }, humanContext());
    ok(d.e.vault, { action: "edit", id: edited, title: "Edited card again" }, humanContext());
    ok(d.e.vault, { action: "note", id: noted, progress: "called the bank" }, humanContext());
    ok(d.e.vault, { action: "claim", id: claimed }, agentContext());
    ok(d.e.vault, { action: "ack", id: undone }, humanContext());
    ok(d.e.vault, { action: "undo", id: undone }, humanContext());
    const pending = () =>
      quietCardQuestions(d.e.vault, {
        source: OWN_STORE,
        reach: TRANSPORT_REACH.local,
        now: onDay(40),
      }).map((q) => q.identity);
    expect(pending().toSorted()).toEqual([still, undone].toSorted());
    step(d, 41);
    expect(proposals(d.e).length).toBe(6);
    step(d, 70);
    expect(proposals(d.e).length).toBe(6);
    step(d, 71);
    const asked = proposals(d.e).slice(6);
    expect(asked.map(([cardId]) => cardId).toSorted()).toEqual(
      [moved, edited, noted, claimed].map((identity) => cardIdOf(d, identity)).toSorted(),
    );
    expect(asked.every(([, proposal]) => proposal === "quiet")).toBe(true);
    expect(stateOf(d, still)).toBe("todo");
  });

  test("a card deferred by condition is asked about; one deferred to a date, an Inbox card and a closed card are not", () => {
    const d = setup("o2b-dream-step-quiet-kinds-");
    const condition = card(d.e.vault, "Deferred by condition");
    ok(d.e.vault, { action: "defer", id: condition, condition: "after the move" }, humanContext());
    const dated = card(d.e.vault, "Deferred to a date");
    ok(d.e.vault, { action: "defer", id: dated, until: "2027-06-01" }, humanContext());
    card(d.e.vault, "Inbox card", { column: "inbox", origin: "candidate" });
    const closed = card(d.e.vault, "Closed card");
    ok(d.e.vault, { action: "close", id: closed, reason: "cancelled" }, humanContext());
    step(d, 31);
    expect(proposals(d.e).map(([cardId]) => cardId)).toEqual([cardIdOf(d, condition)]);
  });

  test("the quiet question at local reach carries the exact keep, defer and close commands; below local reach there is none", () => {
    const d = setup("o2b-dream-step-questions-");
    const quiet = card(d.e.vault, "Quiet card");
    step(d, 31);
    const now = onDay(31);
    expect(
      quietCardQuestions(d.e.vault, { source: OWN_STORE, reach: TRANSPORT_REACH.local, now }),
    ).toEqual([
      {
        identity: quiet,
        title: "Quiet card",
        keep: `o2b brain board ack ${quiet}`,
        defer: `o2b brain board defer ${quiet} --until 2026-12-01`,
        close: `o2b brain board close ${quiet} --reason cancelled`,
      },
    ]);
    expect(
      quietCardQuestions(d.e.vault, { source: OWN_STORE, reach: TRANSPORT_REACH.remote, now }),
    ).toEqual([]);
    expect(quietCardQuestions(d.e.vault, { source: OWN_STORE, now })).toEqual([]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "with this device's board shard unreadable no quiet proposal and no expiry; both on the first pass after it reads again (POSIX only)",
    () => {
      const d = setup("o2b-dream-step-unknown-");
      const candidate = card(d.e.vault, "Old candidate", { column: "inbox", origin: "candidate" });
      const quiet = card(d.e.vault, "Quiet card");
      const dir = join(d.e.storeRoot, "private", "board", "dev-a");
      const shards = readdirSync(dir).map((name) => join(dir, name));
      for (const shard of shards) chmodSync(shard, 0o000);
      locked.push(...shards);
      step(d, 31);
      for (const shard of shards) chmodSync(shard, 0o644);
      locked = [];
      expect(proposals(d.e)).toEqual([]);
      expect(stateOf(d, candidate)).toBe("inbox");
      step(d, 31.5);
      expect(stateOf(d, candidate)).toBe("expired");
      expect(proposals(d.e)).toEqual([[cardIdOf(d, quiet), "quiet"]]);
    },
  );
});

describe("the step works on this device's board only (design L7)", () => {
  test("a card of another device's board shard copied in gets no expiry, no quiet proposal and no quote-missing", async () => {
    const d = setup("o2b-dream-step-other-device-");
    card(d.e.vault, "Old candidate", { column: "inbox", origin: "candidate" });
    card(d.e.vault, "Quiet card");
    liveRequest(d.e.vault, "Rename the button", "rename the button please", "s-other");
    claudeSession(d.home, "s-other", [{ role: "user", text: "Something else entirely." }]);
    const reads = await readsOf(d);
    const own = join(d.e.storeRoot, "private", "board", "dev-a");
    cpSync(own, join(d.e.storeRoot, "private", "board", "dev-b"), { recursive: true });
    const { rmSync } = await import("node:fs");
    rmSync(own, { recursive: true });
    step(d, 31, { reads });
    expect(proposals(d.e)).toEqual([]);
    const read = readBoardFold(d.e.vault, { ...BOARD_FOLD, store: d.store() });
    if ("refused" in read) throw new Error("refused");
    expect(read.fold.cards.size).toBe(0);
  });
});

describe("relayed quotes are checked against the session's log (design D6.7 item 7)", () => {
  test("a relayed quote found in no turn adds quote-missing to the card, nothing moves; a found one writes nothing; neither is asked again", async () => {
    const d = setup("o2b-dream-step-relayed-");
    const missing = liveRequest(d.e.vault, "Rename the button", "rename the button please", "s-1");
    const found = liveRequest(d.e.vault, "Write the notes", "write the release notes", "s-2");
    claudeSession(d.home, "s-1", [{ role: "user", text: "Please fix the login page." }]);
    claudeSession(d.home, "s-2", [{ role: "user", text: "Now write the release notes for me." }]);
    const reads = await readsOf(d);
    expect([...reads.sessions.keys()].toSorted()).toEqual(["s-1", "s-2"]);
    expect(step(d, 1, { reads }).warnings).toEqual([]);
    expect(proposals(d.e)).toEqual([[cardIdOf(d, missing), "quote-missing"]]);
    expect([stateOf(d, missing), stateOf(d, found)]).toEqual(["todo", "todo"]);
    // The found quote stays relayed: no record of it.
    const read = readBoardFold(d.e.vault, { ...BOARD_FOLD, store: d.store() });
    if ("refused" in read) throw new Error("refused");
    const foundCard = [...read.fold.cards.values()].find((c) => c.identity === found)!;
    expect(foundCard.evidence.map((ev) => ev.entry.checked)).toEqual([false]);
    // The next pass, and a pass after the proposal was acknowledged: nothing more.
    step(d, 2, { reads });
    ok(d.e.vault, { action: "ack", id: missing }, humanContext());
    step(d, 3, { reads });
    expect(proposals(d.e).length).toBe(1);
  });

  test("through a real caller (o2b brain dream), with no reads handed in by a fixture: a relayed quote found in no turn of its log on this machine adds quote-missing (review of WP12, ruling 2)", async () => {
    const d = setup("o2b-dream-step-relayed-caller-");
    const missing = liveRequest(d.e.vault, "Rename the button", "rename the button please", "s-5");
    claudeSession(d.home, "s-5", [{ role: "user", text: "Please fix the login page." }]);
    const res = await runCli(["brain", "dream", "--vault", d.e.vault, "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: d.e.configPath },
    });
    expect(res.returncode).toBe(0);
    expect(proposals(d.e)).toEqual([[cardIdOf(d, missing), "quote-missing"]]);
  });

  test("two logs name one session: the quote is looked for in both, and found in the second is no quote-missing; a log of the session that cannot be read whole adds none either (review of WP12, ruling 6)", async () => {
    const d = setup("o2b-dream-step-relayed-two-logs-");
    const card2 = liveRequest(d.e.vault, "Rename the button", "rename the button please", "s-9");
    // The log named by the id holds no quote; a second log (a sub-agent's) names the same id.
    claudeSession(d.home, "s-9", [{ role: "user", text: "Please fix the login page." }]);
    writeClaudeTranscript(join(d.home, ".claude", "projects", "-p", "agent-sub.jsonl"), "s-9", [
      { role: "user", text: "Now rename the button please, and keep it short." },
    ]);
    const reads = await readsOf(d);
    expect(reads.sessions.get("s-9")?.logs.length).toBe(2);
    step(d, 1, { reads });
    expect(proposals(d.e)).toEqual([]);
    // A third log of the session that cannot be read whole: no verdict on the quote.
    const other = liveRequest(d.e.vault, "Water the plants", "water the plants today", "s-8");
    claudeSession(d.home, "s-8", [{ role: "user", text: "Something else entirely." }]);
    const partial = await readsOf(d);
    const s8 = partial.sessions.get("s-8")!;
    step(d, 2, {
      reads: { ...partial, sessions: new Map([["s-8", { ...s8, whole: false }]]) },
    });
    expect(proposals(d.e)).toEqual([]);
    step(d, 3, { reads: partial });
    expect(proposals(d.e)).toEqual([[cardIdOf(d, other), "quote-missing"]]);
    expect(stateOf(d, card2)).toBe("todo");
  });

  test("a quote found only in a turn the host inserted, or claimed as the user's in an assistant turn, is missing (the intake's own check)", async () => {
    const d = setup("o2b-dream-step-relayed-check-");
    const inserted = liveRequest(d.e.vault, "Rotate the keys", "rotate the deploy keys", "s-3");
    const wrongRole = liveRequest(
      d.e.vault,
      "Send the summary",
      "send the summary tomorrow",
      "s-4",
    );
    claudeSession(d.home, "s-3", [
      { role: "user", text: "Rotate the deploy keys now.", inserted: "meta" },
    ]);
    claudeSession(d.home, "s-4", [
      { role: "user", text: "Hello." },
      { role: "assistant", text: "I will send the summary tomorrow." },
    ]);
    step(d, 1, { reads: await readsOf(d) });
    const expected: Array<[string, string]> = [
      [cardIdOf(d, inserted), "quote-missing"],
      [cardIdOf(d, wrongRole), "quote-missing"],
    ];
    expect(proposals(d.e).toSorted()).toEqual(expected.toSorted());
  });

  test("a session whose log is not on this machine is not checked", async () => {
    const d = setup("o2b-dream-step-relayed-absent-");
    liveRequest(d.e.vault, "Rename the button", "rename the button please", "s-elsewhere");
    const reads = await readsOf(d);
    expect(reads.sessions.size).toBe(0);
    step(d, 1, { reads });
    expect(proposals(d.e)).toEqual([]);
  });
});

describe("due triggers and fail open (12.2)", () => {
  test("an owned brain raises the due trigger; an unbound one only on the view writer's device", () => {
    const d = setup("o2b-dream-step-triggers-");
    pledge(d.e.vault, "Send the signed form", "2026-10-02");
    step(d, 0, { owned: false });
    const due = () =>
      readTriggers(d.e.vault, { now: new Date(T0) }).records.filter((r) => r.kind === "board_due");
    expect(due()).toEqual([]);
    step(d, 0, { owned: true });
    expect(due().length).toBe(1);
  });

  test("an unreadable trigger page: the step raises nothing and warns board-triggers-withheld with the number of pages, no path and no title (review of WP12, ruling 3)", () => {
    const d = setup("o2b-dream-step-triggers-withheld-");
    pledge(d.e.vault, "Send the signed form", "2026-10-02");
    step(d, 0);
    const due = (day: number) =>
      readTriggers(d.e.vault, { now: onDay(day) }).records.filter((r) => r.kind === "board_due");
    const [first] = due(0);
    transitionTrigger(d.e.vault, first!.id, "act", { now: onDay(0) });
    // The acted page becomes unreadable as a trigger page: its key can no longer be seen.
    const dir = join(d.e.vault, "Brain", "triggers");
    const name = readdirSync(dir).find((n) => n.endsWith(".md"))!;
    const page = join(dir, name);
    writeFileSync(page, readFileSync(page, "utf8").replace("board_due", "board_overdue"));
    pledge(d.e.vault, "Return the library books", "2026-10-03");
    const result = step(d, 1);
    expect(result.warnings).toEqual([
      {
        code: BOARD_TRIGGERS_WITHHELD,
        message: "due-soon triggers not raised: 1 trigger page(s) could not be read",
      },
    ]);
    expect(due(1)).toEqual([]);
    const said = JSON.stringify(result);
    for (const absent of [name, dir, "Send the signed form", "Return the library books"]) {
      expect({ absent, found: said.includes(absent) }).toEqual({ absent, found: false });
    }
  });

  test("over a damaged clock the parts that write are named with the damage and the command that ends it, no path of this machine, and no record is written", () => {
    const d = setup("o2b-dream-step-clock-");
    card(d.e.vault, "Quiet card");
    card(d.e.vault, "Old candidate", { column: "inbox", origin: "candidate" });
    const store = d.store();
    writeFileSync(clockFilePath(store.deviceStateDir, store.device), "half a clo");
    const before = treeEntries(d.e.storeRoot);
    const result = step(d, 31);
    expect(result.warnings).toEqual(
      ["expiry", "quiet"].map((part) => ({
        code: BOARD_STEP_FAILED,
        message:
          `the board's ${part} step wrote nothing: the saved clock of this device is damaged; ` +
          "run `o2b store clock restore`",
      })),
    );
    expect(JSON.stringify(result)).not.toContain(store.deviceStateDir);
    expect(treeEntries(d.e.storeRoot)).toEqual(before);
  });

  test("when the first part throws an error quoting a transcript line, the later parts still run and the warning names the part and quotes nothing", () => {
    const d = setup("o2b-dream-step-fail-open-");
    const quiet = card(d.e.vault, "Quiet card");
    const line = "transcript line: please zqquotedzq the parser";
    const spy = spyOn(expire, "expireInbox").mockImplementation(() => {
      throw new Error(line);
    });
    restores.push(() => spy.mockRestore());
    const result = step(d, 31);
    expect(result.warnings).toEqual([
      {
        code: BOARD_STEP_FAILED,
        message: "the board's expiry step failed; the other board steps ran",
      },
    ]);
    expect(JSON.stringify(result)).not.toContain("zqquotedzq");
    expect(proposals(d.e)).toEqual([[cardIdOf(d, quiet), "quiet"]]);
  });

  test("with no reads handed over (no decision model and no agent needed) the deterministic parts run and no log is counted", () => {
    const d = setup("o2b-dream-step-no-reads-");
    card(d.e.vault, "Quiet card");
    const result = step(d, 31 + 1 / 24);
    expect(result).toEqual({ warnings: [], offeredLogs: 0, withheldLogs: 0 });
    expect(proposals(d.e).length).toBe(1);
    expect(DAY).toBe(86_400_000);
  });
});
