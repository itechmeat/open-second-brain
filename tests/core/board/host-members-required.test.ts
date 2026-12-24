/**
 * An entry of the board refuses a host that lacks one of the functions it
 * reads, by the name of that function, before it reads or writes anything:
 * never as a failed part of a pass, a default agent, a card of no project
 * or a session with no adapter.
 */
import { TEST_BOARD, TEST_DREAM } from "../../helpers/board-dream.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { runBoardAction } from "../../../src/core/board/actions.ts";
import { captureItems } from "../../../src/core/board/capture.ts";
import { readBoardDreamLogs } from "../../../src/core/board/dream-reads.ts";
import {
  boardDreamPassStep,
  runBoardDreamStep,
  withBoardPass,
} from "../../../src/core/board/dream-step.ts";
import { expireInbox } from "../../../src/core/board/expire.ts";
import { checkCaptureQuote, intakeCandidates } from "../../../src/core/board/intake.ts";
import { resolveBoardProject } from "../../../src/core/board/project-resolver.ts";
import { generatedSourceReason, readSessionTurns } from "../../../src/core/board/provenance.ts";
import { completeItem } from "../../../src/core/board/route-completion.ts";
import { enumerateSessionLogs } from "../../../src/core/board/session-logs.ts";
import { writeBoardRecords } from "../../../src/core/board/write.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import {
  MissingOperationError,
  type BoardHost,
  type BoardHostMember,
} from "../../../src/core/paths/index.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { BOARD_FOLD, BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-board-host-members-");
});
afterEach(() => env.cleanup());

/** The host without `member`; every function it still has fails the test when it is called. */
function hostWithout(member: BoardHostMember): BoardHost {
  const guarded = (record: object, prefix: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      const name = `${prefix}${key}`;
      if (name === member) continue;
      if (typeof value === "function") {
        out[key] = () => {
          throw new Error(`${name} was called before the refusal`);
        };
      } else if (typeof value === "object" && value !== null) out[key] = guarded(value, `${name}.`);
      else out[key] = value;
    }
    return out;
  };
  return guarded(BOARD_HOST, "") as unknown as BoardHost;
}

/** A store whose every property fails the test: an entry that touches it did not refuse first. */
const untouched = new Proxy({} as never, {
  get(_target, key) {
    throw new Error(`the store was read (${String(key)}) before the refusal`);
  },
});

const now = new Date();
const session = {
  kind: "session",
  session: "s-1",
  turns: null,
  adapter: null,
  lineageRoot: null,
} as const;

/** Each entry, the functions it reads, and its call with `boardHost`. */
const ENTRIES: ReadonlyArray<
  readonly [string, ReadonlyArray<BoardHostMember>, (boardHost: BoardHost) => unknown]
> = [
  [
    "runBoardAction",
    [
      "environment",
      "homeFolder",
      "machineConfig",
      "agentName",
      "repositoryLayout",
      "sessions.detectAdapterFromHead",
      "view.configuredViewTargetDir",
      "view.resolveViewTargetDir",
    ],
    (boardHost) =>
      runBoardAction(env.vault, { action: "show" }, {
        boardHost,
        source: OWN_STORE,
        store: untouched,
      } as never),
  ],
  [
    "captureItems",
    ["repositoryLayout", "sessions.detectAdapterFromHead", "view.configuredViewTargetDir"],
    (boardHost) =>
      captureItems(env.vault, [], { boardHost, source: OWN_STORE, store: untouched } as never),
  ],
  [
    "intakeCandidates",
    ["agentName", "sessions.detectAdapterFromHead", "view.configuredViewTargetDir"],
    (boardHost) =>
      intakeCandidates(env.vault, session, [], {
        boardHost,
        source: OWN_STORE,
        store: untouched,
      } as never),
  ],
  [
    "completeItem",
    ["agentName"],
    (boardHost) =>
      completeItem(env.vault, "pledge:a", {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost,
        store: untouched,
      }),
  ],
  [
    "expireInbox",
    ["agentName"],
    (boardHost) =>
      expireInbox(env.vault, 0, {
        source: OWN_STORE,
        boardHost,
        store: untouched,
      }),
  ],
  [
    "writeBoardRecords",
    ["agentName"],
    (boardHost) =>
      writeBoardRecords(env.vault, [], {
        source: OWN_STORE,
        channel: "queue",
        boardHost,
        store: untouched,
      }),
  ],
  [
    "boardDreamPassStep, before a pass starts",
    ["agentName"],
    (boardHost) => boardDreamPassStep({ ...TEST_BOARD, boardHost }),
  ],
  [
    "withBoardPass",
    ["agentName"],
    (boardHost) =>
      withBoardPass({} as never, {} as never, env.vault, untouched, true, {
        ...TEST_BOARD,
        boardHost,
      }),
  ],
  [
    "runBoardDreamStep",
    ["agentName"],
    (boardHost) =>
      runBoardDreamStep({
        topics: BOARD_TOPICS,
        dream: TEST_DREAM,
        vault: env.vault,
        store: untouched,
        nowMs: now.getTime(),
        owned: true,
        boardHost,
        place: {} as never,
      }),
  ],
  [
    "readBoardDreamLogs",
    [
      "environment",
      "homeFolder",
      "machineConfig",
      "repositoryLayout",
      "sessions.sessionRoots",
      "sessions.detectAdapterFromHead",
      "sessions.readSessionLedger",
      "sessions.isDreamSessionTranscript",
      "view.configuredViewTargetDir",
    ],
    (boardHost) =>
      readBoardDreamLogs(env.vault, {
        leftMs: null,
        ...BOARD_FOLD,
        boardHost,
        store: untouched,
        configPath: undefined,
        dream: TEST_BOARD.dream,
      }),
  ],
  [
    "enumerateSessionLogs",
    [
      "repositoryLayout",
      "sessions.sessionRoots",
      "sessions.detectAdapterFromHead",
      "sessions.readSessionLedger",
      "sessions.isDreamSessionTranscript",
      "view.configuredViewTargetDir",
    ],
    (boardHost) =>
      enumerateSessionLogs({
        ...BOARD_FOLD,
        vault: env.vault,
        store: untouched,
        host: { home: env.parent, env: {} },
        boardHost,
      }),
  ],
  [
    "resolveBoardProject",
    ["repositoryLayout"],
    (boardHost) =>
      resolveBoardProject(env.parent, null, {
        source: OWN_STORE,
        reach: "remote",
        homeDir: env.parent,
        boardHost,
      }),
  ],
  [
    "checkCaptureQuote, for a source with no file",
    ["sessions.detectAdapterFromHead"],
    (boardHost) =>
      checkCaptureQuote(
        { quote: "two words", turn: null, role: "user" },
        session,
        "mcp",
        boardHost.sessions,
      ),
  ],
  [
    "readSessionTurns",
    ["sessions.detectAdapterFromHead"],
    (boardHost) => readSessionTurns("/nonexistent.jsonl", boardHost.sessions),
  ],
  [
    "generatedSourceReason",
    ["view.configuredViewTargetDir"],
    (boardHost) => generatedSourceReason({}, { vault: null, deviceStateDir: null }, boardHost.view),
  ],
];

describe("an entry refuses a host that lacks a function it reads", () => {
  for (const [name, members, call] of ENTRIES) {
    for (const member of members) {
      test(`${name} without ${member}`, async () => {
        let caught: unknown;
        try {
          await call(hostWithout(member));
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(MissingOperationError);
        expect((caught as Error).message).toContain(member.split(".").at(-1)!);
      });
    }
  }

  test("a caller that names neither the agent nor a host that does is refused", () => {
    expect(() =>
      writeBoardRecords(env.vault, [], {
        channel: "queue",
        source: OWN_STORE,
        store: untouched,
      } as never),
    ).toThrow(MissingOperationError);
  });
});
