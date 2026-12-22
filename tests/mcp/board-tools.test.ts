/**
 * `brain_board` (task-board WP7, task 7.1a; design D9.1, D9.9, L2, L3,
 * D27.5, D27.6, D26 `BOARD_TOOLS`, `BOARD_LOCAL_REACH_ONLY`,
 * `boardCallContext`; spec board-views "Every board entry point refuses
 * below local reach", "A snapshot export", board-cards "A machine without
 * the private partition has no board", board-capture "Capture defaults are
 * known before a capture", board-show "The text board fits the chat that
 * shows it").
 *
 * The handler is called directly with a server context for the content
 * of answers (a server would put a large answer behind its preview
 * envelope), and through a server where the server's own gates decide (an
 * unknown argument, a remote transport). Real repositories are made with
 * `git` in a temp sandbox (`gitSandbox`); a test that changes the working
 * directory restores it in `afterEach`.
 *
 * Task 7.1b (design Context 7, L8; spec board-views "A server older than
 * the install refuses board calls"): the stale-server guard of 2.0.2 over
 * every action, and the board side of 2.0.5's kept standing end to end,
 * through the CLI's `main` (channel `cli`) and servers on the `mcp-tool`
 * channel; the process's channel is restored in `afterEach`.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as actions from "../../src/core/board/actions.ts";
import { BOARD_ACTIONS, BOARD_NEEDS_PRIVATE } from "../../src/core/board/constants.ts";
import * as resolver from "../../src/core/board/project-resolver.ts";
import * as boardWrite from "../../src/core/board/write.ts";
import * as gitReader from "../../src/core/project-history/git/reader.ts";
import { writeVaultPointer } from "../../src/core/brain/portability/pointer.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/graph/transport-reach.ts";
import {
  ORIGIN_CHANNEL,
  ORIGIN_CHANNEL_UNSET,
  clearOriginChannel,
  originChannelStamp,
  setOriginChannel,
} from "../../src/core/origin-channel.ts";
import { storeOnlyMode } from "../../src/core/store/store-only.ts";
import {
  BOARD_LOCAL_REACH_ONLY,
  BOARD_TOOLS,
  serializeBoardAnswer,
} from "../../src/mcp/brain/board-tools.ts";
import { httpBindReach } from "../../src/core/serving/http.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import { INVALID_PARAMS } from "../../src/core/serving/index.ts";
import { auditSchemaCompleteness, auditToolDescriptions } from "../../src/mcp/registry-guard.ts";
import { STALE_SERVER_REFUSAL, StaleServerGuard } from "../../src/mcp/stale-server.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { dayFromToday } from "../core/board/fixtures/actions.ts";
import { card, treeState, writeSource } from "../core/board/fixtures/projection.ts";
import { restoreShowEnv, showMachine } from "../core/board/fixtures/show.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

// The project cases start git processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
const startDir = process.cwd();
// The home folder as the product reads it: `HOME`, and `USERPROFILE` on Windows.
const HOME_VARIABLES = ["HOME", "USERPROFILE"] as const;
const savedHome = HOME_VARIABLES.map((name) => [name, process.env[name]] as const);
const startChannel = originChannelStamp();
afterEach(() => {
  if (startChannel === ORIGIN_CHANNEL_UNSET) clearOriginChannel();
  else setOriginChannel(startChannel);
  restoreShowEnv();
  process.chdir(startDir);
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
  for (const [name, value] of savedHome) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const TOOL = BOARD_TOOLS[0]!;
const handler = TOOL.handler;

/** A server context at `reach` over the store environment `e`. */
function ctxOf(e: StoreEnv, reach: TransportReach = TRANSPORT_REACH.local): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault: e.vault,
    configPath: e.configPath,
    repoRoot: null,
    reach,
    agentName: "agent-a",
  };
}

type Answer = {
  action: string;
  text: string;
  answer: Record<string, unknown> | null;
  refusal: { code: string; message: string } | null;
};

const call = (ctx: ServerContext, args: Record<string, unknown>): Promise<Answer> =>
  handler(ctx, args) as unknown as Promise<Answer>;

/** An answer without the moment it was computed at, for comparing two answers. */
function timeless(answer: unknown): unknown {
  const { computed_at: _at, ...rest } = answer as Record<string, unknown>;
  return rest;
}

/** The `MCPError` a call raised; fails the test when it answered instead. */
async function raised(run: () => unknown): Promise<MCPError> {
  try {
    await run();
  } catch (err) {
    expect(err).toBeInstanceOf(MCPError);
    return err as MCPError;
  }
  throw new Error("the call answered");
}

async function viaServer(
  e: StoreEnv,
  reach: TransportReach,
  args: Record<string, unknown>,
  options: { readonly staleGuard?: StaleServerGuard; readonly tool?: string } = {},
) {
  const server = new MCPServer(
    { vault: e.vault, configPath: e.configPath },
    { reach, ...(options.staleGuard !== undefined ? { staleGuard: options.staleGuard } : {}) },
  );
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "board-tools-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  return (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: { name: options.tool ?? "brain_board", arguments: args },
  })) as {
    result?: { structuredContent?: Record<string, unknown>; isError?: boolean };
    error?: { code: number; message: string };
  };
}

/** A request for `action` that names an item where the action takes one. */
function requestFor(action: string): Record<string, unknown> {
  return ["show", "open", "export", "check", "capture"].includes(action)
    ? { action, session: "s-1" }
    : { action, id: "c-00000000" };
}

const D9_1_PROPERTIES = [
  "action",
  "id",
  "into",
  "board",
  "slice",
  "view",
  "layout",
  "surface",
  "new",
  "format",
  "items",
  "project",
  "workspace",
  "session",
  "column",
  "reason",
  "relay",
  "evidence",
  "until",
  "condition",
  "waiting_for",
  "waiting_on",
  "title",
  "due",
  "topic",
  "parent",
  "progress",
  "remainder",
  "agent",
];

describe("the schema (design D9.1)", () => {
  test("the description and every property fit the registry guard; the schema is complete", () => {
    expect(TOOL.description.length).toBeLessThan(300);
    expect(auditToolDescriptions(BOARD_TOOLS)).toEqual([]);
    expect(auditSchemaCompleteness(BOARD_TOOLS)).toEqual([]);
  });

  test("every property of design D9.1 and no other; no destination, no privacy", () => {
    const schema = TOOL.inputSchema as {
      properties: Record<string, { enum?: string[] }>;
      required: string[];
      additionalProperties: boolean;
    };
    expect(Object.keys(schema.properties).toSorted()).toEqual(D9_1_PROPERTIES.toSorted());
    expect(schema.required).toEqual(["action"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties["action"]!.enum).toEqual([...BOARD_ACTIONS]);
    expect(schema.properties["layout"]!.enum).toEqual(["lists", "table"]);
    for (const name of ["out", "path", "destination", "privacy", "include_private", "authority"]) {
      expect(Object.keys(schema.properties)).not.toContain(name);
    }
    expect(TOOL.kind).toBe("write");
    expect(TOOL.previewBudget).toBeGreaterThan(0);
  });
});

describe("dispatch, capture and open", () => {
  test("every action goes to runBoardAction with agent authority on the mcp channel", async () => {
    env = makeStoreEnv("o2b-board-tool-dispatch-");
    writeSource(env.vault);
    const spy = spyOn(actions, "runBoardAction");
    try {
      await call(ctxOf(env), { action: "show" });
      expect(spy).toHaveBeenCalledTimes(1);
      const [, request, context] = spy.mock.calls[0]!;
      expect(request).toMatchObject({ action: "show" });
      expect(context).toMatchObject({ authority: "agent", channel: "mcp", agent: "agent-a" });
    } finally {
      spy.mockRestore();
    }
  });

  test("capture through the tool answers created (WP9 9.3); open with surface text answers the text with action_taken text-only (WP18 18.4)", async () => {
    env = makeStoreEnv("o2b-board-tool-not-built-");
    writeSource(env.vault);
    const id = card(env.vault, "Pay the bill");
    const captured = await call(ctxOf(env), {
      action: "capture",
      session: "s-1",
      items: [{ kind: "next-step", title: "Send the invoice", quote: "send the invoice" }],
    });
    expect(captured.refusal).toBeNull();
    expect(captured.answer?.["results"]).toEqual([
      expect.objectContaining({ result: "created", state: "todo", project: null }),
    ]);
    const opened = await call(ctxOf(env), { action: "open", board: "common", surface: "text" });
    expect(opened.refusal).toBeNull();
    expect(opened.answer).toMatchObject({ surface: "text", action_taken: "text-only" });
    expect(opened.text).toContain(id);
  });

  test.skipIf(process.platform === "win32")(
    "open at local reach on a machine that is not a desktop: the text and the paths, nothing started (WP18, brief point 2)",
    async () => {
      const m = showMachine("o2b-board-tool-open-headless-", {
        desktop: false,
        command: "platform",
      });
      env = m.e;
      writeSource(m.e.vault);
      const id = card(m.e.vault, "Pay the bill");
      for (const surface of ["auto", "vault", "html"] as const) {
        const opened = await call(ctxOf(m.e), { action: "open", board: "common", surface });
        expect(opened.refusal).toBeNull();
        expect(opened.text).toContain(id);
        expect(opened.answer).toMatchObject({ action_taken: "no-desktop", reason: "no-display" });
      }
      // Only `html` writes the page; nothing was started for any of them.
      expect(m.opener.runs()).toEqual([]);
    },
  );

  test("open with surface text gives the answer object of o2b brain board open --surface text --json, in snake case (WP18 18.4)", async () => {
    env = makeStoreEnv("o2b-board-tool-open-same-");
    writeSource(env.vault);
    card(env.vault, "Pay the bill");
    const tool = await call(ctxOf(env), { action: "open", board: "common", surface: "text" });
    const res = await runCli(
      ["brain", "board", "open", "--board", "common", "--surface", "text", "--json"],
      { cwd: env.parent, env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath } },
    );
    expect(res.returncode).toBe(0);
    const cli = serializeBoardAnswer({ answer: JSON.parse(res.stdout) } as never)["answer"];
    expect(timeless(tool.answer)).toEqual(timeless(cli));
    expect(tool.answer).toMatchObject({ surface: "text", action_taken: "text-only" });
  });

  test("layout lists (default) and table; board common, project, no-project and topic", async () => {
    env = makeStoreEnv("o2b-board-tool-levels-");
    writeSource(env.vault);
    card(env.vault, "App card", { project: "app" });
    const lists = (await call(ctxOf(env), { action: "show" })).text;
    expect(lists).toContain("## To do");
    expect((await call(ctxOf(env), { action: "show", layout: "table" })).text).toContain(
      "| To do |",
    );
    for (const board of ["common", "project:app", "no-project", "topic:t-1"]) {
      expect((await call(ctxOf(env), { action: "show", board })).refusal).toBeNull();
    }
  });

  test("an agent's done of an Inbox card with evidence and no relay answers needs-relay, no mark", async () => {
    env = makeStoreEnv("o2b-board-tool-relay-");
    writeSource(env.vault);
    const id = card(env.vault, "Renew the policy", { column: "inbox", origin: "candidate" });
    const before = treeState(env.storeRoot);
    const answer = await call(ctxOf(env), {
      action: "close",
      id,
      reason: "done",
      evidence: "renewed today",
    });
    expect(answer.refusal?.code).toBe("needs-relay");
    expect(treeState(env.storeRoot)).toEqual(before);
  });
});

describe("below local reach (design L3)", () => {
  const stores: ReadonlyArray<
    readonly [string, Array<"shared" | "private"> | undefined, (e: StoreEnv) => void]
  > = [
    ["an empty store", undefined, () => {}],
    ["a store with cards", undefined, (e) => void card(e.vault, "Pay the bill")],
    ["a store opened with shared only", ["shared"], () => {}],
  ];
  for (const [label, partitions, prepare] of stores) {
    test(`${label}: every action is refused with the one line, and nothing is read`, async () => {
      env = makeStoreEnv("o2b-board-tool-remote-", partitions ? { partitions } : {});
      writeSource(env.vault);
      prepare(env);
      const spies = [
        spyOn(actions, "runBoardAction"),
        spyOn(gitReader, "readGitRepositoryLayout"),
        spyOn(boardWrite, "writeBoardRecords"),
        spyOn(resolver, "resolveBoardProject"),
      ];
      try {
        const before = treeState(env.storeRoot);
        for (const action of BOARD_ACTIONS) {
          const err = await raised(() =>
            call(ctxOf(env!, TRANSPORT_REACH.remote), {
              ...requestFor(action),
              workspace: env!.vault,
            }),
          );
          expect({ action, code: err.code, message: err.message }).toEqual({
            action,
            code: INVALID_PARAMS,
            message: BOARD_LOCAL_REACH_ONLY,
          });
        }
        expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0, 0]);
        expect(treeState(env.storeRoot)).toEqual(before);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });
  }

  test("through a server: a remote transport is refused, a loopback transport is local and served", async () => {
    env = makeStoreEnv("o2b-board-tool-transport-");
    writeSource(env.vault);
    const remote = await viaServer(env, TRANSPORT_REACH.remote, { action: "show" });
    expect(JSON.stringify(remote)).toContain(BOARD_LOCAL_REACH_ONLY);
    expect(httpBindReach("127.0.0.1")).toBe(TRANSPORT_REACH.local);
    const loopback = await viaServer(env, httpBindReach("127.0.0.1"), { action: "show" });
    expect(loopback.error).toBeUndefined();
    expect(JSON.stringify(loopback)).not.toContain(BOARD_LOCAL_REACH_ONLY);
  });

  test("authority human is refused by the schema", async () => {
    env = makeStoreEnv("o2b-board-tool-authority-");
    const answer = await viaServer(env, TRANSPORT_REACH.local, {
      action: "show",
      authority: "human",
    });
    // The server's unknown-argument gate, with its structured data (review of WP6 and WP7).
    const error = answer.error as
      | { code: number; data?: { code?: string; unknown_arguments?: Array<{ name: string }> } }
      | undefined;
    expect({
      code: error?.code,
      data: error?.data?.code,
      names: error?.data?.unknown_arguments?.map((u) => u.name),
    }).toEqual({ code: INVALID_PARAMS, data: "unknown_argument", names: ["authority"] });
    expect(answer.result).toBeUndefined();
  });

  test("an unknown action is refused before anything is read, called directly and through a server", async () => {
    env = makeStoreEnv("o2b-board-tool-unknown-action-");
    writeSource(env.vault);
    const spies = [
      spyOn(actions, "runBoardAction"),
      spyOn(gitReader, "readGitRepositoryLayout"),
      spyOn(resolver, "resolveBoardProject"),
    ];
    try {
      const before = treeState(env.storeRoot);
      const err = await raised(() => call(ctxOf(env!), { action: "fly", workspace: env!.vault }));
      expect({
        code: err.code,
        data: (err.data as { code?: string } | undefined)?.code,
        names: BOARD_ACTIONS.every((a) => err.message.includes(a)),
      }).toEqual({ code: INVALID_PARAMS, data: "unknown_operation", names: true });
      const viaTheServer = await viaServer(env, TRANSPORT_REACH.local, { action: "fly" });
      expect(viaTheServer.error?.code).toBe(INVALID_PARAMS);
      expect(viaTheServer.result).toBeUndefined();
      expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);
      expect(treeState(env.storeRoot)).toEqual(before);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("a machine without the private partition (design L2)", () => {
  for (const [label, partitions] of [
    ["a store opened with shared only", ["shared"] as Array<"shared" | "private">],
    ["no store", [] as Array<"shared" | "private">],
  ] as const) {
    test(`${label}: every action at local reach answers BOARD_NEEDS_PRIVATE and writes nothing`, async () => {
      env = makeStoreEnv("o2b-board-tool-no-private-", { partitions });
      writeSource(env.vault);
      const before = [...treeState(env.storeRoot), ...treeState(env.vault)];
      for (const action of BOARD_ACTIONS) {
        const answer = await call(ctxOf(env), requestFor(action));
        expect({ action, code: answer.refusal?.code, text: answer.text }).toEqual({
          action,
          code: "needs-private",
          text: BOARD_NEEDS_PRIVATE,
        });
      }
      expect([...treeState(env.storeRoot), ...treeState(env.vault)]).toEqual(before);
    });

    test(`${label}: the refusal comes before the workspace is resolved (no git run, no resolver call)`, async () => {
      // Review of WP6 and WP7, finding 1: a workspace in a repository and a
      // server started in another; nothing of either is read before the refusal.
      env = makeStoreEnv("o2b-board-tool-no-private-ws-", { partitions });
      writeSource(env.vault);
      const sb = (sandbox = gitSandbox("o2b-board-tool-no-private-ws-"));
      const app = sb.repo("app");
      process.chdir(sb.repo("tools"));
      const spies = [
        spyOn(gitReader, "readGitRepositoryLayout"),
        spyOn(resolver, "resolveBoardProject"),
        spyOn(actions, "runBoardAction"),
      ];
      try {
        for (const action of BOARD_ACTIONS) {
          for (const args of [
            { ...requestFor(action), workspace: app, session: "s-ws" },
            { ...requestFor(action), session: "s-ws" },
          ]) {
            const answer = await call(ctxOf(env), args);
            expect({ action, code: answer.refusal?.code, text: answer.text }).toEqual({
              action,
              code: "needs-private",
              text: BOARD_NEEDS_PRIVATE,
            });
          }
        }
        expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });
  }
});

describe("the current project over MCP (design D27.5, D27.6)", () => {
  function setup(prefix: string) {
    env = makeStoreEnv(prefix);
    writeSource(env.vault);
    const sb = (sandbox = gitSandbox(prefix));
    const home = sb.path("home-of-test", true);
    for (const name of HOME_VARIABLES) process.env[name] = home;
    return { e: env, sb, home };
  }

  const defaultsLine = (answer: Answer): string =>
    String((answer.answer?.["capture_defaults"] as { line: string } | undefined)?.line);
  const level = (answer: Answer) => answer.answer?.["level"];

  test("a worktree of the unlinked repository app: the board of app, captures go to app; the session keeps the directory, not the resolution", async () => {
    const { e, sb } = setup("o2b-board-tool-workspace-");
    const app = sb.repo("app");
    sb.git("app", "worktree", "add", "-q", join(sb.root, "app-feature"));
    const worktree = join(sb.root, "app-feature");
    const spy = spyOn(resolver, "resolveBoardProject");
    try {
      const first = await call(ctxOf(e), { action: "show", workspace: worktree, session: "s-app" });
      expect(level(first)).toEqual({ kind: "project", key: "app" });
      expect(defaultsLine(first)).toContain("captures go to project app (repository)");
      const later = await call(ctxOf(e), { action: "show", session: "s-app" });
      expect(level(later)).toEqual({ kind: "project", key: "app" });
      expect(defaultsLine(later)).toContain("captures go to project app (repository)");
      expect(spy.mock.calls.map((c) => c[0])).toEqual([worktree, worktree]);
      // Another session does not use that directory.
      const other = await call(ctxOf(e), { action: "show", session: "s-other" });
      expect(defaultsLine(other)).toContain("captures get no project");
    } finally {
      spy.mockRestore();
    }
    // The directory's git association removed while the server runs: no capture project.
    rmSync(join(worktree, ".git"), { force: true });
    rmSync(join(app, ".git"), { recursive: true, force: true });
    const after = await call(ctxOf(e), { action: "show", session: "s-app" });
    expect(defaultsLine(after)).toContain("captures get no project");
  });

  test("a server started in the repository tools with no workspace: the board of tools, no capture project", async () => {
    const { e, sb } = setup("o2b-board-tool-start-");
    process.chdir(sb.repo("tools"));
    const answer = await call(ctxOf(e), { action: "show" });
    expect(level(answer)).toEqual({ kind: "project", key: "tools" });
    expect(answer.text).toContain("the directory the server started in");
    expect(answer.text).toContain("workspace");
    expect(defaultsLine(answer)).toContain("captures get no project");
  });

  test("an empty board: a linked folder app and an unrelated repository app give two defaults lines", async () => {
    const { e, sb } = setup("o2b-board-tool-linked-");
    const linked = sb.path("work/app", true);
    writeVaultPointer(linked, e.vault);
    const repo = sb.repo("src/app");
    const viaLinked = await call(ctxOf(e), { action: "show", workspace: linked, session: "s-l" });
    const viaRepo = await call(ctxOf(e), { action: "show", workspace: repo, session: "s-r" });
    expect(defaultsLine(viaLinked)).toContain("captures go to project app (linked folder)");
    expect(defaultsLine(viaRepo)).toContain("captures go to project app (repository)");
  });

  test("a server started in the home folder has no project", async () => {
    const { e, home } = setup("o2b-board-tool-home-");
    writeFileSync(join(home, "README.md"), "home\n");
    sandbox!.git("home-of-test", "init", "-q");
    process.chdir(home);
    const answer = await call(ctxOf(e), { action: "show" });
    expect(level(answer)).toEqual({ kind: "common" });
    expect(defaultsLine(answer)).toContain("captures get no project");
  });

  test("a relative path, a path of two lines and a missing directory are refused invalid-workspace", async () => {
    const { e, sb } = setup("o2b-board-tool-invalid-");
    for (const workspace of ["relative/dir", `${sb.root}\n${sb.root}`, join(sb.root, "missing")]) {
      const answer = await call(ctxOf(e), { action: "show", workspace });
      expect(answer.refusal?.code).toBe("invalid-workspace");
    }
  });
});

describe("the stale-server guard of 2.0.2 (design Context 7)", () => {
  test("a server whose install changed under it refuses every brain_board call, show and export included, and writes nothing", async () => {
    env = makeStoreEnv("o2b-board-tool-stale-");
    writeSource(env.vault);
    const id = card(env.vault, "Pay the bill");
    expect(TOOL.kind).toBe("write");
    // The install on disk is newer than the code this server runs.
    const guard = new StaleServerGuard({
      running: "2.0.5",
      read: () => ({
        verdict: { state: "outdated", installed: "2.0.6", folder: null },
        switched: false,
        legacy: false,
      }),
    });
    const before = [...treeState(env.storeRoot), ...treeState(env.vault)];
    for (const action of BOARD_ACTIONS) {
      const args = ["show", "open", "export", "check", "capture"].includes(action)
        ? requestFor(action)
        : { ...requestFor(action), id };
      // oxlint-disable-next-line no-await-in-loop -- one server at a time over one store
      const res = await viaServer(env, TRANSPORT_REACH.local, args, { staleGuard: guard });
      const said = JSON.stringify(res);
      expect({
        action,
        refused: said.includes(`refused (${STALE_SERVER_REFUSAL})`),
        restart: said.includes("restart the agent session"),
        served: res.result?.structuredContent !== undefined && res.result.isError !== true,
      }).toEqual({ action, refused: true, restart: true, served: false });
    }
    expect([...treeState(env.storeRoot), ...treeState(env.vault)]).toEqual(before);
  });
});

describe("the board side of tool-lane-write-keeps-standing, end to end (design L8)", () => {
  type Structured = Record<string, unknown> & {
    answer?: Record<string, unknown> | null;
    refusal?: { code: string } | null;
  };
  const structured = (res: Awaited<ReturnType<typeof viaServer>>): Structured => {
    expect(res.error).toBeUndefined();
    return (res.result?.structuredContent ?? {}) as Structured;
  };

  test("an obligation added through the CLI and closed as done through the tool: Done with its grounds, the page advanced with last_due, a retry writes nothing", async () => {
    env = makeStoreEnv("o2b-board-tool-standing-", { legacyTree: false });
    // A switched machine: lane pages are registers in the store.
    switchDevice(env.storeRoot);
    expect(storeOnlyMode({ vault: env.vault })).toMatchObject({ storeOnly: true });
    writeSource(env.vault);
    const due = dayFromToday(1);
    const cliEnv = { env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath } };

    // The operator's own command, through the CLI's main: channel cli, authority human.
    const added = await runCli(
      ["brain", "obligation", "add", "--title", "Water plants", "--cadence", "weekly"].concat([
        "--anchor",
        due,
        "--json",
      ]),
      cliEnv,
    );
    expect(added.returncode).toBe(0);
    const slug = String(JSON.parse(added.stdout).obligation.slug);
    const occurrence = `obligation:${slug}@${due}`;

    // The agent's close as done, through a server on the mcp-tool channel.
    setOriginChannel(ORIGIN_CHANNEL.mcpTool);
    const close = {
      action: "close",
      id: occurrence,
      reason: "done",
      evidence: "watered the plants on the balcony",
      session: "s-standing",
    };
    const closed = structured(await viaServer(env, TRANSPORT_REACH.local, close));
    // A weekly obligation is next due one week after the day it was completed.
    const next = dayFromToday(7);
    expect(closed.refusal ?? null).toBeNull();
    expect(JSON.stringify(closed.answer)).toContain(occurrence);

    // A fresh read in a new server: the occurrence is in Done, its grounds in why. The
    // common board: the server's start directory is this checkout, a project of its own.
    const shown = structured(
      await viaServer(env, TRANSPORT_REACH.local, { action: "show", board: "common" }),
    );
    const items = (shown.answer?.["items"] ?? []) as Array<{ identity: string; column: string }>;
    expect(items.find((item) => item.identity === occurrence)?.column).toBe("done");
    const why = structured(
      await viaServer(env, TRANSPORT_REACH.local, { action: "why", id: occurrence }),
    );
    // The grounds are the board-done record the close wrote.
    expect(why.answer?.["grounds"]).toEqual([
      expect.objectContaining({ evidence: "watered the plants on the balcony" }),
    ]);

    // The page advanced, with the occurrence it completed, in the CLI and in the tool.
    const cliShow = await runCli(["brain", "obligation", "show", "--slug", slug, "--json"], cliEnv);
    expect(cliShow.returncode).toBe(0);
    expect(JSON.parse(cliShow.stdout).obligation).toMatchObject({
      next_due: next,
      last_due: due,
    });
    setOriginChannel(ORIGIN_CHANNEL.mcpTool);
    const toolShow = structured(
      await viaServer(
        env,
        TRANSPORT_REACH.local,
        { operation: "show", slug },
        { tool: "brain_obligation" },
      ),
    );
    expect(toolShow["obligation"]).toMatchObject({ next_due: next, last_due: due });

    // The same close again: already done, nothing written.
    const shards = treeState(env.storeRoot);
    const again = structured(await viaServer(env, TRANSPORT_REACH.local, close));
    expect(again.refusal ?? null).toBeNull();
    expect(again.answer).toMatchObject({ unchanged: true, identities: [occurrence] });
    expect(treeState(env.storeRoot)).toEqual(shards);
  });
});
