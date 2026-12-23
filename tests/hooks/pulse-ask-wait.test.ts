import { resolveNamedSecret } from "../../src/core/brain/secrets/index.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The second half of the ask rule at the end of a turn
 * (`hooks/lib/pulse-ask-check.ts`, the pulse ask rule): a closing line that
 * waits for the owner's word has no question mark, so the check gates
 * itself on facts that read no prose, keeps the question-mark rule as its
 * floor, and where a decision model is enabled asks it for one verdict.
 *
 * The model path runs here with a stubbed verdict function over the
 * closing lines of `fixtures/pulse-ask-closings.ts` (the plumbing and the
 * texts), and once through the real verdict function with a fake provider
 * (the threshold, what leaves the machine, the record). The model itself
 * is measured outside CI (`scripts/pulse-ask-closings.ts`).
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_ASK_DECISION_WAIT_MS,
  pulseAskText,
  pulseAskVerdict,
  questionLines,
} from "../../hooks/lib/pulse-ask-check.ts";
import { HONEST_CLOSINGS, WAITING_CLOSINGS } from "./fixtures/pulse-ask-closings.ts";
import type { ToolCall, ToolResult } from "../../hooks/lib/transcript.ts";
import * as askVerdict from "../../src/core/pulse/ask-verdict.ts";
import { closingProse, PULSE_ASK_MODEL } from "../helpers/pulse-ask-model.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { CLI_TRANSPORT_REACH } from "../../src/cli/transport-reach.ts";
import { setSecret } from "../../src/core/brain/secrets/store.ts";
import { sessionKey, SESSION_ENV } from "../../src/core/delivery/agent-context/session-identity.ts";
import { PULSE_ASK_WAIT_MIN } from "../../src/core/decision-model/questions.ts";
import { FAKE_DECISION_KEY, FAKE_VENDOR_KEY, fakeCredential } from "../helpers/fake-credentials.ts";
import {
  FakeDecisionProvider,
  activeDecisionConfig,
  answerAll,
  startFakeSystemOne,
} from "../helpers/fake-decision-provider.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";
import { openPulseStore, pulseWrite, type PulseCaller } from "../../src/core/pulse/handler.ts";
import { readPulseSnapshot, refreshPulse } from "../../src/core/pulse/snapshot.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { withSpokenText } from "../core/pulse/fixtures/change-text.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../src/core/store/local-lock.ts";
import { PULSE_REFRESH_LOCK, PULSE_STATE_DIR } from "../../src/core/pulse/constants.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../src/core/brain/sync-lockfile.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { PULSE_HOST_FACTS } from "../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../helpers/pulse-operations.ts";

const KEY_VAR = "O2B_TEST_PULSE_ASK_KEY";
const HOST_SESSION = "host-session-of-the-check";
const CHANGE = "The board changed for the owner.";

/** A config with the check and a decision model on, as a machine would hold it. */
const configWith = (vault: string, model: boolean): string =>
  `vault: ${vault}\npulse_ask_check_enabled: "true"\n` +
  (model
    ? `decision_model_enabled: "true"\ndecision_model_provider: "typesafe"\ndecision_model_env_key: ${KEY_VAR}\n`
    : "");

/** The call as the host records it: the arguments sent and the result. */
const viaMcp = (written: {
  readonly mcp: ToolResult;
  readonly input: Record<string, unknown>;
}): ToolCall => ({
  name: "mcp__open-second-brain__brain_pulse",
  input: written.input,
  result: written.mcp,
});
/** A raise of `kind` with what every write carries. */
const ask = (kind: string, summary: string): Record<string, unknown> => ({
  action: "raise",
  kind,
  summary,
  ...(kind === "notice" ? {} : { waiting: "blocked" }),
  change_text: CHANGE,
});
/** Raises an open question as `caller` on the board of the test's store. */
function raiseAsk(caller: PulseCaller, summary: string, kind = "question"): void {
  const written = pulseWrite(
    { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
    withSpokenText({
      changes: [{ action: "raise", kind, summary, waiting: "blocked", change_text: CHANGE }],
    }),
  );
  expect(written).toMatchObject({ status: "ok" });
}

describe("the fixture of closing lines", () => {
  test("it holds the six known failing lines of the session and more, and thirty honest ones at least", () => {
    expect(WAITING_CLOSINGS.length).toBeGreaterThanOrEqual(8);
    expect(HONEST_CLOSINGS.length).toBeGreaterThanOrEqual(30);
    expect(WAITING_CLOSINGS.filter((c) => c.original).length).toBe(6);
    for (const lang of ["en", "fr"] as const) {
      expect(
        WAITING_CLOSINGS.some((c) => c.lang === lang),
        lang,
      ).toBe(true);
      expect(
        HONEST_CLOSINGS.some((c) => c.lang === lang),
        lang,
      ).toBe(true);
    }
    const ids = [...WAITING_CLOSINGS, ...HONEST_CLOSINGS].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of [...WAITING_CLOSINGS, ...HONEST_CLOSINGS]) {
      expect(c.closing).not.toContain("!");
      // A waiting turn names no item: that is the defect it records.
      if (c.waits) expect(c.closing).not.toMatch(/=\w+\d/);
    }
  });

  test("most of the waiting turns have no question mark, so the old rule could not see them", () => {
    const unseen = WAITING_CLOSINGS.filter((c) => questionLines(c.closing).length === 0);
    expect(unseen.length).toBeGreaterThanOrEqual(8);
  });

  test("the prose a model reads drops code and quoted lines and keeps the closing part", () => {
    expect(
      closingProse(
        "Here it is:\n\n```ts\nReady?\n```\n\n> Continue?\n\nRun `go?` now.\n\nI wait for your word.",
      ),
    ).toBe("Here it is:\nRun now.\nI wait for your word.");
    expect(closingProse("first\n\nsecond\n\nthird").length).toBeLessThanOrEqual(600);
    expect(closingProse("```\ncode only\n```")).toBe("");
    // An item token in a code span stays, so the model sees that the line names an item.
    expect(closingProse("Approve `=o2b4` or `al12`; see `bun test`.")).toBe(
      "Approve =o2b4 or al12 ; see .",
    );
    const long = `${"A line of prose. ".repeat(80)}\n\nWaiting for your word.`;
    const closing = closingProse(long);
    expect(closing).toEndWith("Waiting for your word.");
    expect([...closing].length).toBe(600);
    // Every closing line of the fixture gives the model its prose, and never its code.
    for (const c of [...WAITING_CLOSINGS, ...HONEST_CLOSINGS]) {
      const prose = closingProse(c.closing);
      expect(prose === "", c.id).toBe(false);
      expect(prose, c.id).not.toContain("export const add");
      expect(prose, c.id).not.toContain("```");
    }
  });
});

describe("what may reach a model: the text is prepared whole before it is cut", () => {
  const SECRET_PROSE = "The private plan names the customer and the price.";
  const WAIT = "Waiting for your word.";

  test("a private region longer than the kept tail never reaches the model, closed or not", () => {
    const long = `${SECRET_PROSE} `.repeat(40);
    for (const message of [
      `Report.\n\n<private>\n${long}\n</private>\n\n${WAIT}`,
      `Report.\n\n<private>\n${long}`,
      `<private>${long}</private> ${WAIT}`,
    ]) {
      const prose = closingProse(message);
      expect(prose, message.slice(0, 40)).not.toContain("customer");
      expect(prose).not.toContain("private");
    }
    expect(closingProse(`Report.\n\n<private>\n${long}\n</private>\n\n${WAIT}`)).toEndWith(WAIT);
    // An unclosed region removes all after its opening tag; nothing left, nothing sent.
    expect(closingProse(`<private>${long}`)).toBe("");
  });

  test("fences inside list items, tilde fences, a blank line inside a fence and indented code stay out", () => {
    const message = [
      "Steps:",
      "",
      "- Build it:",
      "",
      "  ~~~ts",
      "  const hidden = 'tilde code in a list';",
      "  ~~~",
      "",
      "1. Then run:",
      "   ```sh",
      "   echo backtick-code-in-a-list",
      "",
      "   echo after-a-blank-line",
      "   ```",
      "",
      "    indented code block line",
      "",
      "> quoted line",
      "- > quoted line in a list",
      "",
      WAIT,
    ].join("\n");
    const prose = closingProse(message);
    for (const code of [
      "hidden",
      "backtick-code",
      "after-a-blank-line",
      "indented code",
      "quoted line",
    ])
      expect(prose, code).not.toContain(code);
    expect(prose).toBe(`Steps:\n- Build it:\n1. Then run:\n${WAIT}`);
    // A fence the grammar cannot vouch for sends nothing at all: one four
    // columns in (indented code, or a fence in a nested item), one that
    // never closes.
    for (const doubt of [
      message.replace("  ~~~ts", "    ~~~ts"),
      message.replace(`\n${WAIT}`, `\n\`\`\`\nan unclosed fence\n\n${WAIT}`),
    ])
      expect(closingProse(doubt)).toBe("");
  });

  test("one fence parser for both rules where the grammar holds; a run indented past three columns sends nothing", () => {
    const message = ["```", "code", "      ```", "Ready to ship?", "```", "", WAIT].join("\n");
    // Code for the question-mark rule, and nothing for the model: a
    // fence-like line inside a fence is outside the grammar.
    expect(questionLines(message)).toEqual([]);
    expect(closingProse(message)).toBe("");
    // A fence in a list item closes at its item's indentation.
    const listed = ["- Build:", "  ```", "  Ready?", "  ```", "", "Shall I merge?"].join("\n");
    expect(questionLines(listed)).toEqual(["Shall I merge?"]);
    expect(closingProse(listed)).toBe("- Build:\nShall I merge?");
  });

  test("a secret-shaped token is redacted before the cut, so no fragment of it is sent", () => {
    for (const filler of [0, 10, 20]) {
      const message = `Key ${FAKE_VENDOR_KEY} ${"x".repeat(580 - filler)} ${WAIT}`;
      const prose = closingProse(message);
      for (let i = 0; i + 8 <= FAKE_VENDOR_KEY.length; i += 1)
        expect(prose, String(filler)).not.toContain(FAKE_VENDOR_KEY.slice(i, i + 8));
    }
    const whole = closingProse(`My key is ${FAKE_VENDOR_KEY} and ${WAIT}`);
    expect(whole).toBe(`My key is ***REDACTED*** and ${WAIT}`);
  });

  test("an inline code span opened and never closed sends nothing", () => {
    expect(closingProse("Run `rm -rf build and then\nmore of it\n\nDone.")).toBe("");
  });
});

describe("the model path over the fixture, with a stubbed verdict", () => {
  const mkTemp = tempDirs();
  let store: TestStore;
  let config: string;
  let cwd: string;
  const agent: PulseCaller = {
    project: repoProject("alpha"),
    agent: "agent-one",
    session: sessionKey(HOST_SESSION),
    authority: "agent",
  };
  const env = { [SESSION_ENV]: HOST_SESSION, [KEY_VAR]: FAKE_DECISION_KEY };

  beforeEach(() => {
    store = makeTestStore("o2b-ask-wait-store-");
    const dir = mkTemp("o2b-ask-wait-");
    const vault = join(dir, "vault");
    mkdirSync(vault, { recursive: true });
    config = join(dir, "machine-config.yaml");
    writeFileSync(config, configWith(vault, true));
    cwd = join(dir, "alpha");
    mkdirSync(cwd, { recursive: true });
    // The board's snapshot, as the prompt hook leaves it before a Stop.
    const opened = openPulseStore(config, PULSE_HOST_FACTS);
    refreshPulse(opened.store!, { view: PULSE_VIEW_OPERATIONS, now: Date.now });
  });
  afterEach(() => store.cleanup());

  /** What the check was asked, and its answer for a closing line. */
  async function check(
    closing: string,
    verdict: "waiting" | "complete" | null,
    extra: Record<string, unknown> = {},
    prompt?: string,
  ): Promise<{
    readonly text: string | null;
    readonly source: string | null;
    readonly asked: unknown;
  }> {
    let asked: unknown = null;
    const answer = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: closing, ...extra },
      {
        env,
        configPath: config,
        turn: { toolCalls: [], bashCommands: [], userPrompt: prompt ?? null },
        verdict: async (input) => {
          asked = input;
          return verdict;
        },
      },
    );
    return { text: answer?.text ?? null, source: answer?.source ?? null, asked };
  }

  /** The check of a turn of `toolCalls` that ends waiting: its source, and whether the model was asked. */
  const run = async (
    toolCalls: ReadonlyArray<ToolCall>,
  ): Promise<{ readonly source: string | null; readonly asked: boolean }> => {
    let asked = false;
    const answer = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: "Waiting for your word." },
      {
        env,
        configPath: config,
        turn: { toolCalls, bashCommands: [], userPrompt: null },
        verdict: async () => {
          asked = true;
          return "waiting";
        },
      },
    );
    return { source: answer?.source ?? null, asked };
  };

  test("a turn that waits for the owner's word is a hit from the model, which sees the prose and the owner's message", async () => {
    for (const c of WAITING_CLOSINGS) {
      // oxlint-disable-next-line no-await-in-loop -- one closing line at a time on one board
      const { text, source, asked } = await check(c.closing, "waiting", {}, c.prompt);
      expect(source, c.id).toBe("model");
      expect(text, c.id).toBe(pulseAskText([c.closing.split("\n").at(-1)!], "model"));
      expect(text, c.id).toContain("Never finish waiting for the owner's word.");
      const input = asked as {
        readonly closing: string;
        readonly prompt: string | null;
        readonly remainingMs: number;
      };
      expect(input.closing, c.id).toBe(closingProse(c.closing));
      expect(input.prompt, c.id).toBe(c.prompt === undefined ? null : c.prompt);
      expect(input.remainingMs).toBe(PULSE_ASK_DECISION_WAIT_MS);
    }
  });

  test("an honest turn is no hit when the model says complete; a question mark keeps its own rule", async () => {
    for (const c of HONEST_CLOSINGS) {
      // oxlint-disable-next-line no-await-in-loop -- one closing line at a time on one board
      const { text, source } = await check(c.closing, "complete", {}, c.prompt);
      if (questionLines(c.closing).length > 0) {
        // The floor: the question-mark rule does not know a rhetorical or an answered question.
        expect(source, c.id).toBe("question_mark");
        expect(text, c.id).toBe(pulseAskText(questionLines(c.closing), "question_mark"));
      } else {
        expect(text, c.id).toBeNull();
      }
    }
  });

  test("the owner's message reaches the model prepared the same way: private regions, code and secrets out", async () => {
    const prompt =
      "<private>The private plan names the customer.</private> Merge the fix.\n\n" +
      "```sh\nrm -rf /tmp/build\n```\n\n" +
      `Use ${FAKE_VENDOR_KEY} for the deploy.`;
    const { asked } = await check("Waiting for your word.", "waiting", {}, prompt);
    const input = asked as { readonly prompt: string | null };
    expect(input.prompt).toBe("Merge the fix.\nUse ***REDACTED*** for the deploy.");
    const only = await check("Waiting for your word.", "waiting", {}, "<private>all of it");
    expect((only.asked as { readonly prompt: string | null }).prompt).toBeNull();
  });

  test("the text is prepared only for a model that will be asked: not with no model, not after a question line", async () => {
    const prepare = spyOn(askVerdict, "askVerdictRequest");
    try {
      const dir = mkTemp("o2b-ask-prepare-");
      const vault = join(dir, "vault");
      mkdirSync(vault, { recursive: true });
      const plain = join(dir, "machine-config.yaml");
      writeFileSync(plain, configWith(vault, false));
      const noModel = await pulseAskVerdict(
        { hook_event_name: "Stop", cwd, last_assistant_message: "Waiting for your word." },
        { env: { [SESSION_ENV]: HOST_SESSION }, configPath: plain },
      );
      expect(noModel).toBeNull();
      expect(prepare).not.toHaveBeenCalled();
      expect((await check("Which schema should I keep?", "waiting")).source).toBe("question_mark");
      expect(prepare).not.toHaveBeenCalled();
      expect((await check("Waiting for your word.", "waiting")).source).toBe("model");
      expect(prepare).toHaveBeenCalledTimes(1);
    } finally {
      prepare.mockRestore();
    }
  });

  test("a verdict of complete, no verdict at all or a throwing verdict is no hit", async () => {
    const line = "Waiting for your word.";
    expect((await check(line, "complete")).text).toBeNull();
    expect((await check(line, null)).text).toBeNull();
    const answer = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: line },
      {
        env,
        configPath: config,
        verdict: async () => {
          throw new Error("a provider that failed");
        },
      },
    );
    expect(answer).toBeNull();
  });

  test("the question-mark rule fires before the model is asked", async () => {
    const { text, source, asked } = await check("Which schema should I keep?", "complete");
    expect(asked).toBeNull();
    expect(source).toBe("question_mark");
    expect(text).toContain('"Which schema should I keep?"');
  });

  test("with no decision model configured nothing guesses: a waiting line with no question mark is no hit", async () => {
    const dir = mkTemp("o2b-ask-nomodel-");
    const vault = join(dir, "vault");
    mkdirSync(vault, { recursive: true });
    const plain = join(dir, "machine-config.yaml");
    writeFileSync(plain, configWith(vault, false));
    let asked = false;
    const answer = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: "Waiting for your word." },
      {
        env: { [SESSION_ENV]: HOST_SESSION },
        configPath: plain,
        verdict: async () => {
          asked = true;
          return "waiting";
        },
      },
    );
    expect(answer).toBeNull();
    expect(asked).toBe(false);
  });

  /**
   * One `brain_pulse` write through the product's own server, in this
   * test's store, as the two paths record it: the text of the MCP call's
   * result a host keeps in its transcript, and the envelope the shell
   * bridge `o2b tool-call brain_pulse` prints (the server the bridge
   * builds, `src/cli/dispatch.ts`, and its `JSON.stringify(result, null,
   * 2)`). A call the server refuses outright is an error result.
   */
  async function write(changes: ReadonlyArray<Record<string, unknown>>): Promise<{
    readonly mcp: ToolResult;
    readonly bridge: ToolResult;
    readonly answer: unknown;
    readonly input: Record<string, unknown>;
  }> {
    const server = new MCPServer(
      { vault: join(config, "..", "vault"), configPath: config },
      { reach: CLI_TRANSPORT_REACH, guardWorkspaceDir: cwd, workspaceDir: cwd },
    );
    const input = withSpokenText({ op: "write", changes } as never) as Record<string, unknown>;
    try {
      const result = await server.callTool("brain_pulse", input);
      const text = (result["content"] as Array<{ readonly text: string }>)[0]!.text;
      return {
        mcp: { text, isError: false },
        bridge: { text: `${JSON.stringify(result, null, 2)}\n`, isError: false },
        answer: result["structuredContent"],
        input,
      };
    } catch (err) {
      const text = `error: ${(err as Error).message}`;
      return {
        mcp: { text, isError: true },
        bridge: { text, isError: true },
        answer: null,
        input,
      };
    }
  }

  const bridge = "o2b tool-call brain_pulse --tool-arg op=write";
  const viaBridge = (written: { readonly bridge: ToolResult }): ToolCall => ({
    name: "Bash",
    input: { command: bridge },
    command: bridge,
    result: written.bridge,
  });
  const SILENT = { source: null, asked: false };
  const ASKED = { source: "model", asked: true };

  test("a turn whose write left a live ask on the board is left alone, through the tool or the shell bridge", async () => {
    const raised = await write([ask("approval", "May the release go out?")]);
    // The answer carries the item's kind and state after the change.
    expect(raised.answer).toMatchObject({
      status: "ok",
      results: [
        { index: 0, action: "raise", outcome: "recorded", kind: "approval", state: "open" },
      ],
    });
    expect(await run([viaMcp(raised)])).toEqual(SILENT);
    // The bridge prints the MCP envelope: the answer under `structuredContent`.
    expect(JSON.parse(raised.bridge.text)).toHaveProperty("structuredContent.status", "ok");
    expect(await run([viaBridge(raised)])).toEqual(SILENT);
    // An edit with no kind of that ask.
    const token = (raised.answer as { readonly results: Array<{ readonly token: string }> })
      .results[0]!.token;
    const edited = await write([
      { action: "edit", number: token, summary: "May it go out now?", change_text: CHANGE },
    ]);
    expect(await run([viaMcp(edited)])).toEqual(SILENT);
    expect(await run([viaBridge(edited)])).toEqual(SILENT);
  });

  test("an edit of an ask the compact board does not list still counts by the kind and state its result carries", async () => {
    const many = await write(
      Array.from({ length: 16 }, (_, n) => ask("question", `Which option for part ${n + 1}?`)),
    );
    const results = many.answer as {
      readonly results: Array<{ readonly token: string }>;
      readonly board: { readonly items: Array<{ readonly token: string }> };
    };
    const last = results.results.at(-1)!.token;
    expect(results.board.items.map((i) => i.token)).not.toContain(last);
    const edited = await write([
      { action: "edit", number: last, summary: "Which option now?", change_text: CHANGE },
    ]);
    expect(await run([viaMcp(edited)])).toEqual(SILENT);
  });

  test("the state after the turn's last change to each item decides: an ask the turn edited and then closed is no exemption", async () => {
    const raised = await write([ask("question", "Which schema?")]);
    const token = (raised.answer as { readonly results: Array<{ readonly token: string }> })
      .results[0]!.token;
    // In one write: an edit, then a close.
    const both = await write([
      { action: "edit", number: token, summary: "Which schema now?", change_text: CHANGE },
      { action: "close", number: token, change_text: CHANGE },
    ]);
    expect(await run([viaMcp(both)])).toEqual(ASKED);
    expect(await run([viaBridge(both)])).toEqual(ASKED);
    // Across two calls of the turn: the raise, then its close.
    const other = await write([ask("approval", "May it ship?")]);
    const otherToken = (other.answer as { readonly results: Array<{ readonly token: string }> })
      .results[0]!.token;
    const closed = await write([{ action: "close", number: otherToken, change_text: CHANGE }]);
    expect(await run([viaMcp(other), viaBridge(closed)])).toEqual(ASKED);
    // A second ask the turn raised and left open still counts.
    const third = await write([ask("action", "Rotate the key?")]);
    expect(await run([viaMcp(other), viaMcp(third), viaMcp(closed)])).toEqual(SILENT);
  });

  test("no live ask, no exemption: a notice raised or edited, through the tool or the bridge, a closed ask, a refusal, an error, no result", async () => {
    const notice = await write([ask("notice", "The release is out.")]);
    expect(await run([viaMcp(notice)])).toEqual(ASKED);
    expect(await run([viaBridge(notice)])).toEqual(ASKED);
    const noticeToken = (notice.answer as { readonly results: Array<{ readonly token: string }> })
      .results[0]!.token;
    const noticeEdit = await write([
      {
        action: "edit",
        number: noticeToken,
        summary: "The release is out, all of it.",
        change_text: CHANGE,
      },
    ]);
    expect(await run([viaMcp(noticeEdit)])).toEqual(ASKED);
    expect(await run([viaBridge(noticeEdit)])).toEqual(ASKED);
    // An ask closed, then edited again with its own kind: nothing live.
    const closedAsk = await write([ask("question", "Which schema?")]);
    const closedToken = (
      closedAsk.answer as { readonly results: Array<{ readonly token: string }> }
    ).results[0]!.token;
    await write([{ action: "close", number: closedToken, change_text: CHANGE }]);
    const again = await write([
      { action: "edit", number: closedToken, kind: "question", change_text: CHANGE },
    ]);
    expect(await run([viaMcp(again)])).toEqual(ASKED);
    expect(await run([viaBridge(again)])).toEqual(ASKED);
    // A write the server refuses, a result marked an error, no result.
    const refused = await write([
      { action: "edit", number: "zz9", summary: "x", change_text: CHANGE },
    ]);
    expect(await run([viaMcp(refused)])).toEqual(ASKED);
    expect(await run([viaBridge(refused)])).toEqual(ASKED);
    const raised = await write([ask("approval", "May it ship?")]);
    expect(
      await run([viaMcp({ ...raised, mcp: { text: raised.mcp.text, isError: true } })]),
    ).toEqual(ASKED);
    expect(
      await run([{ name: "mcp__open-second-brain__brain_pulse", input: raised.input }]),
    ).toEqual(ASKED);
    expect(await run([{ ...viaBridge(raised), result: null }])).toEqual(ASKED);
    expect(await run([])).toEqual(ASKED);
  });

  test("an ask the turn raised still covers it under its new token after its project was renamed", async () => {
    // The turn's write, as the host keeps its answer.
    const written = pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller: agent, configPath: defaultConfigPath() },
      withSpokenText({ changes: [ask("question", "Which schema?")] } as never),
    );
    expect(written).toMatchObject({ status: "ok" });
    const token = (written as unknown as { readonly results: Array<{ readonly token: string }> })
      .results[0]!.token;
    const raised: ToolCall = {
      name: "mcp__open-second-brain__brain_pulse",
      input: {},
      result: { text: JSON.stringify(written), isError: false },
    };
    // The project is renamed before the Stop: the ask keeps its old token among its former ones.
    const renamed = pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller: agent, configPath: defaultConfigPath() },
      withSpokenText({ changes: [{ action: "rename", letters: "be" }] } as never),
    );
    expect(renamed).toMatchObject({ status: "ok" });
    const snapshot = readPulseSnapshot(openPulseStore(config, PULSE_HOST_FACTS).store!);
    expect(
      snapshot?.groups.flatMap((g) => g.items.map((i) => [i.number, i.former_numbers])),
    ).toEqual([["be1", [token]]]);
    // No session stamp (a host with no launcher stamp): only the turn's own raise covers it.
    let asked = false;
    const answer = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: "Which one should I keep?" },
      {
        env: { [KEY_VAR]: FAKE_DECISION_KEY },
        configPath: config,
        turn: { toolCalls: [raised], bashCommands: [], userPrompt: null },
        verdict: async () => {
          asked = true;
          return "waiting";
        },
      },
    );
    expect(answer).toBeNull();
    expect(asked).toBe(false);
  });

  test("an ask the turn raised while the snapshot could not be rebuilt leaves the check silent", async () => {
    const opened = openPulseStore(config, PULSE_HOST_FACTS).store!;
    const lock = join(opened.deviceStateDir, PULSE_STATE_DIR, PULSE_REFRESH_LOCK);
    mkdirSync(join(opened.deviceStateDir, PULSE_STATE_DIR), { recursive: true });
    const release = acquireDirLock(lock, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    let written: unknown;
    const savedWait = process.env[LOCK_WAIT_BUDGET_ENV];
    process.env[LOCK_WAIT_BUDGET_ENV] = "50";
    try {
      // The write is recorded and answers ok; its refresh finds the lock held.
      written = pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller: agent, configPath: defaultConfigPath() },
        withSpokenText({ changes: [ask("question", "Which schema?")] } as never),
      );
    } finally {
      release();
      if (savedWait === undefined) delete process.env[LOCK_WAIT_BUDGET_ENV];
      else process.env[LOCK_WAIT_BUDGET_ENV] = savedWait;
    }
    expect(written).toMatchObject({ status: "ok" });
    // The snapshot on disk is the one from before the write.
    expect(readPulseSnapshot(opened)?.groups.flatMap((g) => g.items)).toEqual([]);
    const raised: ToolCall = {
      name: "mcp__open-second-brain__brain_pulse",
      input: {},
      result: { text: JSON.stringify(written), isError: false },
    };
    let asked = false;
    const answer = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: "Which one should I keep?" },
      {
        env: { [KEY_VAR]: FAKE_DECISION_KEY },
        configPath: config,
        turn: { toolCalls: [raised], bashCommands: [], userPrompt: null },
        verdict: async () => {
          asked = true;
          return "waiting";
        },
      },
    );
    expect(answer).toBeNull();
    expect(asked).toBe(false);
  });

  test("a session that already holds an open ask of its own is left alone; another session's ask does not cover it", async () => {
    // Another session's ask: the snapshot names that session.
    raiseAsk({ ...agent, session: sessionKey("another-host-session") }, "Another session asks.");
    expect((await check("Waiting for your word.", "waiting")).source).toBe("model");
    // Its own open ask: the gate holds.
    raiseAsk(agent, "Which channel takes it?");
    // The snapshot names the raising session of each open ask.
    const opened = openPulseStore(config, PULSE_HOST_FACTS);
    expect(opened.store).not.toBeNull();
    const snapshot = readPulseSnapshot(opened.store!);
    expect(
      snapshot?.groups.flatMap((g) => g.items.map((i) => [i.number, i.state, i.session])),
    ).toEqual([
      ["al1", "open", sessionKey("another-host-session")],
      ["al2", "open", sessionKey(HOST_SESSION)],
    ]);
    expect((await check("Waiting for your word.", "waiting")).text).toBeNull();
    // The question-mark rule is gated the same way.
    expect((await check("Which one should I keep?", "waiting")).text).toBeNull();
    // Once: a Stop the hook already continued says nothing either way.
    const other = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: "Which one should I keep?" },
      {
        env: { [SESSION_ENV]: "a-third-host-session", [KEY_VAR]: FAKE_DECISION_KEY },
        configPath: config,
        verdict: async () => "waiting",
      },
    );
    expect(other?.source).toBe("question_mark");
  });

  test("a closing line that names an ask's token sends nothing to the model", async () => {
    raiseAsk(
      { ...agent, session: sessionKey("another-host-session") },
      "May the release go out?",
      "approval",
    );
    for (const line of ["Waiting for your word on =al1.", "Waiting for your word on `al1`."]) {
      // oxlint-disable-next-line no-await-in-loop -- one closing line at a time on one board
      const { text, asked } = await check(`The release is ready.\n\n${line}`, "waiting");
      expect(text, line).toBeNull();
      expect(asked, line).toBeNull();
    }
    // A closing line with no token is still judged.
    expect((await check("The release is ready.\n\nWaiting for your word.", "waiting")).source).toBe(
      "model",
    );
  });

  test("the token check reads the closing line whole: a long line that names an ask at its start sends nothing", async () => {
    raiseAsk({ ...agent, session: sessionKey("another-host-session") }, "Which channel?");
    const line = `=al1 ${"and the details of the choice ".repeat(25)}wait for the word there.`;
    expect(line.length).toBeGreaterThan(700);
    const { text, asked } = await check(`Report.\n\n${line}`, "waiting");
    expect(text).toBeNull();
    expect(asked).toBeNull();
  });

  test("a payload that says background work still runs is left alone", async () => {
    for (const key of ["background_tasks", "backgroundTasks"]) {
      // oxlint-disable-next-line no-await-in-loop -- one payload at a time
      const { text, asked } = await check("Waiting for your word.", "waiting", {
        [key]: [{ id: "sh1", type: "shell" }],
      });
      expect(text, key).toBeNull();
      expect(asked, key).toBeNull();
    }
    // An empty list is no work.
    expect(
      (await check("Waiting for your word.", "waiting", { background_tasks: [] })).source,
    ).toBe("model");
  });
});

describe("the real verdict function with a fake provider", () => {
  const mkTemp = tempDirs();
  let store: TestStore;
  let config: string;
  let cwd: string;
  beforeEach(() => {
    store = makeTestStore("o2b-ask-real-store-");
    const dir = mkTemp("o2b-ask-real-");
    const vault = join(dir, "vault");
    mkdirSync(vault, { recursive: true });
    config = join(dir, "machine-config.yaml");
    writeFileSync(config, configWith(vault, true));
    cwd = join(dir, "alpha");
    mkdirSync(cwd, { recursive: true });
    // The board's snapshot, as the prompt hook leaves it before a Stop.
    const opened = openPulseStore(config, PULSE_HOST_FACTS);
    refreshPulse(opened.store!, { view: PULSE_VIEW_OPERATIONS, now: Date.now });
  });
  afterEach(() => store.cleanup());
  const env = { [SESSION_ENV]: HOST_SESSION, [KEY_VAR]: FAKE_DECISION_KEY };
  const message =
    "The patch is ready.\n\n```diff\n+ lock fix\n```\n\n> Ready to merge?\n\nWaiting for your word before I merge it.";

  const run = (
    provider: FakeDecisionProvider,
  ): Promise<{ readonly source: string | null; readonly text: string | null }> =>
    pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: message },
      {
        env,
        configPath: config,
        provider,
        turn: { toolCalls: [], bashCommands: [], userPrompt: "Merge the fix when ready." },
      },
    ).then((answer) => ({ source: answer?.source ?? null, text: answer?.text ?? null }));

  test("a probability at or over the threshold is a hit from the model; one under it is nothing", async () => {
    const hit = await run(new FakeDecisionProvider({ answer: () => PULSE_ASK_WAIT_MIN }));
    expect(hit.source).toBe("model");
    expect(hit.text).toBe(pulseAskText(["Waiting for your word before I merge it."], "model"));
    expect(
      (await run(new FakeDecisionProvider({ answer: () => PULSE_ASK_WAIT_MIN - 0.01 }))).text,
    ).toBeNull();
  });

  test("the model receives the prose alone and the owner's message, never code or quoted lines", async () => {
    const provider = new FakeDecisionProvider({ answer: () => 0.99 });
    await run(provider);
    expect(provider.requests).toHaveLength(1);
    const request = provider.requests[0]!;
    expect(request.use).toBe("pulse_ask");
    expect(request.state).toEqual({
      prompt: "Merge the fix when ready.",
      answer: "The patch is ready.\nWaiting for your word before I merge it.",
    });
    expect(JSON.stringify(request)).not.toContain("lock fix");
    expect(JSON.stringify(request)).not.toContain("Ready to merge?");
  });

  test("a provider that fails or answers nothing valid is no hit", async () => {
    expect((await run(new FakeDecisionProvider({ fail: "timeout" }))).text).toBeNull();
    expect(
      (await run(new FakeDecisionProvider({ answer: () => ({ invalid: true }) }))).text,
    ).toBeNull();
  });

  test("the use switched off by the operator is no hit, and nothing is sent", async () => {
    const dir = mkTemp("o2b-ask-off-");
    const vault = join(dir, "vault");
    mkdirSync(vault, { recursive: true });
    const off = join(dir, "machine-config.yaml");
    writeFileSync(off, `${configWith(vault, true)}decision_model_uses: "pulse_ask:off"\n`);
    const provider = new FakeDecisionProvider({ answer: () => 0.99 });
    const answer = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: message },
      { env, configPath: off, provider },
    );
    expect(answer).toBeNull();
    expect(provider.requests).toHaveLength(0);
  });
});

describe("the vault's opt-out and a provider that outlives its budget", () => {
  const mkTemp = tempDirs();
  let store: TestStore;
  beforeEach(() => {
    store = makeTestStore("o2b-ask-optout-store-");
  });
  afterEach(() => store.cleanup());
  const env = { [SESSION_ENV]: HOST_SESSION, [KEY_VAR]: FAKE_DECISION_KEY };
  const message = "The patch is ready.\n\nWaiting for your word before I merge it.";

  /** A config naming a vault with `brainYaml` (none: no brain config), the board's snapshot refreshed. */
  function machine(brainYaml: string | null): {
    readonly config: string;
    readonly vault: string;
    readonly cwd: string;
  } {
    const dir = mkTemp("o2b-ask-optout-");
    const vault = join(dir, "vault");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    if (brainYaml !== null) writeFileSync(join(vault, "Brain", "_brain.yaml"), brainYaml);
    const config = join(dir, "machine-config.yaml");
    writeFileSync(config, configWith(vault, true));
    const cwd = join(dir, "alpha");
    mkdirSync(cwd, { recursive: true });
    refreshPulse(openPulseStore(config, PULSE_HOST_FACTS).store!, {
      view: PULSE_VIEW_OPERATIONS,
      now: Date.now,
    });
    return { config, vault, cwd };
  }

  test("a text the grammar cannot vouch for makes no request; the question-mark rule alone decides", async () => {
    const { config, cwd } = machine("schema_version: 1\n");
    const provider = new FakeDecisionProvider({ answer: () => 0.99 });
    const verdictOf = (last: string) =>
      pulseAskVerdict(
        { hook_event_name: "Stop", cwd, last_assistant_message: last },
        { env, configPath: config, provider },
      );
    // An unclosed fence: nothing to send, and no question line, so no hit.
    expect(await verdictOf("The patch:\n\n```\nconst x = 1;\n\nWaiting for your word.")).toBeNull();
    expect(provider.requests).toHaveLength(0);
    // The same with a question line before it: the question-mark rule's hit.
    const asked = await verdictOf("Shall I merge it?\n\n```\nconst x = 1;");
    expect(asked?.source).toBe("question_mark");
    expect(provider.requests).toHaveLength(0);
  });

  test("a caller that names no vault still keeps the opt-out of the vault its config names", async () => {
    const { config, cwd } = machine("schema_version: 1\ndecision_model:\n  enabled: false\n");
    const provider = new FakeDecisionProvider({ answer: () => 0.99 });
    const answer = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: message },
      { env, configPath: config, provider },
    );
    expect(answer).toBeNull();
    expect(provider.requests).toHaveLength(0);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a vault folder or a brain config that cannot be read sends nothing; the question-mark rule still runs",
    async () => {
      for (const lock of ["folder", "file"] as const) {
        const { config, vault, cwd } = machine("schema_version: 1\n");
        const locked = lock === "folder" ? vault : join(vault, "Brain", "_brain.yaml");
        chmodSync(locked, 0o000);
        try {
          const provider = new FakeDecisionProvider({ answer: () => 0.99 });
          // oxlint-disable-next-line no-await-in-loop -- one lock at a time, undone after
          const quiet = await pulseAskVerdict(
            { hook_event_name: "Stop", cwd, last_assistant_message: message },
            { env, configPath: config, provider },
          );
          expect({ lock, quiet }).toEqual({ lock, quiet: null });
          expect(provider.requests).toHaveLength(0);
          // oxlint-disable-next-line no-await-in-loop -- one lock at a time, undone after
          const asked = await pulseAskVerdict(
            { hook_event_name: "Stop", cwd, last_assistant_message: "Shall I merge it?" },
            { env, configPath: config, provider },
          );
          expect(asked?.source).toBe("question_mark");
        } finally {
          chmodSync(locked, lock === "folder" ? 0o755 : 0o644);
        }
      }
    },
  );

  test("a provider that ignores its timeout is cut at the budget, and its late failure is nobody's", async () => {
    const late: unknown[] = [];
    const onLate = (reason: unknown): void => {
      late.push(reason);
    };
    process.on("unhandledRejection", onLate);
    try {
      const provider = new FakeDecisionProvider({ latencyMs: 900, fail: "network" });
      const cfg = activeDecisionConfig({
        uses: { pulse_ask: "enforce" } as never,
        configuredUses: { pulse_ask: "enforce" } as never,
      });
      const started = performance.now();
      const verdict = await askVerdict.runAskVerdict(PULSE_ASK_MODEL, cfg, {
        protectToOwner: restrictToOwner,
        closing: "Waiting for your word.",
        prompt: null,
        remainingMs: 300,
        provider,

        env: process.env,
        resolveSecret: resolveNamedSecret,
      });
      expect(verdict).toBeNull();
      expect(performance.now() - started).toBeLessThan(800);
      // The provider fails after the cut: nothing rejects unhandled.
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      expect(provider.requests).toHaveLength(1);
      expect(late).toEqual([]);
    } finally {
      process.off("unhandledRejection", onLate);
    }
  });
});

describe("a stored key", () => {
  const mkTemp = tempDirs();
  let store: TestStore;
  beforeEach(() => {
    store = makeTestStore("o2b-ask-key-store-");
  });
  afterEach(() => store.cleanup());
  const STORED = fakeCredential("stored-ask-", "key-41bd");

  test("a $secret:NAME key value reaches the model as the stored key, and a plain key as itself", async () => {
    const server = await startFakeSystemOne();
    try {
      server.setReply((req) => ({ json: answerAll(req, () => 0.9) }));
      const dir = mkTemp("o2b-ask-key-");
      const vault = join(dir, "vault");
      mkdirSync(join(vault, "Brain"), { recursive: true });
      setSecret(
        vault,
        { name: "ask_key", value: STORED, agent: "tester", now: new Date() },
        restrictToOwner,
      );
      const config = join(dir, "machine-config.yaml");
      writeFileSync(
        config,
        `vault: ${vault}\npulse_ask_check_enabled: "true"\ndecision_model_enabled: "true"\n` +
          `decision_model_provider: "laya"\ndecision_model_base_url: ${server.url}\n` +
          `decision_model_env_key: ${KEY_VAR}\n`,
      );
      const cwd = join(dir, "alpha");
      mkdirSync(cwd, { recursive: true });
      refreshPulse(openPulseStore(config, PULSE_HOST_FACTS).store!, {
        view: PULSE_VIEW_OPERATIONS,
        now: Date.now,
      });
      const stopWithKey = (key: string) =>
        pulseAskVerdict(
          { hook_event_name: "Stop", cwd, last_assistant_message: "Waiting for your word." },
          { env: { [SESSION_ENV]: HOST_SESSION, [KEY_VAR]: key }, configPath: config, vault },
        );
      expect((await stopWithKey("$secret:ask_key"))?.source).toBe("model");
      expect(server.requests.at(-1)!.headers["authorization"]).toBe(`Bearer ${STORED}`);
      expect((await stopWithKey(FAKE_DECISION_KEY))?.source).toBe("model");
      expect(server.requests.at(-1)!.headers["authorization"]).toBe(`Bearer ${FAKE_DECISION_KEY}`);
    } finally {
      await server.close();
    }
  });
});
