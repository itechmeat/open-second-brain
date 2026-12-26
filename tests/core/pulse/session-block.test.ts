import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The session start block of the pulse board (design D11; spec
 * `pulse-session` "The session start context carries the group's
 * board", "The session block stays within its budget", "The block marks
 * stale items and waiting replies").
 */
import { describe, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  PULSE_BLOCK_CHARS,
  PULSE_REFRESH_LOCK,
  PULSE_SNAPSHOT_FILE,
  PULSE_STATE_DIR,
  PULSE_STREAM,
} from "../../../src/core/pulse/constants.ts";
import { PULSE_ASK_RULE } from "../../../src/core/pulse/ask-rule.ts";
import { pulseWrite } from "../../../src/core/pulse/handler.ts";
import { PULSE_LANGUAGE_RULE } from "../../../src/core/pulse/language-rule.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore } from "../../helpers/test-store.ts";
import { utf16Length, utf8Bytes } from "../../../hooks/lib/host-context-ceiling.ts";
import { boardStore } from "./fixtures/board-store.ts";
import {
  answerRec,
  at,
  claimAndItem,
  closeRec,
  DAY,
  editRec,
  itemRec,
  linesRec,
  projectRec,
  raiseRec,
  ref,
  slotRec,
  type ItemSpec,
} from "./fixtures/records.ts";
import { repoProject } from "./fixtures/project.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { MY_APP_ID, namedBoardRecords } from "./fixtures/named-board.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

/**
 * The session block of `group` for `records` at `now`, through
 * `pulseSessionBlock` on a test store whose working directory is a
 * repository named `group`, with the untrusted fence taken off. Every
 * block carries the one instruction on the language of the board's texts
 * under its header, once and naming no language (change
 * pulse-writing-language): asserted here, then taken off so the line
 * checks below read the items; `full` keeps it, for the checks of the
 * budget, which count it.
 */
function blockOf(
  records: StoreRecord[],
  group: string | null,
  options: {
    now?: number;
    language?: string;
    measure?: (text: string) => number;
    /** Keep the instruction line: the whole block as printed. */
    full?: true;
    /** The working directory is a plain folder: outside projects. */
    plain?: true;
    /** Display names by project key (change pulse-project-names). */
    names?: Readonly<Record<string, string>>;
  } = {},
): string {
  const board = boardStore("o2b-pulse-session-block-");
  setSystemTime(new Date(options.now ?? at(60)));
  try {
    if (options.language !== undefined) board.setting("pulse.language", options.language);
    for (const [key, name] of Object.entries(options.names ?? {})) board.nameProject(key, name);
    board.put(records);
    let workspaceDir: string | null = null;
    if (group !== null) {
      workspaceDir = join(dirname(board.root), group);
      mkdirSync(options.plain === true ? workspaceDir : join(workspaceDir, ".git"), {
        recursive: true,
      });
    }
    const fenced = pulseSessionBlock({
      view: PULSE_VIEW_OPERATIONS,
      webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
      vault: null,
      workspaceDir,
      ...(options.measure !== undefined ? { measure: options.measure } : {}),
    });
    if (fenced === "") return "";
    const lines = fenced.split("\n").slice(1, -1);
    expect(lines[1]).toBe(PULSE_LANGUAGE_RULE);
    expect(lines.filter((line) => line === PULSE_LANGUAGE_RULE)).toHaveLength(1);
    expect(lines.join("\n")).not.toMatch(/Board language|Pulse board \(/u);
    return (options.full === true ? lines : [lines[0]!, ...lines.slice(2)]).join("\n");
  } finally {
    setSystemTime();
    board.cleanup();
  }
}

/** One claim and `specs.length` items under it, the i-th raised at minute i. */
function items(specs: ReadonlyArray<Partial<ItemSpec>>): { records: StoreRecord[]; ids: string[] } {
  const claim = ref(at(-1));
  const ids = specs.map((_, i) => ref(at(i)));
  return {
    ids,
    records: [
      slotRec({ ref: claim, at: at(-1) }),
      ...specs.map((spec, i) => itemRec({ ref: ids[i]!, claim, n: i + 1, at: at(i), ...spec })),
    ],
  };
}

/**
 * The footer line of the block, as the rule's one definition gives it
 * (change pulse-notices, D11): the duty to raise a notice, not the bare
 * clause it replaces.
 */
const FOOTER_EN =
  "Each turn: merge, release, verdict, failure, published task, changed " +
  `decision, on the board with brain_pulse. ${PULSE_ASK_RULE.footer}`;

describe("the block of a group (pulseSessionBlock)", () => {
  test("one open item renders the header, its line and the closing line", () => {
    const { records } = items([{ summary: "Which database?" }]);
    expect(blockOf(records, "alpha")).toBe(
      "Pulse board, project alpha: 1 open, 0 answered, 0 notices, 0 stale.\n" +
        "=1 question blocked: Which database?\n" +
        FOOTER_EN,
    );
  });

  test("an unknown group gives the reminder block too, no group gives nothing", () => {
    const { records, ids } = items([{ summary: "closed" }]);
    const closed = [
      ...records,
      closeRec({ item: ids[0]!, ref: ref(at(5)), at: at(5) }),
      linesRec({ now: "working", at: at(6) }),
    ];
    // Change pulse-notices, D11: an empty board (a project with nothing
    // live, an unknown group included) injects the block with the turn
    // reminder; no group at all still gives nothing.
    expect(blockOf(closed, "alpha").split("\n")).toEqual([
      "Pulse board, project alpha: 0 open, 0 answered, 0 notices, 0 stale.",
      FOOTER_EN,
    ]);
    expect(blockOf(closed, "beta").split("\n")).toEqual([
      "Pulse board, project beta: 0 open, 0 answered, 0 notices, 0 stale.",
      FOOTER_EN,
    ]);
    expect(blockOf(records, null)).toBe("");
  });

  test("25 items of 400 characters stay within 400 in UTF-16 and in UTF-8 and count the rest", () => {
    const summary = "Résumé of the choice ".repeat(20).slice(0, 400);
    const { records } = items(Array.from({ length: 25 }, () => ({ summary })));
    for (const measure of [utf16Length, utf8Bytes]) {
      const block = blockOf(records, "alpha", { measure, full: true });
      expect(measure(block)).toBeLessThanOrEqual(PULSE_BLOCK_CHARS);
      const shown = block.split("\n").filter((line) => line.startsWith("=")).length;
      expect(shown).toBeGreaterThan(0);
      expect(block.endsWith(`+${25 - shown} more`)).toBe(true);
      expect(block.split("\n")[0]).toBe(
        "Pulse board, project alpha: 25 open, 0 answered, 0 notices, 0 stale.",
      );
    }
  });

  test("a long summary an earlier release stored is cut at the end of a word (change pulse-short-titles)", () => {
    const summary = "Résumé of the choice ".repeat(20).trim();
    const { records } = items([{ summary }]);
    const line = blockOf(records, "alpha", { full: true })
      .split("\n")
      .find((l) => l.startsWith("="))!;
    const shown = line.slice(line.indexOf("Résumé"), -"...".length);
    expect(line.endsWith("...")).toBe(true);
    expect(shown.length).toBeGreaterThan(20);
    expect(summary.startsWith(`${shown} `)).toBe(true);
  });

  test("a summary of which a cut at a word leaves too little is counted, not begun", () => {
    const { records } = items([{ summary: `Résumé ${"é".repeat(300)}` }]);
    const lengths = new Set<number>();
    for (let room = 200; room < 420; room += 4) {
      // The block measured as if its budget were `room`.
      const block = blockOf(records, "alpha", {
        measure: (text) => text.length + PULSE_BLOCK_CHARS - room,
      });
      const line = block.split("\n").find((l) => l.startsWith("="));
      if (line?.endsWith("...")) lengths.add([...line.slice(line.indexOf("Résumé"), -3)].length);
    }
    expect(lengths.size).toBeGreaterThan(3);
    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(12);
  });

  test("items come in number order, stale items are marked, answered items are replies waiting", () => {
    const { records, ids } = items([
      { summary: "goes on meanwhile", waiting: "continuing", meanwhile: "writing tests" },
      { summary: "stops until told", waiting: "blocked" },
      { summary: "answered one", waiting: "blocked" },
    ]);
    const answered = [...records, answerRec({ item: ids[2]!, text: "yes", at: at(10) })];
    const block = blockOf(answered, "alpha", { now: at(0) + 4 * DAY });
    const lines = block.split("\n");
    expect(lines[0]).toBe("Pulse board, project alpha: 2 open, 1 answered, 0 notices, 3 stale.");
    expect(lines.slice(1, 4)).toEqual([
      "=1 question continuing stale: goes on meanwhile",
      "=2 question blocked stale: stops until told",
      "=3 question blocked stale: answered one",
    ]);
    expect(lines[4]).toBe(`Replies waiting: =3. ${FOOTER_EN}`);
  });

  test("the header names no language", () => {
    const { records } = items([{ summary: "x", kind: "notice", waiting: null }]);
    expect(blockOf(records, "alpha")).toContain("\n=1 notice: x\n");
    expect(blockOf(records, "alpha")).toStartWith(
      "Pulse board, project alpha: 0 open, 0 answered, 1 notices, 0 stale.",
    );
  });

  test("on a board an earlier release gave the language fr every fixed word is English, no language is named, and the block stays within the budget", () => {
    const { records, ids } = items([
      { summary: "Le travail continue", waiting: "continuing", meanwhile: "on écrit les tests" },
      { summary: "En attente de consignes", waiting: "blocked" },
      { summary: "Point déjà répondu", waiting: "blocked" },
    ]);
    const answered = [...records, answerRec({ item: ids[2]!, text: "oui", at: at(10) })];
    const block = blockOf(answered, "alpha", { now: at(0) + 4 * DAY, language: "fr", full: true });
    const lines = block.split("\n");
    expect(lines.slice(0, 2)).toEqual([
      "Pulse board, project alpha: 2 open, 1 answered, 0 notices, 3 stale.",
      PULSE_LANGUAGE_RULE,
    ]);
    expect(lines.slice(2, 5)).toEqual([
      "=1 question continuing stale: Le travail continue",
      "=2 question blocked stale: En attente de consignes",
      "=3 question blocked stale: Point déjà répondu",
    ]);
    expect(lines[5]).toBe(`Replies waiting: =3. ${FOOTER_EN}`);
    expect(block.length).toBeLessThanOrEqual(PULSE_BLOCK_CHARS);
  });

  test("2.2.0 numbers first, then tokens; a plain folder's block is outside projects, by q", () => {
    const old = items([{ summary: "raised under 2.2.0" }]);
    const project = ref(at(10));
    const records = [
      ...old.records,
      projectRec({ at: at(10), key: "alpha", id: project, letters: "al" }),
      raiseRec({ at: at(11), item: ref(at(11)), project_id: project, n: 1, summary: "by token" }),
      raiseRec({ at: at(12), item: ref(at(12)), project_id: "outside", n: 1, summary: "loose" }),
    ];
    expect(blockOf(records, "alpha").split("\n").slice(0, 3)).toEqual([
      "Pulse board, project alpha: 2 open, 0 answered, 0 notices, 0 stale.",
      "=1 question blocked: raised under 2.2.0",
      "=al1 question blocked: by token",
    ]);
    expect(blockOf(records, "notes", { plain: true }).split("\n").slice(0, 2)).toEqual([
      "Pulse board, project Outside projects: 1 open, 0 answered, 0 notices, 0 stale.",
      "=q1 question blocked: loose",
    ]);
  });

  test("a plain folder whose 2.2.0 group no write adopted yet gets that group's open and answered items", () => {
    const open = claimAndItem({ at: at(1), project: "notes", summary: "Old open question" });
    const answered = itemRec({
      ref: ref(at(3)),
      claim: open.claim,
      n: 2,
      at: at(3),
      project: "notes",
      summary: "Old answered question",
    });
    const records = [
      ...open.records,
      answered,
      answerRec({ item: answered.body["ref"] as string, text: "use B", at: at(4) }),
    ];
    const block = blockOf(records, "notes", { plain: true });
    expect(block).toContain("=1 question blocked: Old open question");
    expect(block).toContain("=2 question blocked: Old answered question");
    expect(block).toContain("=2.");
  });

  test("a language an earlier release stored is not named; the block is the one of a store without it", () => {
    const { records } = items([{ summary: "x" }]);
    expect(blockOf(records, "alpha", { language: "fr", full: true })).toBe(
      blockOf(records, "alpha", { full: true }),
    );
  });
});

describe("pulseSessionBlock on a board stream that cannot be read whole", () => {
  test("the hooks answer from the snapshot on disk, brain_context from the fold made in memory", () => {
    const store = makeTestStore("o2b-pulse-session-block-");
    try {
      withDeviceId("dev-a", () => {
        const caller = {
          project: repoProject("alpha"),
          agent: "agent-1",
          session: null,
          authority: "agent",
        } as const;
        const answer = pulseWrite(
          { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
          {
            ...withChangeText({
              changes: [
                {
                  action: "raise",
                  kind: "question",
                  summary: "Which database?",
                  waiting: "blocked",
                },
              ],
            }),
          },
        );
        expect(answer.status).toBe("ok");
        const [shard] = listShards(partitionDir(store.root, "shared"), {
          stream: PULSE_STREAM,
        });
        rmSync(shard!.path);
        mkdirSync(shard!.path);
        const workspaceDir = join(dirname(store.root), "alpha");
        mkdirSync(join(workspaceDir, ".git"), { recursive: true });

        // A hook passes a lock budget: the snapshot on disk still shows the item.
        const hook = pulseSessionBlock({
          view: PULSE_VIEW_OPERATIONS,
          webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
          vault: null,
          workspaceDir,
          budgetMs: 250,
        });
        expect(hook).toContain("=al1 question blocked: Which database?");
        // brain_context waits the store lock wait: the fold of what was read holds nothing.
        expect(
          pulseSessionBlock({
            view: PULSE_VIEW_OPERATIONS,
            webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
            vault: null,
            workspaceDir,
          }),
        ).toBe("");

        // With no snapshot on disk a hook has nothing to answer from.
        const handle = openStore({ root: store.root, device: "dev-a" });
        rmSync(join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE));
        expect(
          pulseSessionBlock({
            view: PULSE_VIEW_OPERATIONS,
            webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
            vault: null,
            workspaceDir,
            budgetMs: 250,
          }),
        ).toBe("");
      });
    } finally {
      store.cleanup();
    }
  });
});

describe("pulseSessionBlock past its budget with no snapshot on disk (review of step S5)", () => {
  test("a hook gets no block and folds nothing; brain_context still folds in memory", () => {
    const store = makeTestStore("o2b-pulse-session-block-");
    try {
      withDeviceId("dev-a", () => {
        const caller = {
          project: repoProject("alpha"),
          agent: "agent-1",
          session: null,
          authority: "agent",
        } as const;
        const answer = pulseWrite(
          { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
          withChangeText({
            changes: [
              { action: "raise", kind: "question", summary: "Which database?", waiting: "blocked" },
            ],
          }),
        );
        expect(answer.status).toBe("ok");
        const handle = openStore({ root: store.root, device: "dev-a" });
        rmSync(join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE));
        const workspaceDir = join(dirname(store.root), "alpha");
        mkdirSync(join(workspaceDir, ".git"), { recursive: true });
        const release = acquireDirLock(
          join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_REFRESH_LOCK),
          { staleMs: STORE_LOCK_STALE_MS, budgetMs: 0, label: "store lock", remedy: "-" },
        );
        try {
          expect(
            pulseSessionBlock({
              view: PULSE_VIEW_OPERATIONS,
              webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
              vault: null,
              workspaceDir,
              budgetMs: 0,
            }),
          ).toBe("");
          expect(
            pulseSessionBlock({
              view: PULSE_VIEW_OPERATIONS,
              webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
              vault: null,
              workspaceDir,
            }),
          ).toContain("=al1 question blocked: Which database?");
        } finally {
          release();
        }
      });
    } finally {
      store.cleanup();
    }
    // The call without a budget waits out the store's lock wait before it folds in memory.
  }, 30_000);
});

describe("the block of a named project (change pulse-project-names, D6)", () => {
  test("the header names the display name, and the key without one", () => {
    const records = namedBoardRecords();
    expect(blockOf(records, "my-app", { names: { "my-app": "My App" } }).split("\n")[0]).toBe(
      "Pulse board, project My App: 1 open, 0 answered, 0 notices, 0 stale.",
    );
    expect(blockOf(records, "my-app").split("\n")[0]).toBe(
      "Pulse board, project my-app: 1 open, 0 answered, 0 notices, 0 stale.",
    );
  });

  test("with a name of 64 code points the block stays within 400 characters", () => {
    const long = "😀".repeat(64);
    const many = Array.from({ length: 20 }, (_, i) =>
      raiseRec({
        at: at(10 + i),
        item: ref(at(10 + i)),
        project_id: MY_APP_ID,
        n: 2 + i,
        summary: `A question of four hundred characters ${i} `.padEnd(400, "x"),
      }),
    );
    for (const measure of [utf16Length, utf8Bytes]) {
      const block = blockOf([...namedBoardRecords(), ...many], "my-app", {
        names: { "my-app": long },
        measure,
        full: true,
      });
      expect(measure(block)).toBeLessThanOrEqual(PULSE_BLOCK_CHARS);
    }
  });

  test("a name and summaries that grow when the text is neutralised stay within 400 as printed", () => {
    // 64 code points: every `<` is printed as `&lt;`, three characters more each.
    const tags = `${"<b>".repeat(21)}x`;
    const many = Array.from({ length: 20 }, (_, i) =>
      raiseRec({
        at: at(10 + i),
        item: ref(at(10 + i)),
        project_id: MY_APP_ID,
        n: 2 + i,
        summary: `<i>A question ${i} <b>with tags</b> `.padEnd(120, "<b>"),
      }),
    );
    for (const measure of [utf16Length, utf8Bytes]) {
      const block = blockOf([...namedBoardRecords(), ...many], "my-app", {
        names: { "my-app": tags },
        measure,
        full: true,
      });
      expect(block.split("\n")[0]).toContain(`project ${"&lt;b>".repeat(21)}x:`);
      expect(block.split("\n").some((line) => line.startsWith("=ma2 "))).toBe(true);
      expect(measure(block)).toBeLessThanOrEqual(PULSE_BLOCK_CHARS);
    }
  });

  test("a name of 64 emoji too long for the block is cut with the ellipsis, and the block stays within the budget in bytes", () => {
    const long = "😀".repeat(64);
    const named = (measure: (text: string) => number) =>
      blockOf(namedBoardRecords(), "my-app", {
        names: { "my-app": long },
        measure,
        full: true,
      });
    // In bytes the least block with the whole name and the instruction line does not fit: the name is cut.
    const bytes = named(utf8Bytes);
    expect(utf8Bytes(bytes)).toBeLessThanOrEqual(PULSE_BLOCK_CHARS);
    expect(bytes.split("\n")[0]).toMatch(/^Pulse board, project (😀)+\.\.\.: 1 open, /u);
    expect(bytes.split("\n")[1]).toBe(PULSE_LANGUAGE_RULE);
    expect(bytes).not.toContain(long);
    // In UTF-16 code units it fits whole.
    const units = named(utf16Length);
    expect(utf16Length(units)).toBeLessThanOrEqual(PULSE_BLOCK_CHARS);
    expect(units.split("\n")[0]).toContain(`project ${long}:`);
  });
});

describe("the order of the open notices (change pulse-notices, design D9.2 point 1)", () => {
  test("an old notice that was edited is listed above a newer one, the asks keep their order", () => {
    const { records, ids } = items([
      { summary: "Merged: the import fix", kind: "notice", waiting: null },
      { summary: "Merged: the export fix", kind: "notice", waiting: null },
      { summary: "Which database?" },
    ]);
    const edited = [
      ...records,
      editRec({
        item: ids[0]!,
        fields: { summary: "Merged: the import fix, take two" },
        at: at(5),
      }),
    ];
    const lines = blockOf(edited, "alpha").split("\n");
    const place = (needle: string) => lines.findIndex((l) => l.includes(needle));
    expect(place("Which database?")).toBeGreaterThan(0);
    expect(place("Which database?")).toBeLessThan(place("take two"));
    expect(place("take two")).toBeLessThan(place("export fix"));
  });
});

/*
 * The notices in the block (change pulse-notices, D6; spec `pulse-session`
 * "The session block counts notices apart", "The session block's footer
 * carries the notice rule"): the header counts the open notices apart, the
 * block lists them after the asks and the answered items, the most
 * recently changed first, no notice carries the stale word, and the footer
 * and the replies line end with the rule's sentence.
 */
describe("the notices in the block (change pulse-notices, D6)", () => {
  /** Two open questions, one answered approval and three open notices. */
  function asksAndNotices(): { records: StoreRecord[]; ids: string[] } {
    const { records, ids } = items([
      { summary: "First question" },
      { summary: "Second question" },
      { summary: "The approval", kind: "approval" },
      { summary: "Oldest notice", kind: "notice", waiting: null },
      { summary: "Middle notice", kind: "notice", waiting: null },
      { summary: "Newest notice", kind: "notice", waiting: null },
    ]);
    return { records: [...records, answerRec({ item: ids[2]!, text: "yes", at: at(10) })], ids };
  }

  test("the header counts the notices apart, and the block lists them after the asks and the answered items", () => {
    const block = blockOf(asksAndNotices().records, "alpha");
    const lines = block.split("\n");
    expect(lines[0]).toBe("Pulse board, project alpha: 2 open, 1 answered, 3 notices, 0 stale.");
    // The footer of the notice rule's duty (change pulse-notices, D11) is
    // short enough that every live item stays listed; the order holds.
    expect(lines.slice(1, 7)).toEqual([
      "=1 question blocked: First question",
      "=2 question blocked: Second question",
      "=3 approval blocked: The approval",
      "=6 notice: Newest notice",
      "=5 notice: Middle notice",
      "=4 notice: Oldest notice",
    ]);
    expect(lines[7]).toBe(`Replies waiting: =3. ${FOOTER_EN}`);
    expect(lines).toHaveLength(8);
  });

  test("a board an earlier release gave the language fr counts the notices in English and names no language", () => {
    const block = blockOf(asksAndNotices().records, "alpha", { language: "fr", full: true });
    expect(block.split("\n").slice(0, 2)).toEqual([
      "Pulse board, project alpha: 2 open, 1 answered, 3 notices, 0 stale.",
      PULSE_LANGUAGE_RULE,
    ]);
  });

  test("a burst of notices raised before the questions still lists the questions first", () => {
    const { records } = items([
      ...Array.from({ length: 15 }, (_, i) => ({
        summary: `Notice ${i + 1}`,
        kind: "notice",
        waiting: null,
      })),
      { summary: "First question" },
      { summary: "Second question" },
    ]);
    const block = blockOf(records, "alpha");
    const lines = block.split("\n");
    expect(lines[0]).toBe("Pulse board, project alpha: 2 open, 0 answered, 15 notices, 0 stale.");
    expect(lines.slice(1, 3)).toEqual([
      "=16 question blocked: First question",
      "=17 question blocked: Second question",
    ]);
    // The block ends with the count of the items it does not show.
    expect(lines.at(-1)).toMatch(/^\+\d+ more$/u);
    expect(lines.at(-1)).not.toBe("+0 more");
  });

  test("a notice of a silent agent carries no stale word while the question beside it does", () => {
    const { records } = items([
      { summary: "Still waiting", agent: "quiet-agent" },
      { summary: "A result to read", kind: "notice", waiting: null, agent: "quiet-agent" },
    ]);
    const block = blockOf(records, "alpha", { now: at(0) + 4 * DAY });
    const lines = block.split("\n");
    expect(lines[0]).toBe("Pulse board, project alpha: 1 open, 0 answered, 1 notices, 1 stale.");
    expect(lines[1]).toBe("=1 question blocked stale: Still waiting");
    expect(lines[2]).toBe("=2 notice: A result to read");
  });

  test("the footer ends with the rule's sentence, on every board", () => {
    const { records } = items([{ summary: "Which database?" }]);
    expect(blockOf(records, "alpha").split("\n").at(-1)).toBe(FOOTER_EN);
    expect(blockOf(records, "alpha", { language: "fr" }).split("\n").at(-1)).toBe(FOOTER_EN);
  });

  test("a project with nothing live gives the reminder block and nothing else of the board", () => {
    const { records, ids } = items([{ summary: "closed early" }]);
    const closed = [...records, closeRec({ item: ids[0]!, ref: ref(at(5)), at: at(5) })];
    // Change pulse-notices, D11: an empty board injects the block with the
    // turn reminder (the footer), no item line and no address of the web
    // page, so a session of an empty project is given the duty too.
    const lines = blockOf(closed, "alpha").split("\n");
    expect(lines).toEqual([
      "Pulse board, project alpha: 0 open, 0 answered, 0 notices, 0 stale.",
      FOOTER_EN,
    ]);
    // The setting `pulse.turn_reminder` off takes the block away again.
    const off = boardStore("o2b-pulse-session-block-off-");
    setSystemTime(new Date(at(60)));
    try {
      off.setting("pulse.turn_reminder", false);
      off.put(closed);
      const dir = join(dirname(off.root), "alpha");
      mkdirSync(join(dir, ".git"), { recursive: true });
      expect(
        pulseSessionBlock({
          view: PULSE_VIEW_OPERATIONS,
          webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
          vault: null,
          workspaceDir: dir,
        }),
      ).toBe("");
    } finally {
      setSystemTime();
      off.cleanup();
    }
  });
});

describe("the budget of the block (change pulse-writing-language)", () => {
  test("is the 470 the items had and the instruction line with its line break", () => {
    expect(PULSE_BLOCK_CHARS).toBe(470 + PULSE_LANGUAGE_RULE.length + 1);
    // ASCII: the same in UTF-16 units and in UTF-8 bytes.
    expect(utf8Bytes(PULSE_LANGUAGE_RULE)).toBe(utf16Length(PULSE_LANGUAGE_RULE));
  });
});
