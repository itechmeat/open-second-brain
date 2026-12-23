/**
 * The source of the store as the board uses it: an entry that lacks one of
 * its functions, or its path, is refused by name before anything is asked;
 * below local reach nothing is asked; and an action asks in one order, the
 * root for a lost page, then the look, then the handle of a write.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { boardHeldHere, runBoardAction } from "../../../src/core/board/actions.ts";
import { captureHealth } from "../../../src/core/board/capture-health.ts";
import { captureItems } from "../../../src/core/board/capture.ts";
import { checkTask } from "../../../src/core/board/check.ts";
import { quietCardQuestions } from "../../../src/core/board/dream-step.ts";
import { expireInbox } from "../../../src/core/board/expire.ts";
import { intakeCandidates } from "../../../src/core/board/intake.ts";
import { resolveBoardProject } from "../../../src/core/board/project-resolver.ts";
import { buildBoard } from "../../../src/core/board/projection.ts";
import { readBoardFold, type BoardStoreSource } from "../../../src/core/board/read.ts";
import { completeItem } from "../../../src/core/board/route-completion.ts";
import { boardSessionBlock, boardSessionStore } from "../../../src/core/board/session-block.ts";
import { raiseDueTriggers } from "../../../src/core/board/triggers.ts";
import { writeBoardRecords } from "../../../src/core/board/write.ts";
import { buildMorningBrief } from "../../../src/core/brain/temporal/morning-brief.ts";
import { buildTodayDashboard } from "../../../src/core/brain/temporal/today-dashboard.ts";
import { weeklyBoard } from "../../../src/core/brain/temporal/weekly-brief.ts";
import { pendingDreamDigest } from "../../../src/core/delivery/digest-brief.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { boardStoreWith } from "../../../src/core/maintenance/board-store.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { humanContext } from "./fixtures/actions.ts";
import { captured } from "./fixtures/capture.ts";
import { BOARD_FOLD, BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-board-store-source-");
});
afterEach(() => env.cleanup());

const now = new Date();
const read = { readable: () => true, now, project: null, captureProject: null } as const;
const level = { kind: "common" } as const;
const session = {
  kind: "session",
  session: "s-1",
  turns: null,
  adapter: null,
  lineageRoot: null,
} as const;

type Member = keyof BoardStoreSource;

/** Each entry, the parts of the source it checks, and its call with `source`. */
const ENTRIES: ReadonlyArray<
  readonly [string, ReadonlyArray<Member>, (source: BoardStoreSource) => unknown]
> = [
  [
    "runBoardAction",
    ["look", "openWriter", "root", "configPath", "foldTopics"],
    (source) => runBoardAction(env.vault, { action: "show" }, humanContext({ source })),
  ],
  [
    "boardHeldHere",
    ["look", "root", "configPath", "foldTopics"],
    (source) => boardHeldHere(source, BOARD_HOST.view),
  ],
  [
    "captureItems",
    ["look", "openWriter", "configPath", "foldTopics"],
    (source) =>
      captureItems(env.vault, [captured("next-step", "Ship it")], {
        ...humanContext({ source }),
        channel: "cli",
        directory: null,
      } as never),
  ],
  [
    "intakeCandidates",
    ["look", "openWriter", "configPath", "foldTopics"],
    (source) =>
      intakeCandidates(env.vault, session, [], {
        source,
        channel: "mcp",
        readable: () => true,
        boardHost: BOARD_HOST,
      }),
  ],
  [
    "completeItem",
    ["look", "openWriter", "configPath", "foldTopics"],
    (source) =>
      completeItem(env.vault, "pledge:a", {
        topics: BOARD_TOPICS,
        actor: "human",
        boardHost: BOARD_HOST,
        source,
      }),
  ],
  [
    "expireInbox",
    ["look", "openWriter", "configPath", "foldTopics"],
    (source) => expireInbox(env.vault, 0, { boardHost: BOARD_HOST, source }),
  ],
  [
    "writeBoardRecords",
    ["look", "openWriter", "configPath", "foldTopics"],
    (source) => writeBoardRecords(env.vault, [], { channel: "cli", agent: "cli", source }),
  ],
  [
    "readBoardFold",
    ["look", "configPath", "foldTopics"],
    (source) => readBoardFold(env.vault, { source }),
  ],
  [
    "checkTask",
    ["look", "configPath", "foldTopics"],
    (source) => checkTask(env.vault, { session: "s-1", agent: "cli", source }),
  ],
  [
    "buildBoard",
    ["look", "configPath", "foldTopics"],
    (source) => buildBoard(env.vault, { ...read, audience: "local", level, source }),
  ],
  [
    "captureHealth",
    ["look", "configPath", "foldTopics"],
    (source) => captureHealth(env.vault, { reach: TRANSPORT_REACH.local, now, source }),
  ],
  [
    "raiseDueTriggers",
    ["look", "configPath", "foldTopics"],
    (source) => raiseDueTriggers(env.vault, 0, { source }),
  ],
  [
    "quietCardQuestions",
    ["look", "configPath", "foldTopics"],
    (source) => quietCardQuestions(env.vault, { reach: TRANSPORT_REACH.local, now, source }),
  ],
  [
    "boardSessionStore",
    ["look", "configPath", "foldTopics"],
    (source) => boardSessionStore(source),
  ],
  [
    "boardSessionBlock",
    ["look", "configPath", "foldTopics"],
    (source) => boardSessionBlock(env.vault, { project: null, now, source }),
  ],
  [
    "resolveBoardProject",
    ["look", "configPath", "foldTopics"],
    (source) =>
      resolveBoardProject(env.parent, null, {
        reach: "remote",
        homeDir: env.parent,
        boardHost: BOARD_HOST,
        source,
      }),
  ],
  [
    "weeklyBoard",
    ["look", "configPath", "foldTopics"],
    (source) => weeklyBoard(env.vault, { windowStart: "", windowEnd: "", source }),
  ],
  [
    "buildTodayDashboard",
    ["look", "configPath", "foldTopics"],
    (source) => buildTodayDashboard(env.vault, { board: source } as never),
  ],
  [
    "buildMorningBrief",
    ["look", "configPath", "foldTopics"],
    (source) => buildMorningBrief(env.vault, { privateBoard: source } as never, env.configPath),
  ],
  [
    "pendingDreamDigest",
    ["look", "configPath", "foldTopics"],
    (source) => pendingDreamDigest(env.vault, undefined, TRANSPORT_REACH.local, { source }),
  ],
];

/** A source whose every function fails the test, without the part `lacks`. */
function silent(lacks?: Member): BoardStoreSource {
  const asked = (name: string) => () => {
    throw new Error(`${name} was asked before the refusal`);
  };
  const parts: Record<Member, unknown> = {
    look: asked("look"),
    openWriter: asked("openWriter"),
    root: asked("root"),
    configPath: undefined,
    foldTopics: asked("foldTopics"),
  };
  if (lacks !== undefined) delete parts[lacks];
  return parts as unknown as BoardStoreSource;
}

/** What `run` throws, or `null`. */
function thrown(run: () => unknown): unknown {
  try {
    run();
    return null;
  } catch (err) {
    return err;
  }
}

describe("a source that lacks a part", () => {
  for (const [name, members, call] of ENTRIES) {
    test(`${name} refuses it by name before it asks for anything`, () => {
      for (const member of members) {
        for (const withheld of [false, true]) {
          const err = thrown(() => withPrivateWithheld(withheld, () => call(silent(member))));
          expect([member, err instanceof MissingOperationError]).toEqual([member, true]);
          expect((err as Error).message).toContain(member);
        }
      }
      // The two briefs are asked for a board section by the source itself.
      if (name === "buildTodayDashboard" || name === "buildMorningBrief") return;
      expect(thrown(() => call(undefined as never))).toBeInstanceOf(MissingOperationError);
    });
  }

  test("an open handle without its configuration is refused where the path is handed on", () => {
    const store = {} as never;
    for (const call of [
      () => writeBoardRecords(null, [], { channel: "cli", agent: "cli", store } as never),
      () => buildBoard(null, { ...read, audience: "local", level, store } as never),
      () => captureHealth(null, { reach: TRANSPORT_REACH.local, now, store } as never),
      () => raiseDueTriggers(env.vault, 0, { store } as never),
    ]) {
      const err = thrown(call);
      expect(err).toBeInstanceOf(MissingOperationError);
      expect((err as Error).message).toContain("configPath");
    }
  });

  test("an open handle without the topic fold is refused by name", () => {
    const store = {} as never;
    const configPath = env.configPath;
    for (const call of [
      () => readBoardFold(null, { store } as never),
      () =>
        writeBoardRecords(null, [], { channel: "cli", agent: "cli", store, configPath } as never),
      () => buildBoard(null, { ...read, audience: "local", level, store, configPath } as never),
      () => raiseDueTriggers(env.vault, 0, { store, configPath } as never),
    ]) {
      const err = thrown(call);
      expect(err).toBeInstanceOf(MissingOperationError);
      expect((err as Error).message).toContain("foldTopics");
    }
  });
});

/** The source of the test's own store, with the questions asked of it in order. */
function recorded(): { readonly source: BoardStoreSource; readonly asked: string[] } {
  const own = boardStoreWith(env.configPath, BOARD_FOLD);
  const asked: string[] = [];
  const note = <A extends unknown[], R>(name: string, run: (...args: A) => R) => {
    return (...args: A): R => {
      asked.push(name);
      return run(...args);
    };
  };
  return {
    asked,
    source: {
      look: note("look", own.look),
      openWriter: note("openWriter", own.openWriter),
      root: note("root", own.root),
      configPath: own.configPath,
      foldTopics: own.foldTopics,
    },
  };
}

const capture = {
  action: "capture",
  items: [captured("next-step", "Ship the beta")],
} as const;

describe("the order of an action", () => {
  test("below local reach nothing is asked", () => {
    const answer = withPrivateWithheld(true, () =>
      runBoardAction(env.vault, capture, humanContext({ source: silent() })),
    );
    expect(answer.refusal?.code).toBe("local-only");
    expect(withPrivateWithheld(true, () => boardHeldHere(silent(), BOARD_HOST.view))).toBe(false);
  });

  test("the root is asked for a lost page, then the store is looked at, and a write opens it last", () => {
    const { source, asked } = recorded();
    const shown = runBoardAction(env.vault, { action: "show" }, humanContext({ source }));
    expect(shown.refusal).toBeNull();
    expect(asked.slice(0, 2)).toEqual(["root", "look"]);
    expect(asked).not.toContain("openWriter");
    const context = humanContext({ source, directory: null });
    const made = runBoardAction(env.vault, capture, context);
    asked.length = 0;
    const id = made.changed[0]!.identity;
    expect(runBoardAction(env.vault, { action: "claim", id }, context).refusal).toBeNull();
    expect(asked.slice(0, 2)).toEqual(["root", "look"]);
    expect(asked.indexOf("openWriter")).toBeGreaterThan(1);
  });

  test("the error of the look is thrown, after the root and before anything else", () => {
    const { source, asked } = recorded();
    const broken = new Error("the store cannot be inspected");
    const failing = {
      ...source,
      look: () => {
        asked.push("look");
        return { error: broken };
      },
    };
    expect(
      thrown(() => runBoardAction(env.vault, capture, humanContext({ source: failing }))),
    ).toBe(broken);
    expect(asked).toEqual(["root", "look"]);
  });

  test("a machine without the private partition is refused at the look: no store is opened", () => {
    env.cleanup();
    env = makeStoreEnv("o2b-board-store-source-shared-", { partitions: ["shared"] });
    const { source, asked } = recorded();
    const answer = runBoardAction(env.vault, capture, humanContext({ source }));
    expect(answer.refusal?.code).toBe("needs-private");
    expect(asked).toEqual(["root", "look"]);
  });
});
