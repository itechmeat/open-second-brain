/**
 * Task board characterization (task-board-door, task 1.1): cases 1, 2, 4,
 * 5 and 6 of the design's "Characterization" section, each equal on the base
 * and on the head. Case 3 lives in
 * `tests/mcp/shared/board-open-connection.test.ts`. The routes take no
 * `--config` flag, so case 1 runs without one only.
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { boardStoreWith } from "../../src/core/maintenance/board-store.ts";
import { OWN_STORE } from "../helpers/own-store.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { runBoardAction } from "../../src/core/board/actions.ts";
import { completeItem } from "../../src/core/board/route-completion.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { StoreIdentityError } from "../../src/core/store-engine/index.ts";
import { TOPIC_STREAM } from "../../src/core/topics/constants.ts";
import { readTopicsOf } from "../../src/core/topics/read.ts";
import { createTopicEvent } from "../../src/core/topics/write.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { runCli } from "../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { humanContext } from "../core/board/fixtures/actions.ts";
import { boardBlockOf, readyCards, runBoardHook } from "../hooks/fixtures/board-hook.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import {
  card,
  obligation,
  pledge,
  treeState,
  writeSource,
} from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { BOARD_FOLD, BOARD_TOPICS } from "../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const mkTemp = tempDirs();

let env: StoreEnv | undefined;
let store: TestStore | undefined;
let sandbox: GitSandbox | undefined;
const savedConfig = new Map<string, string | undefined>();
afterEach(() => {
  setSystemTime();
  env?.cleanup();
  env = undefined;
  store?.cleanup();
  store = undefined;
  sandbox?.cleanup();
  sandbox = undefined;
  for (const [key, value] of savedConfig) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedConfig.clear();
});

function setup(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}): StoreEnv {
  env = makeStoreEnv(prefix, options);
  writeSource(env.vault);
  return env;
}

function cli(e: StoreEnv, args: string[], extraEnv: Record<string, string> = {}) {
  return runCli(["brain", "board", ...args], {
    cwd: e.parent,
    env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath, ...extraEnv },
  });
}

function harnessWithStore(options: { readonly reach?: "local" | "remote" } = {}): {
  readonly harness: McpHarness;
  readonly store: TestStore;
} {
  const made = (store = makeTestStore("o2b-board-char-store-"));
  savedConfig.set("OPEN_SECOND_BRAIN_CONFIG", process.env["OPEN_SECOND_BRAIN_CONFIG"]);
  const h = mcpHarness(mkTemp, {
    brain: false,
    config: "agent_name: agent-a\n",
    ...(options.reach !== undefined ? { runtime: { reach: options.reach } } : {}),
  });
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = h.configPath;
  return { harness: h, store: made };
}

describe("case 1: the four CLI routes", () => {
  for (const spec of [
    { name: "show", args: ["show", "--json"] },
    {
      name: "capture",
      args: [
        "capture",
        "--kind",
        "next-step",
        "--title",
        "Buy stamps",
        "--quote",
        "buy the stamps",
        "--session",
        "s-1",
        "--json",
      ],
    },
    { name: "close", args: ["close", "__ID__", "--reason", "done", "--json"] },
    { name: "check", args: ["check", "--session", "s-1", "--json"] },
  ] as const) {
    test(`brain board ${spec.name} without --config`, async () => {
      const e = setup(`o2b-board-char-${spec.name}-`);
      const id = card(e.vault, "Pay the rent");
      const args = spec.args.map((arg) => (arg === "__ID__" ? id : arg));
      const result = await cli(e, args);
      expect(result.returncode).toBe(0);
      expect(result.stderr).toBe("");
      const parsed = JSON.parse(result.stdout) as Record<string, unknown>;
      if (spec.name === "show") {
        expect(parsed["level"]).toEqual({ kind: "common" });
        expect(JSON.stringify(parsed["items"])).toContain(id);
      } else if (spec.name === "capture") {
        expect((parsed["results"] as Array<{ result: string }>)[0]?.result).toBe("created");
      } else if (spec.name === "close") {
        expect((parsed["changed"] as Array<{ identity: string }>)[0]?.identity).toBe(id);
      } else {
        expect(parsed["session"]).toBe("s-1");
        expect((parsed["cards"] as Array<{ identity: string }>)[0]?.identity).toBe(id);
      }
    });
  }
});

describe("case 2: brain_board through mcpHarness", () => {
  test("show, capture and close at local reach", async () => {
    const { harness } = harnessWithStore();
    const id = card(harness.vault, "Renew the policy");
    const shown = await harness.call("brain_board", { action: "show", board: "common" });
    expect({
      isError: shown.isError,
      hasId: JSON.stringify(shown.structured).includes(id),
    }).toEqual({
      isError: false,
      hasId: true,
    });
    const captured = await harness.call("brain_board", {
      action: "capture",
      items: [
        {
          kind: "next-step",
          title: "Write the notes",
          quote: "write the notes",
        },
      ],
    });
    expect(captured.isError).toBe(false);
    expect(JSON.stringify(captured.structured)).toContain("created");
    const closed = await harness.call("brain_board", {
      action: "close",
      id,
      reason: "done",
    });
    expect(closed.isError).toBe(false);
    expect(
      (closed.structured as { changed?: Array<{ identity: string }> }).changed?.[0]?.identity,
    ).toBe(id);
    const shownAfter = await harness.call("brain_board", { action: "show", board: "common" });
    expect(shownAfter.isError).toBe(false);
    expect(JSON.stringify(shownAfter.structured)).toContain("looks-done");
  });

  test("below local reach every action returns the fixed line", async () => {
    const { harness } = harnessWithStore({ reach: "remote" });
    card(harness.vault, "Hidden task");
    for (const action of ["show", "capture", "close", "check"] as const) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process streams, so they run in turn
      const outcome = await harness.call("brain_board", {
        action,
        ...(action === "capture"
          ? {
              items: [{ kind: "next-step", title: "Task", quote: "task" }],
            }
          : action === "close"
            ? { id: "c-00000000", reason: "done" }
            : {}),
      });
      expect({ action, isError: outcome.isError, text: outcome.text }).toEqual({
        action,
        isError: true,
        text: "brain_board: the board is served at local reach only",
      });
    }
  });
});

describe("case 4: device-local page and transcript index", () => {
  test("below local reach both stay; on a store without the private partition both go; needs-private", () => {
    const e = setup("o2b-board-char-purge-", { partitions: ["shared"] });
    const handle = openStore({ root: e.storeRoot, device: "dev-a" });
    const boardDir = join(handle.deviceStateDir, "board");
    mkdirSync(boardDir, { recursive: true });
    const page = join(boardDir, "board.html");
    const index = join(boardDir, "session-paths.json");
    writeFileSync(page, "<html></html>\n");
    writeFileSync(index, '{"sessions":{}}\n');
    const below = withPrivateWithheld(true, () =>
      runBoardAction(
        e.vault,
        { action: "show" },
        humanContext({ source: boardStoreWith(e.configPath, BOARD_FOLD) }),
      ),
    );
    expect(below.refusal?.code).toBe("local-only");
    expect({ page: existsSync(page), index: existsSync(index) }).toEqual({
      page: true,
      index: true,
    });
    const local = runBoardAction(
      e.vault,
      { action: "show" },
      humanContext({ source: boardStoreWith(e.configPath, BOARD_FOLD) }),
    );
    expect(local.refusal?.code).toBe("needs-private");
    expect(local.text).toBe(
      "brain_board: the board lives in this machine's private partition, which this machine does not hold",
    );
    expect({ page: existsSync(page), index: existsSync(index) }).toEqual({
      page: false,
      index: false,
    });
  });

  test("a configured store that cannot be inspected throws the store's own error", () => {
    const e = setup("o2b-board-char-broken-", { legacyTree: false });
    writeFileSync(join(e.storeRoot, "private", "store.json"), "{ not json");
    const before = treeState(e.storeRoot);
    expect(() =>
      runBoardAction(
        e.vault,
        { action: "show" },
        humanContext({ source: boardStoreWith(e.configPath, BOARD_FOLD) }),
      ),
    ).toThrow(StoreIdentityError);
    expect(treeState(e.storeRoot)).toEqual(before);
  });
});

describe("case 5: a completion on a store handle other than the configured store", () => {
  test("pledge and obligation are refused; a milestone is completed in that store; configured bytes stay", () => {
    const e = setup("o2b-board-char-handle-");
    const today = new Date().toISOString().slice(0, 10);
    const p = pledge(
      e.vault,
      "Send the draft",
      new Date(Date.now() + 86_400_000 * 4).toISOString().slice(0, 10),
    );
    const o = obligation(e.vault, "Water plants", "weekly", today);
    const root = join(e.parent, "other-store");
    initStore({ root, partitions: ["shared", "private"] });
    const handle = openStore({ root, device: "dev-a" });
    const created = createTopicEvent({
      title: "Handle work",
      scope: "project:app",
      authority: "human",
    });
    for (const [kind, body] of [
      [created.kind, { ...created.body, authority: "human" }],
      ["milestone", { item: "m1", text: "Ship it", authority: "human" }],
    ] as const) {
      appendRecord(handle, {
        partition: "shared",
        stream: TOPIC_STREAM,
        kind,
        agent: "a",
        topic: created.topic,
        ...(kind === created.kind ? { scope: "project:app" } : {}),
        body,
      });
    }
    const before = {
      configured: treeState(e.storeRoot),
      handle: treeState(root),
      vault: treeState(e.vault),
    };
    for (const identity of [`pledge:${p}`, `obligation:${o}@${today}`]) {
      expect(
        completeItem(e.vault, identity, {
          topics: BOARD_TOPICS,
          source: OWN_STORE,
          actor: "human",
          boardHost: BOARD_HOST,
          store: handle,
        }),
      ).toMatchObject({
        refused: "no-configured-store",
      });
    }
    expect({
      configured: treeState(e.storeRoot),
      handle: treeState(root),
      vault: treeState(e.vault),
    }).toEqual(before);
    const identity = `milestone:${created.topic}/m1`;
    expect(
      completeItem(e.vault, identity, {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
        store: handle,
      }),
    ).toBe("done");
    const item = readTopicsOf(handle)
      .fold.topics.get(created.topic)
      ?.items.find((i) => i.id === "m1");
    expect(item?.done).toBeDefined();
    expect(treeState(e.storeRoot)).toEqual(before.configured);
  });
});

describe("case 6: session-start block and the brief board lines", () => {
  test("the session-start hook shows the ready titles", async () => {
    const e = setup("o2b-board-char-hook-");
    const sb = (sandbox = gitSandbox("o2b-board-char-git-"));
    const app = sb.repo("app");
    readyCards(e, "app", 2);
    const run = await runBoardHook(e, app, { spawns: join(e.parent, "spawns.jsonl") });
    expect({ exit: run.exit, stderr: run.stderr }).toEqual({ exit: 0, stderr: "" });
    expect(boardBlockOf(run.context)).toContain("## Ready on the board");
    expect(boardBlockOf(run.context)).toContain("- Ready card 1");
    expect(boardBlockOf(run.context)).toContain("- Ready card 2");
  });

  test("brain today and brain weekly carry their board fields", async () => {
    setSystemTime(new Date("2026-11-18T12:00:00Z"));
    const e = setup("o2b-board-char-briefs-");
    card(e.vault, "Ready one");
    card(e.vault, "Ready two");
    const today = await runCli(["brain", "today", "--vault", e.vault, "--json"], {
      cwd: e.parent,
      env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath },
    });
    expect(today.returncode).toBe(0);
    expect(today.stderr).toBe("");
    const dashboard = JSON.parse(today.stdout) as { board?: { ready: number; inbox: number } };
    expect(dashboard.board).toMatchObject({ ready: 2, inbox: 0 });
    const weekly = await runCli(
      ["brain", "weekly", "--vault", e.vault, "--week-end", "2026-11-20", "--json"],
      {
        cwd: e.parent,
        env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath },
      },
    );
    expect(weekly.returncode).toBe(0);
    expect(weekly.stderr).toBe("");
    const brief = JSON.parse(weekly.stdout) as {
      board?: {
        opened: Record<string, number>;
        moved: Record<string, number>;
        closed: Record<string, number>;
      };
    };
    expect(brief.board?.opened).toMatchObject({ todo: 2 });
    expect({ moved: brief.board?.moved, closed: brief.board?.closed }).toEqual({
      moved: {},
      closed: {},
    });
  });
});
