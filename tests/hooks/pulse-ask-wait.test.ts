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
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_ASK_DECISION_WAIT_MS,
  pulseAskText,
  pulseAskVerdict,
  questionLines,
} from "../../hooks/lib/pulse-ask-check.ts";
import { HONEST_CLOSINGS, WAITING_CLOSINGS } from "./fixtures/pulse-ask-closings.ts";
import { closingProse } from "../../src/core/pulse/ask-verdict.ts";
import { sessionKey, SESSION_ENV } from "../../src/core/agent-context/session-identity.ts";
import { PULSE_ASK_WAIT_MIN } from "../../src/core/decision-model/questions.ts";
import { FAKE_DECISION_KEY } from "../helpers/fake-credentials.ts";
import { FakeDecisionProvider } from "../helpers/fake-decision-provider.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";
import { openPulseStore, pulseWrite, type PulseCaller } from "../../src/core/pulse/handler.ts";
import { readPulseSnapshot, refreshPulse } from "../../src/core/pulse/snapshot.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { withSpokenText } from "../core/pulse/fixtures/change-text.ts";

const KEY_VAR = "O2B_TEST_PULSE_ASK_KEY";
const HOST_SESSION = "host-session-of-the-check";
const CHANGE = "The board changed for the owner.";

/** A config with the check and a decision model on, as a machine would hold it. */
const configWith = (vault: string, model: boolean): string =>
  `vault: ${vault}\npulse_ask_check_enabled: "true"\n` +
  (model
    ? `decision_model_enabled: "true"\ndecision_model_provider: "typesafe"\ndecision_model_env_key: ${KEY_VAR}\n`
    : "");

/** Raises an open question as `caller` on the board of the test's store. */
function raiseAsk(caller: PulseCaller, summary: string, kind = "question"): void {
  const written = pulseWrite(
    { caller },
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
    for (const lang of ["en", "ru", "de"] as const) {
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
    const opened = openPulseStore(config);
    refreshPulse(opened.store!, { now: Date.now });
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

  test("a turn that already raised or edited an ask is left alone, and the model is not asked", async () => {
    const raise = {
      name: "mcp__open-second-brain__brain_pulse",
      input: {
        op: "write",
        changes: [{ action: "raise", kind: "approval", summary: "May the release go out?" }],
      },
    };
    const edit = {
      name: "brain_pulse",
      input: JSON.stringify({
        op: "write",
        changes: [{ action: "edit", item: "osb9", summary: "May it now?" }],
      }),
    };
    for (const toolCalls of [[raise], [edit], []]) {
      let asked = false;
      // oxlint-disable-next-line no-await-in-loop -- one turn at a time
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
      if (toolCalls.length === 0) {
        expect(answer?.source).toBe("model");
        expect(asked).toBe(true);
      } else {
        expect(answer, JSON.stringify(toolCalls)).toBeNull();
        expect(asked).toBe(false);
      }
    }
    // The shell bridge counts too; a notice alone does not; a read does not.
    const shell = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: "Waiting for your word." },
      {
        env,
        configPath: config,
        turn: {
          toolCalls: [],
          bashCommands: ["o2b tool-call brain_pulse --tool-arg op=write"],
          userPrompt: null,
        },
        verdict: async () => "waiting",
      },
    );
    expect(shell).toBeNull();
    const notice = await pulseAskVerdict(
      { hook_event_name: "Stop", cwd, last_assistant_message: "Waiting for your word." },
      {
        env,
        configPath: config,
        turn: {
          toolCalls: [
            {
              name: "brain_pulse",
              input: {
                op: "write",
                changes: [{ action: "raise", kind: "notice", summary: "The release is out." }],
              },
            },
          ],
          bashCommands: [],
          userPrompt: null,
        },
        verdict: async () => "waiting",
      },
    );
    expect(notice?.source).toBe("model");
  });

  test("a session that already holds an open ask of its own is left alone; another session's ask does not cover it", async () => {
    // Another session's ask: the snapshot names that session.
    raiseAsk({ ...agent, session: sessionKey("another-host-session") }, "Another session asks.");
    expect((await check("Waiting for your word.", "waiting")).source).toBe("model");
    // Its own open ask: the gate holds.
    raiseAsk(agent, "Which channel takes it?");
    // The snapshot names the raising session of each open ask.
    const opened = openPulseStore(config);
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
    const opened = openPulseStore(config);
    refreshPulse(opened.store!, { now: Date.now });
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
