import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BOARD_NEEDS_PRIVATE } from "../../src/core/board/constants.ts";
import * as boardRead from "../../src/core/board/read.ts";
import * as boardWrite from "../../src/core/board/write.ts";
import { fulfillPledge, listPledges } from "../../src/core/commitments/pledges.ts";
import { setBrainSetting } from "../../src/core/brain/policy/settings-write.ts";
import { getSessionSummary } from "../../src/core/brain/session-summary.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/graph/transport-reach.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import { cards, privateBoard } from "../core/board/fixtures/capture.ts";
import { transcriptPath, writeClaudeTranscript } from "../core/board/fixtures/intake.ts";
import { NOW, pledge, writeSource } from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

// The board step's project cases start git processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-session-checkpoint-tool-"));
  // A legacy tree: these tests count signal pages in `Brain/inbox/` on an
  // unswitched machine (a vault with no `Brain/` is store-only, task 2.10).
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

async function initialize(server: MCPServer): Promise<void> {
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "session-checkpoint-test", version: "0" },
    },
  });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    method: "notifications/initialized",
  });
}

async function call(args: Record<string, unknown>): Promise<{ result?: unknown; error?: unknown }> {
  const server = new MCPServer({ vault, configPath: null });
  await initialize(server);
  return (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 9,
    method: "tools/call",
    params: { name: "brain_session_checkpoint", arguments: args },
  })) as { result?: unknown; error?: unknown };
}

function payload(response: { result?: unknown }): Record<string, unknown> {
  const result = response.result as { content: ReadonlyArray<{ type: string; text: string }> };
  return JSON.parse(result.content[0]!.text);
}

function inboxSignalCount(): number {
  const inbox = join(vault, "Brain", "inbox");
  if (!existsSync(inbox)) return 0;
  return readdirSync(inbox).filter((n) => n.startsWith("sig-") && n.endsWith(".md")).length;
}

const CHECKPOINT_A = {
  session_id: "s1",
  signals: [
    { topic: "prefer-tabs", signal: "positive", principle: "Use tabs for indentation." },
    { topic: "no-force-push", signal: "negative", principle: "Never force-push shared branches." },
  ],
  request: "Wire up the checkpoint tool",
  decisions: ["Reuse the C1 idempotency ledger"],
  learnings: ["Checkpoint = signals + summary in one round-trip"],
  next_steps: ["Ship it"],
};

describe("brain_session_checkpoint tool", () => {
  test("registered in the full tool table only", () => {
    expect(
      buildToolTable("full").find((tool) => tool.name === "brain_session_checkpoint"),
    ).toBeDefined();
    expect(
      buildToolTable("writer").find((tool) => tool.name === "brain_session_checkpoint"),
    ).toBeUndefined();
  });

  test("fresh session writes all items once; retry with same content is idempotent", async () => {
    const first = payload(await call(CHECKPOINT_A));
    expect(first["status"]).toBe("ok");
    expect(first["deduped"]).toBe(false);
    expect((first["signals"] as unknown[]).length).toBe(2);
    expect((first["summary"] as Record<string, unknown>)["id"]).toBeDefined();
    expect((first["partial"] as unknown[]).length).toBe(0);
    expect(inboxSignalCount()).toBe(2);

    // Retry the exact same checkpoint: deduped at the session key, no
    // duplicate signals appended and no second summary digest.
    const retry = payload(await call(CHECKPOINT_A));
    expect(retry["status"]).toBe("ok");
    expect(retry["deduped"]).toBe(true);
    expect(inboxSignalCount()).toBe(2);
  });

  test("a checkpoint with an item needing review returns status mixed with the partial list", async () => {
    const mixed = payload(
      await call({
        session_id: "s2",
        signals: [
          { topic: "good-one", signal: "positive", principle: "Keep it green." },
          // Invalid sign -> this item needs review, must not silently drop.
          { topic: "bad-one", signal: "sideways", principle: "This one is malformed." },
        ],
      }),
    );
    expect(mixed["status"]).toBe("mixed");
    const partial = mixed["partial"] as Array<Record<string, unknown>>;
    expect(partial.length).toBe(1);
    expect(partial[0]!["index"]).toBe(1);
    // The valid signal still landed.
    expect((mixed["signals"] as unknown[]).length).toBe(1);
    expect(inboxSignalCount()).toBe(1);
  });

  test("retry with the same session id but different content is a payload_mismatch error", async () => {
    const ok = payload(await call(CHECKPOINT_A));
    expect(ok["status"]).toBe("ok");

    const response = await call({
      ...CHECKPOINT_A,
      learnings: ["A materially different learning changes the checkpoint content"],
    });
    expect(response.error).toBeDefined();
    expect((response.error as { code: number }).code).toBe(-32602);
    expect((response.error as { message: string }).message).toContain("different payload");
  });

  test("missing session_id is an invalid-params error", async () => {
    const response = await call({ signals: [] });
    expect(response.error).toBeDefined();
    expect((response.error as { code: number }).code).toBe(-32602);
  });
});

async function callTool(
  e: StoreEnv,
  name: string,
  args: Record<string, unknown>,
  reach: TransportReach = TRANSPORT_REACH.local,
): Promise<Record<string, unknown>> {
  const server = new MCPServer({ vault: e.vault, configPath: e.configPath }, { reach });
  await initialize(server);
  const res = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 9,
    method: "tools/call",
    params: { name, arguments: args },
  })) as { result?: unknown; error?: unknown };
  if (res.error !== undefined) throw new Error(JSON.stringify(res.error));
  return payload(res);
}
const checkpoint = (e: StoreEnv, args: Record<string, unknown>, reach?: TransportReach) =>
  callTool(e, "brain_session_checkpoint", args, reach);
const steps = (answer: Record<string, unknown>) =>
  ((answer["board"] as { results?: Array<Record<string, unknown>> }).results ?? []).map((r) => [
    r["result"],
    r["project"] ?? null,
  ]);
const captureStep = (e: StoreEnv, session: string, title: string) =>
  callTool(e, "brain_board", {
    action: "capture",
    session,
    items: [{ kind: "next-step", title, quote: title }],
  });
const summaryHolds = (e: StoreEnv, session: string, step: string) =>
  (getSessionSummary(e.vault, session)?.nextSteps ?? []).includes(step);

/*
 * The board step (task-board WP9 9.2; design D6.5, L2, L3; closing review
 * part 2 findings 2 and 9, lead ruling 5; finding 2 of the closure review;
 * finding 7 of the fifth acceptance review). Each test opens one store
 * environment of its own, cleaned in `afterEach` before the git sandbox's.
 */
describe("the checkpoint's board step (WP9 9.2)", () => {
  let env: StoreEnv | undefined;
  let sandbox: GitSandbox | undefined;
  // The home folder as the product reads it: `HOME`, and `USERPROFILE` on Windows.
  const HOME_VARIABLES = ["HOME", "USERPROFILE"] as const;
  const savedHome = HOME_VARIABLES.map((name) => [name, process.env[name]] as const);
  afterEach(() => {
    sandbox?.cleanup();
    sandbox = undefined;
    env?.cleanup();
    env = undefined;
    for (const [name, value] of savedHome) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const setup = (prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}) => {
    env = makeStoreEnv(prefix, options);
    writeSource(env.vault);
    return env;
  };

  test("two next steps become two To do cards; the summary still holds them; a capture of one step in the session leaves one card", async () => {
    const e = setup("o2b-checkpoint-board-two-");
    const answer = await checkpoint(e, {
      session_id: "s-1",
      next_steps: ["Ship the beta", "Write the notes"],
    });
    expect(answer["status"]).toBe("ok");
    expect(steps(answer)).toEqual([
      ["created", null],
      ["created", null],
    ]);
    expect(
      cards()
        .map((c) => [c.column, c.debtor, c.source])
        .toSorted(),
    ).toEqual([
      ["todo", "user", "session:s-1"],
      ["todo", "user", "session:s-1"],
    ]);
    expect(summaryHolds(e, "s-1", "Ship the beta")).toBe(true);
    const again = await captureStep(e, "s-1", "Ship the beta");
    expect((again["answer"] as { results: Array<{ result: string }> }).results[0]!.result).toBe(
      "duplicate",
    );
    expect(cards().length).toBe(2);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "one card write failed: status and key unchanged, the retry answers already-recorded and writes no card; the capture of the missing step creates it once (POSIX only)",
    async () => {
      const e = setup("o2b-checkpoint-board-failed-");
      const args = { session_id: "s-1", next_steps: ["Ship the beta", "Write the notes"] };
      const dir = join(e.storeRoot, "private", "board", "dev-a");
      const original = boardWrite.writeBoardRecords;
      let calls = 0;
      const spy = spyOn(boardWrite, "writeBoardRecords").mockImplementation((...a) => {
        calls += 1;
        if (calls === 2) {
          for (const name of readdirSync(dir)) chmodSync(join(dir, name), 0o444);
          chmodSync(dir, 0o555);
        }
        return original(...a);
      });
      let first: Record<string, unknown>;
      try {
        first = await checkpoint(e, args);
      } finally {
        spy.mockRestore();
        chmodSync(dir, 0o755);
        for (const name of readdirSync(dir)) chmodSync(join(dir, name), 0o644);
      }
      expect(first["status"]).toBe("ok");
      expect(JSON.stringify(first["board"])).toContain("Write the notes");
      expect(steps(first)[0]).toEqual(["created", null]);
      expect(cards().length).toBe(1);
      const retry = await checkpoint(e, args);
      expect([retry["deduped"], retry["board"]]).toEqual([true, { skipped: "already-recorded" }]);
      expect(cards().length).toBe(1);
      const missing = await captureStep(e, "s-1", "Write the notes");
      expect((missing["answer"] as { results: Array<{ result: string }> }).results[0]!.result).toBe(
        "created",
      );
      const twice = await captureStep(e, "s-1", "Write the notes");
      expect((twice["answer"] as { results: Array<{ result: string }> }).results[0]!.result).toBe(
        "duplicate",
      );
      expect(cards().length).toBe(2);
    },
  );

  test("no store, a store opened with shared only, and capture off: the summary holds the steps and the board field says why", async () => {
    for (const [partitions, why] of [
      [[], "needs-private"],
      [["shared"], "needs-private"],
    ] as const) {
      const e = setup("o2b-checkpoint-board-held-", { partitions });
      // oxlint-disable-next-line no-await-in-loop -- one store environment at a time
      const answer = await checkpoint(e, { session_id: "s-1", next_steps: ["Ship the beta"] });
      expect([answer["status"], (answer["board"] as { skipped: string }).skipped]).toEqual([
        "ok",
        why,
      ]);
      expect(JSON.stringify(answer["board"])).toContain(BOARD_NEEDS_PRIVATE);
      env?.cleanup();
      env = undefined;
    }
    const e = setup("o2b-checkpoint-board-off-");
    setBrainSetting(
      {
        forgetDreamOwnerCheck: () => {},
        vault: e.vault,
        configPath: e.configPath,
        authority: "human",
        agent: "cli",
      },
      "board.capture",
      "off",
    );
    const off = await checkpoint(e, { session_id: "s-1", next_steps: ["Ship the beta"] });
    expect([off["status"], (off["board"] as { skipped: string }).skipped]).toEqual([
      "ok",
      "capture-off",
    ]);
    expect(summaryHolds(e, "s-1", "Ship the beta")).toBe(true);
    expect(cards()).toEqual([]);
  });

  test("a transcript holding 'todo: rewrite the parser' and no board call: no card after the checkpoint", async () => {
    const e = setup("o2b-checkpoint-board-no-pattern-");
    writeClaudeTranscript(transcriptPath(e.parent, "s-1"), "s-1", [
      { role: "user", text: "todo: rewrite the parser" },
      { role: "assistant", text: "Noted." },
    ]);
    const answer = await checkpoint(e, { session_id: "s-1", request: "rewrite the parser later" });
    expect(answer["status"]).toBe("ok");
    expect(cards()).toEqual([]);
  });

  test("a session that named a worktree of app to brain_board: its checkpoint's step is a To do card of app; the retry answers already-recorded", async () => {
    const e = setup("o2b-checkpoint-board-app-");
    const sb = (sandbox = gitSandbox("o2b-checkpoint-board-app-"));
    const home = sb.path("home-of-test", true);
    for (const name of HOME_VARIABLES) process.env[name] = home;
    sb.repo("app");
    sb.git("app", "worktree", "add", "-q", join(sb.root, "app-feature"));
    await callTool(e, "brain_board", {
      action: "show",
      session: "s-app",
      workspace: join(sb.root, "app-feature"),
    });
    const args = { session_id: "s-app", next_steps: ["Cut the release branch"] };
    const first = await checkpoint(e, args);
    expect(steps(first)).toEqual([["created", "app"]]);
    const retry = await checkpoint(e, args);
    expect(retry["board"]).toEqual({ skipped: "already-recorded" });
    expect(cards().map((c) => [c.column, c.project, c.projectVia])).toEqual([
      ["todo", "app", "repository"],
    ]);
  });

  test("finding 2 of the closure review: sent with no workspace, then again after the session named app: already recorded; a capture of the step is a duplicate; no card of app", async () => {
    const e = setup("o2b-checkpoint-board-decided-");
    const sb = (sandbox = gitSandbox("o2b-checkpoint-board-decided-"));
    const home = sb.path("home-of-test", true);
    for (const name of HOME_VARIABLES) process.env[name] = home;
    sb.repo("app");
    const args = { session_id: "s-late", next_steps: ["Tag the release"] };
    expect(steps(await checkpoint(e, args))).toEqual([["created", null]]);
    await callTool(e, "brain_board", {
      action: "show",
      session: "s-late",
      workspace: join(sb.root, "app"),
    });
    expect((await checkpoint(e, args))["board"]).toEqual({ skipped: "already-recorded" });
    const captured = await captureStep(e, "s-late", "Tag the release");
    expect(
      (captured["answer"] as { results: Array<Record<string, unknown>> }).results[0],
    ).toMatchObject({
      result: "duplicate",
      project: null,
    });
    expect(cards().filter((c) => c.project === "app")).toEqual([]);
    expect(cards().length).toBe(1);
  });

  test("lead ruling on WP9 deviation 10: the steps 'Deploy' and a whole sentence give two To do cards, the one-word step relayed with the agent's role; a step past the title bound stays refused and named", async () => {
    const e = setup("o2b-checkpoint-board-one-word-");
    const long = `Ship ${"the long step ".repeat(20)}`.trim();
    const answer = await checkpoint(e, {
      session_id: "s-1",
      next_steps: ["Deploy", "Write the release notes", long],
    });
    expect(answer["status"]).toBe("ok");
    const results = (answer["board"] as { results: Array<Record<string, unknown>> }).results;
    expect(results.map((r) => [r["title"], r["result"]])).toEqual([
      ["Deploy", "created"],
      ["Write the release notes", "created"],
      [long, "refused"],
    ]);
    expect((results[2]!["refusal"] as { field: string }).field).toBe("title");
    const deploy = cards().find((c) => c.title === "Deploy");
    expect([deploy?.column, deploy?.debtor]).toEqual(["todo", "user"]);
    expect(deploy?.evidence.map((ev) => [ev.entry.quote, ev.entry.role, ev.entry.checked])).toEqual(
      [["Deploy", "assistant", false]],
    );
    expect(cards().length).toBe(2);
    // The waiver is the checkpoint's own: a one-word capture through the tool is still refused.
    const viaTool = await captureStep(e, "s-1", "Release");
    expect(
      (viaTool["answer"] as { results: Array<{ result: string; refusal?: { code: string } }> })
        .results[0],
    ).toMatchObject({ result: "refused", refusal: { code: "quote-missing" } });
  });

  test("ruling 6 on the review of WP9: a step naming a board identity becomes a card; one past the title bound or holding a line break stays refused and named; the status is unchanged", async () => {
    const e = setup("o2b-checkpoint-board-identity-");
    const long = `Ship ${"the long step ".repeat(20)}`.trim();
    const answer = await checkpoint(e, {
      session_id: "s-1",
      next_steps: ["Finish c-0123abcd", long, "Ship the beta\nthen tag it"],
    });
    expect(answer["status"]).toBe("ok");
    const results = (answer["board"] as { results: Array<Record<string, unknown>> }).results;
    expect(
      results.map((r) => [
        r["result"],
        (r["refusal"] as { field?: string } | undefined)?.field ?? null,
      ]),
    ).toEqual([
      ["created", null],
      ["refused", "title"],
      ["refused", "title"],
    ]);
    const finish = cards().find((c) => c.title === "Finish c-0123abcd");
    expect([finish?.column, finish?.evidence[0]?.entry.checked]).toEqual(["todo", false]);
    expect(cards().length).toBe(1);
    // The waiver is the checkpoint's own: the same words through the tool are refused.
    const viaTool = await captureStep(e, "s-1", "Finish c-0123abcd");
    expect(
      (viaTool["answer"] as { results: Array<{ result: string; refusal?: { code: string } }> })
        .results[0],
    ).toMatchObject({ result: "refused", refusal: { code: "generated-source" } });
  });

  test("below local reach: no board step, nothing of the board read, board local-only, and the summary holds the steps", async () => {
    const e = setup("o2b-checkpoint-board-remote-");
    const spies = [
      spyOn(boardWrite, "writeBoardRecords"),
      spyOn(boardRead, "readBoardRecords"),
      spyOn(boardRead, "lookAtConfiguredBoardStore"),
    ];
    try {
      for (const _ of [1, 2]) {
        // oxlint-disable-next-line no-await-in-loop -- the second call is the resend
        const answer = await checkpoint(
          e,
          { session_id: "s-remote", next_steps: ["Ship the beta"] },
          TRANSPORT_REACH.remote,
        );
        expect(answer["board"]).toEqual({ skipped: "local-only" });
      }
      expect(spies.map((s) => s.mock.calls.length)).toEqual([0, 0, 0]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(privateBoard(e.storeRoot)).toEqual([]);
  });

  test("finding 7 of the fifth acceptance review: a step that restates an open pledge, the pledge fulfilled, the checkpoint resent: no card, the pledge still fulfilled", async () => {
    const e = setup("o2b-checkpoint-board-pledge-");
    const slug = pledge(e.vault, "Send the draft", "2026-06-25");
    const args = { session_id: "s-1", next_steps: ["Send the draft"] };
    const first = await checkpoint(e, args);
    expect(
      (first["board"] as { results: Array<Record<string, unknown>> }).results[0],
    ).toMatchObject({
      result: "on-board",
      identity: `pledge:${slug}`,
    });
    fulfillPledge(e.vault, { slug, date: "2026-06-19", now: NOW });
    expect((await checkpoint(e, args))["board"]).toEqual({ skipped: "already-recorded" });
    const captured = await captureStep(e, "s-1", "Send the draft");
    expect(
      (captured["answer"] as { results: Array<Record<string, unknown>> }).results[0],
    ).toMatchObject({
      result: "on-board",
      identity: `pledge:${slug}`,
    });
    expect(cards()).toEqual([]);
    expect(
      listPledges(e.vault, { now: NOW, readable: () => true }).find((p) => p.slug === slug),
    ).toBeUndefined();
  });
});
