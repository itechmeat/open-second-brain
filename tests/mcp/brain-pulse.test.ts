/**
 * `brain_pulse` (design D8; spec `pulse-board` "The tool is on the
 * always-loaded writer server", "Every server scope teaches the reply
 * rule", "No caller names a project, an agent, a device or a session",
 * "The shape of the arguments is checked first"; spec `pulse-session`
 * "Hosts without hooks follow the rule from the instructions"), through
 * the MCP server in-process.
 */
import { PULSE_SETTINGS } from "../helpers/pulse-settings.ts";
import {
  type RuntimeCapabilityWindow,
  TOOL_SCOPE,
  type ToolScope,
} from "../../src/core/serving/index.ts";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_PREVIEW_BUDGET,
  PULSE_RENAME_KIND,
  PULSE_SNAPSHOT_FILE,
  PULSE_STATE_DIR,
  PULSE_STREAM,
  SESSION_ROLE_ENV,
} from "../../src/core/pulse/constants.ts";
import { sessionKey, SESSION_ENV } from "../../src/core/text/index.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { VIEW_TARGET_ENV } from "../../src/core/view/constants.ts";
import { PULSE_ASK_RULE } from "../../src/core/pulse/ask-rule.ts";
import { PULSE_LANGUAGE_RULE } from "../../src/core/pulse/language-rule.ts";
import { PULSE_TOOLS } from "../../src/mcp/brain/pulse-tools.ts";
import { evaluateToolCapabilities } from "../../src/mcp/capabilities.ts";
import { WITHHELD_BLOCK_HEADING } from "../../src/mcp/instruction-segments.ts";
import { buildInstructions } from "../../src/mcp/instructions.ts";
import { TOOL_SURFACE_PROFILES } from "../../src/mcp/profiles.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import { INVALID_PARAMS } from "../../src/core/serving/index.ts";
import { PROPERTY_DESCRIPTION_MAX, auditToolDescriptions } from "../../src/mcp/registry-guard.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { TOOL_ERROR_CODE } from "../../src/mcp/tool-error-codes.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import { claudeSession } from "../core/pulse/fixtures/claude-session.ts";
import {
  appendForeignItem,
  appendHeldItem,
  settleForeignItem,
} from "../core/pulse/fixtures/foreign-item.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import {
  PULSE_CORE,
  PULSE_CORE_SENTENCES,
  PULSE_GUARDS,
  PULSE_GUARD_SENTENCES,
  PULSE_TAIL,
  PULSE_TAIL_SENTENCES,
} from "./pulse-instruction-fixture.ts";
import * as renameModule from "../../src/core/pulse/rename.ts";
import * as projectNamesModule from "../../src/core/pulse/project-names.ts";
import { writePulseProjectName } from "../../src/core/pulse/project-names.ts";
import type { PulseWriteInput } from "../../src/core/pulse/handler.ts";
import { withSpokenText } from "../core/pulse/fixtures/change-text.ts";

const mkTemp = tempDirs();
let env: StoreEnv;
let alpha: string;
let beta: string;
beforeEach(() => {
  env = makeStoreEnv("o2b-brain-pulse-", { legacyTree: false });
  alpha = join(env.parent, "work", "alpha");
  beta = join(env.parent, "work", "beta");
  // Two repositories: a plain folder is outside projects.
  mkdirSync(join(alpha, ".git"), { recursive: true });
  mkdirSync(join(beta, ".git"), { recursive: true });
});
afterEach(() => {
  delete process.env[SESSION_ROLE_ENV];
  env.cleanup();
});

type Answer = Record<string, unknown>;

function server(reach: TransportReach = TRANSPORT_REACH.local, dir: string = alpha): MCPServer {
  return new MCPServer(
    { vault: env.vault, configPath: env.configPath },
    { reach, workspaceDir: dir },
  );
}

/** `args` with the sentence for the ear every change text carries, where it names none. */
const spoken = (args: Answer): Answer => withSpokenText(args as PulseWriteInput) as Answer;

async function call(args: Answer, s: MCPServer = server()): Promise<Answer> {
  return (await s.callTool("brain_pulse", spoken(args)))["structuredContent"] as Answer;
}

async function refusal(args: Answer, s: MCPServer = server()): Promise<MCPError> {
  try {
    await s.callTool("brain_pulse", spoken(args));
  } catch (err) {
    if (err instanceof MCPError) return err;
    throw err;
  }
  throw new Error("expected a refusal");
}

const codeOf = (err: MCPError): unknown => (err.data as { code?: unknown } | undefined)?.code;

const records = () => readStreamRecords(env.storeRoot, "shared", { stream: PULSE_STREAM }).records;

const snapshotPath = (): string =>
  join(
    openStore({ root: env.storeRoot, device: "dev-a" }).deviceStateDir,
    PULSE_STATE_DIR,
    PULSE_SNAPSHOT_FILE,
  );

/** The sentence a change of an item carries when the text is not the test's subject (design D15). */
const CHANGE = "A question for the owner changed.";

const raise = (summary: string) => ({
  op: "write",
  changes: [
    { action: "raise", kind: "question", summary, waiting: "blocked", change_text: CHANGE },
  ],
});

describe("brain_pulse round trips", () => {
  test("each accepted change of an item carries the item's kind and state after it (the pulse ask rule)", async () => {
    const raised = await call({
      op: "write",
      changes: [
        {
          action: "raise",
          kind: "approval",
          summary: "Ship it?",
          waiting: "blocked",
          change_text: CHANGE,
        },
        { action: "raise", kind: "notice", summary: "The build is green.", change_text: CHANGE },
      ],
    });
    expect(raised["results"]).toEqual([
      {
        index: 0,
        action: "raise",
        token: "al1",
        outcome: "recorded",
        kind: "approval",
        state: "open",
      },
      {
        index: 1,
        action: "raise",
        token: "al2",
        outcome: "recorded",
        kind: "notice",
        state: "open",
      },
    ]);
    const changed = await call({
      op: "write",
      changes: [
        { action: "edit", number: "al1", summary: "Ship it now?", change_text: CHANGE },
        { action: "close", number: "al1", change_text: CHANGE },
      ],
    });
    expect(changed["results"]).toEqual([
      {
        index: 0,
        action: "edit",
        token: "al1",
        outcome: "recorded",
        kind: "approval",
        state: "open",
      },
      {
        index: 1,
        action: "close",
        token: "al1",
        outcome: "recorded",
        kind: "approval",
        state: "done",
      },
    ]);
  });

  test("a write raises, a read shows the board and the item by number", async () => {
    const written = await call(raise("Which database?"));
    expect(written).toMatchObject({
      status: "ok",
      group: "alpha",
      results: [{ index: 0, action: "raise", token: "al1", outcome: "recorded" }],
      board: { items: [{ token: "al1", summary: "Which database?", state: "open" }], more: 0 },
    });
    const board = await call({ op: "read" });
    expect(board).toMatchObject({ status: "ok", group: "alpha", scope: "project" });
    expect((board["groups"] as Answer[]).map((g) => g["project"])).toEqual(["alpha"]);
    const byToken = await call({ op: "read", tokens: ["al1"] });
    expect(byToken).toMatchObject({
      status: "ok",
      items: [{ token: "al1", summary: "Which database?", project: "alpha", round: 1 }],
      unknown: [],
    });
    expect(records().map((r) => [r.kind, r.body["authority"]])).toEqual([
      ["pulse-project", "agent"],
      ["pulse-raise", "agent"],
    ]);
  });

  test("a write naming a number two items name is refused invalid naming number, lists both and writes nothing", async () => {
    // Under 2.2.0 dev-a numbered an item 1 first; dev-b claimed slot 1 offline and lost.
    appendHeldItem(openStore({ root: env.storeRoot, device: "dev-a" }), {
      project: "alpha",
      summary: "dev-a's",
    });
    const b = openStore({ root: env.storeRoot, device: "dev-b" });
    appendForeignItem(b, { project: "beta", summary: "dev-b's" });
    // dev-b, still on 2.2.0, numbers its item 2.1: the number 1 names both for seven days.
    settleForeignItem(b);
    const before = records().length;
    const answer = await call({
      op: "write",
      changes: [{ action: "close", number: "1", change_text: CHANGE }],
    });
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ index: 0, action: "close", number: "1", reason: "invalid", field: "number" }],
    });
    const message = (answer["refusals"] as Answer[])[0]!["message"] as string;
    expect(message).toContain("1 names more than one item: 1 (project alpha, raised ");
    expect(message).toContain("): dev-a's; 2.1 (project beta, raised ");
    expect(message).toContain("): dev-b's.");
    expect(message).not.toContain("@");
    expect(records()).toHaveLength(before);
    // The same spelling read lists both items, and names it under `several`
    // with each item's immutable id, which an answer of a listed choice names.
    const read = await call({ op: "read", tokens: ["1"] });
    const items = read["items"] as Answer[];
    expect(items.map((i) => [i["project"], i["token"]])).toEqual([
      ["alpha", "1"],
      ["beta", "2.1"],
    ]);
    const ids = records()
      .filter((r) => r.kind === "pulse-item")
      .map((r) => r.body["ref"]);
    expect(items.map((i) => i["id"])).toEqual(ids);
    expect(read["several"]).toEqual([{ spelling: "1", items: ids }]);
    expect((answer["refusals"] as Answer[])[0]!["candidates"]).toEqual(ids);
  });

  test("a child session reads and is refused a write", async () => {
    await call(raise("first"));
    process.env[SESSION_ROLE_ENV] = "child";
    expect(await call(raise("second"))).toMatchObject({
      status: "refused",
      reason: "child-session",
    });
    expect((await call({ op: "read" }))["status"]).toBe("ok");
    expect(records()).toHaveLength(2);
  });

  test("a remote caller reads every group and writes into the server's group with no session", async () => {
    await call(raise("alpha's"));
    await call(raise("beta's"), server(TRANSPORT_REACH.local, beta));
    const remote = server(TRANSPORT_REACH.remote, alpha);
    const all = await call({ op: "read", scope: "all" }, remote);
    expect((all["groups"] as Answer[]).map((g) => g["project"])).toEqual(["alpha", "beta"]);
    expect(await call(raise("from afar"), remote)).toMatchObject({ status: "ok", group: "alpha" });
    const item = records().findLast((r) => r.kind === "pulse-raise")!;
    const project = records().find((r) => r.kind === "pulse-project" && r.body["key"] === "alpha")!;
    expect(item.body["project_id"]).toBe(project.body["id"]);
    expect(item.body["session"]).toBeNull();
  });
});

/** A context a transport would mint for a token caller at remote reach, in `dir`. */
const tokenContext = (dir: string) =>
  ({
    vault: env.vault,
    vaultOrNull: env.vault,
    configPath: env.configPath,
    repoRoot: null,
    reach: TRANSPORT_REACH.remote,
    ruleScope: { workspaceDir: dir, harness: null },
    requestIdentity: { agent: "remote-agent", via: "token" as const },
    agentName: "remote-agent",
  }) as unknown as Parameters<(typeof PULSE_TOOLS)[number]["handler"]>[0];

describe("the server stamps the caller", () => {
  test("a remote token caller's item carries the token's agent and no session", async () => {
    const saved = process.env[SESSION_ENV];
    process.env[SESSION_ENV] = "a-local-session";
    try {
      const answer = (await PULSE_TOOLS[0]!.handler(
        tokenContext(alpha),
        spoken(raise("from a token")),
      )) as Answer;
      expect(answer).toMatchObject({ status: "ok", group: "alpha" });
    } finally {
      if (saved === undefined) delete process.env[SESSION_ENV];
      else process.env[SESSION_ENV] = saved;
    }
    const item = records().findLast((r) => r.kind === "pulse-raise")!;
    expect(item.agent).toBe("remote-agent");
    expect(item.body["session"]).toBeNull();
  });

  test("a local caller's item carries the session its host names", async () => {
    const saved = process.env[SESSION_ENV];
    process.env[SESSION_ENV] = "session-of-the-host";
    try {
      expect(await call(raise("from this session"))).toMatchObject({ status: "ok" });
    } finally {
      if (saved === undefined) delete process.env[SESSION_ENV];
      else process.env[SESSION_ENV] = saved;
    }
    const item = records().findLast((r) => r.kind === "pulse-raise")!;
    expect(item.body["session"]).toBe(sessionKey("session-of-the-host"));
  });
});

describe("the page at the vault root", () => {
  test("brain_update_note on pulse.md is refused as a write into the human view folder", async () => {
    const saved = process.env[VIEW_TARGET_ENV];
    process.env[VIEW_TARGET_ENV] = env.vault;
    let text: string;
    try {
      text = JSON.stringify(
        await server()
          .callTool("brain_update_note", { path: "pulse.md", content: "- forged item\n" })
          .catch((err: unknown) => ({ error: err instanceof Error ? err.message : String(err) })),
      );
    } finally {
      if (saved === undefined) delete process.env[VIEW_TARGET_ENV];
      else process.env[VIEW_TARGET_ENV] = saved;
    }
    expect(text).toContain("human view folder");
    expect(existsSync(join(env.vault, "pulse.md"))).toBe(false);
  });
});

describe("the shape of the arguments", () => {
  test.each(["project", "agent", "device", "session", "command"])(
    "a top-level %s fails as invalid parameters",
    async (key) => {
      const err = await refusal({ ...raise("x"), [key]: "alpha" });
      expect(err.code).toBe(INVALID_PARAMS);
      expect(records()).toEqual([]);
    },
  );

  test.each([
    [
      "changes[0].project",
      { op: "write", changes: [{ ...raise("x").changes[0], project: "beta" }] },
    ],
    ["lines.bogus", { op: "write", lines: { now: "x", bogus: "y" } }],
  ] as const)(
    "a nested unknown property fails naming %s; nothing is read or written",
    async (path, args) => {
      const err = await refusal(args as unknown as Answer);
      expect(err.code).toBe(INVALID_PARAMS);
      expect(err.message).toContain(path);
      expect(records()).toEqual([]);
      expect(existsSync(snapshotPath())).toBe(false);
    },
  );

  const change = { action: "raise", kind: "notice", summary: "x", change_text: CHANGE };
  test.each([
    ["21 changes", { op: "write", changes: Array.from({ length: 21 }, () => change) }],
    ["21 tokens", { op: "read", tokens: Array.from({ length: 21 }, (_, i) => String(i + 1)) }],
    ["four recent lines", { op: "write", lines: { recent: ["a", "b", "c", "d"] } }],
    [
      "summary on a close",
      {
        op: "write",
        changes: [{ action: "close", number: "1", summary: "x", change_text: CHANGE }],
      },
    ],
    ["scope with tokens", { op: "read", scope: "all", tokens: ["1"] }],
    ["numbers, which tokens replaced", { op: "read", numbers: ["1"] }],
    ["changes on a read", { op: "read", changes: [change] }],
    ["a write with neither lines nor changes", { op: "write" }],
    [
      "summary: 5",
      {
        op: "write",
        changes: [{ action: "raise", kind: "notice", summary: 5, change_text: CHANGE }],
      },
    ],
    ["an action outside its list", { op: "write", changes: [{ action: "delete", number: "1" }] }],
    ...["toString", "constructor", "__proto__", "hasOwnProperty"].map(
      (action) =>
        [
          `the action ${action}, a name of Object's prototype`,
          { op: "write", changes: [{ action }] },
        ] as const,
    ),
    ["a scope outside its list", { op: "read", scope: "mine" }],
    ["owner_language on a read", { op: "read", owner_language: "fr" }],
  ] as const)("%s fails as invalid parameters", async (_name, args) => {
    const err = await refusal(args as unknown as Answer);
    expect(err.code).toBe(INVALID_PARAMS);
    expect(codeOf(err)).not.toBe(TOOL_ERROR_CODE.unknownOperation);
    expect(records()).toEqual([]);
  });

  test("waiting, meanwhile, details and deadline null on a raise and waiting null on a reopen are absent", async () => {
    const raised = await call({
      op: "write",
      changes: [
        {
          action: "raise",
          kind: "notice",
          summary: "with nulls",
          waiting: null,
          meanwhile: null,
          details: null,
          deadline: null,
          change_text: CHANGE,
        },
      ],
    });
    expect(raised).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
    // An ask to close and reopen: only the owner ends a notice (change pulse-notices).
    const asked = await call(raise("to close and reopen"));
    const number = (asked["results"] as Answer[])[0]!["token"] as string;
    expect(
      await call({ op: "write", changes: [{ action: "close", number, change_text: CHANGE }] }),
    ).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
    expect(
      await call({
        op: "write",
        changes: [
          {
            action: "reopen",
            number,
            reason: "again",
            waiting: null,
            meanwhile: null,
            change_text: CHANGE,
          },
        ],
      }),
    ).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
  });

  test("an op outside its list answers unknown_operation", async () => {
    const err = await refusal({ op: "bogus" });
    expect(err.code).toBe(INVALID_PARAMS);
    expect(codeOf(err)).toBe(TOOL_ERROR_CODE.unknownOperation);
    expect(err.message).toBe(
      `brain_pulse: 'op' must be one of read, write. Send: brain_pulse {"op":"read|write"}`,
    );
  });
});

/** The id of the item raised with `summary`, from the records. */
const itemId = (summary: string): string =>
  records().find((r) => r.kind === "pulse-raise" && r.body["summary"] === summary)!.body[
    "item"
  ] as string;

/** `body` run with `vars` set in the environment, each put back as it was after it. */
async function withEnv<T>(vars: Record<string, string>, body: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    return await body();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe("tokens, renames, answers by item and change texts (design D3, D6, D15)", () => {
  /** One change of an item of each action, with every property it needs but `change_text`. */
  const ITEM_CHANGES: ReadonlyArray<readonly [string, Answer]> = [
    ["raise", { action: "raise", kind: "notice", summary: "x" }],
    ["edit", { action: "edit", number: "al1", summary: "y" }],
    ["close", { action: "close", number: "al1" }],
    ["withdraw", { action: "withdraw", number: "al1" }],
    ["reopen", { action: "reopen", number: "al1", reason: "again" }],
    ["answer", { action: "answer", item: "01JD0000000000000000000000", text: "use B" }],
  ];

  test.each(ITEM_CHANGES)(
    "a %s without change_text fails as invalid parameters naming change_text; nothing is read or written",
    async (_action, change) => {
      const err = await refusal({ op: "write", changes: [change] });
      expect(err.code).toBe(INVALID_PARAMS);
      expect(err.message).toContain("changes[0].change_text");
      expect(records()).toEqual([]);
      expect(existsSync(snapshotPath())).toBe(false);
    },
  );

  test.each([
    ["change_text on a checkpoint", { action: "checkpoint", label: "x", change_text: CHANGE }],
    [
      "change_text on a rename",
      { action: "rename", letters: "ax", quote: "x y", change_text: CHANGE },
    ],
    ["a rename without letters", { action: "rename", quote: "rename it to ax please" }],
    ["a rename naming a number", { action: "rename", letters: "ax", number: "al1" }],
    ["an answer without an item", { action: "answer", text: "use B", change_text: CHANGE }],
    ["an answer without text", { action: "answer", item: "x", change_text: CHANGE }],
    [
      "an answer naming a number",
      { action: "answer", item: "x", number: "al1", text: "use B", change_text: CHANGE },
    ],
    ["change_text: 5", { action: "close", number: "al1", change_text: 5 }],
    [
      "spoken_text on a rename",
      { action: "rename", letters: "ax", quote: "x y", spoken_text: CHANGE },
    ],
    ["spoken_text: 5", { action: "close", number: "al1", change_text: CHANGE, spoken_text: 5 }],
  ] as const)("%s fails as invalid parameters", async (_name, change) => {
    const err = await refusal({ op: "write", changes: [change] });
    expect(err.code).toBe(INVALID_PARAMS);
    expect(records()).toEqual([]);
  });

  test("lines.spoken_text: 5 fails as invalid parameters naming it, and nothing is read or written", async () => {
    const err = await refusal({
      op: "write",
      lines: { now: "x", change_text: CHANGE, spoken_text: 5 },
    });
    expect(err.code).toBe(INVALID_PARAMS);
    expect(err.message).toContain("lines.spoken_text");
    expect(records()).toEqual([]);
  });

  test("a change naming a token no item has is refused unknown-number, an item of another project other-project, values first, every refusal collected", async () => {
    await call(raise("alpha's"));
    await call(raise("beta's"), server(TRANSPORT_REACH.local, beta));
    const before = records().length;
    expect(
      await call({
        op: "write",
        changes: [{ action: "close", number: "al9", change_text: CHANGE }],
      }),
    ).toMatchObject({
      status: "refused",
      reason: "unknown-number",
      refusals: [{ index: 0, reason: "unknown-number", field: "number" }],
    });
    expect(
      await call({
        op: "write",
        changes: [{ action: "close", number: "bt1", change_text: CHANGE }],
      }),
    ).toMatchObject({
      status: "refused",
      reason: "other-project",
      refusals: [{ index: 0, reason: "other-project" }],
    });
    // Values before the token: a bad deadline on a token no item has is invalid.
    expect(
      await call({
        op: "write",
        changes: [{ action: "edit", number: "al9", deadline: "2026-02-30", change_text: CHANGE }],
      }),
    ).toMatchObject({ status: "refused", reason: "invalid", refusals: [{ field: "deadline" }] });
    const both = await call({
      op: "write",
      changes: [
        { action: "close", number: "bt1", change_text: CHANGE },
        { action: "close", number: "al9", change_text: CHANGE },
      ],
    });
    expect((both["refusals"] as Answer[]).map((r) => [r["index"], r["reason"]])).toEqual([
      [0, "other-project"],
      [1, "unknown-number"],
    ]);
    expect(records()).toHaveLength(before);
  });

  test("an answer naming an item records the owner's words on it, also from another project's session", async () => {
    await call(raise("Which schema?"), server(TRANSPORT_REACH.local, beta));
    const answer = await call({
      op: "write",
      changes: [
        {
          action: "answer",
          item: itemId("Which schema?"),
          text: "use the second one",
          change_text: "The owner chose the second schema.",
        },
      ],
    });
    expect(answer).toMatchObject({
      status: "ok",
      results: [{ index: 0, action: "answer", token: "bt1", outcome: "recorded" }],
    });
    const read = await call({ op: "read", tokens: ["bt1"] });
    expect(read).toMatchObject({
      items: [{ token: "bt1", state: "answered", answers: [{ text: "use the second one" }] }],
    });
  });

  test("an insisted answer from another project's session stores the owner's words with its change text; that session's close, edit and withdrawal of the item stay refused other-project (design D6, A6)", async () => {
    await call(raise("Which schema?"), server(TRANSPORT_REACH.local, beta));
    const id = itemId("Which schema?");
    const text = "The owner said to go ahead with the second schema.";
    const answered = await call({
      op: "write",
      changes: [{ action: "answer", item: id, text: "do it", change_text: text }],
    });
    expect(answered).toMatchObject({
      status: "ok",
      group: "alpha",
      results: [{ index: 0, action: "answer", token: "bt1", outcome: "recorded" }],
    });
    expect(records().findLast((r) => r.kind === "pulse-transition")!.body).toMatchObject({
      item: id,
      op: "answered",
      answer: "do it",
      text,
    });
    // The item shows as answered, and its own project's agent finds the owner's words.
    const own = await call({ op: "read" }, server(TRANSPORT_REACH.local, beta));
    expect(own).toMatchObject({
      groups: [{ project: "beta", items: [{ token: "bt1", state: "answered" }] }],
      replies: [{ token: "bt1", answer: "do it", project: "beta" }],
    });
    const before = records().length;
    for (const change of [
      { action: "close", number: "bt1" },
      { action: "edit", number: "bt1", summary: "Which schema now?" },
      { action: "withdraw", number: "bt1" },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one server, one call at a time
      const refused = await call({ op: "write", changes: [{ ...change, change_text: CHANGE }] });
      expect(refused, change.action).toMatchObject({
        status: "refused",
        reason: "other-project",
        refusals: [{ index: 0, action: change.action, reason: "other-project" }],
      });
    }
    expect(records()).toHaveLength(before);
  });

  test("an answer naming an id no item has is refused unknown-number naming item", async () => {
    await call(raise("alpha's"));
    expect(
      await call({
        op: "write",
        changes: [
          {
            action: "answer",
            item: "01JD0000000000000000000000",
            text: "use B",
            change_text: CHANGE,
          },
        ],
      }),
    ).toMatchObject({
      status: "refused",
      reason: "unknown-number",
      refusals: [{ index: 0, reason: "unknown-number", field: "item" }],
    });
  });

  /** A server started for Claude Code, whose session's log holds `turns`. */
  async function relayed(
    turns: ReadonlyArray<readonly ["user" | "assistant", string]>,
    change: Answer,
    harness: "claude-code" | null = "claude-code",
  ): Promise<Answer> {
    const session = claudeSession(mkTemp, turns);
    return withEnv({ ...session.env, HOME: session.home, USERPROFILE: session.home }, () =>
      call(
        { op: "write", changes: [change] },
        new MCPServer(
          { vault: env.vault, configPath: env.configPath },
          {
            reach: TRANSPORT_REACH.local,
            workspaceDir: alpha,
            ...(harness === null ? {} : { harness }),
          },
        ),
      ),
    );
  }

  const OWNER = "Please call the alpha project ax from now on.";

  test("a relayed rename is recorded when its quote stands in an owner's turn of the calling session's log", async () => {
    await call(raise("alpha's"));
    const answer = await relayed(
      [
        ["user", OWNER],
        ["assistant", "I will rename the letters."],
      ],
      { action: "rename", letters: "ax", quote: "call the alpha project ax" },
    );
    expect(answer).toMatchObject({
      status: "ok",
      results: [{ index: 0, action: "rename", token: null, letters: "ax", outcome: "recorded" }],
    });
    expect(
      records()
        .filter((r) => r.kind === PULSE_RENAME_KIND)
        .map((r) => r.body),
    ).toEqual([
      expect.objectContaining({ letters: "ax", was: "al", quote: "call the alpha project ax" }),
    ]);
    expect(await call({ op: "read", tokens: ["al1"] })).toMatchObject({
      items: [{ token: "ax1" }],
    });
  });

  test("a rename relayed by a child session is refused child-session and writes nothing, its quote found or not (A13)", async () => {
    await call(raise("alpha's"));
    const before = records().length;
    process.env[SESSION_ROLE_ENV] = "child";
    const answer = await relayed(
      [
        ["user", OWNER],
        ["assistant", "I will rename the letters."],
      ],
      { action: "rename", letters: "ax", quote: "call the alpha project ax" },
    );
    expect(answer).toMatchObject({ status: "refused", reason: "child-session" });
    expect(records()).toHaveLength(before);
    delete process.env[SESSION_ROLE_ENV];
    expect(await call({ op: "read", tokens: ["al1"] })).toMatchObject({
      items: [{ token: "al1" }],
    });
  });

  test.each([
    ["a quote the owner never wrote", "call the alpha project ay", "claude-code"],
    ["a quote of the agent's own turn", "I will rename the letters", "claude-code"],
    ["a host whose session log cannot be read", "call the alpha project ax", null],
  ] as const)("a relayed rename with %s is refused invalid naming quote", async (_n, quote, h) => {
    await call(raise("alpha's"));
    const before = records().length;
    const answer = await relayed(
      [
        ["user", OWNER],
        ["assistant", "I will rename the letters."],
      ],
      { action: "rename", letters: "ax", quote },
      h,
    );
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ index: 0, action: "rename", field: "quote" }],
    });
    expect(records()).toHaveLength(before);
  });
});

describe("no board language (change pulse-writing-language)", () => {
  test("no read or write answer names a language; a read carries the ask rule as its note", async () => {
    const empty = await call({ op: "read" });
    expect(empty).toMatchObject({ status: "ok", groups: [], note: PULSE_ASK_RULE.readNote });
    expect(empty).not.toHaveProperty("language");
    expect(empty).not.toHaveProperty("language_note");
    const written = await call({
      ...raise("Quelle base de données utiliser ?"),
      owner_language: "fr",
    });
    expect(written).toMatchObject({ status: "ok" });
    expect(JSON.stringify(written)).not.toMatch(/"language"|language_note|seed_warning/u);
    for (const args of [
      { op: "read" },
      { op: "read", scope: "all" },
      { op: "read", tokens: ["1"] },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one server, one call at a time
      const answer = await call(args);
      expect(answer).toMatchObject({ status: "ok", note: PULSE_ASK_RULE.readNote });
      expect(JSON.stringify(answer)).not.toMatch(/"language"|language_note|Board language/u);
    }
  });

  test("an owner_language that is no tag, or no string, is accepted and tags nothing", async () => {
    for (const value of ["not a tag", 5]) {
      // oxlint-disable-next-line no-await-in-loop -- one server, one call at a time
      const answer = await call({ ...raise(`x ${String(value)}`), owner_language: value });
      expect(answer).toMatchObject({ status: "ok" });
    }
    expect(records().every((r) => !("owner_language" in r.body))).toBe(true);
  });

  test("the tool carries the one instruction once; no field names a board language; details are plain text", () => {
    const tool = PULSE_TOOLS[0]!;
    // Once, on owner_language: the tool's description is held to 300 characters.
    expect(JSON.stringify(tool).split(PULSE_LANGUAGE_RULE)).toHaveLength(2);
    expect(JSON.stringify(tool)).not.toContain("board language");
    const schema = tool.inputSchema as {
      properties: Record<
        string,
        {
          description: string;
          properties?: Record<string, { description: string }>;
          items?: { properties: Record<string, { description: string }> };
        }
      >;
    };
    const change = schema.properties["changes"]!.items!.properties;
    expect(change["details"]!.description).toContain("plain text");
    expect(change["details"]!.description).not.toContain("Markdown");
    // Details are written in lines (change pulse-notices, D6): one option or
    // step per line, numbered for a choice, and what the pages draw of them.
    expect(change["details"]!.description).toBe(
      "raise, edit: plain text, at most 1500; one option or step per " +
        "line, numbered for a choice; lines and lists render, no other markup (null clears).",
    );
    expect(change["details"]!.description.length).toBeLessThanOrEqual(PROPERTY_DESCRIPTION_MAX);
    // The change text (design D15), written for the ear (change pulse-spoken-text):
    // read aloud, the gist of a raise, else what changed and for what; its
    // limit and what the ear rule refuses.
    const changeText = change["change_text"]!.description;
    for (const words of [
      "read aloud",
      "a raise's gist",
      "what changed and for what",
      "one line",
      "max 140",
      "no addresses, files, tokens, ids, code",
    ])
      expect(changeText, words).toContain(words);
    expect(schema.properties["changes"]!.description).toContain("no reference to earlier messages");
    const ownerLanguage = schema.properties["owner_language"]!.description;
    expect(ownerLanguage).toStartWith(PULSE_LANGUAGE_RULE);
    for (const words of ["optional", "tag", "sets nothing"])
      expect(ownerLanguage, words).toContain(words);
  });
});

/** A write of the work lines as a session the host names (change pulse-spoken-text). */
const writeLines = (lines: Answer): Promise<Answer> =>
  withEnv({ [SESSION_ENV]: "lines-session" }, () => call({ op: "write", lines }));

describe("the sentence of a write that changes the work lines (change pulse-spoken-text)", () => {
  const LINES = { now: "Migrating the index" };
  const SENTENCE = "Le nouvel index passe à un autre schéma";

  test("the descriptions tell that lines need change_text and what it is", () => {
    const tool = PULSE_TOOLS[0]!;
    const schema = tool.inputSchema as {
      properties: {
        lines: { description: string; properties: Record<string, { description: string }> };
      };
    };
    expect(schema.properties["lines"]!.description).toContain(
      "a write that changes them needs change_text",
    );
    const sentence = schema.properties["lines"]!.properties["change_text"]!;
    for (const words of ["required", "under change_text's rule", "clear it"])
      expect(sentence.description, words).toContain(words);
  });

  test("lines.change_text is a string: another type fails as invalid parameters naming it", async () => {
    const err = await refusal({ op: "write", lines: { ...LINES, change_text: 5 } });
    expect(err.code).toBe(INVALID_PARAMS);
    expect(err.message).toContain("lines.change_text");
    expect(records()).toEqual([]);
  });

  test("a write that changes the lines without it is refused invalid naming lines.change_text, and nothing is written", async () => {
    expect(await writeLines(LINES)).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [
        { index: null, action: null, number: null, reason: "invalid", field: "lines.change_text" },
      ],
    });
    expect(records()).toEqual([]);
  });

  test("with a sentence the write is recorded, and the record holds the sentence as its text", async () => {
    expect(await writeLines({ ...LINES, change_text: SENTENCE })).toMatchObject({
      status: "ok",
      lines: "recorded",
    });
    expect(records().find((r) => r.kind === "pulse-lines-session")!.body).toMatchObject({
      now: "Migrating the index",
      text: SENTENCE,
    });
    // The same lines again need no sentence: nothing changes.
    expect(await writeLines(LINES)).toMatchObject({ status: "ok", lines: "already_recorded" });
  });

  test("a sentence the ear rule refuses is refused through the tool, naming lines.change_text", async () => {
    const answer = await writeLines({
      ...LINES,
      change_text: "Erreur dans src/core/pages/pulse/watch.ts",
    });
    expect(answer).toMatchObject({
      status: "refused",
      refusals: [{ index: null, field: "lines.change_text" }],
    });
  });
});

describe("the tool's place", () => {
  test("the description opens with outcomes and requests, and no longer spends words on the read (change pulse-notices, D4)", () => {
    const tool = PULSE_TOOLS[0]!;
    expect(tool.description).toStartWith(
      `Pulse board: outcomes the owner should know (notice) and requests to the owner; ${PULSE_ASK_RULE.toolAsk}. write: lines, changes (`,
    );
    expect(tool.description).not.toContain("read: board or items by token.");
    expect(tool.description).not.toContain("what agents need from the owner");
    // The read is described where it is asked for: on op, scope and tokens.
    const properties = (tool.inputSchema as { properties: Record<string, { description: string }> })
      .properties;
    expect(properties["op"]!.description).toContain("read the board");
    expect(properties["scope"]!.description).toStartWith("read:");
    expect(properties["tokens"]!.description).toStartWith("read: full items by token");
  });

  test("the description names the reply's forms, and answer's item and text name the insisting reply (design D6)", () => {
    const tool = PULSE_TOOLS[0]!;
    for (const words of [
      "'=<token> text' replies",
      "'?' shows",
      "'!' answers from another project",
    ])
      expect(tool.description, words).toContain(words);
    const change = (
      tool.inputSchema as {
        properties: { changes: { items: { properties: Record<string, { description: string }> } } };
      }
    ).properties.changes.items.properties;
    expect(change["item"]!.description).toContain("'=<token> !' reply from another project");
    expect(change["text"]!.description).toContain("after the !");
  });

  test("the descriptions name the changes that carry change_text, and a rename and a name take their value and quote only (review of step S5)", () => {
    const tool = PULSE_TOOLS[0]!;
    expect(tool.description).toContain(
      "change_text, spoken_text; rename: letters, quote; name: name, quote",
    );
    expect(tool.description).not.toContain("each with change_text");
    const change = (
      tool.inputSchema as {
        properties: { changes: { items: { properties: Record<string, { description: string }> } } };
      }
    ).properties.changes.items.properties;
    expect(change["change_text"]!.description).toStartWith("All but rename, name, checkpoint:");
    expect(change["action"]!.description).toContain("rename (letters and quote only)");
    expect(change["action"]!.description).toContain("name (name and quote only)");
    expect(change["name"]!.description).toContain("a clear is the owner's command");
    // The list's own description names the same changes and nothing looser.
    const changes = (tool.inputSchema as { properties: Record<string, { description: string }> })
      .properties["changes"]!;
    for (const words of [
      "raise, edit, close, withdraw, reopen, answer need change_text, spoken_text",
    ])
      expect(changes.description, words).toContain(words);
    expect(changes.description).not.toMatch(/[Ee]ach change/);
  });

  test("the spoken text is described as required beside the change text, on a change and in lines", () => {
    const tool = PULSE_TOOLS[0]!;
    const schema = tool.inputSchema as {
      properties: Record<
        string,
        {
          properties?: Record<string, { description: string }>;
          items?: { properties?: Record<string, { description: string }> };
        }
      >;
    };
    const spoken = schema.properties["changes"]!.items!.properties!["spoken_text"]!;
    const linesSpoken = schema.properties["lines"]!.properties!["spoken_text"]!;
    for (const [name, property] of [
      ["spoken_text", spoken],
      ["lines.spoken_text", linesSpoken],
    ] as const) {
      expect(property.description, name).toStartWith("Required with change_text:");
      expect(property.description, name).toContain("a short sentence for the ear");
      expect(property.description, name).toContain("max 160");
      expect(property.description, name).toContain("numbers, names as words");
      expect(property.description, name).toContain("no address, file, token, code or mark");
      expect(property.description.length, name).toBeLessThanOrEqual(PROPERTY_DESCRIPTION_MAX);
    }
  });

  test("descriptions stay within their caps and the answer has a preview budget", () => {
    expect(auditToolDescriptions(PULSE_TOOLS)).toEqual([]);
    expect(PULSE_TOOLS[0]!.description.length).toBeLessThanOrEqual(300);
    expect(PULSE_TOOLS[0]!.previewBudget).toBe(PULSE_PREVIEW_BUDGET);
    expect(PULSE_TOOLS[0]!.kind).toBe("write");
  });
});

describe("brain_note stays private memory (change pulse-notices, D3)", () => {
  test("a note that says a pull request was merged writes no item and no board record", async () => {
    const s = server();
    const noted = await s.callTool("brain_note", {
      text: "The pull request of the importer was merged.",
    });
    expect(noted["isError"]).not.toBe(true);
    expect(records()).toEqual([]);
    expect(await call({ op: "read", scope: "all" }, s)).toMatchObject({ status: "ok", groups: [] });
  });
});

const render = (scope: ToolScope, window?: RuntimeCapabilityWindow): string =>
  buildInstructions({
    agent: "pin-agent",
    scope,
    capabilities: evaluateToolCapabilities(buildToolTable(scope), {
      scope,
      serverName: "open-second-brain-test",
      window,
    }).report,
  });

describe("the instructions", () => {
  // Every sentence of the core, the guards and the tail (change
  // pulse-notices, design D2): the reply rule with its forms, the rule to
  // raise every ask, the notice rule, the change text, the language instruction,
  // the rule for child sessions and subagents and the shell rule; whose
  // words and whose authority a write carries; the rarer mechanics.
  const RULES = [...PULSE_CORE_SENTENCES, ...PULSE_GUARD_SENTENCES, ...PULSE_TAIL_SENTENCES];
  // The full, writer and catalog bodies are byte-pinned in
  // tests/fixtures/instruction-bodies; the two profiles are new here.
  test.each([
    ["the recall profile", TOOL_SCOPE.full, TOOL_SURFACE_PROFILES["recall"]!.window],
    ["the minimal profile", TOOL_SCOPE.full, TOOL_SURFACE_PROFILES["minimal"]!.window],
  ] as const)("%s carries the pulse rule in its three parts", (_name, scope, window) => {
    const text = render(scope, window);
    expect(RULES.length).toBe(23);
    for (const rule of RULES) expect(text).toContain(rule);
    // Each part is a paragraph of its own, the guards right after the core.
    expect(text).toContain(`${PULSE_CORE}\n\n${PULSE_GUARDS}\n\n`);
    expect(text.split("\n\n")).toContain(PULSE_TAIL);
  });

  test.each([TOOL_SCOPE.full, TOOL_SCOPE.writer, TOOL_SCOPE.catalog])(
    "a window that withholds brain_pulse drops the three paragraphs and names the tool (%s)",
    (scope) => {
      const text = render(scope, { disabledTools: ["brain_pulse"] });
      const [body, withheld] = text.split(WITHHELD_BLOCK_HEADING);
      expect(withheld).toBeDefined();
      expect(body).not.toContain("brain_pulse");
      for (const rule of RULES) expect(body).not.toContain(rule);
      expect(withheld).toContain("brain_pulse");
    },
  );
});

describe("the relayed display name (change pulse-project-names, D8)", () => {
  const OWNER_TURN = "Please call this project My App from now on.";
  const QUOTE = "call this project My App";

  const nameRecords = () =>
    readStreamRecords(env.storeRoot, "shared", { stream: "settings" }).records.filter(
      (r) => r.body["key"] === "pulse.project_names",
    );

  /** A write of `changes` from a server started for Claude Code, whose session's log holds `turns`. */
  async function relayed(
    turns: ReadonlyArray<readonly ["user" | "assistant", string]>,
    changes: ReadonlyArray<Answer>,
    options: { readonly harness?: "claude-code" | null; readonly dir?: string } = {},
  ): Promise<Answer> {
    const session = claudeSession(mkTemp, turns);
    const harness = options.harness === undefined ? "claude-code" : options.harness;
    return withEnv({ ...session.env, HOME: session.home, USERPROFILE: session.home }, () =>
      call(
        { op: "write", changes },
        new MCPServer(
          { vault: env.vault, configPath: env.configPath },
          {
            reach: TRANSPORT_REACH.local,
            workspaceDir: options.dir ?? alpha,
            ...(harness === null ? {} : { harness }),
          },
        ),
      ),
    );
  }

  const nameChange = (name: string, quote: string = QUOTE): Answer => ({
    action: "name",
    name,
    quote,
  });

  test("a quote of an owner's turn that holds the name is recorded with human authority and the agent's name", async () => {
    await call(raise("alpha's"));
    const answer = await relayed(
      [
        ["user", OWNER_TURN],
        ["assistant", "I will name it."],
      ],
      [nameChange("  My App ")],
    );
    expect(answer).toMatchObject({
      status: "ok",
      group: "alpha",
      project_name: "My App",
      results: [{ index: 0, action: "name", token: null, outcome: "recorded" }],
    });
    expect(answer["name_warning"]).toBeUndefined();
    const [record] = nameRecords();
    expect(record?.kind).toBe("setting-entry");
    expect(record?.body).toMatchObject({
      authority: "human",
      entry: "alpha My App",
      present: true,
    });
    expect(record?.agent).toBe(records()[0]!.agent);
    expect(await call({ op: "read", scope: "all" })).toMatchObject({
      groups: [{ project: "alpha", project_name: "My App" }],
    });
  });

  test.each([
    [
      "a quote in none of the owner's turns",
      "call this project Main Site",
      "My App",
      "claude-code",
    ],
    ["a session log that cannot be read", QUOTE, "My App", null],
    ["a quote that does not hold the name", QUOTE, "Shop", "claude-code"],
  ] as const)(
    "%s is refused invalid naming quote, and nothing is written",
    async (_n, quote, name, h) => {
      await call(raise("alpha's"));
      const before = records().length;
      const answer = await relayed([["user", OWNER_TURN]], [nameChange(name, quote)], {
        harness: h,
      });
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [{ index: 0, action: "name", field: "quote" }],
      });
      expect(records()).toHaveLength(before);
      expect(nameRecords()).toEqual([]);
    },
  );

  // The name stands as typed in the owner's turn the quote stands in, not
  // only in the agent's quote (second review of the project names, finding
  // 2): the quote check reads past Markdown, white space runs and quote
  // variants, so a name differing from the owner's text in those ways must
  // not pass with it.
  test.each([
    ["a Markdown link around the name", "[My App](https://pulse.example.org)"],
    ["emphasis around the name", "**My App**"],
    ["a code span around the name", "`My App`"],
    ["the name with another inner space", "My  App"],
  ])(
    "%s, which the owner did not type, is refused invalid naming quote, and nothing is written",
    async (_n, name) => {
      await call(raise("alpha's"));
      const answer = await relayed(
        [["user", "call this project My App"]],
        [nameChange(name, `call this project ${name}`)],
      );
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [{ index: 0, action: "name", field: "quote" }],
      });
      expect(nameRecords()).toEqual([]);
    },
  );

  test("a name the owner typed inside emphasis is recorded as typed", async () => {
    await call(raise("alpha's"));
    const answer = await relayed(
      [["user", "Please call this project **My App** from now on."]],
      [nameChange("My App")],
    );
    expect(answer).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
    expect(nameRecords().map((r) => r.body["entry"])).toEqual(["alpha My App"]);
  });

  test("a caller in Outside projects is refused invalid naming name", async () => {
    const plain = join(env.parent, "work", "plain");
    mkdirSync(plain, { recursive: true });
    const answer = await relayed([["user", OWNER_TURN]], [nameChange("My App")], { dir: plain });
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ index: 0, action: "name", field: "name" }],
    });
    expect(nameRecords()).toEqual([]);
  });

  test.each([
    ["a bidirectional control", "My‮App"],
    ["a private region", "<private>x</private> App"],
  ])("a name with %s is refused invalid naming name", async (_n, name) => {
    await call(raise("alpha's"));
    const quote = `call this project ${name}`;
    const answer = await relayed([["user", `Please ${quote} now.`]], [nameChange(name, quote)]);
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ index: 0, action: "name", field: "name" }],
    });
    expect(nameRecords()).toEqual([]);
  });

  test("the name in force again answers already_recorded and writes nothing", async () => {
    await call(raise("alpha's"));
    await relayed([["user", OWNER_TURN]], [nameChange("My App")]);
    const again = await relayed([["user", OWNER_TURN]], [nameChange("My App")]);
    expect(again).toMatchObject({ status: "ok", results: [{ outcome: "already_recorded" }] });
    expect(nameRecords()).toHaveLength(1);
  });

  test("a project or a clear in the change fails as invalid parameters, and nothing is read", async () => {
    const read = spyOn(renameModule, "readCallerTranscript");
    try {
      for (const extra of [{ project: "alpha" }, { clear: true }]) {
        // oxlint-disable-next-line no-await-in-loop -- one call at a time
        const err = await refusal({
          op: "write",
          changes: [{ ...nameChange("My App"), ...extra }],
        });
        expect(err.code).toBe(INVALID_PARAMS);
      }
      expect(read).toHaveBeenCalledTimes(0);
    } finally {
      read.mockRestore();
    }
    expect(nameRecords()).toEqual([]);
  });

  test("a child session is refused child-session and writes nothing", async () => {
    await call(raise("alpha's"));
    process.env[SESSION_ROLE_ENV] = "child";
    const answer = await relayed([["user", OWNER_TURN]], [nameChange("My App")]);
    delete process.env[SESSION_ROLE_ENV];
    expect(answer).toMatchObject({ status: "refused", reason: "child-session" });
    expect(nameRecords()).toEqual([]);
  });

  test("the session log is read only for a write with a name or a rename change", async () => {
    const read = spyOn(renameModule, "readCallerTranscript");
    try {
      await relayed([["user", OWNER_TURN]], raise("alpha's")["changes"] as ReadonlyArray<Answer>);
      expect(read).toHaveBeenCalledTimes(0);
      await relayed([["user", OWNER_TURN]], [nameChange("My App")]);
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      read.mockRestore();
    }
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an entry record that cannot be appended leaves the board records and adds name_warning",
    async () => {
      await call(raise("alpha's"));
      const settings = join(env.storeRoot, "shared", "settings");
      mkdirSync(settings, { recursive: true });
      chmodSync(settings, 0o555);
      let answer: Answer;
      try {
        answer = await relayed(
          [["user", OWNER_TURN]],
          [
            {
              action: "raise",
              kind: "notice",
              summary: "Written with the name",
              change_text: CHANGE,
            },
            nameChange("My App"),
          ],
        );
      } finally {
        chmodSync(settings, 0o755);
      }
      expect(answer).toMatchObject({
        status: "ok",
        results: [{ outcome: "recorded" }, { outcome: "recorded" }],
      });
      expect(String(answer["name_warning"])).toContain("not set");
      expect(records().some((r) => r.body["summary"] === "Written with the name")).toBe(true);
      expect(nameRecords()).toEqual([]);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a call of a name alone whose entry cannot be appended fails instead of answering recorded",
    async () => {
      await call(raise("alpha's"));
      const settings = join(env.storeRoot, "shared", "settings");
      mkdirSync(settings, { recursive: true });
      const before = records().length;
      chmodSync(settings, 0o555);
      let failure: unknown = null;
      try {
        await relayed([["user", OWNER_TURN]], [nameChange("My App")]);
      } catch (err) {
        failure = err;
      } finally {
        chmodSync(settings, 0o755);
      }
      expect(failure).toBeInstanceOf(Error);
      expect(records()).toHaveLength(before);
      expect(nameRecords()).toEqual([]);
      const again = await relayed([["user", OWNER_TURN]], [nameChange("My App")]);
      expect(again).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
      expect(nameRecords()).toHaveLength(1);
    },
  );

  test("a name the owner said early is recorded when relayed after the owner set another (the accepted remainder)", async () => {
    await call(raise("alpha's"));
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    const turns: ReadonlyArray<readonly ["user" | "assistant", string]> = [
      ["user", OWNER_TURN],
      ["assistant", "Noted."],
      ["user", "Thanks, that is all for now."],
    ];
    expect(
      writePulseProjectName(store, "alpha", "Shop", {
        vault: env.vault,
        configPath: env.configPath,
        agent: "owner",
        settings: PULSE_SETTINGS,
      }),
    ).toMatchObject({ kind: "saved" });
    const answer = await relayed(turns, [nameChange("My App")]);
    expect(answer).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
    expect(await call({ op: "read", scope: "all" })).toMatchObject({
      groups: [{ project: "alpha", project_name: "My App" }],
    });
  });

  describe("several name changes in one call", () => {
    const BOTH = "Please call this project Shop. No, call this project My App after all.";
    const SHOP = "call this project Shop";
    const MY_APP = "call this project My App";
    const entries = () => nameRecords().map((r) => r.body["entry"]);
    const shown = async () =>
      ((await call({ op: "read", scope: "all" }))["groups"] as Answer[])[0]!["project_name"];

    test("each is planned against the name the earlier ones staged, and the last one holds", async () => {
      await call(raise("alpha's"));
      await relayed([["user", OWNER_TURN]], [nameChange("My App")]);
      const answer = await relayed(
        [["user", BOTH]],
        [nameChange("Shop", SHOP), nameChange("My App", MY_APP)],
      );
      expect(answer).toMatchObject({
        status: "ok",
        project_name: "My App",
        results: [
          { index: 0, action: "name", outcome: "recorded" },
          { index: 1, action: "name", outcome: "recorded" },
        ],
      });
      expect(answer["name_warning"]).toBeUndefined();
      // One entry record for each change that was recorded, in call order.
      expect(entries()).toEqual(["alpha My App", "alpha Shop", "alpha My App"]);
      expect(await shown()).toBe("My App");
    });

    /*
     * Another device's entry that arrives between the plan and the append
     * (second review of the project names, finding 4): an entry it already
     * set is no reason to drop the rest of the batch. It is made here by the
     * one function the handler appends through: the arriving entry is
     * written first, then the batch is appended as planned. The entry is
     * written by this machine's own writer under the lock the handler
     * holds, standing in for a record a sync delivers from another device.
     */
    async function withArrivalBeforeTheAppend(
      arriving: string,
      run: () => Promise<Answer>,
    ): Promise<Answer> {
      const original = projectNamesModule.pulseNamesWriteLocked;
      const append = spyOn(projectNamesModule, "pulseNamesWriteLocked").mockImplementation(
        (store, key, names, ctx) => {
          const arrived = projectNamesModule.pulseNameWriteLocked(store, key, arriving, {
            vault: env.vault,
            configPath: env.configPath,
            agent: "owner",
            settings: PULSE_SETTINGS,
          });
          if (arrived.kind !== "saved") throw new Error(JSON.stringify(arrived));
          return original(store, key, names, ctx);
        },
      );
      try {
        return await run();
      } finally {
        append.mockRestore();
      }
    }

    test("the first name of the batch arriving first is already_recorded, and the rest is still written", async () => {
      await call(raise("alpha's"));
      await relayed([["user", OWNER_TURN]], [nameChange("My App")]);
      const answer = await withArrivalBeforeTheAppend("Shop", () =>
        relayed([["user", BOTH]], [nameChange("Shop", SHOP), nameChange("My App", MY_APP)]),
      );
      expect(answer).toMatchObject({
        status: "ok",
        project_name: "My App",
        results: [
          { index: 0, action: "name", outcome: "already_recorded" },
          { index: 1, action: "name", outcome: "recorded" },
        ],
      });
      expect(answer["name_warning"]).toBeUndefined();
      expect(entries()).toEqual(["alpha My App", "alpha Shop", "alpha My App"]);
      expect(await shown()).toBe("My App");
    });

    test("the last name of the batch arriving first still has the batch written in call order", async () => {
      await call(raise("alpha's"));
      await relayed(
        [["user", "Please call this project Main Site."]],
        [nameChange("Main Site", "call this project Main Site")],
      );
      const answer = await withArrivalBeforeTheAppend("My App", () =>
        relayed([["user", BOTH]], [nameChange("Shop", SHOP), nameChange("My App", MY_APP)]),
      );
      expect(answer).toMatchObject({
        status: "ok",
        project_name: "My App",
        results: [{ outcome: "recorded" }, { outcome: "recorded" }],
      });
      expect(answer["name_warning"]).toBeUndefined();
      expect(entries()).toEqual(["alpha Main Site", "alpha My App", "alpha Shop", "alpha My App"]);
      expect(await shown()).toBe("My App");
    });

    test("a lone name arriving first answers already_recorded and writes nothing more", async () => {
      await call(raise("alpha's"));
      const answer = await withArrivalBeforeTheAppend("My App", () =>
        relayed([["user", OWNER_TURN]], [nameChange("My App")]),
      );
      expect(answer).toMatchObject({
        status: "ok",
        project_name: "My App",
        results: [{ outcome: "already_recorded" }],
      });
      expect(answer["name_warning"]).toBeUndefined();
      expect(entries()).toEqual(["alpha My App"]);
    });

    test("a change that repeats the name an earlier one staged answers already_recorded and writes nothing more", async () => {
      await call(raise("alpha's"));
      await relayed([["user", OWNER_TURN]], [nameChange("My App")]);
      const answer = await relayed(
        [["user", BOTH]],
        [nameChange("Shop", SHOP), nameChange("Shop", SHOP)],
      );
      expect(answer).toMatchObject({
        status: "ok",
        project_name: "Shop",
        results: [{ outcome: "recorded" }, { outcome: "already_recorded" }],
      });
      expect(entries()).toEqual(["alpha My App", "alpha Shop"]);
      expect(await shown()).toBe("Shop");
    });
  });
});

describe("replaces and hint through brain_pulse (change pulse-notices, design D9)", () => {
  const noticeChange = (summary: string, extra: Record<string, unknown> = {}) => ({
    action: "raise",
    kind: "notice",
    summary,
    change_text: "A notice of this project changed.",
    ...extra,
  });

  test("replaces is in the tool schema with minItems 1, maxItems 10 and description within cap", () => {
    const change = (
      PULSE_TOOLS[0]!.inputSchema as {
        properties: {
          changes: {
            items: {
              properties: Record<
                string,
                { type?: string; minItems?: number; maxItems?: number; description: string }
              >;
            };
          };
        };
      }
    ).properties.changes.items.properties;
    const replaces = change["replaces"]!;
    expect(replaces).toMatchObject({ type: "array", minItems: 1, maxItems: 10 });
    expect(replaces.description).toContain("raise/edit:");
    expect(replaces.description).toContain("Read fully with op:read,tokens");
    expect(replaces.description.length).toBeLessThanOrEqual(PROPERTY_DESCRIPTION_MAX);
  });

  test("raise and edit carry replaces end to end, and read by tokens returns replaced_by", async () => {
    const first = await call({ op: "write", changes: [noticeChange("Merged: import fix")] });
    const t1 = ((first["results"] as Answer[])[0]!["token"] as string)!;
    const second = await call({
      op: "write",
      changes: [noticeChange("Merged: import fix and tests", { replaces: [t1] })],
    });
    expect(second["status"]).toBe("ok");
    expect(second["hint"]).toBeUndefined();
    const t2 = ((second["results"] as Answer[])[0]!["token"] as string)!;
    const third = await call({ op: "write", changes: [noticeChange("Merged: export fix")] });
    const t3 = ((third["results"] as Answer[])[0]!["token"] as string)!;
    expect(third["hint"]).toBe(
      `1 other notices of this project are open: read them with op read and tokens (hint_tokens). ` +
        `If ${t3} updates, corrects or continues any of them, edit ${t3} with replaces naming them ` +
        "and carry over every fact that still holds; otherwise leave them separate.",
    );
    expect(third["hint_tokens"]).toEqual([t2]);
    const edited = await call({
      op: "write",
      changes: [{ action: "edit", number: t3, replaces: [t2], change_text: "Merged both." }],
    });
    expect(edited["status"]).toBe("ok");
    expect(edited["hint"]).toBeUndefined();
    const byTokens = await call({ op: "read", tokens: [t1, t2, t3] });
    expect(
      (byTokens["items"] as Answer[]).map((i) => [i["token"], i["replaced_by"], i["replaces"]]),
    ).toEqual([
      [t3, null, [t2]],
      [t2, t3, [t1]],
      [t1, t2, []],
    ]);
  });

  test("replaces on any action other than raise or edit fails as INVALID_PARAMS", async () => {
    const first = await call({ op: "write", changes: [noticeChange("Merged: import fix")] });
    const t1 = ((first["results"] as Answer[])[0]!["token"] as string)!;
    for (const change of [
      { action: "close", number: t1, replaces: [t1], change_text: CHANGE },
      { action: "withdraw", number: t1, replaces: [t1], change_text: CHANGE },
      { action: "reopen", number: t1, reason: "again", replaces: [t1], change_text: CHANGE },
      {
        action: "answer",
        item: "01JD0000000000000000000000",
        text: "yes",
        replaces: [t1],
        change_text: CHANGE,
      },
      { action: "rename", letters: "aa", quote: "call it aa", replaces: [t1] },
      { action: "name", name: "Alpha", quote: "call it Alpha", replaces: [t1] },
      { action: "checkpoint", label: "v1", replaces: [t1] },
    ]) {
      const err = await refusal({ op: "write", changes: [change] });
      expect(err.code, change.action).toBe(INVALID_PARAMS);
    }
  });

  test("an empty list or eleven tokens in replaces is refused invalid naming replaces with the compact board", async () => {
    await call({ op: "write", changes: [noticeChange("Merged: import fix")] });
    const empty = await call({
      op: "write",
      changes: [noticeChange("Merged: export fix", { replaces: [] })],
    });
    expect(empty).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ field: "replaces", reason: "invalid" }],
    });
    expect(empty["board"]).toBeDefined();
    const eleven = await call({
      op: "write",
      changes: [
        noticeChange("Merged: export fix", {
          replaces: Array.from({ length: 11 }, (_, i) => `al${i + 1}`),
        }),
      ],
    });
    expect(eleven).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ field: "replaces", reason: "invalid" }],
    });
    expect(eleven["board"]).toBeDefined();
  });

  test("non-list or non-string replaces fails as INVALID_PARAMS", async () => {
    for (const bad of ["al1", [1], null]) {
      const err = await refusal({
        op: "write",
        changes: [noticeChange("Merged: export fix", { replaces: bad })],
      });
      expect(err.code).toBe(INVALID_PARAMS);
    }
  });
});
