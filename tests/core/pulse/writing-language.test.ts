import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The pulse board has no language (change pulse-writing-language): the
 * only prose on it is what agents write, in the language each speaks with
 * the user in its session, or another one the user asks for.
 *
 *  - No answer or refusal of `brain_pulse` names a board language.
 *  - A sentence for the ear in any script is accepted; no language and no
 *    script is privileged.
 *  - A store that holds a `pulse.language` record an earlier release wrote
 *    (set by hand or seeded from `owner_language`) behaves as one without it.
 *  - `owner_language` seeds nothing; it is optional, never refused, and
 *    is only the tag of the changes its write makes.
 *  - The session block carries the one instruction and no tag.
 *  - The change document: every item, line and project change carries
 *    `language`, the tag the writing agent stated or `null`; the
 *    top-level `language` is the tag of the newest such change, else `en`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_CHILD_ROLE, SESSION_ROLE_ENV } from "../../../src/core/pulse/constants.ts";
import { pulseDispatcherHost } from "../../../src/core/runtime/pulse-command.ts";
import {
  pulseRead,
  pulseWrite,
  type PulseCaller,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { PULSE_LANGUAGE_RULE } from "../../../src/core/pulse/language-rule.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { pulseTriggerFiles } from "../../../src/core/pulse/trigger.ts";
import { runPulseDispatcher } from "../../../src/core/pulse/trigger-run.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  capitalised,
  ideographs,
  rightToLeftLetters,
  sentenceTerminalsBeyondAscii,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { commandCalls, commandLine, writeMachineConfig } from "./fixtures/trigger.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";
const stores: TestStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** A test store opened as `DEVICE`, with the machine config path beside it. */
function storeOf(prefix: string) {
  const store = makeTestStore(prefix);
  stores.push(store);
  const handle = openStore({ root: store.root, device: DEVICE });
  return { store, handle, config: join(dirname(store.root), "config.yaml") };
}

/** A `pulse.language` record as an earlier release wrote it: by hand, or seeded from a write. */
function oldLanguage(handle: StoreHandle, value: string, seeded = false): void {
  appendRecord(handle, {
    partition: "shared",
    stream: "settings",
    kind: "setting-set",
    agent: seeded ? "agent-1" : "owner",
    body: {
      key: "pulse.language",
      value,
      authority: seeded ? "agent" : "human",
      ...(seeded ? { seeded: true } : {}),
    },
  });
}

const agentOf = (project: string, session: string | null = null): PulseCaller => ({
  project: repoProject(project),
  agent: "agent-1",
  session,
  authority: "agent",
});

const write = (handle: StoreHandle, caller: PulseCaller, input: PulseWriteInput) =>
  withDeviceId(DEVICE, () =>
    pulseWrite({ view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() }, input),
  );

const read = (caller: PulseCaller, input: Parameters<typeof pulseRead>[1]) =>
  withDeviceId(DEVICE, () =>
    pulseRead({ view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() }, input),
  );

/** Every key of an answer, nested ones included. */
function keysOf(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, into);
  else if (value !== null && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      keysOf(v, into);
    }
  return into;
}

/** That `answer` names no board language: no field for it, no sentence naming one. */
function expectNoBoardLanguage(answer: unknown): void {
  const keys = keysOf(answer);
  for (const key of ["language", "language_note", "seed_warning"])
    expect(keys.has(key), key).toBe(false);
  expect(JSON.stringify(answer)).not.toMatch(/board language/i);
}

/**
 * Samples of a sentence for the ear in four scripts; none is privileged.
 * Beside English, each is built from Unicode properties: cased letters
 * outside the Latin script, ideographs closed by a sentence end beyond
 * ASCII, and right-to-left letters.
 */
const [cased1, cased2, cased3] = wordsOutsideLatin(3, 5, "lower");
const rightToLeft = rightToLeftLetters(12);
const SCRIPTS: ReadonlyArray<readonly [string, string, string]> = [
  ["English", "en", "Shipping on Friday."],
  ["cased letters outside the Latin script", "fr", `${capitalised(cased1!)} ${cased2} ${cased3}.`],
  [
    "ideographs and a sentence end beyond ASCII",
    "fr",
    `${ideographs(6).join("")}${sentenceTerminalsBeyondAscii(1)[0]}`,
  ],
  [
    "right-to-left letters",
    "fr",
    `${rightToLeft.slice(0, 4).join("")} ${rightToLeft.slice(4, 8).join("")} ${rightToLeft.slice(8).join("")}.`,
  ],
];

describe("no answer of brain_pulse names a board language", () => {
  test("a write, a read and every refusal, on a store an earlier release gave a board language", () => {
    const { handle } = storeOf("o2b-writing-language-answers-");
    oldLanguage(handle, "fr");
    const agent = agentOf("alpha");
    process.env[STORE_ROOT_ENV] = handle.root;
    try {
      const ok = write(
        handle,
        agent,
        withChangeText({
          changes: [{ action: "raise", kind: "notice", summary: "First." }],
        }),
      );
      expect(ok.status).toBe("ok");
      expectNoBoardLanguage(ok);
      const refused = write(handle, agent, {
        changes: [{ action: "raise", kind: "nonsense" }],
      });
      expect(refused.status).toBe("refused");
      expectNoBoardLanguage(refused);
      expectNoBoardLanguage(read(agent, { scope: "all" }));
      expectNoBoardLanguage(read(agent, { tokens: ["al1"] }));
      expectNoBoardLanguage(read(agent, { tokens: ["zz9"] }));
      process.env[SESSION_ROLE_ENV] = PULSE_CHILD_ROLE;
      const child = write(
        handle,
        agent,
        withChangeText({
          changes: [{ action: "raise", kind: "notice", summary: "Child." }],
        }),
      );
      expect(child).toMatchObject({
        status: "refused",
        reason: "child-session",
      });
      expectNoBoardLanguage(child);
    } finally {
      delete process.env[SESSION_ROLE_ENV];
      delete process.env[STORE_ROOT_ENV];
    }
  });
});

describe("a sentence for the ear in any script is accepted", () => {
  test.each(SCRIPTS)(
    "%s, whatever tag the write states or an old record holds",
    (_, tag, spoken) => {
      for (const old of [null, "fr", "en"] as const) {
        for (const stated of [undefined, tag, "en", "fr-CA"] as const) {
          const { handle } = storeOf("o2b-writing-language-script-");
          if (old !== null) oldLanguage(handle, old, old === "en");
          process.env[STORE_ROOT_ENV] = handle.root;
          try {
            const answer = write(handle, agentOf("alpha"), {
              ...(stated === undefined ? {} : { owner_language: stated }),
              changes: [
                {
                  action: "raise",
                  kind: "notice",
                  summary: "Shipping is planned.",
                  change_text: "Shipping is planned for Friday.",
                  spoken_text: spoken,
                },
              ],
            });
            expect(answer, `${old} ${stated}`).toMatchObject({ status: "ok" });
          } finally {
            delete process.env[STORE_ROOT_ENV];
          }
        }
      }
    },
  );

  test("an owner_language that is no tag is accepted, and tags nothing", async () => {
    const board = documentBoard("o2b-writing-language-not-a-tag-");
    board.agent({
      owner_language: "English",
      changes: [{ action: "raise", kind: "notice", summary: "Seed." }],
    });
    await board.send();
    board.agent({
      owner_language: "English",
      changes: [{ action: "raise", kind: "notice", summary: "Second." }],
    });
    const [document] = await board.send();
    expect(document!.changes.map((c) => c["language"])).toEqual([null]);
    expect(document!.language).toBe("en");
  });
});

describe("a pulse.language an earlier release stored is ignored", () => {
  /** The board a store gives after one fixed write, with or without old language records. */
  function boardWith(old: boolean) {
    const { handle } = storeOf("o2b-writing-language-old-store-");
    if (old) {
      oldLanguage(handle, "fr", true);
      oldLanguage(handle, "fr-CA");
    }
    process.env[STORE_ROOT_ENV] = handle.root;
    try {
      const answer = write(
        handle,
        agentOf("alpha"),
        withChangeText({
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: "Which one?",
              waiting: "blocked",
            },
          ],
        }),
      );
      const workspaceDir = join(dirname(handle.root), "alpha");
      mkdirSync(join(workspaceDir, ".git"), { recursive: true });
      const block = withDeviceId(DEVICE, () =>
        pulseSessionBlock({
          view: PULSE_VIEW_OPERATIONS,
          webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
          vault: null,
          workspaceDir,
        }),
      );
      const snapshot = readPulseSnapshot(handle)!;
      return { answer, block, snapshot };
    } finally {
      delete process.env[STORE_ROOT_ENV];
    }
  }

  test("the store behaves as one without it: the answer, the snapshot and the session block", () => {
    const without = boardWith(false);
    const withOld = boardWith(true);
    expect(withOld.answer.status).toBe("ok");
    expectNoBoardLanguage(withOld.answer);
    expect(Object.keys(withOld.answer).toSorted()).toEqual(Object.keys(without.answer).toSorted());
    // The snapshot keeps its `language` and `language_seeded` fields for a
    // reader of an earlier release: constants, whatever the store holds.
    for (const s of [without.snapshot, withOld.snapshot])
      expect([s.language, s.language_seeded]).toEqual(["en", false]);
    expect(withOld.block).toBe(without.block);
  });

  test("an agent's write with owner_language appends no setting", () => {
    const { handle } = storeOf("o2b-writing-language-no-seed-");
    process.env[STORE_ROOT_ENV] = handle.root;
    try {
      const answer = write(
        handle,
        agentOf("alpha"),
        withChangeText({
          owner_language: "fr-CA",
          changes: [{ action: "raise", kind: "notice", summary: "First." }],
        }),
      );
      expect(answer.status).toBe("ok");
    } finally {
      delete process.env[STORE_ROOT_ENV];
    }
    expect(listShards(partitionDir(handle.root, "shared"), { stream: "settings" })).toEqual([]);
  });

  test("o2b brain settings knows no pulse.language: get and set name it no setting", async () => {
    const { store } = storeOf("o2b-writing-language-settings-");
    const parent = dirname(store.root);
    const env = {
      [STORE_ROOT_ENV]: store.root,
      O2B_DEVICE_ID: DEVICE,
      HOME: join(parent, "home"),
      XDG_STATE_HOME: join(parent, "state"),
      LOCALAPPDATA: join(parent, "local"),
      OPEN_SECOND_BRAIN_CONFIG: join(parent, "config.yaml"),
    };
    for (const args of [
      ["brain", "settings", "set", "pulse.language", "fr"],
      ["brain", "settings", "get", "pulse.language"],
    ]) {
      const result = await runCli(args, { env });
      // A name the verb does not know is a usage error, as for any other.
      expect(result.returncode, args.join(" ")).toBe(2);
      expect(result.stderr, args.join(" ")).toContain('"pulse.language" is not a brain setting');
    }
  });
});

describe("the session block carries the one instruction and no tag", () => {
  test("its header names no language, and the instruction stands once under it", () => {
    for (const old of [false, true]) {
      const { handle } = storeOf("o2b-writing-language-block-");
      if (old) oldLanguage(handle, "fr");
      process.env[STORE_ROOT_ENV] = handle.root;
      try {
        write(
          handle,
          agentOf("alpha"),
          withChangeText({
            changes: [
              {
                action: "raise",
                kind: "question",
                summary: "Which one?",
                waiting: "blocked",
              },
            ],
          }),
        );
        const workspaceDir = join(dirname(handle.root), "alpha");
        mkdirSync(join(workspaceDir, ".git"), { recursive: true });
        const block = withDeviceId(DEVICE, () =>
          pulseSessionBlock({
            view: PULSE_VIEW_OPERATIONS,
            webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
            vault: null,
            workspaceDir,
          }),
        );
        const lines = block.split("\n").slice(1, -1);
        expect(lines[0]).toStartWith("Pulse board, project ");
        expect(lines[1]).toBe(PULSE_LANGUAGE_RULE);
        expect(block.split(PULSE_LANGUAGE_RULE).length - 1).toBe(1);
        expect(block).not.toMatch(/\((en|ka)\)|Board language/);
      } finally {
        delete process.env[STORE_ROOT_ENV];
      }
    }
  });

  test("the instruction names no language and holds no tag", () => {
    expect(PULSE_LANGUAGE_RULE).toBe(
      "Write every text on the board in the language you speak with the user, or one they ask for.",
    );
  });
});

// ---------------------------------------------------------------------------
// The change document
// ---------------------------------------------------------------------------

/** A document as the change command reads it. */
interface Document {
  readonly language: string;
  readonly changes: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly line_changes: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly project_changes: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

/**
 * A board of the handler whose command records every document: agents of
 * project `alpha` (two sessions) and the owner write on one machine; the
 * queue is sent when the test says.
 */
function documentBoard(prefix: string) {
  const { handle, config } = storeOf(prefix);
  const out = join(dirname(handle.root), "calls.jsonl");
  writeMachineConfig(config, {
    pulse_command: commandLine(out),
    pulse_command_window_ms: "0",
  });
  const files = pulseTriggerFiles(handle);
  const hold = (): void => {
    mkdirSync(dirname(files.state), { recursive: true });
    writeFileSync(
      files.state,
      JSON.stringify({
        pid: process.pid,
        started: null,
        beat_at: new Date().toISOString(),
      }),
    );
  };
  const owner: PulseCaller = {
    project: null,
    session: null,
    authority: "human",
  };
  const run = (caller: PulseCaller, input: PulseWriteInput) => {
    hold();
    const answer = withDeviceId(DEVICE, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller, configPath: config },
        caller.authority === "agent" ? withChangeText(input) : input,
      ),
    );
    if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
    return answer.results.map((r) => r.token);
  };
  let sent = 0;
  return {
    handle,
    agent: (input: PulseWriteInput, session = "session-one") =>
      run(agentOf("alpha", session), input),
    owner: (input: PulseWriteInput) => run(owner, input),
    async send(): Promise<Document[]> {
      hold();
      expect(
        await runPulseDispatcher(handle, {
          configPath: config,
          now: Date.now,
          host: pulseDispatcherHost(),
          settings: PULSE_HOST_FACTS,
        }),
      ).toBe(0);
      const calls = commandCalls(out) as unknown as Document[];
      const fresh = calls.slice(sent);
      sent = calls.length;
      return fresh;
    },
  };
}

describe("the change document carries the language each writing agent stated", () => {
  test("item, line and project changes carry the tag of their write, or null; the document the newest tag", async () => {
    const board = documentBoard("o2b-writing-language-document-");
    // The baseline: the first write's rebuild queues nothing.
    board.agent({
      changes: [{ action: "raise", kind: "notice", summary: "Seed." }],
    });
    await board.send();

    const [asked] = board.agent({
      owner_language: "fr-CA",
      changes: [
        {
          action: "raise",
          kind: "question",
          summary: "Which one?",
          waiting: "blocked",
        },
      ],
    });
    board.agent({ owner_language: "fr", lines: { now: "Working on the index." } }, "session-two");
    const [first] = await board.send();
    const raised = first!.changes.find((c) => c["token"] === asked);
    expect(raised).toMatchObject({ op: "raised", language: "fr-CA" });
    expect(first!.line_changes.map((c) => c["language"])).toEqual(["fr"]);
    // The newest agent-written change with a tag: the lines, written last.
    expect(first!.language).toBe("fr");

    // The owner's close and rename: no agent wrote them, no tag.
    board.owner({ changes: [{ action: "close", number: asked! }] });
    board.owner({ changes: [{ action: "rename", from: "al", letters: "ax" }] });
    const [second] = await board.send();
    expect(second!.changes.map((c) => [c["op"], c["language"], c["spoken"]])).toEqual([
      ["closed", null, null],
    ]);
    expect(second!.project_changes.map((c) => [c["op"], c["language"]])).toEqual([
      ["letters_changed", null],
    ]);
    // No change of the document carries a tag: the compatibility value.
    expect(second!.language).toBe("en");

    // An agent's rename through its tool, stating its language.
    board.agent({
      owner_language: "fr-BE",
      changes: [{ action: "rename", letters: "ay" }],
    });
    const [third] = await board.send();
    expect(third!.project_changes.map((c) => [c["op"], c["language"], c["spoken"]])).toEqual([
      ["letters_changed", "fr-BE", null],
    ]);
    expect(third!.language).toBe("fr-BE");
  });

  test("an agent's change without owner_language has a null tag", async () => {
    const board = documentBoard("o2b-writing-language-untagged-");
    board.agent({
      changes: [{ action: "raise", kind: "notice", summary: "Seed." }],
    });
    await board.send();
    board.agent({
      changes: [{ action: "raise", kind: "notice", summary: "Untagged." }],
    });
    const [document] = await board.send();
    expect(document!.changes.map((c) => c["language"])).toEqual([null]);
    expect(document!.language).toBe("en");
  });

  test("a product change: an agent's silence carries no tag and is never spoken", () => {
    const { handle } = storeOf("o2b-writing-language-stale-");
    process.env[STORE_ROOT_ENV] = handle.root;
    try {
      write(
        handle,
        agentOf("alpha"),
        withChangeText({
          owner_language: "fr-CA",
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: "Which one?",
              waiting: "blocked",
            },
          ],
        }),
      );
    } finally {
      delete process.env[STORE_ROOT_ENV];
    }
    const stale = refreshPulse(handle, {
      view: PULSE_VIEW_OPERATIONS,
      now: () => Date.now() + 4 * 24 * 60 * 60 * 1000,
    });
    const silence = stale.changes.project_changes.find((c) => c.op === "agent_stale");
    expect(silence).toBeDefined();
    expect(silence!.sentence_key).toBe("project.agent_stale");
    expect([silence!.spoken, (silence as unknown as Record<string, unknown>)["language"]]).toEqual([
      null,
      null,
    ]);
  });
});
