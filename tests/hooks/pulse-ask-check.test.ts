import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The pure parts of the end-of-turn ask check (`hooks/lib/pulse-ask-check.ts`,
 * change stale-session-after-update, design D7.2; spec `pulse-owner-asks`
 * "Each question line of the final message carries a token", "The
 * end-of-turn check states its limits and can be switched off"): which
 * lines of the final message ask a question, which of them name the token
 * of an open or answered item, and the text that continues the turn. The
 * hook that runs it is tested in `stop-log-guardrail.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_ASK_QUOTE_CHARS,
  pulseAskCheck,
  pulseAskText,
  questionLines,
  uncoveredQuestionLines,
} from "../../hooks/lib/pulse-ask-check.ts";
import { pulseRead, pulseWrite, type PulseCaller } from "../../src/core/pulse/handler.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { withSpokenText } from "../core/pulse/fixtures/change-text.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { ideographs, lettersOutsideLatin } from "../helpers/unicode-samples.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";
import { FAKE_DECISION_KEY } from "../helpers/fake-credentials.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";

/** The two ways out of a hit of the question-mark rule (the pulse ask rule). */
const WAYS =
  "Raise each with brain_pulse and name its token on that line when it is the owner's (an " +
  "irreversible or outward step, new scope, a real ambiguity); otherwise take the decision " +
  "yourself and do the step now. Never finish waiting for the owner's word.";

describe("question lines", () => {
  test("five question lines and one token give four uncovered lines", () => {
    const message = [
      "Done with the parser.",
      "Which schema should I keep?",
      "Should I merge the branch (=o2b4)?",
      "Do you want the old tests removed?",
      "",
      "1. Is the second option fine?",
      "Can I delete the fixtures?",
    ].join("\n");
    expect(questionLines(message)).toHaveLength(5);
    expect(uncoveredQuestionLines(message, ["o2b4"])).toEqual([
      "Which schema should I keep?",
      "Do you want the old tests removed?",
      "1. Is the second option fine?",
      "Can I delete the fixtures?",
    ]);
  });

  test("a token on another line covers nothing", () => {
    const message = "Raised =o2b4 for the schema.\nWhich schema should I keep?";
    expect(uncoveredQuestionLines(message, ["o2b4"])).toEqual(["Which schema should I keep?"]);
  });

  test("the token of no open or answered item covers nothing", () => {
    expect(uncoveredQuestionLines("Keep it (=o2b9)?", ["o2b4"])).toEqual(["Keep it (=o2b9)?"]);
  });

  test("a token covers with or without its reply sign, in any letter case, as a whole word", () => {
    expect(uncoveredQuestionLines("Keep it (o2b4)?", ["o2b4"])).toEqual([]);
    expect(uncoveredQuestionLines("Keep it, =O2B4?", ["o2b4"])).toEqual([]);
    expect(uncoveredQuestionLines("Keep it, see `=o2b4`?", ["o2b4"])).toEqual([]);
    // Part of a longer word is no token.
    expect(uncoveredQuestionLines("Keep o2b41?", ["o2b4"])).toEqual(["Keep o2b41?"]);
    expect(uncoveredQuestionLines("Keep xo2b4?", ["o2b4"])).toEqual(["Keep xo2b4?"]);
  });

  test("a token is a whole word on both sides, the underscore included", () => {
    expect(uncoveredQuestionLines("Keep o2b4_extra?", ["o2b4"])).toEqual(["Keep o2b4_extra?"]);
    expect(uncoveredQuestionLines("Keep =o2b4_extra?", ["o2b4"])).toEqual(["Keep =o2b4_extra?"]);
    expect(uncoveredQuestionLines("Keep extra_o2b4?", ["o2b4"])).toEqual(["Keep extra_o2b4?"]);
    expect(uncoveredQuestionLines("Is =12_b still open?", ["12"])).toEqual([
      "Is =12_b still open?",
    ]);
    // A letter outside the Latin script continues the word, as an accented one does.
    const beyond = `Keep o2b4${lettersOutsideLatin(1)[0]!}?`;
    expect(uncoveredQuestionLines(beyond, ["o2b4"])).toEqual([beyond]);
    expect(uncoveredQuestionLines("Keep éo2b4?", ["o2b4"])).toEqual(["Keep éo2b4?"]);
  });

  test("a reply-sign token anywhere after the question mark is that line's token", () => {
    expect(uncoveredQuestionLines("Continue? Item =invented.", ["o2b4"])).toEqual([
      "Continue? Item =invented.",
    ]);
    expect(uncoveredQuestionLines("Continue? (see =o2b9 for it)", ["o2b4"])).toEqual([
      "Continue? (see =o2b9 for it)",
    ]);
    expect(uncoveredQuestionLines("Continue?=o2b9 then", ["o2b4"])).toEqual([
      "Continue?=o2b9 then",
    ]);
    expect(uncoveredQuestionLines("Should I merge? Reply =o2b4 when ready.", ["o2b4"])).toEqual([]);
    // No reply sign after the mark, or one inside inline code: the line is what it was.
    expect(questionLines("See https://example.test/?q=o2b9 for it.")).toEqual([]);
    expect(questionLines("Is x set? Yes, x=1 now.")).toEqual([]);
    expect(questionLines("Run `x? =o2b9` here.")).toEqual([]);
  });

  test("a token after the question mark is that line's token, checked like any other", () => {
    // Covered by an open or answered item's token after the mark.
    expect(questionLines("Keep it? =o2b4")).toEqual(["Keep it? =o2b4"]);
    expect(uncoveredQuestionLines("Keep it? =o2b4", ["o2b4"])).toEqual([]);
    expect(uncoveredQuestionLines("Keep it? (=o2b4)", ["o2b4"])).toEqual([]);
    expect(uncoveredQuestionLines("**Keep it?** o2b4", ["o2b4"])).toEqual([]);
    // An invented token, or one of no open or answered item, covers nothing.
    expect(uncoveredQuestionLines("Continue? =invented", ["o2b4"])).toEqual([
      "Continue? =invented",
    ]);
    expect(uncoveredQuestionLines("Continue? =o2b9", ["o2b4"])).toEqual(["Continue? =o2b9"]);
    expect(uncoveredQuestionLines("Continue? (o2b9)", ["o2b4"])).toEqual(["Continue? (o2b9)"]);
    expect(uncoveredQuestionLines("Continue? =o2b9 =o2b8.", ["o2b4"])).toEqual([
      "Continue? =o2b9 =o2b8.",
    ]);
    // Words after the mark that name no item keep the line what it was.
    expect(questionLines("Is it? No, it is fine.")).toEqual([]);
    expect(questionLines("Ready? ok")).toEqual([]);
  });

  test("a number of an earlier release covers only with its reply sign", () => {
    expect(uncoveredQuestionLines("Is =12 still open?", ["12"])).toEqual([]);
    expect(uncoveredQuestionLines("Are 12 tests enough?", ["12"])).toEqual([
      "Are 12 tests enough?",
    ]);
  });

  test("fenced, quoted and inline-code question marks count for nothing", () => {
    const message = [
      "Here is the log:",
      "```text",
      "Continue? [y/N]?",
      "```",
      "~~~",
      "What now?",
      "~~~",
      "> Should I proceed?",
      "   > quoted too?",
      "Run `git status --short?`",
      "The prompt reads `Overwrite?`",
    ].join("\n");
    expect(questionLines(message)).toEqual([]);
  });

  test("a fence closes only with its own mark, and the lines after it count again", () => {
    const message = ["````", "```", "Inside?", "````", "Outside?"].join("\n");
    expect(questionLines(message)).toEqual(["Outside?"]);
  });

  test("a fence inside a list item opens and closes with the item's indentation", () => {
    const message = [
      "Steps:",
      "- ```text",
      "  Continue? [y/N]?",
      "  ```",
      "1. ~~~",
      "   Overwrite?",
      "   ~~~",
      "  * ```sh",
      "      rm -i file?",
      "    ```",
      "Which one should I keep?",
    ].join("\n");
    expect(questionLines(message)).toEqual(["Which one should I keep?"]);
  });

  test("closing marks after the question mark count", () => {
    expect(questionLines("**Keep both?**")).toEqual(["**Keep both?**"]);
    expect(questionLines("Then the tests (should I merge?)")).toEqual([
      "Then the tests (should I merge?)",
    ]);
    expect(questionLines('He asked: "ready?"')).toEqual(['He asked: "ready?"']);
    expect(questionLines("_Keep it?_  ")).toEqual(["_Keep it?_"]);
    expect(questionLines("[Is it final?]")).toEqual(["[Is it final?]"]);
    // The fullwidth question mark ends a line of ideographs.
    const fullwidth = `${ideographs(3).join("")}\uff1f`;
    expect(questionLines(fullwidth)).toEqual([fullwidth]);
  });

  test("a known miss: an ask without a question mark gives nothing", () => {
    expect(questionLines("Should I proceed.")).toEqual([]);
    expect(questionLines("Tell me which one to keep")).toEqual([]);
    expect(questionLines("Is it? No, it is fine.")).toEqual([]);
  });

  test("an empty message and line ends of either kind", () => {
    expect(questionLines("")).toEqual([]);
    expect(questionLines("One?\r\nTwo?\rThree?")).toEqual(["One?", "Two?", "Three?"]);
  });

  // Inline code kept across lines (review of the asks, finding 7).
  test("a code span that opens on one line and closes on a later one asks nothing in between", () => {
    expect(questionLines("The prompt reads `Overwrite?\n` and waits.")).toEqual([]);
    expect(questionLines("Run `pwd\nReady?\nls` then report.")).toEqual([]);
    // Only a run of the opening length closes it.
    expect(questionLines("See `a``b?\n`` c?\n` then continue?")).toEqual(["` then continue?"]);
    // The text after the closing run is a line like any other.
    expect(questionLines("See `the log\noutput` then continue?")).toEqual([
      "output` then continue?",
    ]);
    // A span that never closes is text again, to the end of its paragraph (a blank line) or of the message.
    expect(questionLines("`unclosed\n\nStill there?")).toEqual(["Still there?"]);
    expect(questionLines("Keep the `temp folder?\nand this one?")).toEqual([
      "Keep the `temp folder?",
      "and this one?",
    ]);
    // A question on the opening line, before the span, still counts.
    expect(questionLines("Keep it? `note\nhere`")).toEqual(["Keep it? `note"]);
  });

  // Each span closes on its own (closure review of the asks, finding 10).
  test("the text between a span that closes and the next one that opens is text of its line", () => {
    expect(questionLines("Use `a\nb` Continue? `c\nd`.")).toEqual(["b` Continue? `c"]);
    expect(questionLines("Use `a\nb` then `c\nd` Continue?")).toEqual(["d` Continue?"]);
  });

  test("a later span that never closes leaves the lines of an earlier closed span code", () => {
    // The first span covers "Ready?"; the second never closes, so its backticks are text.
    expect(questionLines("Run `a\nReady?\nb` then `unclosed\nmore?")).toEqual(["more?"]);
    expect(questionLines("Run `a\nReady?\nb` then `unclosed Go on?")).toEqual([
      "b` then `unclosed Go on?",
    ]);
  });
});

describe("the text that continues the turn", () => {
  test("it names the count, quotes at most three lines and offers two ways and no third", () => {
    const lines = ["Which schema?", "Merge now?", "Remove the tests?", "Delete the fixtures?"];
    const text = pulseAskText(lines, "question_mark");
    expect(text).toBe(
      "Open Second Brain: 4 lines of your answer ask the owner a question and name no pulse " +
        'item that asks the owner (a notice asks nothing): "Which schema?", "Merge now?", ' +
        `"Remove the tests?". ${WAYS}`,
    );
    expect(text).not.toContain("Delete the fixtures?");
  });

  test("one line reads in the singular", () => {
    expect(pulseAskText(["Which schema should I keep?"], "question_mark")).toBe(
      "Open Second Brain: 1 line of your answer asks the owner a question and names no pulse " +
        `item that asks the owner (a notice asks nothing): "Which schema should I keep?". ${WAYS}`,
    );
  });

  test("a quoted line is cut to 80 characters", () => {
    const long = `${"a".repeat(120)}?`;
    const text = pulseAskText([long], "question_mark");
    const quoted = /nothing\): "([^"]*)"/.exec(text)?.[1] ?? "";
    expect([...quoted]).toHaveLength(PULSE_ASK_QUOTE_CHARS);
    expect(PULSE_ASK_QUOTE_CHARS).toBe(80);
    expect(quoted.endsWith("…")).toBe(true);
    expect(long.startsWith(quoted.slice(0, -1))).toBe(true);
  });

  test("it is one line with no exclamation mark, and never offers to finish unchanged", () => {
    const text = pulseAskText(["A?", "B?"], "question_mark");
    expect(text).not.toContain("\n");
    expect(text).not.toContain("!");
    expect(text).not.toContain("finish without changing anything");
    expect(text).toContain("Never finish waiting for the owner's word.");
  });

  test("it says that a notice asks the owner nothing, in the singular and the plural", () => {
    const CLAUSE = "pulse item that asks the owner (a notice asks nothing): ";
    expect(pulseAskText(["A?"], "question_mark")).toContain(`names no ${CLAUSE}"A?".`);
    expect(pulseAskText(["A?", "B?"], "question_mark")).toContain(`name no ${CLAUSE}"A?", "B?".`);
  });
});

/*
 * The token of a notice covers no question (change pulse-notices; spec
 * `pulse-owner-asks` "Each question line of the final message carries a
 * token"): a question line is covered only by the token of an open or
 * answered item whose kind is `question`, `approval` or `action`. A notice
 * is counted as news and not as waiting for the owner, so a question that
 * names only a notice would never be shown to the owner as an ask. The
 * check runs in this process against a board of its own: the notice `al1`,
 * the approval `al2`, the question `al3` and the action `al4` of the
 * project `alpha`.
 */
describe("the token of a notice covers no question", () => {
  const mkTemp = tempDirs();
  let store: TestStore;
  let config: string;
  let cwd: string;
  const agent: PulseCaller = {
    project: repoProject("alpha"),
    agent: "agent-one",
    session: null,
    authority: "agent",
  };
  /** The owner at a terminal: human authority, no project. */
  const owner: PulseCaller = {
    project: null,
    agent: "agent-one",
    session: null,
    authority: "human",
  };
  const CHANGE = "The board changed for the owner.";

  beforeEach(() => {
    store = makeTestStore("o2b-ask-notice-store-");
    const dir = mkTemp("o2b-ask-notice-");
    const vault = join(dir, "vault");
    mkdirSync(vault, { recursive: true });
    config = join(dir, "machine-config.yaml");
    writeFileSync(config, `vault: ${vault}\npulse_ask_check_enabled: "true"\n`);
    cwd = join(dir, "alpha");
    mkdirSync(cwd, { recursive: true });
    const written = pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller: agent, configPath: defaultConfigPath() },
      withSpokenText({
        changes: [
          { action: "raise", kind: "notice", summary: "The release is out.", change_text: CHANGE },
          {
            action: "raise",
            kind: "approval",
            summary: "May the release be announced?",
            waiting: "blocked",
            change_text: CHANGE,
          },
          {
            action: "raise",
            kind: "question",
            summary: "Which channel takes the announcement?",
            waiting: "blocked",
            change_text: CHANGE,
          },
          {
            action: "raise",
            kind: "action",
            summary: "Rotate the signing key.",
            waiting: "blocked",
            change_text: CHANGE,
          },
        ],
      }),
    );
    expect(written).toMatchObject({
      status: "ok",
      results: [{ token: "al1" }, { token: "al2" }, { token: "al3" }, { token: "al4" }],
    });
  });
  afterEach(() => store.cleanup());

  /** The check's answer for a person's main session whose final message is `message`. */
  const check = (message: string, extra: Record<string, unknown> = {}): Promise<string | null> =>
    pulseAskCheck(
      { hook_event_name: "Stop", cwd, last_assistant_message: message, ...extra },
      { env: {}, configPath: config },
    );

  const NOTICE_ONLY = "The release is out. Shall I announce it? =al1";

  test("a question line that names only an open notice is uncovered and continues the turn once", async () => {
    const text = await check(NOTICE_ONLY);
    expect(text).toBe(pulseAskText([NOTICE_ONLY], "question_mark"));
    expect(text).toContain(`"${NOTICE_ONLY}"`);
    expect(text).toContain("(a notice asks nothing)");
    // Once: the Stop of the turn the hook already continued says nothing.
    expect(await check(NOTICE_ONLY, { stop_hook_active: true })).toBeNull();
  });

  test("a question line that names only a notice the owner answered is uncovered", async () => {
    const answered = pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller: owner, configPath: defaultConfigPath() },
      withSpokenText({ changes: [{ action: "answer", number: "al1", text: "Thank you." }] }),
    );
    expect(answered).toMatchObject({ status: "ok" });
    const board = pulseRead(
      { view: PULSE_VIEW_OPERATIONS, caller: agent, configPath: defaultConfigPath() },
      { tokens: ["al1"] },
    );
    expect(board).toMatchObject({ status: "ok", items: [{ kind: "notice", state: "answered" }] });
    expect(await check(NOTICE_ONLY)).toBe(pulseAskText([NOTICE_ONLY], "question_mark"));
  });

  test("a question line that names a notice and an open ask is covered", async () => {
    expect(await check("The release is out (=al1). May I announce it (=al2)?")).toBeNull();
    expect(await check("Shall I announce it? =al1 =al2")).toBeNull();
  });

  test("a question line that names an open question, approval or action is covered as before", async () => {
    for (const token of ["al2", "al3", "al4"]) {
      // oxlint-disable-next-line no-await-in-loop -- one check at a time on one board
      expect({ token, text: await check(`Is this one still needed (=${token})?`) }).toEqual({
        token,
        text: null,
      });
    }
  });

  test("an ask the owner answered still covers its question", async () => {
    const answered = pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller: owner, configPath: defaultConfigPath() },
      withSpokenText({ changes: [{ action: "answer", number: "al3", text: "The first one." }] }),
    );
    expect(answered).toMatchObject({ status: "ok" });
    expect(await check("Shall I use the first one then (=al3)?")).toBeNull();
  });

  test("of several question lines only the ones without an ask's token are quoted", async () => {
    const message = [
      "The release is out.",
      "Shall I announce it? =al1",
      "May I announce it (=al2)?",
      "Which schema should I keep?",
    ].join("\n");
    expect(await check(message)).toBe(
      pulseAskText(["Shall I announce it? =al1", "Which schema should I keep?"], "question_mark"),
    );
  });
});

/*
 * What the check reads (review of group 5, finding 2): the message is
 * scanned first, and one with no question line touches nothing on disk,
 * the machine config included. The check runs in a process of its own
 * under `strace`, which lists every file path the process names to the
 * system; the config's path is absent from that list for a message that
 * asks nothing, and present for one with a question line (which reads the
 * switch), so the list would have shown a read. Linux with `strace` only.
 */
describe("what the check reads", () => {
  const mkTemp = tempDirs();
  /** After this the process of the check is killed: a read of a FIFO would never end. */
  const KILL_AFTER_MS = 10_000;
  const MODULE = join(import.meta.dir, "..", "..", "hooks", "lib", "pulse-ask-check.ts");
  const STRACE = process.platform === "linux" ? Bun.which("strace") : null;

  /** The check's answer for `message` with a config at `config`, and every path the process named. */
  function traced(
    config: string,
    message: string,
  ): { readonly answer: string; readonly paths: string } {
    const dir = mkTemp("o2b-ask-trace-");
    const log = join(dir, "trace.log");
    const payload = { hook_event_name: "Stop", cwd: dir, last_assistant_message: message };
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && key !== "OPEN_SECOND_BRAIN_PULSE_ASK_CHECK_ENABLED")
        env[key] = value;
    }
    const run = spawnSync(
      STRACE!,
      [
        "-f",
        "-qq",
        "-e",
        "trace=%file",
        "-o",
        log,
        process.execPath,
        "-e",
        `const { pulseAskCheck } = await import(${JSON.stringify(MODULE)});` +
          `const answer = await pulseAskCheck(${JSON.stringify(payload)}, { env: {}, configPath: ${JSON.stringify(config)} });` +
          "process.stdout.write(JSON.stringify(answer));",
      ],
      { env, encoding: "utf8", timeout: 30_000 },
    );
    expect(run.status).toBe(0);
    return { answer: run.stdout, paths: readFileSync(log, "utf8") };
  }

  /*
   * The Stop hook never waits on a file (review of the asks, finding 3;
   * closure review, finding 4): the vault is resolved through the pointer
   * file of the process's own working folder, and a FIFO there held the
   * read until the host killed the hook. The check runs in a process of
   * its own whose working folder is that project, with no `VAULT_DIR`,
   * killed after a bound; the same check against a board that holds an
   * open item answers its text, with the FIFO there and without it, so
   * the run reached the store and the snapshot. POSIX only.
   */
  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null)(
    "a FIFO at the pointer file of the process's working folder holds nothing: the check answers in time",
    async () => {
      const dir = mkTemp("o2b-ask-fifo-");
      const store = makeTestStore("o2b-ask-fifo-store-");
      try {
        const written = pulseWrite(
          {
            view: PULSE_VIEW_OPERATIONS,
            caller: {
              project: repoProject("alpha"),
              agent: "agent-one",
              session: null,
              authority: "agent",
            },
            configPath: defaultConfigPath(),
          },
          withSpokenText({
            changes: [
              {
                action: "raise",
                kind: "question",
                summary: "Which schema should I keep?",
                waiting: "blocked",
                change_text: "A question for the owner was raised.",
              },
            ],
          }),
        );
        expect(written).toMatchObject({ status: "ok", results: [{ token: "al1" }] });
        const vault = join(dir, "vault");
        mkdirSync(vault, { recursive: true });
        const config = join(dir, "machine-config.yaml");
        writeFileSync(config, `vault: ${vault}\npulse_ask_check_enabled: "true"\n`);
        const project = join(dir, "project");
        mkdirSync(project, { recursive: true });
        const QUESTION = "Which schema should I keep?";
        const payload = { hook_event_name: "Stop", cwd: project, last_assistant_message: QUESTION };
        const env: Record<string, string> = {};
        for (const [key, value] of Object.entries(process.env)) {
          if (value !== undefined && key !== "VAULT_DIR") env[key] = value;
        }
        /** The check in a process whose working folder is the project, killed after a bound. */
        const run = async (): Promise<{ readonly killed: boolean; readonly stdout: string }> => {
          const proc = Bun.spawn(
            [
              process.execPath,
              "-e",
              `const { pulseAskCheck } = await import(${JSON.stringify(MODULE)});` +
                `const answer = await pulseAskCheck(${JSON.stringify(payload)}, { env: {}, configPath: ${JSON.stringify(config)} });` +
                "process.stdout.write(JSON.stringify(answer));",
            ],
            { cwd: project, stdout: "pipe", stderr: "ignore", env },
          );
          let killed = false;
          const timer = setTimeout(() => {
            killed = true;
            proc.kill("SIGKILL");
          }, KILL_AFTER_MS);
          const stdout = await new Response(proc.stdout).text();
          await proc.exited;
          clearTimeout(timer);
          return { killed, stdout };
        };
        const expected = JSON.stringify(pulseAskText([QUESTION], "question_mark"));
        // The control: no pointer file, and the check answers from the board.
        const plain = await run();
        expect(plain.killed).toBe(false);
        expect(plain.stdout).toBe(expected);
        // A FIFO at the pointer file's place is no pointer: the same answer, in time.
        expect(spawnSync("mkfifo", [join(project, ".o2b-vault.json")]).status).toBe(0);
        const fifo = await run();
        expect(fifo.killed).toBe(false);
        expect(fifo.stdout).toBe(expected);
      } finally {
        store.cleanup();
      }
    },
    KILL_AFTER_MS * 2 + 5_000,
  );

  /*
   * The vault's brain settings decide whether a decision model may see
   * the text (its opt-out). A FIFO at their place with no writer held
   * the read of them, so the hook waited before any budget of its own
   * began. Such settings cannot be read: no text goes to a model, and
   * the question-mark rule still answers, in time. POSIX only.
   */
  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null)(
    "a FIFO at the vault's brain settings holds nothing: no model, and the check answers in time",
    async () => {
      const dir = mkTemp("o2b-ask-settings-fifo-");
      const store = makeTestStore("o2b-ask-settings-fifo-store-");
      try {
        // A board with an item, so its snapshot is on disk for the check.
        const written = pulseWrite(
          {
            view: PULSE_VIEW_OPERATIONS,
            caller: {
              project: repoProject("alpha"),
              agent: "agent-one",
              session: null,
              authority: "agent",
            },
            configPath: defaultConfigPath(),
          },
          withSpokenText({
            changes: [
              {
                action: "raise",
                kind: "question",
                summary: "Which branch should I keep?",
                waiting: "blocked",
                change_text: "A question for the owner was raised.",
              },
            ],
          }),
        );
        expect(written).toMatchObject({ status: "ok" });
        const vault = join(dir, "vault");
        mkdirSync(join(vault, "Brain"), { recursive: true });
        expect(spawnSync("mkfifo", [join(vault, "Brain", "_brain.yaml")]).status).toBe(0);
        const config = join(dir, "machine-config.yaml");
        writeFileSync(
          config,
          `vault: ${vault}\npulse_ask_check_enabled: "true"\n` +
            'decision_model_enabled: "true"\ndecision_model_provider: "typesafe"\n' +
            "decision_model_env_key: O2B_TEST_ASK_FIFO_KEY\n",
        );
        const project = join(dir, "project");
        mkdirSync(project, { recursive: true });
        const env: Record<string, string> = { O2B_TEST_ASK_FIFO_KEY: FAKE_DECISION_KEY };
        for (const [key, value] of Object.entries(process.env)) {
          if (value !== undefined && key !== "VAULT_DIR") env[key] = value;
        }
        /** The check of `message` in a process of its own, killed after a bound. */
        const run = async (
          message: string,
        ): Promise<{ readonly killed: boolean; readonly stdout: string }> => {
          const payload = {
            hook_event_name: "Stop",
            cwd: project,
            last_assistant_message: message,
          };
          const proc = Bun.spawn(
            [
              process.execPath,
              "-e",
              `const { pulseAskVerdict } = await import(${JSON.stringify(MODULE)});` +
                `const answer = await pulseAskVerdict(${JSON.stringify(payload)}, { env: { O2B_TEST_ASK_FIFO_KEY: ${JSON.stringify(FAKE_DECISION_KEY)} }, configPath: ${JSON.stringify(config)}, verdict: async () => "waiting" });` +
                "process.stdout.write(JSON.stringify(answer));",
            ],
            { cwd: project, stdout: "pipe", stderr: "ignore", env },
          );
          let killed = false;
          const timer = setTimeout(() => {
            killed = true;
            proc.kill("SIGKILL");
          }, KILL_AFTER_MS);
          const stdout = await new Response(proc.stdout).text();
          await proc.exited;
          clearTimeout(timer);
          return { killed, stdout };
        };
        // A closing line with no question mark: the model is not asked.
        const waiting = await run("Waiting for your word.");
        expect(waiting).toEqual({ killed: false, stdout: "null" });
        // A question line: the question-mark rule answers.
        const QUESTION = "Which schema should I keep?";
        const asking = await run(QUESTION);
        expect(asking.killed).toBe(false);
        expect(JSON.parse(asking.stdout)).toEqual({
          text: pulseAskText([QUESTION], "question_mark"),
          source: "question_mark",
        });
      } finally {
        store.cleanup();
      }
    },
    KILL_AFTER_MS * 2 + 5_000,
  );

  test.skipIf(STRACE === null)(
    "a message that asks nothing reads the switch and the decision settings, and no board",
    () => {
      const config = join(mkTemp("o2b-ask-config-"), "machine-config.yaml");
      writeFileSync(config, 'pulse_ask_check_enabled: "true"\n');
      const plain = traced(config, "Done: the tests pass and the branch is pushed.");
      expect(plain.answer).toBe("null");
      // The switch and the decision settings come from that config (the
      // pulse ask rule: a decision model may judge a closing line with no
      // question mark) ...
      expect(plain.paths).toContain(config);
      // ... and with no question line and no decision model, the board's
      // snapshot is not opened.
      expect(plain.paths).not.toContain("board.json");
      // The same check with a question line reads the board from that config.
      const asking = traced(config, "Which schema should I keep?");
      expect(asking.paths).toContain(config);
    },
  );
});
