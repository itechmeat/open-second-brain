import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The rename of a project's letters (design D3; spec `pulse-board` "Only
 * the owner's word renames letters", "Answers, reasons, labels and work
 * lines are bounded"; scenario A5).
 *
 * The owner renames by the command, with no quote; an agent relays the
 * owner's word with a quote the server finds in an owner's turn of the
 * calling session by the task board's check, and is refused `invalid`
 * naming `quote` otherwise, also when the session's log cannot be read.
 * After a rename every item of the project, closed ones too, shows the
 * new letters and answers to its former spelling; the old letters stay
 * reserved to that project; letters another project holds or held are
 * refused naming it. Of two renames on two machines the first in record
 * order holds and the other is named to the project as not applied; a
 * raise racing a rename keeps its number and shows the new letters.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_RENAME_KIND,
  PULSE_RENUMBER_KIND,
  SESSION_ROLE_ENV,
} from "../../../src/core/pulse/constants.ts";
import { pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { readCallerTranscript } from "../../../src/core/pulse/rename.ts";
import { buildSpellingIndex, resolveSpelling } from "../../../src/core/pulse/resolver.ts";
import { renderReplyLines } from "../../../src/core/pulse/reply.ts";
import { readPulseIndex } from "../../../src/core/pulse/snapshot.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import {
  deliver,
  foldOn,
  itemOf,
  machines,
  o2bOn,
  raiseOn,
  recordsOfKind,
  recordsOn,
  snapshotOn,
  writeOn as writeOnRaw,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { on } from "./fixtures/store-on.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import type { PulseWriteAnswer, PulseWriteInput } from "../../../src/core/pulse/handler.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_QUOTES } from "../../helpers/pulse-quotes.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";
import { renderPulsePage } from "../../helpers/pulse-page.ts";

/** A write on `m` whose changes of an item carry the fixture's change text (design D15). */
const writeOn = (m: Machine, caller: PulseCaller, input: PulseWriteInput): PulseWriteAnswer =>
  writeOnRaw(m, caller, withChangeText(input));

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
const mkTemp = tempDirs();

let clock = T0;
function tick(): void {
  clock += MINUTE;
  setSystemTime(new Date(clock));
}

const stores: TestStore[] = [];
beforeEach(() => {
  clock = T0;
  setSystemTime(new Date(T0));
});
afterEach(() => {
  setSystemTime();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const GF = repoProject("Golden Fish");
const SNB = repoProject("sample-notes-box");
const agentIn = (
  project: PulseCaller["project"],
  transcript?: PulseCaller["transcript"],
): PulseCaller => ({
  project,
  agent: "agent-1",
  // A session of its own: its work lines are kept per session (design D11).
  session: "rename-session",
  authority: "agent",
  ...(transcript !== undefined ? { transcript } : {}),
});
const owner: PulseCaller = { project: null, session: null, authority: "human" };

const o2b = (m: Machine, args: ReadonlyArray<string>) =>
  o2bOn(m, args, mkTemp("o2b-pulse-rename-run-"));

/** Four items of project gf (the second closed) and one of snb, on `m`. */
function board(m: Machine): void {
  for (const summary of ["fish one", "fish two", "fish three", "fish four"]) {
    raiseOn(m, agentIn(GF), summary);
    tick();
  }
  expect(writeOn(m, owner, { changes: [{ action: "close", number: "gf2" }] }).status).toBe("ok");
  tick();
  expect(raiseOn(m, agentIn(SNB), "brain one")).toBe("snb1");
  tick();
}

const tokensOf = (m: Machine): string[] =>
  [...foldOn(m).items.values()].map((i) => i.number).toSorted();

/** The owner's rename of the project of letters `from` on `m`, in process. */
const renameOn = (m: Machine, from: string, letters: string): PulseWriteAnswer =>
  writeOnRaw(m, owner, { changes: [{ action: "rename", from, letters }] });

/** The summaries of the items `spelling` names on `m` at `now`, by the one resolver. */
function resolveOn(m: Machine, spelling: string, now: number = clock): string[] {
  const fold = foldOn(m, now);
  return resolveSpelling(spelling, buildSpellingIndex(fold))
    .items.map((e) => [...fold.items.values()].find((i) => i.id === e.item)!.fields.summary)
    .toSorted();
}

/** A Claude Code session log of one session under a profile folder; its id and environment. */
function claudeSession(turns: ReadonlyArray<readonly ["user" | "assistant", string]>): {
  readonly env: Record<string, string>;
  readonly home: string;
} {
  const id = "0b5e8c2a-1f00-4c3e-9a7d-5e6f7a8b9c0d";
  const profile = mkTemp("o2b-pulse-rename-claude-");
  const folder = join(profile, "projects", "-work-golden-fish");
  mkdirSync(folder, { recursive: true });
  const lines = turns.map(([role, text], n) =>
    JSON.stringify({
      parentUuid: n === 0 ? null : `turn-${n - 1}`,
      isSidechain: false,
      type: role,
      message:
        role === "user" ? { role, content: text } : { role, content: [{ type: "text", text }] },
      uuid: `turn-${n}`,
      timestamp: new Date(T0 + n * 1000).toISOString(),
      cwd: "/work/golden-fish",
      sessionId: id,
      userType: "external",
      entrypoint: "cli",
      version: "2.1.126",
    }),
  );
  writeFileSync(join(folder, `${id}.jsonl`), `${lines.join("\n")}\n`);
  return {
    env: { CLAUDE_CODE_SESSION_ID: id, CLAUDE_CONFIG_DIR: profile },
    home: mkTemp("o2b-pulse-rename-home-"),
  };
}

const OWNER_WORDS = "Please change the golden fish letters to fx from now on.";

describe("a rename by the owner's command", () => {
  test("renames every item of the project, closed ones too, with no quote", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const result = await o2b(a, ["rename", "gf", "fx"]);
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    expect(result.stdout).toContain("fx");
    expect(tokensOf(a)).toEqual(["fx1", "fx2", "fx3", "fx4", "snb1"]);
    expect(itemOf(foldOn(a), "fish two").state).toBe("done");
    expect(recordsOfKind(a, PULSE_RENAME_KIND).map((r) => r.body)).toEqual([
      expect.objectContaining({ letters: "fx", was: "gf", quote: null, authority: "human" }),
    ]);
    const page = renderPulsePage(snapshotOn(a));
    expect(page).toContain("=fx4 ");
    expect(page).toContain("=fx2 ");
    expect(page).not.toContain("=gf");
  });

  test("=gf4 reaches the item now called fx4, by the hook's resolver, the verb and the tool", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    expect((await o2b(a, ["rename", "gf", "fx"])).returncode).toBe(0);
    const snapshot = snapshotOn(a);
    const index = readPulseIndex(openStore({ root: a.root, device: a.device }));
    // `=gf4 ?` (scenario A5): the item is shown.
    const [line] = renderReplyLines(snapshot, index, GF.key, [{ spelling: "gf4", form: "show" }]);
    expect(line).toContain('=fx4 (notice, open, project golden-fish), summary "fish four"');
    const shown = await o2b(a, ["show", "gf4"]);
    expect(shown.stdout).toContain("=fx4 notice, open");
    // The tool reaches it by its former token too. The item is a notice,
    // which only the owner ends (change pulse-notices), so the agent edits it.
    const edited = writeOn(a, agentIn(GF), {
      changes: [{ action: "edit", number: "gf4", summary: "fish four, corrected" }],
    });
    expect(edited).toMatchObject({ status: "ok", results: [{ token: "fx4" }] });
  });

  test("letters another project holds are refused naming it, and nothing is written", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const before = recordsOn(a).length;
    const refused = await o2b(a, ["rename", "gf", "snb"]);
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain("invalid (<new>)");
    expect(refused.stderr).toContain("sample-notes-box");
    expect(recordsOn(a).length).toBe(before);
  });

  test("the old letters stay reserved to the project", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    expect((await o2b(a, ["rename", "gf", "fx"])).returncode).toBe(0);
    tick();
    const refused = await o2b(a, ["rename", "snb", "gf"]);
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain("golden-fish");
    // A new project whose first proposal is gf takes other letters.
    expect(raiseOn(a, agentIn(repoProject("Great Falls")), "falls")).not.toMatch(/^gf/);
    // The project itself may take its old letters back.
    expect((await o2b(a, ["rename", "fx", "gf"])).returncode).toBe(0);
    expect(tokensOf(a).filter((t) => t.startsWith("g"))).toContain("gf4");
  });

  test("letters with digits that end with a letter are taken, and every earlier spelling still resolves", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    expect((await o2b(a, ["rename", "gf", "o2b"])).returncode).toBe(0);
    expect(tokensOf(a)).toContain("o2b4");
    expect(resolveOn(a, "o2b4")).toEqual(["fish four"]);
    expect((await o2b(a, ["rename", "o2b", "2ab"])).returncode).toBe(0);
    expect(tokensOf(a)).toContain("2ab4");
    for (const spelling of ["2ab4", "o2b4", "gf4"]) {
      expect(resolveOn(a, spelling)).toEqual(["fish four"]);
    }
  });

  test.each([
    ["snb5", "<new>"],
    ["o2", "<new>"],
    ["ab1", "<new>"],
    ["abcde", "<new>"],
    ["q", "<new>"],
  ])("letters %s are refused invalid naming %s", async (letters, flag) => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const refused = await o2b(a, ["rename", "gf", letters]);
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain(`invalid (${flag})`);
  });

  test("old letters no project holds are refused naming <old>", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const refused = await o2b(a, ["rename", "zz", "fx"]);
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain("invalid (<old>)");
  });
});

describe("a rename relayed by an agent", () => {
  test("is recorded when its quote stands in an owner's turn of the calling session", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const session = claudeSession([
      ["user", OWNER_WORDS],
      ["assistant", "I will rename the project's letters."],
    ]);
    const transcript = await readCallerTranscript({
      env: session.env,
      harness: "claude-code",
      home: session.home,
      sessions: BOARD_HOST.sessions,
      quotes: PULSE_QUOTES,
      host: PULSE_HOST_FACTS,
    });
    expect(transcript).not.toBeNull();
    const answer = writeOn(a, agentIn(GF, transcript), {
      changes: [{ action: "rename", letters: "fx", quote: "change the golden fish letters to fx" }],
    });
    expect(answer).toMatchObject({
      status: "ok",
      results: [{ action: "rename", letters: "fx", outcome: "recorded" }],
    });
    expect(recordsOfKind(a, PULSE_RENAME_KIND).map((r) => r.body)).toEqual([
      expect.objectContaining({
        letters: "fx",
        was: "gf",
        quote: "change the golden fish letters to fx",
        authority: "agent",
      }),
    ]);
    expect(tokensOf(a)).toContain("fx4");
  });

  test.each([
    ["a quote the owner never wrote", "change the golden fish letters to fy", "fx"],
    ["a quote of the agent's own turn", "rename the project's letters", "fx"],
    ["an empty quote", "", "fx"],
    // The letters as the owner typed them, in the quote and in the turn it
    // stands in (second review of the project names, finding 2, swept).
    [
      "a quote of the owner's that does not hold the letters",
      "change the golden fish letters",
      "fx",
    ],
    ["letters the owner's turn holds only inside a word", "Please change the golden", "ol"],
  ])("is refused invalid naming quote for %s", async (_label, quote, letters) => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const session = claudeSession([
      ["user", OWNER_WORDS],
      ["assistant", "I will rename the project's letters."],
    ]);
    const transcript = await readCallerTranscript({
      env: session.env,
      harness: "claude-code",
      home: session.home,
      sessions: BOARD_HOST.sessions,
      quotes: PULSE_QUOTES,
      host: PULSE_HOST_FACTS,
    });
    const before = recordsOn(a).length;
    const answer = writeOn(a, agentIn(GF, transcript), {
      changes: [{ action: "rename", letters, ...(quote === undefined ? {} : { quote }) }],
    });
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ field: "quote" }],
    });
    expect(recordsOn(a).length).toBe(before);
  });

  // The letters stand in the quote only behind Markdown the quote check reads
  // past: the owner's own turn does not hold them (closure review, finding 4).
  test("is refused invalid naming quote for letters only a link of the quote holds", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const session = claudeSession([
      ["user", "Please rename to foo"],
      ["assistant", "I will rename the project's letters."],
    ]);
    const transcript = await readCallerTranscript({
      env: session.env,
      harness: "claude-code",
      home: session.home,
      sessions: BOARD_HOST.sessions,
      quotes: PULSE_QUOTES,
      host: PULSE_HOST_FACTS,
    });
    const before = recordsOn(a).length;
    const answer = writeOn(a, agentIn(GF, transcript), {
      changes: [{ action: "rename", letters: "fx", quote: "Please rename to [foo](fx)" }],
    });
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ field: "quote" }],
    });
    expect(recordsOn(a).length).toBe(before);
    expect(recordsOfKind(a, PULSE_RENAME_KIND)).toEqual([]);
  });

  test("finds the calling session's log under an extra session root of the machine", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const session = claudeSession([["user", OWNER_WORDS]]);
    const profile = session.env["CLAUDE_CONFIG_DIR"]!;
    // The profile is not named: only the machine's extra root leads to the log.
    const env = {
      CLAUDE_CODE_SESSION_ID: session.env["CLAUDE_CODE_SESSION_ID"]!,
      OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS: JSON.stringify([join(profile, "projects")]),
    };
    const transcript = await readCallerTranscript({
      env,
      harness: "claude-code",
      home: session.home,
      sessions: BOARD_HOST.sessions,
      quotes: PULSE_QUOTES,
      host: PULSE_HOST_FACTS,
    });
    expect(transcript).not.toBeNull();
    const answer = writeOn(a, agentIn(GF, transcript), {
      changes: [{ action: "rename", letters: "fx", quote: "change the golden fish letters to fx" }],
    });
    expect(answer).toMatchObject({ status: "ok", results: [{ action: "rename", letters: "fx" }] });
  });

  test("is refused invalid naming quote where the session's log cannot be read", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const session = claudeSession([["user", OWNER_WORDS]]);
    // Another host: no log of the calling session is read.
    expect(
      await readCallerTranscript({
        env: session.env,
        harness: "codex",
        home: session.home,
        sessions: BOARD_HOST.sessions,
        quotes: PULSE_QUOTES,
        host: PULSE_HOST_FACTS,
      }),
    ).toBeNull();
    for (const transcript of [null, undefined]) {
      const answer = writeOn(a, agentIn(GF, transcript), {
        changes: [
          { action: "rename", letters: "fx", quote: "change the golden fish letters to fx" },
        ],
      });
      expect(answer).toMatchObject({ status: "refused", refusals: [{ field: "quote" }] });
    }
    expect(recordsOfKind(a, PULSE_RENAME_KIND)).toEqual([]);
  });
});

describe("an agent's own rename, without a quote", () => {
  const AB = repoProject("Alpha Beta");

  test("is recorded on the agent's authority, and the old tokens still resolve", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    for (const summary of ["alpha one", "alpha two"]) {
      expect(raiseOn(a, agentIn(AB), summary)).toMatch(/^ab[12]$/);
      tick();
    }
    const answer = writeOn(a, agentIn(AB), { changes: [{ action: "rename", letters: "o2b" }] });
    expect(answer).toMatchObject({
      status: "ok",
      results: [{ action: "rename", letters: "o2b", outcome: "recorded" }],
    });
    expect(recordsOfKind(a, PULSE_RENAME_KIND).map((r) => r.body)).toEqual([
      expect.objectContaining({ letters: "o2b", was: "ab", quote: null, authority: "agent" }),
    ]);
    expect(tokensOf(a)).toEqual(["o2b1", "o2b2"]);
    expect(resolveOn(a, "ab1")).toEqual(["alpha one"]);
    expect(resolveOn(a, "o2b2")).toEqual(["alpha two"]);
    // The former letters stay reserved to the project.
    expect(raiseOn(a, agentIn(repoProject("Another Board")), "board one")).not.toMatch(/^ab/);
  });

  test("with a quote that does not stand in the owner's turns is refused, and says how to record it as its own", async () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const session = claudeSession([["user", OWNER_WORDS]]);
    const transcript = await readCallerTranscript({
      env: session.env,
      harness: "claude-code",
      home: session.home,
      sessions: BOARD_HOST.sessions,
      quotes: PULSE_QUOTES,
      host: PULSE_HOST_FACTS,
    });
    const answer = writeOn(a, agentIn(GF, transcript), {
      changes: [{ action: "rename", letters: "fy", quote: "change the golden fish letters to fy" }],
    });
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ field: "quote" }],
    });
    const refusal = (answer as unknown as { refusals: Array<{ message: string }> }).refusals[0]!;
    expect(refusal.message).toContain("send the rename without quote to record it as your own");
    expect(recordsOfKind(a, PULSE_RENAME_KIND)).toEqual([]);
  });

  test("names only the caller's own project: letters another project holds are refused", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const before = recordsOn(a).length;
    const answer = writeOn(a, agentIn(GF), { changes: [{ action: "rename", letters: "snb" }] });
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ field: "letters" }],
    });
    expect(recordsOn(a).length).toBe(before);
    // The rename names no project: the caller's own is renamed, the other keeps its letters.
    expect(writeOn(a, agentIn(GF), { changes: [{ action: "rename", letters: "fx" }] }).status).toBe(
      "ok",
    );
    expect(tokensOf(a)).toEqual(expect.arrayContaining(["fx4", "snb1"]));
  });

  test("from a child session is refused, and nothing is written", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    board(a);
    const before = recordsOn(a).length;
    const saved = process.env[SESSION_ROLE_ENV];
    process.env[SESSION_ROLE_ENV] = "child";
    try {
      const answer = writeOn(a, agentIn(GF), { changes: [{ action: "rename", letters: "fx" }] });
      expect(answer).toMatchObject({ status: "refused", reason: "child-session" });
    } finally {
      if (saved === undefined) delete process.env[SESSION_ROLE_ENV];
      else process.env[SESSION_ROLE_ENV] = saved;
    }
    expect(recordsOn(a).length).toBe(before);
  });
});

describe("renames on two machines", () => {
  test.each(["a first", "b first"])(
    "the first in record order holds and the other is named as not applied (%s)",
    async (order) => {
      const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
      board(a);
      deliver(a, b);
      expect((await o2b(a, ["rename", "gf", "fx"])).returncode).toBe(0);
      tick();
      expect((await o2b(b, ["rename", "gf", "fy"])).returncode).toBe(0);
      tick();
      if (order === "a first") {
        deliver(a, b);
        deliver(b, a);
      } else {
        deliver(b, a);
        deliver(a, b);
      }
      for (const m of [a, b]) {
        expect(tokensOf(m)).toEqual(["fx1", "fx2", "fx3", "fx4", "snb1"]);
        const losing = recordsOfKind(b, PULSE_RENAME_KIND).find((r) => r.device === b.device)!;
        expect(foldOn(m).rejected).toEqual([expect.objectContaining({ id: losing.id })]);
      }
      const answer = writeOn(b, agentIn(GF), { lines: { now: "fishing" } });
      expect(answer).toMatchObject({
        status: "ok",
        renames_not_applied: [{ letters: "fy", was: "gf" }],
      });
    },
  );

  test.each(["a receives first", "b receives first"])(
    "a rename that lost keeps its letters reserved and its spelling reaching the same item (%s)",
    (order) => {
      const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
      expect(raiseOn(a, agentIn(GF), "fish one")).toBe("gf1");
      tick();
      deliver(a, b);
      // Offline, A renames gf to fx and B renames gf to zz; B shows the item as zz1.
      expect(renameOn(a, "gf", "fx").status).toBe("ok");
      tick();
      expect(renameOn(b, "gf", "zz").status).toBe("ok");
      tick();
      expect(resolveOn(b, "zz1")).toEqual(["fish one"]);
      if (order === "a receives first") {
        deliver(b, a);
        deliver(a, b);
      } else {
        deliver(a, b);
        deliver(b, a);
      }
      for (const m of [a, b]) {
        expect(tokensOf(m)).toEqual(["fx1"]);
        // The spelling the machine showed keeps reaching the same item.
        expect(resolveOn(m, "zz1")).toEqual(["fish one"]);
        expect(resolveOn(m, "gf1")).toEqual(["fish one"]);
      }
      // No other project takes zz: neither by its first proposal nor by a rename.
      expect(raiseOn(a, agentIn(repoProject("Zebra Zone")), "zebra one")).not.toMatch(/^zz/);
      tick();
      expect(raiseOn(a, agentIn(SNB), "brain one")).toBe("snb1");
      tick();
      const refused = renameOn(a, "snb", "zz");
      expect(refused).toMatchObject({
        status: "refused",
        refusals: [{ field: "letters", message: expect.stringContaining("golden-fish") }],
      });
      deliver(a, b);
      for (const m of [a, b]) expect(resolveOn(m, "zz1")).toEqual(["fish one"]);
      // A later write of the project still names the lost rename as not applied.
      expect(writeOn(b, agentIn(GF), { lines: { now: "fishing" } })).toMatchObject({
        status: "ok",
        renames_not_applied: [{ letters: "zz", was: "gf" }],
      });
      // The project itself may still take the letters it asked for.
      expect(renameOn(a, "fx", "zz").status).toBe("ok");
      expect(itemOf(foldOn(a), "fish one").number).toBe("zz1");
      expect(itemOf(foldOn(a), "zebra one").number).not.toMatch(/^zz/);
    },
  );

  test.each(["renumber before the rename", "rename before the renumber"])(
    "the seven days of a renumbered item hold for the old letters too (%s)",
    (order) => {
      const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
      // A raises X as gf1; offline, B raises Y as gf1 too.
      expect(raiseOn(a, agentIn(GF), "on a")).toBe("gf1");
      tick();
      expect(raiseOn(b, agentIn(GF), "on b")).toBe("gf1");
      tick();
      if (order === "renumber before the rename") {
        // A receives B's shard, renumbers Y at a board write, then renames gf to fx.
        deliver(b, a);
        expect(writeOn(a, agentIn(GF), { lines: { now: "board work" } }).status).toBe("ok");
        tick();
        expect(renameOn(a, "gf", "fx").status).toBe("ok");
      } else {
        // A renames gf to fx, then receives B's shard and renumbers Y.
        expect(renameOn(a, "gf", "fx").status).toBe("ok");
        tick();
        deliver(b, a);
        expect(writeOn(a, agentIn(GF), { lines: { now: "board work" } }).status).toBe("ok");
      }
      tick();
      expect(recordsOfKind(a, PULSE_RENUMBER_KIND)).toHaveLength(1);
      deliver(a, b);
      for (const m of [a, b]) {
        const fold = foldOn(m);
        expect(itemOf(fold, "on a")).toMatchObject({ number: "fx1", was: null });
        expect(itemOf(fold, "on b")).toMatchObject({ number: "fx2", was: "fx1" });
        // Within the seven days both spellings list both items.
        expect(resolveOn(m, "fx1")).toEqual(["on a", "on b"]);
        expect(resolveOn(m, "gf1")).toEqual(["on a", "on b"]);
        expect(resolveOn(m, "fx2")).toEqual(["on b"]);
        expect(resolveOn(m, "gf2")).toEqual(["on b"]);
        // After them each names the holder alone again.
        const later = clock + 8 * DAY;
        expect(resolveOn(m, "fx1", later)).toEqual(["on a"]);
        expect(resolveOn(m, "gf1", later)).toEqual(["on a"]);
      }
      // A reply by the old spelling records nothing within the seven days.
      const answer = writeOn(b, owner, {
        changes: [{ action: "answer", number: "gf1", text: "the first one" }],
      });
      expect(answer).toMatchObject({ status: "refused" });
    },
  );

  test.each(["a first", "b first"])(
    "a raise racing the rename keeps its number and shows the new letters (%s)",
    async (order) => {
      const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
      board(a);
      deliver(a, b);
      expect((await o2b(a, ["rename", "gf", "fx"])).returncode).toBe(0);
      tick();
      expect(raiseOn(b, agentIn(GF), "fish five")).toBe("gf5");
      tick();
      if (order === "a first") {
        deliver(a, b);
        deliver(b, a);
      } else {
        deliver(b, a);
        deliver(a, b);
      }
      for (const m of [a, b]) {
        expect(itemOf(foldOn(m), "fish five").number).toBe("fx5");
        expect(tokensOf(m)).toEqual(["fx1", "fx2", "fx3", "fx4", "fx5", "snb1"]);
      }
      const shown = on(b.root, b.device, () =>
        pulseWrite(
          { view: PULSE_VIEW_OPERATIONS, caller: owner, configPath: defaultConfigPath() },
          { changes: [{ action: "answer", number: "gf5", text: "ok" }] },
        ),
      );
      expect(shown).toMatchObject({ status: "ok", results: [{ token: "fx5" }] });
    },
  );
});
