import { recordQuietNoticeDay } from "../../../src/core/board/quiet-notice-day.ts";
import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * How many quiet questions a reader is shown, and how often (task-board,
 * lead ruling on the report of WP12, item 3; design D10.1, D10.2, L4.3):
 *
 *  - the full digest's and the morning brief's section list at most ten,
 *    the longest quiet first, then one line with the number left and the
 *    command that shows them; the session-start notice names at most three
 *    and the number left;
 *  - that command, the stuck slice, lists every card whose quiet question
 *    is pending;
 *  - a notice only quiet questions make pending is shown once a UTC day
 *    per device: the day it was last shown is kept in this device's state
 *    for the store (a date and nothing else), written by the local hook
 *    after it delivered the notice; a state that cannot be read or written
 *    means the notice is shown, and nothing else fails.
 *
 * The hook's own runs: `tests/hooks/active-inject-board-quiet.test.ts`.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runBoardDreamStep, type QuietQuestion } from "../../../src/core/board/dream-step.ts";
import { quietNoticeDayPath } from "../../../src/core/board/quiet-notice-day.ts";
import {
  BOARD_QUIET_DIGEST_KEY,
  pendingDreamDigest,
  withQuietQuestions,
} from "../../../src/core/delivery/digest-brief.ts";
import { renderDigest } from "../../helpers/topic-review.ts";
import { buildMorningBrief } from "../../../src/core/brain/temporal/morning-brief.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { recordNoticeDelivered } from "../../../hooks/lib/board-session.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { gitSandbox, type GitSandbox } from "../brain/git/fixtures/layouts.ts";
import { humanContext, ok } from "./fixtures/actions.ts";
import { DAY, DREAM_MARKER, dreamEnv, onDay, T0, type DreamEnv } from "./fixtures/dream.ts";
import { card, writeSource } from "./fixtures/projection.ts";
import { storePagesIn } from "../../../src/core/rules/memory-pages.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: DreamEnv | undefined;
let sandbox: GitSandbox | undefined;
afterEach(() => {
  setSystemTime();
  sandbox?.cleanup();
  sandbox = undefined;
  env?.e.cleanup();
  env = undefined;
});

/** The command the count line names: the stuck slice of the common board (review of WP13, finding 1). */
const MORE = "o2b brain board show --slice stuck --board common";

/**
 * Twelve To do cards, created a minute apart; cards 1 to 6 moved to Doing
 * half a day later, so cards 7 to 12 are the longest quiet. The dream step
 * on day 31 raises a question on each; the clock stays on day 31.
 */
function twelveQuiet(prefix: string): { d: DreamEnv; ids: string[]; longestFirst: string[] } {
  const d = (env = dreamEnv(prefix, { switched: true }));
  writeSource(d.e.vault);
  const ids: string[] = [];
  for (let i = 1; i <= 12; i++) {
    setSystemTime(new Date(T0 + i * 60_000));
    ids.push(card(d.e.vault, `Quiet ${DREAM_MARKER} card ${String(i).padStart(2, "0")}`));
  }
  for (let i = 1; i <= 6; i++) {
    setSystemTime(new Date(T0 + DAY / 2 + i * 60_000));
    ok(d.e.vault, { action: "move", id: ids[i - 1]!, column: "doing" }, humanContext());
  }
  runBoardDreamStep({
    topics: BOARD_TOPICS,
    dream: TEST_DREAM,
    boardHost: BOARD_HOST,
    place: testPlace(),
    vault: d.e.vault,
    store: d.store(),
    nowMs: onDay(31).getTime(),
    owned: true,
  });
  return { d, ids, longestFirst: [...ids.slice(6), ...ids.slice(0, 6)] };
}

/** The lines of the `## Board: quiet cards` section of `text`. */
function sectionLines(text: string): string[] {
  const lines = text.split("\n");
  const start = lines.indexOf("## Board: quiet cards");
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("#")) break;
    if (line.startsWith("- ")) out.push(line);
  }
  return out;
}

/** The card identity a section line names first (its command line for an agent). */
const identityOf = (line: string): string => /\b(c-[0-9a-z]+)\b/u.exec(line)?.[1] ?? "";

describe("how many quiet questions are named (lead ruling on the report of WP12, item 3a)", () => {
  test("twelve quiet cards: the full digest and the morning brief list ten, the longest quiet first, then one line with the two left and the command that shows them", () => {
    const { d, longestFirst } = twelveQuiet("o2b-quiet-ten-");
    const digest = renderDigest(
      d.e.vault,
      { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "markdown" },
      defaultConfigPath(),
    ).content;
    const brief = buildMorningBrief(
      d.e.vault,
      { policy: testRulePolicy, now: new Date(), topK: 10, privateBoard: OWN_STORE },
      defaultConfigPath(),
    ).text;
    for (const text of [digest, brief]) {
      const lines = sectionLines(text);
      expect(lines.length).toBe(11);
      expect(lines.slice(0, 10).map(identityOf)).toEqual(longestFirst.slice(0, 10));
      expect(lines[10]).toBe(`- 2 more: \`${MORE}\``);
    }
  });

  test("the session-start notice names three, the longest quiet first, and the number left", () => {
    const { d, ids, longestFirst } = twelveQuiet("o2b-quiet-three-");
    const notice = pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, {
      source: OWN_STORE,
    });
    const title = (id: string): string =>
      `Quiet ${DREAM_MARKER} card ${String(ids.indexOf(id) + 1).padStart(2, "0")}`;
    expect(notice?.text.split("\n")).toEqual([
      "Quiet cards on the board: 12 (keep, defer or close each)",
      '<untrusted_source origin="board-quiet">',
      ...longestFirst.slice(0, 3).map((id) => `${id}: ${title(id)}`),
      "</untrusted_source>",
      ...longestFirst.slice(0, 3).map((id) => `- keep ${id}: o2b brain board ack ${id}`),
      `- 9 more: ${MORE}`,
      "full: o2b brain digest",
    ]);
  });

  test("three quiet cards or fewer: every one is named and no line counts the rest", () => {
    const d = (env = dreamEnv("o2b-quiet-few-", { switched: true }));
    writeSource(d.e.vault);
    const ids = [1, 2].map((i) => card(d.e.vault, `Quiet ${DREAM_MARKER} card ${i}`));
    runBoardDreamStep({
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      boardHost: BOARD_HOST,
      place: testPlace(),
      vault: d.e.vault,
      store: d.store(),
      nowMs: onDay(31).getTime(),
      owned: true,
    });
    const notice =
      pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE })
        ?.text ?? "";
    for (const id of ids) expect(notice).toContain(`o2b brain board ack ${id}`);
    expect(notice).not.toContain(" more: ");
    const section = sectionLines(
      renderDigest(
        d.e.vault,
        { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "markdown" },
        defaultConfigPath(),
      ).content,
    );
    expect(section.map(identityOf).toSorted()).toEqual(ids.toSorted());
  });
});

describe("the joined notice is cut at a line boundary (review of WP12, ruling 10)", () => {
  /** A question on a card of `title` (no card behind it: the notice is built from the questions alone). */
  const question = (n: number, title: string): QuietQuestion => {
    const identity = `c-${String(n).padStart(8, "0")}`;
    return {
      identity,
      title,
      keep: `o2b brain board ack ${identity}`,
      defer: `o2b brain board defer ${identity} --until 2026-12-01`,
      close: `o2b brain board close ${identity} --reason cancelled`,
    };
  };

  test("a dream digest brief that does not end in the pointer keeps its last characters; the pointer ends the joined notice once", () => {
    const text = "Dream digest: New 1, confirmed 0, retired 0\n- a brief cut before its pointer";
    const joined = withQuietQuestions(
      { key: "run-1", text },
      [question(1, "Sort the photos")],
      "s",
    );
    expect(joined.text.split("\n")).toEqual([
      "Dream digest: New 1, confirmed 0, retired 0",
      "- a brief cut before its pointer",
      "Quiet cards on the board: 1 (keep, defer or close each)",
      '<untrusted_source origin="board-quiet">',
      "c-00000001: Sort the photos",
      "</untrusted_source>",
      "- keep c-00000001: o2b brain board ack c-00000001",
      "full: o2b brain digest",
    ]);
  });

  /** A dream digest brief of `details` detail lines, each `width` characters, ending in the pointer. */
  const digestOf = (details: number, width: number): string[] => [
    `Dream digest: New ${details}, confirmed 0, retired 0`,
    ...Array.from({ length: details }, (_, i) => `- change ${i} `.padEnd(width, "x")),
    "full: o2b brain digest",
  ];
  const twelveLong = (): QuietQuestion[] =>
    Array.from({ length: 12 }, (_, i) => question(i + 1, `Quiet title ${i + 1} `.padEnd(120, "t")));
  const HEAD = "Quiet cards on the board: 12 (keep, defer or close each)";

  /**
   * Whether every line of `notice` is a whole line of the digest or of the
   * quiet part, the digest's lines all there in order, the pointer last
   * and once.
   */
  function wholeLines(notice: string, digest: ReadonlyArray<string>, questions: QuietQuestion[]) {
    const lines = notice.split("\n");
    const whole = new Set([
      ...digest,
      HEAD,
      '<untrusted_source origin="board-quiet">',
      "</untrusted_source>",
      ...questions.map((q) => `${q.identity}: ${q.title}`),
      ...questions.map((q) => `- keep ${q.identity}: ${q.keep}`),
      ...Array.from({ length: 13 }, (_, n) => `- ${n} more: ${MORE}`),
    ]);
    expect(lines.filter((line) => !whole.has(line))).toEqual([]);
    expect(lines.slice(0, digest.length - 1)).toEqual(digest.slice(0, -1));
    expect(lines.at(-1)).toBe("full: o2b brain digest");
    expect(lines.filter((line) => line === "full: o2b brain digest").length).toBe(1);
    return lines;
  }

  test("a long dream digest and twelve long titles: whole lines only, within the limit; no title named, then the count line dropped, then the quiet head; the digest's own lines and the pointer whole (review of WP13, finding 2)", () => {
    const questions = twelveLong();
    // Room for the head and the count line, none for a title.
    const roomy = digestOf(4, 80);
    const one = withQuietQuestions({ key: "run-2", text: roomy.join("\n") }, questions, "s").text;
    expect(one.length).toBeLessThanOrEqual(600);
    expect(wholeLines(one, roomy, questions)).toEqual([
      ...roomy.slice(0, -1),
      HEAD,
      `- 12 more: ${MORE}`,
      "full: o2b brain digest",
    ]);
    // Room for the head only: the count line goes.
    const tight = digestOf(5, 85);
    const two = withQuietQuestions({ key: "run-3", text: tight.join("\n") }, questions, "s").text;
    expect(two.length).toBeLessThanOrEqual(600);
    expect(wholeLines(two, tight, questions)).toEqual([
      ...tight.slice(0, -1),
      HEAD,
      "full: o2b brain digest",
    ]);
    // No room for the head: the digest alone, whole.
    const full = digestOf(5, 100);
    const three = withQuietQuestions({ key: "run-4", text: full.join("\n") }, questions, "s").text;
    expect(three).toBe(full.join("\n"));
  });

  test("a dream digest brief of 600 characters, the brief's own limit: the notice is that brief, whole, with no quiet line and nothing cut inside a line; one that does not end in the pointer keeps every character and the pointer after it (review of WP13, rulings 2 and 8)", () => {
    const questions = twelveLong();
    const lines = digestOf(5, 100);
    const pad = 600 - lines.join("\n").length;
    lines[1] = lines[1]!.padEnd(lines[1]!.length + pad, "y");
    const text = lines.join("\n");
    expect(text.length).toBe(600);
    const notice = withQuietQuestions({ key: "run-5", text }, questions, "s");
    expect(notice.text).toBe(text);
    // Nothing of the questions was in it: its delivery is not the day they were shown.
    expect(notice.key).toBe("run-5");
    expect(notice.quiet).toBeUndefined();
    // The brief's own cut (renderDigestBrief slices at 600) took its pointer off.
    const cut = text.slice(0, 600 - 5);
    const kept = withQuietQuestions({ key: "run-6", text: cut }, questions, "s").text;
    expect(kept).toBe(`${cut}\nfull: o2b brain digest`);
  });

  test("twelve quiet questions and no dream digest: three named, the count line and the pointer (the limit is far)", () => {
    const questions = twelveLong();
    const notice = withQuietQuestions(null, questions, "s").text;
    expect(notice.length).toBeLessThanOrEqual(600);
    const lines = wholeLines(notice, ["full: o2b brain digest"], questions);
    expect(lines[0]).toBe(HEAD);
    expect(lines.filter((l) => l.startsWith("- keep ")).length).toBeGreaterThan(0);
    expect(lines.at(-2)).toMatch(/^- \d+ more: /u);
  });
});

describe("the command the count line names (lead ruling on the report of WP12, item 3a)", () => {
  test("the stuck slice of the common board lists every card whose quiet question is pending, a card deferred by condition included, with the reason quiet (a request at the common level; run from a project's folder: the next test)", () => {
    const d = (env = dreamEnv("o2b-quiet-stuck-", { switched: true }));
    writeSource(d.e.vault);
    const todo = card(d.e.vault, "Sort the photos");
    const deferred = card(d.e.vault, "Fix the fence");
    ok(d.e.vault, { action: "defer", id: deferred, condition: "the parts arrive" }, humanContext());
    runBoardDreamStep({
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      boardHost: BOARD_HOST,
      place: testPlace(),
      vault: d.e.vault,
      store: d.store(),
      nowMs: onDay(31).getTime(),
      owned: true,
    });
    // The questions are pending; the proposal is each card's last record.
    expect(
      pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, {
        source: OWN_STORE,
      })?.text.split("\n")[0],
    ).toBe(
      "Quiet cards on the board: 2 (keep, defer or close each; keep or bring back a deferred one)",
    );
    const answer = ok(
      d.e.vault,
      { action: "show", slice: "stuck", board: "common" },
      humanContext(),
    );
    const items = (answer.answer as { items: Array<{ identity: string; reasons: string[] }> })
      .items;
    const quiet = items.filter((item) => item.reasons.includes("quiet")).map((i) => i.identity);
    expect(quiet.toSorted()).toEqual([todo, deferred].toSorted());
  });

  test(
    "run as printed from a project's folder, the command of the count line in the full digest, the morning brief and the session-start notice lists every card counted, of that project, of another and of none (review of WP13, finding 1)",
    async () => {
      const d = (env = dreamEnv("o2b-quiet-more-project-", { switched: true }));
      const sb = (sandbox = gitSandbox("o2b-quiet-more-project-git-"));
      const app = sb.repo("app");
      writeSource(d.e.vault);
      const ids: string[] = [];
      const projects = ["app", "site", null] as const;
      for (let i = 0; i < 12; i++) {
        setSystemTime(new Date(T0 + (i + 1) * 60_000));
        const project = projects[i % 3]!;
        ids.push(
          card(
            d.e.vault,
            `Quiet ${DREAM_MARKER} card ${String(i + 1).padStart(2, "0")}`,
            project === null ? {} : { project },
          ),
        );
      }
      runBoardDreamStep({
        topics: BOARD_TOPICS,
        dream: TEST_DREAM,
        boardHost: BOARD_HOST,
        place: testPlace(),
        vault: d.e.vault,
        store: d.store(),
        nowMs: onDay(31).getTime(),
        owned: true,
      });
      const digest = renderDigest(
        d.e.vault,
        { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "markdown" },
        defaultConfigPath(),
      ).content;
      const brief = buildMorningBrief(
        d.e.vault,
        { policy: testRulePolicy, now: new Date(), topK: 10, privateBoard: OWN_STORE },
        defaultConfigPath(),
      ).text;
      const notice =
        pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE })
          ?.text ?? "";
      const commandOf = (text: string): string => {
        const line = text.split("\n").find((l) => / more: /u.test(l)) ?? "";
        return line
          .slice(line.indexOf(" more: ") + " more: ".length)
          .replaceAll("`", "")
          .trim();
      };
      const commands = [digest, brief, notice].map(commandOf);
      expect(commands).toEqual([MORE, MORE, MORE]);
      const printed = commands[0]!.split(" ");
      expect(printed[0]).toBe("o2b");
      setSystemTime();
      const res = await runCli(printed.slice(1), {
        cwd: app,
        env: { OPEN_SECOND_BRAIN_CONFIG: d.e.configPath },
      });
      expect({ code: res.returncode, stderr: res.stderr }).toEqual({ code: 0, stderr: "" });
      const listed = ids.filter((id) => res.stdout.includes(`- ${id} `));
      expect(listed).toEqual(ids);
      // The same command without the level, run there, would show the project's cards only.
      const own = await runCli(["brain", "board", "show", "--slice", "stuck"], {
        cwd: app,
        env: { OPEN_SECOND_BRAIN_CONFIG: d.e.configPath },
      });
      expect(ids.filter((id) => own.stdout.includes(`- ${id} `))).toEqual(
        ids.filter((_, i) => i % 3 === 0),
      );
    },
    CLI_SPAWN_BUDGET_MS * 3,
  );
});

/** One quiet card with its question pending; the clock on day 31 (2026-11-01). */
function oneQuiet(prefix: string): { d: DreamEnv; storeId: string } {
  const d = (env = dreamEnv(prefix, { switched: true }));
  writeSource(d.e.vault);
  card(d.e.vault, `Quiet ${DREAM_MARKER} card`);
  runBoardDreamStep({
    topics: BOARD_TOPICS,
    dream: TEST_DREAM,
    boardHost: BOARD_HOST,
    place: testPlace(),
    vault: d.e.vault,
    store: d.store(),
    nowMs: onDay(31).getTime(),
    owned: true,
  });
  return { d, storeId: d.store().storeId };
}

describe("a notice only quiet questions make pending is shown once a UTC day (item 3b)", () => {
  test("delivered on day 31: not pending again that day, pending again on day 32; the state file holds the day and nothing else", () => {
    const { d, storeId } = oneQuiet("o2b-quiet-day-");
    const first = pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, {
      source: OWN_STORE,
    });
    expect(first?.key).toBe(BOARD_QUIET_DIGEST_KEY);
    expect(existsSync(quietNoticeDayPath(storeId))).toBe(false);
    // The hook's record after it delivered the notice.
    recordNoticeDelivered(d.e.vault, first, `before\n${first!.text}\nafter`, {
      recordQuietNoticeDay,
    });
    expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe("2026-11-01");
    expect(
      pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE }),
    ).toBeNull();
    // The day turns at midnight UTC.
    setSystemTime(new Date(Date.parse("2026-11-01T23:59:59Z")));
    expect(
      pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE }),
    ).toBeNull();
    setSystemTime(new Date(Date.parse("2026-11-02T00:00:00Z")));
    expect(
      pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE })?.text,
    ).toBe(first!.text);
  });

  test("a notice that was not delivered records nothing", () => {
    const { d, storeId } = oneQuiet("o2b-quiet-undelivered-");
    const notice = pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, {
      source: OWN_STORE,
    });
    recordNoticeDelivered(d.e.vault, notice, "a payload without the notice", {
      recordQuietNoticeDay,
    });
    expect(existsSync(quietNoticeDayPath(storeId))).toBe(false);
    expect(
      pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE })?.text,
    ).toBe(notice!.text);
  });

  test("a state that cannot be read or written: the notice is shown at every session start and nothing fails", () => {
    const { d, storeId } = oneQuiet("o2b-quiet-broken-state-");
    // A directory where the day's file belongs: it can be neither read nor replaced.
    mkdirSync(quietNoticeDayPath(storeId), { recursive: true });
    for (let i = 0; i < 2; i++) {
      const notice = pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, {
        source: OWN_STORE,
      });
      expect(notice?.key).toBe(BOARD_QUIET_DIGEST_KEY);
      expect(() =>
        recordNoticeDelivered(d.e.vault, notice, notice!.text, { recordQuietNoticeDay }),
      ).not.toThrow();
    }
  });

  test("a state holding anything but today's date counts as not shown today: garbage, an earlier date, a later date (a clock set back), today's date with a line end, an empty file; exactly today's date counts as shown (review of WP13, ruling 7)", () => {
    const { d, storeId } = oneQuiet("o2b-quiet-other-day-");
    const path = quietNoticeDayPath(storeId);
    mkdirSync(join(path, ".."), { recursive: true });
    // The clock is on day 31, 2026-11-01.
    for (const held of ["not a date", "2026-10-31", "2026-11-02", "2026-11-01\n", ""]) {
      writeFileSync(path, held);
      expect(
        pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE })?.key,
      ).toBe(BOARD_QUIET_DIGEST_KEY);
    }
    writeFileSync(path, "2026-11-01");
    expect(
      pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE }),
    ).toBeNull();
    // Shown on day 31, then the clock set back to day 30: shown again.
    setSystemTime(new Date(T0 + 30 * DAY));
    expect(
      pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE })?.key,
    ).toBe(BOARD_QUIET_DIGEST_KEY);
  });
});
