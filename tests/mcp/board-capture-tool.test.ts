/**
 * `brain_board` capture over MCP (task-board WP9 9.1a; design D6.6, D27.5,
 * D27.6; spec board-capture "A capture's project comes only from a
 * directory known to be the work's", "Capture sets a card's project").
 *
 * A server started in the repository `tools` and given no workspace
 * captures with no project, and nothing it writes or answers names
 * `tools`; a session that named a workspace captures there, also in a
 * later call that names none; the tool never resolves a capture's
 * directory before the capture does.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { join } from "node:path";

import * as resolver from "../../src/core/board/project-resolver.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { BOARD_TOOLS } from "../../src/mcp/brain/board-tools.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import { privateBoard } from "../core/board/fixtures/capture.ts";
import { writeSource } from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
const startDir = process.cwd();
// The home folder as the product reads it: `HOME`, and `USERPROFILE` on Windows.
const HOME_VARIABLES = ["HOME", "USERPROFILE"] as const;
const savedHome = HOME_VARIABLES.map((name) => [name, process.env[name]] as const);
afterEach(() => {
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

const handler = BOARD_TOOLS[0]!.handler;
type Result = {
  result: string;
  identity: string;
  project: string | null;
  project_via: string | null;
};
type Answer = {
  answer: { results: Result[] } | null;
  refusal: { code: string; message: string } | null;
  text: string;
};

const ctxOf = (e: StoreEnv): ServerContext => ({
  protectToOwner: restrictToOwner,
  vault: e.vault,
  configPath: e.configPath,
  repoRoot: null,
  reach: TRANSPORT_REACH.local,
  agentName: "agent-a",
});
const call = (e: StoreEnv, args: Record<string, unknown>): Promise<Answer> =>
  handler(ctxOf(e), { action: "capture", ...args }) as unknown as Promise<Answer>;
const item = (title: string) => ({ kind: "next-step", title, quote: title });

function setup(prefix: string) {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  const sb = (sandbox = gitSandbox(prefix));
  const home = sb.path("home-of-test", true);
  for (const name of HOME_VARIABLES) process.env[name] = home;
  return { e: env, sb };
}

describe("capture over MCP (design D27.5, D27.6)", () => {
  test("a server started in the repository tools, no workspace: no project, and nothing names tools", async () => {
    const { e, sb } = setup("o2b-board-capture-tool-start-");
    process.chdir(sb.repo("tools"));
    const resolve = spyOn(resolver, "resolveBoardProject");
    let answer: Answer;
    try {
      answer = await call(e, { session: "s-1", items: [item("buy a birthday present")] });
      // No directory is known: nothing is resolved, the start directory least of all.
      expect(resolve).toHaveBeenCalledTimes(0);
    } finally {
      resolve.mockRestore();
    }
    expect(answer.answer?.results).toEqual([
      expect.objectContaining({ result: "created", project: null, project_via: null }),
    ]);
    expect(JSON.stringify(answer)).not.toContain("tools");
    expect(JSON.stringify(privateBoard(e.storeRoot))).not.toContain("tools");
  });

  test("a session that named a worktree of app captures there, also in a later call naming no workspace", async () => {
    const { e, sb } = setup("o2b-board-capture-tool-workspace-");
    sb.repo("app");
    sb.git("app", "worktree", "add", "-q", join(sb.root, "app-feature"));
    const worktree = join(sb.root, "app-feature");
    process.chdir(sb.repo("tools"));
    const first = await call(e, {
      session: "s-app",
      workspace: worktree,
      items: [item("Fix the parser")],
    });
    const later = await call(e, { session: "s-app", items: [item("Fix the lexer")] });
    const other = await call(e, { session: "s-other", items: [item("Fix the docs")] });
    expect(
      [first, later, other].map((a) => [
        a.answer?.results[0]?.project,
        a.answer?.results[0]?.project_via,
      ]),
    ).toEqual([
      ["app", "repository"],
      ["app", "repository"],
      [null, null],
    ]);
  });

  test("an item carrying privacy is refused, naming the field; nothing written", async () => {
    const { e } = setup("o2b-board-capture-tool-privacy-");
    const answer = await call(e, {
      session: "s-1",
      items: [{ ...item("Buy a present"), privacy: "private" }],
    });
    expect(answer.refusal?.code).toBe("unknown-field");
    expect(answer.refusal?.message).toContain("privacy");
    expect(privateBoard(e.storeRoot)).toEqual([]);
  });
});

/*
 * The text for Claude Code ends before the board's last sentences (change
 * lighter-faster-context, design D11): the answers say what those say.
 */
describe("what the instructions for Claude Code leave to the answers", () => {
  test("show says where a capture goes, and a capture what happened to each item", async () => {
    const { e, sb } = setup("o2b-board-capture-tool-answers-");
    const workspace = sb.repo("app");
    const shown = await call(e, { action: "show", workspace });
    expect(shown.text).toStartWith("captures go to project app");
    const items = [item("Fix the parser")];
    const first = await call(e, { workspace, items });
    const again = await call(e, { workspace, items });
    expect(first.answer?.results[0]).toMatchObject({ result: "created", project: "app" });
    expect(again.answer?.results[0]).toMatchObject({ result: "duplicate", project: "app" });
    for (const answer of [first, again]) {
      expect(answer.text).toContain(answer.answer!.results[0]!.result);
      expect(answer.text).toContain("app");
    }
  });

  test("a title that is too long is refused with the limit, and no card is written", async () => {
    const { e, sb } = setup("o2b-board-capture-tool-title-");
    const workspace = sb.repo("app");
    const answer = await call(e, { workspace, items: [item("t".repeat(201))] });
    expect(JSON.stringify(answer)).toContain("a one-line title of at most 200 characters");
    expect(privateBoard(e.storeRoot)).toEqual([]);
  });
});

/*
 * Lead ruling 11 on the review of the WP8 fixes: no tool, command or hook
 * surface accepts a turn list from its caller. The tool's capture gets no
 * turns at all (a live capture is relayed, design D6.7); the checkpoint's
 * board step passes none; the intake's turns are read by `readSessionTurns`
 * from a session the server resolves (WP14). The CLI side is in
 * `tests/cli/brain-board-capture.test.ts`.
 */
describe("no surface takes turns from its caller (lead ruling 11)", () => {
  const TURN_FIELDS = ["turns", "turn", "transcript", "role", "span", "checked", "lineage_root"];
  type Schema = {
    properties: Record<string, { items?: { properties: Record<string, unknown> } }>;
    additionalProperties?: boolean;
  };
  const schemaOf = (name: string): Schema => {
    const tool = buildToolTable("full").find((t) => t.name === name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    return tool.inputSchema as unknown as Schema;
  };

  test("brain_board and its capture items name no turn field, and the items take no other field", () => {
    const board = schemaOf("brain_board");
    const items = board.properties["items"]!.items!;
    expect(TURN_FIELDS.filter((f) => f in board.properties || f in items.properties)).toEqual([]);
    expect((items as { additionalProperties?: boolean }).additionalProperties).toBe(false);
  });

  test("brain_session_checkpoint names no turn field", () => {
    const checkpoint = schemaOf("brain_session_checkpoint");
    expect(TURN_FIELDS.filter((f) => f in checkpoint.properties)).toEqual([]);
  });

  test("a capture sent with turns beside its items or inside an item: the item field is refused, the request's is never read", async () => {
    const { e } = setup("o2b-board-capture-tool-turns-");
    const turns = [{ index: 0, role: "user", text: "ship the beta now" }];
    const inside = await call(e, {
      session: "s-1",
      items: [{ ...item("Ship the beta"), turns }],
    });
    expect(inside.refusal?.code).toBe("unknown-field");
    const beside = await call(e, {
      session: "s-1",
      transcript: { turns, lineageRoot: "root-a" },
      items: [item("Ship the beta")],
    });
    expect(beside.answer?.results.map((r) => r.result)).toEqual(["created"]);
    const entries = privateBoard(e.storeRoot).flatMap(
      (r) => r.record.body["evidence"] as Array<Record<string, unknown>>,
    );
    expect(entries.map((x) => [x["checked"], x["turn"], x["lineage_root"]])).toEqual([
      [false, null, "unknown"],
    ]);
  });
});

describe("the waiting fields through the tool (lead ruling 7 on the review of WP9)", () => {
  test("waiting_for or waiting_on on a next step is that item's refusal naming the field; the other item stands", async () => {
    const { e } = setup("o2b-board-capture-tool-waiting-");
    for (const [field, value] of [
      ["waiting_for", "the access key from ops"],
      ["waiting_on", "other"],
    ] as const) {
      const answer = await call(e, {
        session: `s-${field}`,
        items: [{ ...item("Write the notes"), [field]: value }, item(`Ship the beta ${field}`)],
      });
      expect(
        answer.answer?.results.map((r) => [
          r.result,
          (r as { refusal?: { field?: string } | null }).refusal?.field ?? null,
        ]),
      ).toEqual([
        ["refused", field],
        ["created", null],
      ]);
    }
  });
});
