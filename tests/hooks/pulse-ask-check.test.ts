/**
 * The pure parts of the end-of-turn ask check (`hooks/lib/pulse-ask-check.ts`,
 * change stale-session-after-update, design D7.2; spec `pulse-owner-asks`
 * "Each question line of the final message carries a token", "The
 * end-of-turn check states its limits and can be switched off"): which
 * lines of the final message ask a question, which of them name the token
 * of an open or answered item, and the text that continues the turn. The
 * hook that runs it is tested in `stop-log-guardrail.test.ts`.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_ASK_QUOTE_CHARS,
  pulseAskText,
  questionLines,
  uncoveredQuestionLines,
} from "../../hooks/lib/pulse-ask-check.ts";
import { pulseWrite } from "../../src/core/pulse/handler.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { makeTestStore } from "../helpers/test-store.ts";

const FINISH = "If a line asks the owner nothing, finish without changing anything.";

describe("question lines", () => {
  test("five question lines and one token give four uncovered lines", () => {
    const message = [
      "Done with the parser.",
      "Which schema should I keep?",
      "Should I merge the branch (=osb4)?",
      "Do you want the old tests removed?",
      "",
      "1. Is the second option fine?",
      "Can I delete the fixtures?",
    ].join("\n");
    expect(questionLines(message)).toHaveLength(5);
    expect(uncoveredQuestionLines(message, ["osb4"])).toEqual([
      "Which schema should I keep?",
      "Do you want the old tests removed?",
      "1. Is the second option fine?",
      "Can I delete the fixtures?",
    ]);
  });

  test("a token on another line covers nothing", () => {
    const message = "Raised =osb4 for the schema.\nWhich schema should I keep?";
    expect(uncoveredQuestionLines(message, ["osb4"])).toEqual(["Which schema should I keep?"]);
  });

  test("the token of no open or answered item covers nothing", () => {
    expect(uncoveredQuestionLines("Keep it (=osb9)?", ["osb4"])).toEqual(["Keep it (=osb9)?"]);
  });

  test("a token covers with or without its reply sign, in any letter case, as a whole word", () => {
    expect(uncoveredQuestionLines("Keep it (osb4)?", ["osb4"])).toEqual([]);
    expect(uncoveredQuestionLines("Keep it, =OSB4?", ["osb4"])).toEqual([]);
    expect(uncoveredQuestionLines("Keep it, see `=osb4`?", ["osb4"])).toEqual([]);
    // Part of a longer word is no token.
    expect(uncoveredQuestionLines("Keep osb41?", ["osb4"])).toEqual(["Keep osb41?"]);
    expect(uncoveredQuestionLines("Keep xosb4?", ["osb4"])).toEqual(["Keep xosb4?"]);
  });

  test("a token is a whole word on both sides, the underscore included", () => {
    expect(uncoveredQuestionLines("Keep osb4_extra?", ["osb4"])).toEqual(["Keep osb4_extra?"]);
    expect(uncoveredQuestionLines("Keep =osb4_extra?", ["osb4"])).toEqual(["Keep =osb4_extra?"]);
    expect(uncoveredQuestionLines("Keep extra_osb4?", ["osb4"])).toEqual(["Keep extra_osb4?"]);
    expect(uncoveredQuestionLines("Is =12_b still open?", ["12"])).toEqual([
      "Is =12_b still open?",
    ]);
    // A letter of any script continues the word.
    expect(uncoveredQuestionLines("Keep osb4ы?", ["osb4"])).toEqual(["Keep osb4ы?"]);
    expect(uncoveredQuestionLines("Keep éosb4?", ["osb4"])).toEqual(["Keep éosb4?"]);
  });

  test("a reply-sign token anywhere after the question mark is that line's token", () => {
    expect(uncoveredQuestionLines("Continue? Item =invented.", ["osb4"])).toEqual([
      "Continue? Item =invented.",
    ]);
    expect(uncoveredQuestionLines("Continue? (see =osb9 for it)", ["osb4"])).toEqual([
      "Continue? (see =osb9 for it)",
    ]);
    expect(uncoveredQuestionLines("Continue?=osb9 then", ["osb4"])).toEqual([
      "Continue?=osb9 then",
    ]);
    expect(uncoveredQuestionLines("Should I merge? Reply =osb4 when ready.", ["osb4"])).toEqual([]);
    // No reply sign after the mark, or one inside inline code: the line is what it was.
    expect(questionLines("See https://example.test/?q=osb9 for it.")).toEqual([]);
    expect(questionLines("Is x set? Yes, x=1 now.")).toEqual([]);
    expect(questionLines("Run `x? =osb9` here.")).toEqual([]);
  });

  test("a token after the question mark is that line's token, checked like any other", () => {
    // Covered by an open or answered item's token after the mark.
    expect(questionLines("Keep it? =osb4")).toEqual(["Keep it? =osb4"]);
    expect(uncoveredQuestionLines("Keep it? =osb4", ["osb4"])).toEqual([]);
    expect(uncoveredQuestionLines("Keep it? (=osb4)", ["osb4"])).toEqual([]);
    expect(uncoveredQuestionLines("**Keep it?** osb4", ["osb4"])).toEqual([]);
    // An invented token, or one of no open or answered item, covers nothing.
    expect(uncoveredQuestionLines("Continue? =invented", ["osb4"])).toEqual([
      "Continue? =invented",
    ]);
    expect(uncoveredQuestionLines("Continue? =osb9", ["osb4"])).toEqual(["Continue? =osb9"]);
    expect(uncoveredQuestionLines("Continue? (osb9)", ["osb4"])).toEqual(["Continue? (osb9)"]);
    expect(uncoveredQuestionLines("Continue? =osb9 =osb8.", ["osb4"])).toEqual([
      "Continue? =osb9 =osb8.",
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
    expect(questionLines("续行吗？")).toEqual(["续行吗？"]);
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
  test("it names the count, quotes at most three lines and holds the sentence on finishing", () => {
    const lines = ["Which schema?", "Merge now?", "Remove the tests?", "Delete the fixtures?"];
    const text = pulseAskText(lines);
    expect(text).toBe(
      "Open Second Brain: 4 lines of your answer ask the owner a question and name no pulse " +
        'item: "Which schema?", "Merge now?", "Remove the tests?". Raise each with ' +
        `brain_pulse and name its token on that line. ${FINISH}`,
    );
    expect(text).not.toContain("Delete the fixtures?");
  });

  test("one line reads in the singular", () => {
    expect(pulseAskText(["Which schema should I keep?"])).toBe(
      "Open Second Brain: 1 line of your answer asks the owner a question and names no pulse " +
        'item: "Which schema should I keep?". Raise each with brain_pulse and name its token ' +
        `on that line. ${FINISH}`,
    );
  });

  test("a quoted line is cut to 80 characters", () => {
    const long = `${"a".repeat(120)}?`;
    const text = pulseAskText([long]);
    const quoted = /item: "([^"]*)"/.exec(text)?.[1] ?? "";
    expect([...quoted]).toHaveLength(PULSE_ASK_QUOTE_CHARS);
    expect(PULSE_ASK_QUOTE_CHARS).toBe(80);
    expect(quoted.endsWith("…")).toBe(true);
    expect(long.startsWith(quoted.slice(0, -1))).toBe(true);
  });

  test("it is one line with no exclamation mark", () => {
    const text = pulseAskText(["A?", "B?"]);
    expect(text).not.toContain("\n");
    expect(text).not.toContain("!");
    expect(text).toContain(FINISH);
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
    const dir = mkTemp("osb-ask-trace-");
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
      const dir = mkTemp("osb-ask-fifo-");
      const store = makeTestStore("osb-ask-fifo-store-");
      try {
        const written = pulseWrite(
          {
            caller: {
              project: repoProject("alpha"),
              agent: "agent-one",
              session: null,
              authority: "agent",
            },
          },
          {
            changes: [
              {
                action: "raise",
                kind: "question",
                summary: "Which schema should I keep?",
                waiting: "blocked",
                change_text: "A question for the owner was raised.",
              },
            ],
          },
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
        const expected = JSON.stringify(pulseAskText([QUESTION]));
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

  test.skipIf(STRACE === null)(
    "a message with no question line does not read the machine config",
    () => {
      const config = join(mkTemp("osb-ask-config-"), "machine-config.yaml");
      writeFileSync(config, 'pulse_ask_check_enabled: "true"\n');
      const plain = traced(config, "Done: the tests pass and the branch is pushed.");
      expect(plain.answer).toBe("null");
      expect(plain.paths).not.toContain(config);
      // The same check with a question line reads the switch from that config.
      const asking = traced(config, "Which schema should I keep?");
      expect(asking.paths).toContain(config);
    },
  );
});
