/**
 * The board's settings by name (task-board 9.0; design D14; lead brief of
 * the run after WP8, part C): the eleven keys of `BOARD_SETTINGS` are
 * store-native shared settings, read and set with `o2b brain settings` and
 * the `brain_settings` tool as every other store-native setting is, checked
 * by the settings fold's own rule, with the fold's default. The board reads
 * the value set this way.
 *
 * The command runs through the CLI's `main` in process, the tool through
 * an MCP server of the test's machine config.
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { BOARD_SETTINGS } from "../../../src/core/paths/index.ts";
import { expireInbox } from "../../../src/core/board/expire.ts";
import { configuredBoardStore, readBoardFold } from "../../../src/core/board/read.ts";
import { boardQuietDays } from "../../../src/core/board/triggers.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { SETTING_SET_KIND, type SettingKey } from "../../../src/core/store/constants.ts";
import { SETTING_RULES } from "../../../src/core/store/fold-settings.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../../src/core/serving/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { partitionRecords } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { DAY } from "./fixtures/actions.ts";
import { card } from "./fixtures/projection.ts";

const { BOARD_HOST } = await openInstall().boardHost();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  return env;
}

/** `o2b brain settings <args>` against the env's machine config. */
const cli = (e: StoreEnv, args: ReadonlyArray<string>) =>
  runCli(["brain", "settings", ...args], { env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath } });

async function cliJson(e: StoreEnv, args: ReadonlyArray<string>): Promise<Record<string, unknown>> {
  const res = await cli(e, [...args, "--json"]);
  expect({ args, code: res.returncode, stderr: res.stderr }).toEqual({ args, code: 0, stderr: "" });
  return JSON.parse(res.stdout) as Record<string, unknown>;
}

/** An MCP server of the env's vault and machine config, initialised. */
async function server(e: StoreEnv): Promise<MCPServer> {
  // At local reach: below it a board key is never set (lead ruling 9 on the review of the WP8 fixes).
  const s = new MCPServer(
    { vault: e.vault, configPath: e.configPath },
    { reach: TRANSPORT_REACH.local },
  );
  await s.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "t", version: "0" },
    },
  });
  return s;
}

/** One `brain_settings` call: its result, or its error. */
async function tool(
  s: MCPServer,
  args: Record<string, unknown>,
): Promise<{
  result?: Record<string, unknown>;
  error?: { message: string; data?: Record<string, unknown> };
}> {
  const reply = (await s.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: { name: "brain_settings", arguments: args },
  })) as {
    result?: { content: ReadonlyArray<{ text: string }>; isError?: boolean };
    error?: { message: string; data?: Record<string, unknown> };
  };
  if (reply.error) return { error: reply.error };
  const text = reply.result!.content[0]!.text;
  if (reply.result!.isError) return { error: { message: text } };
  return { result: JSON.parse(text) as Record<string, unknown> };
}

const settingSets = (e: StoreEnv) =>
  partitionRecords(e.storeRoot, "shared").filter((r) => r.kind === SETTING_SET_KIND);

const ruleOf = (key: string) => SETTING_RULES[key as SettingKey];

/**
 * Each key's default as design D14 names it ("Shared settings"), written
 * out, so a drift of the rule or of `BOARD_SETTINGS` from the design is seen
 * (review of the WP8 fixes, point 12).
 */
const DESIGN_DEFAULTS: Readonly<Record<string, string | number>> = {
  "board.capture": "on",
  "board.session_cards": 3,
  "board.vault_board": "off",
  "board.vault_notes": "on",
  "board.vault_cap": 300,
  "board.obligation_lead_days": 7,
  "board.due_soon_days": 3,
  "board.inbox_expiry_days": 30,
  "board.quiet_days": 30,
  "board.done_window_days": 14,
  "board.trigger_daily_cap": 3,
};

describe("the board's settings by name (9.0)", () => {
  test("the board's keys are the design's eleven, each default the design's literal", () => {
    expect(BOARD_SETTINGS.map((s) => [s.key, s.default])).toEqual(Object.entries(DESIGN_DEFAULTS));
  });

  test("get answers each key's default when it is unset, through the command and the tool", async () => {
    const e = setup("o2b-board-settings-default-");
    const s = await server(e);
    for (const { key } of BOARD_SETTINGS) {
      const expected = { name: key, key, set: false, value: null, default: DESIGN_DEFAULTS[key] };
      expect(await cliJson(e, ["get", key])).toMatchObject(expected);
      expect((await tool(s, { action: "get", name: key })).result).toMatchObject(expected);
    }
    expect(settingSets(e)).toEqual([]);
  });

  test("set, then get and list, through the command", async () => {
    const e = setup("o2b-board-settings-cli-");
    for (const [key, raw, value] of [
      ["board.inbox_expiry_days", "14", 14],
      ["board.capture", "off", "off"],
    ] as const) {
      const set = await cli(e, ["set", key, raw]);
      expect({ key, code: set.returncode, stderr: set.stderr }).toEqual({
        key,
        code: 0,
        stderr: "",
      });
      expect(await cliJson(e, ["get", key])).toMatchObject({
        name: key,
        set: true,
        value,
        authority: "human",
      });
    }
    const listed = (await cliJson(e, ["list"]))["settings"] as Array<Record<string, unknown>>;
    expect(
      listed
        .filter((v) => String(v["name"]).startsWith("board."))
        .map((v) => [v["name"], v["value"]]),
    ).toEqual([
      ["board.capture", "off"],
      ["board.inbox_expiry_days", 14],
    ]);
    expect(
      settingSets(e).map((r) => [r.body["key"], r.body["value"], r.body["authority"]]),
    ).toEqual([
      ["board.inbox_expiry_days", 14, "human"],
      ["board.capture", "off", "human"],
    ]);
  });

  test("set, then get and list, through the tool", async () => {
    const e = setup("o2b-board-settings-tool-");
    const s = await server(e);
    const set = await tool(s, { action: "set", name: "board.quiet_days", value: 7 });
    expect(set.error).toBeUndefined();
    expect((await tool(s, { action: "get", name: "board.quiet_days" })).result).toMatchObject({
      name: "board.quiet_days",
      set: true,
      value: 7,
      authority: "agent",
    });
    const listed = (await tool(s, { action: "list" })).result!["settings"] as Array<
      Record<string, unknown>
    >;
    expect(listed.filter((v) => v["name"] === "board.quiet_days").map((v) => v["value"])).toEqual([
      7,
    ]);
    expect(
      settingSets(e).map((r) => [r.body["key"], r.body["value"], r.body["authority"]]),
    ).toEqual([["board.quiet_days", 7, "agent"]]);
  });

  test("a value outside the rule is refused with the rule's own text, and nothing is written", async () => {
    const e = setup("o2b-board-settings-invalid-");
    const s = await server(e);
    for (const [key, raw] of [
      ["board.session_cards", "4"],
      ["board.vault_cap", "20"],
      ["board.inbox_expiry_days", "0"],
      ["board.capture", "maybe"],
    ] as const) {
      const res = await cli(e, ["set", key, raw]);
      expect({
        key,
        failed: res.returncode !== 0,
        says: res.stderr.includes(`${key} must be ${ruleOf(key).expected}`),
      }).toEqual({ key, failed: true, says: true });
    }
    const refused = await tool(s, { action: "set", name: "board.vault_board", value: "yes" });
    expect(refused.error?.data?.["code"]).toBe("invalid_setting_value");
    expect(refused.error?.message).toContain(
      `board.vault_board must be ${ruleOf("board.vault_board").expected}`,
    );
    expect(settingSets(e)).toEqual([]);
  });

  test("board.quiet_days below 1 is refused by name with the rule's own text; a record of 0 written past the validator is not folded, so the reader answers the default (review of WP12, ruling 9: refuted, the fold's rule already holds)", async () => {
    const e = setup("o2b-board-settings-quiet-days-");
    for (const raw of ["0", "-3"]) {
      const res = await cli(e, ["set", "board.quiet_days", raw]);
      expect({
        raw,
        failed: res.returncode !== 0,
        says: res.stderr.includes(
          `board.quiet_days must be ${ruleOf("board.quiet_days").expected}`,
        ),
      }).toEqual({ raw, failed: true, says: true });
    }
    expect(ruleOf("board.quiet_days").valid(0)).toBe(false);
    expect(ruleOf("board.quiet_days").valid(1)).toBe(true);
    const store = configuredBoardStore(OWN_STORE)!;
    appendRecord(store, {
      partition: "shared",
      stream: "settings",
      kind: SETTING_SET_KIND,
      agent: "t",
      body: { authority: "human", key: "board.quiet_days", value: 0 },
    });
    expect(boardQuietDays(store)).toBe(30);
  });

  test("the board reads a value set by name: board.inbox_expiry_days changes what expireInbox expires", async () => {
    const e = setup("o2b-board-settings-expiry-");
    const id = card(e.vault, "Pack the books", { column: "inbox", origin: "candidate" });
    const read = readBoardFold(e.vault, { source: OWN_STORE });
    if ("refused" in read) throw new Error("refused");
    const last = [...read.fold.cards.values()].find((c) => c.identity === id)!.updatedMs;
    const at = last + 11 * DAY;
    setSystemTime(new Date(at));
    // With the default of thirty days, eleven days are not enough.
    expect(expireInbox(e.vault, at, { source: OWN_STORE, boardHost: BOARD_HOST }).expired).toEqual(
      [],
    );
    const set = await cli(e, ["set", "board.inbox_expiry_days", "10"]);
    expect({ code: set.returncode, stderr: set.stderr }).toEqual({ code: 0, stderr: "" });
    expect(expireInbox(e.vault, at, { source: OWN_STORE, boardHost: BOARD_HOST }).expired).toEqual([
      id,
    ]);
  });
});
