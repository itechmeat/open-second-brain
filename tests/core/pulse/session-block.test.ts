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
  PULSE_REFRESH_LOCK,
  PULSE_SNAPSHOT_FILE,
  PULSE_STATE_DIR,
  PULSE_STREAM,
} from "../../../src/core/pulse/constants.ts";
import { pulseWrite } from "../../../src/core/pulse/handler.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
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

/**
 * The session block of `group` for `records` at `now`, through
 * `pulseSessionBlock` on a test store whose working directory is a
 * repository named `group`, with the untrusted fence taken off.
 */
function blockOf(
  records: StoreRecord[],
  group: string | null,
  options: {
    now?: number;
    language?: string;
    measure?: (text: string) => number;
    /** The working directory is a plain folder: outside projects. */
    plain?: true;
    /** Display names by project key (change pulse-project-names). */
    names?: Readonly<Record<string, string>>;
  } = {},
): string {
  const board = boardStore("osb-pulse-session-block-");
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
      vault: null,
      workspaceDir,
      ...(options.measure !== undefined ? { measure: options.measure } : {}),
    });
    return fenced === "" ? "" : fenced.split("\n").slice(1, -1).join("\n");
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

describe("the block of a group (pulseSessionBlock)", () => {
  test("one open item renders the header, its line and the closing line", () => {
    const { records } = items([{ summary: "Which database?" }]);
    expect(blockOf(records, "alpha")).toBe(
      "Pulse board (en), project alpha: 1 open, 0 answered, 0 stale.\n" +
        "=1 question blocked: Which database?\n" +
        "Read and write with brain_pulse.",
    );
  });

  test("a group with no open or answered item, an unknown group and no group give nothing", () => {
    const { records, ids } = items([{ summary: "closed" }]);
    const closed = [
      ...records,
      closeRec({ item: ids[0]!, ref: ref(at(5)), at: at(5) }),
      linesRec({ now: "working", at: at(6) }),
    ];
    expect(blockOf(closed, "alpha")).toBe("");
    expect(blockOf(records, "beta")).toBe("");
    expect(blockOf(records, null)).toBe("");
  });

  test("25 items of 400 characters stay within 400 in UTF-16 and in UTF-8 and count the rest", () => {
    const summary = "Résumé of the choice ".repeat(20).slice(0, 400);
    const { records } = items(Array.from({ length: 25 }, () => ({ summary })));
    for (const measure of [utf16Length, utf8Bytes]) {
      const block = blockOf(records, "alpha", { measure });
      expect(measure(block)).toBeLessThanOrEqual(400);
      const shown = block.split("\n").filter((line) => line.startsWith("=")).length;
      expect(shown).toBeGreaterThan(0);
      expect(block.endsWith(`+${25 - shown} more`)).toBe(true);
      expect(block.split("\n")[0]).toBe(
        "Pulse board (en), project alpha: 25 open, 0 answered, 0 stale.",
      );
    }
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
    expect(lines[0]).toBe("Pulse board (en), project alpha: 2 open, 1 answered, 3 stale.");
    expect(lines.slice(1, 4)).toEqual([
      "=1 question continuing stale: goes on meanwhile",
      "=2 question blocked stale: stops until told",
      "=3 question blocked stale: answered one",
    ]);
    expect(lines[4]).toBe("Replies waiting: =3. Read and write with brain_pulse.");
  });

  test("the board language is named", () => {
    const { records } = items([{ summary: "x", kind: "notice", waiting: null }]);
    expect(blockOf(records, "alpha")).toContain("\n=1 notice: x\n");
    expect(blockOf(records, "alpha")).toStartWith("Pulse board (en), project alpha: 1 open");
  });

  test("in ru every fixed word is Russian and the block stays within 400 characters", () => {
    const { records, ids } = items([
      { summary: "Продолжаем работу", waiting: "continuing", meanwhile: "пишем тесты" },
      { summary: "Стоит до указания", waiting: "blocked" },
      { summary: "Отвеченный пункт", waiting: "blocked" },
    ]);
    const answered = [...records, answerRec({ item: ids[2]!, text: "да", at: at(10) })];
    const block = blockOf(answered, "alpha", { now: at(0) + 4 * DAY, language: "ru" });
    const lines = block.split("\n");
    expect(lines[0]).toBe("Пульс (ru), проект alpha: открыто: 2, отвечено: 1, давно ждут: 3.");
    expect(lines.slice(1, 4)).toEqual([
      "=1 вопрос работа идёт давно ждёт: Продолжаем работу",
      "=2 вопрос работа стоит давно ждёт: Стоит до указания",
      "=3 вопрос работа стоит давно ждёт: Отвеченный пункт",
    ]);
    expect(lines[4]).toBe("Ответы ждут: =3. Читайте и пишите через brain_pulse.");
    for (const word of [
      "open",
      "answered",
      "stale",
      "question",
      "blocked",
      "continuing",
      "Pulse board",
      "Replies waiting",
      "more",
    ]) {
      expect(new RegExp(`\\b${word}\\b`, "u").test(block), word).toBe(false);
    }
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
      "Pulse board (en), project alpha: 2 open, 0 answered, 0 stale.",
      "=1 question blocked: raised under 2.2.0",
      "=al1 question blocked: by token",
    ]);
    expect(blockOf(records, "notes", { plain: true }).split("\n").slice(0, 2)).toEqual([
      "Pulse board (en), project Outside projects: 1 open, 0 answered, 0 stale.",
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

  test("a language with no table is named with the table it used", () => {
    const { records } = items([{ summary: "x" }]);
    expect(blockOf(records, "alpha", { language: "de" })).toStartWith(
      "Pulse board (de; en), project alpha: 1 open",
    );
  });
});

describe("pulseSessionBlock on a board stream that cannot be read whole", () => {
  test("the hooks answer from the snapshot on disk, brain_context from the fold made in memory", () => {
    const store = makeTestStore("osb-pulse-session-block-");
    try {
      withDeviceId("dev-a", () => {
        const caller = {
          project: repoProject("alpha"),
          agent: "agent-1",
          session: null,
          authority: "agent",
        } as const;
        const answer = pulseWrite(
          { caller },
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
        const hook = pulseSessionBlock({ vault: null, workspaceDir, budgetMs: 250 });
        expect(hook).toContain("=al1 question blocked: Which database?");
        // brain_context waits the store lock wait: the fold of what was read holds nothing.
        expect(pulseSessionBlock({ vault: null, workspaceDir })).toBe("");

        // With no snapshot on disk a hook has nothing to answer from.
        const handle = openStore({ root: store.root, device: "dev-a" });
        rmSync(join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE));
        expect(pulseSessionBlock({ vault: null, workspaceDir, budgetMs: 250 })).toBe("");
      });
    } finally {
      store.cleanup();
    }
  });
});

describe("pulseSessionBlock past its budget with no snapshot on disk (review of step S5)", () => {
  test("a hook gets no block and folds nothing; brain_context still folds in memory", () => {
    const store = makeTestStore("osb-pulse-session-block-");
    try {
      withDeviceId("dev-a", () => {
        const caller = {
          project: repoProject("alpha"),
          agent: "agent-1",
          session: null,
          authority: "agent",
        } as const;
        const answer = pulseWrite(
          { caller },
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
          expect(pulseSessionBlock({ vault: null, workspaceDir, budgetMs: 0 })).toBe("");
          expect(pulseSessionBlock({ vault: null, workspaceDir })).toContain(
            "=al1 question blocked: Which database?",
          );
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
      "Pulse board (en), project My App: 1 open, 0 answered, 0 stale.",
    );
    expect(blockOf(records, "my-app").split("\n")[0]).toBe(
      "Pulse board (en), project my-app: 1 open, 0 answered, 0 stale.",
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
      });
      expect(block.split("\n")[0]).toContain(`project ${long}:`);
      expect(measure(block)).toBeLessThanOrEqual(400);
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
      });
      expect(block.split("\n")[0]).toContain(`project ${"&lt;b>".repeat(21)}x:`);
      expect(block.split("\n").some((line) => line.startsWith("=ma2 "))).toBe(true);
      expect(measure(block)).toBeLessThanOrEqual(400);
    }
  });

  test("in ru a name of 64 emoji too long for the block is cut with the ellipsis, and the block stays within 400 bytes", () => {
    const long = "😀".repeat(64);
    const named = (measure: (text: string) => number) =>
      blockOf(namedBoardRecords(), "my-app", {
        names: { "my-app": long },
        language: "ru",
        measure,
      });
    // In bytes the least block with the whole name takes 415: the name is cut.
    const bytes = named(utf8Bytes);
    expect(utf8Bytes(bytes)).toBeLessThanOrEqual(400);
    expect(bytes.split("\n")[0]).toMatch(/^Пульс \(ru\), проект (😀)+\.\.\.: открыто: 1, /u);
    expect(bytes).not.toContain(long);
    // In UTF-16 code units it fits whole.
    const units = named(utf16Length);
    expect(utf16Length(units)).toBeLessThanOrEqual(400);
    expect(units.split("\n")[0]).toContain(`проект ${long}:`);
  });
});
