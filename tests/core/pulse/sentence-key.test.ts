/**
 * Every fixed sentence of a change has a stable key and its values
 * (change pulse-sentence-key; spec `pulse-trigger` "A fixed sentence
 * carries its key and its values").
 *
 *  - One table holds every fixed sentence: its key, the names of its
 *    values and its English template. The English sentence the product
 *    prints is rendered from it; a sentence of the board's words that is
 *    not in it, or an op that names none, fails here.
 *  - For every row of the per-op table, a real change made through the
 *    fold and the diff (or the handler, the queue and the dispatcher's
 *    document) carries the key the row names; the template rendered with
 *    `sentence_values` is its `text` exactly, and `spoken` is `null`, that
 *    sentence, or that sentence, one space and `spoken_summary`, as the
 *    row says. A writer's own words carry no key.
 *  - A queue an earlier release wrote is delivered with a key filled in,
 *    its text as that release wrote it.
 *  - The contract document lists exactly the keys of the table and the
 *    per-op table of this file.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_STALE_MS, PULSE_TRIGGER_SCHEMA } from "../../../src/core/pulse/constants.ts";
import { pulseDispatcherHost } from "../../../src/core/runtime/pulse-command.ts";
import {
  pulseWrite,
  type PulseCaller,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { PULSE_STRINGS } from "../../../src/core/pulse/i18n.ts";
import {
  PULSE_CHANGE_SENTENCE_KEYS,
  PULSE_EARLIER_SENTENCE_KEYS,
  PULSE_SENTENCE_KEYS,
  PULSE_SENTENCES,
  pulseOpSentenceKeys,
  pulseProjectOpSentenceKeys,
  pulseSentence,
  type PulseSentenceKey,
} from "../../../src/core/pulse/sentences.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { namedQueueChanges, pulseTriggerFiles } from "../../../src/core/pulse/trigger.ts";
import { runPulseDispatcher, testPulseCommand } from "../../../src/core/pulse/trigger-run.ts";
import {
  PULSE_CHANGE_OPS,
  PULSE_DIFF_OPS,
  PULSE_PROJECT_CHANGE_OPS,
  type PulseChanges,
  type PulseItemChange,
  type PulseTriggerQueue,
} from "../../../src/core/pulse/types.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  AFTER_AT,
  BASELINE_AT,
  BOARD_T0,
  NEXT_AT,
  adoptNotes,
  archive2Rec,
  burstBoard,
  itemsIn,
  moveRec,
  renameAlpha,
} from "./fixtures/burst-board.ts";
import { SPOKEN_TEXT, withChangeText } from "./fixtures/change-text.ts";
import { putRecords, type Machine } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  answerRec,
  claimAndItem,
  closeRec,
  editRec,
  projectRec,
  raiseRec,
  ref,
  renumberRec,
  reopenRec,
  transitionRec,
} from "./fixtures/records.ts";
import { commandCalls, commandLine, writeMachineConfig } from "./fixtures/trigger.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";
const stores: TestStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** A change of the document as a consumer reads it. */
type Change = Readonly<Record<string, unknown>>;

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

describe("the table of fixed sentences", () => {
  test("every key follows the naming scheme, and every template is unique and names exactly its values", () => {
    const templates = new Set<string>();
    for (const key of PULSE_SENTENCE_KEYS) {
      expect(key).toMatch(/^(item|project|test)\.[a-z][a-z0-9_]*$/);
      const spec = PULSE_SENTENCES[key];
      expect(templates.has(spec.template), key).toBe(false);
      templates.add(spec.template);
      const named = [...spec.template.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]);
      expect(named, key).toEqual([...spec.values]);
      // An item's sentence takes no value: a consumer needs none of the item to build it.
      if (key.startsWith("item.")) expect(spec.values, key).toEqual([]);
    }
    expect(new Set(PULSE_SENTENCE_KEYS).size).toBe(PULSE_SENTENCE_KEYS.length);
  });

  test("a sentence is printed only with exactly its values", () => {
    expect(
      pulseSentence("project.letters_changed", {
        previous_letters: "ma",
        letters: "mx",
      }),
    ).toBe("The project's letters changed from ma to mx.");
    expect(() => pulseSentence("project.letters_changed", { letters: "mx" })).toThrow();
    expect(() => pulseSentence("item.archived", { letters: "mx" })).toThrow();
  });

  /**
   * Every fixed change sentence of the board's words, by its field: a
   * field added to the words whose name ends in `Sentence` fails here
   * until it is rendered from the table.
   */
  test("every fixed change sentence of the board's words is a sentence of the table", () => {
    const fields = Object.keys(PULSE_STRINGS)
      .filter((k) => k.endsWith("Sentence"))
      .toSorted();
    expect(fields).toEqual(
      [
        "agentStaleSentence",
        "changeSentence",
        "earlierChangeSentence",
        "groupAdoptedSentence",
        "lettersChangedSentence",
        "sampleSentence",
        "seenSentence",
        "staleSentence",
      ].toSorted(),
    );
    const s = PULSE_STRINGS;
    for (const op of PULSE_DIFF_OPS)
      expect(s.changeSentence[op]).toBe(pulseSentence(PULSE_CHANGE_SENTENCE_KEYS[op]));
    for (const [op, key] of Object.entries(PULSE_EARLIER_SENTENCE_KEYS))
      expect(s.earlierChangeSentence[op as keyof typeof PULSE_EARLIER_SENTENCE_KEYS]).toBe(
        pulseSentence(key),
      );
    expect(s.staleSentence).toBe(pulseSentence("item.stale"));
    expect(s.seenSentence).toBe(pulseSentence("item.seen_by_owner"));
    expect(s.sampleSentence).toBe(pulseSentence("test.sample"));
    expect(s.lettersChangedSentence("ma", "mx")).toBe(
      pulseSentence("project.letters_changed", {
        previous_letters: "ma",
        letters: "mx",
      }),
    );
    expect(s.groupAdoptedSentence("notes")).toBe(
      pulseSentence("project.group_adopted", { group: "notes" }),
    );
    expect(s.groupAdoptedSentence(null)).toBe(pulseSentence("project.group_adopted_unnamed"));
    expect(s.agentStaleSentence("agent-1", "alpha")).toBe(
      pulseSentence("project.agent_stale", {
        agent: "agent-1",
        project_spoken_name: "alpha",
      }),
    );
    expect(s.agentStaleSentence(null, "alpha")).toBe(
      pulseSentence("project.agent_stale_unnamed", {
        project_spoken_name: "alpha",
      }),
    );
  });

  test("every op of the product's lists names its sentences, and every key is named by an op", () => {
    const named = new Set<PulseSentenceKey>(["test.sample"]);
    for (const op of PULSE_CHANGE_OPS) {
      const keys = pulseOpSentenceKeys(op);
      expect(keys.length, op).toBeGreaterThan(0);
      for (const key of keys) named.add(key);
    }
    for (const op of PULSE_PROJECT_CHANGE_OPS) {
      const keys = pulseProjectOpSentenceKeys(op);
      expect(keys.length, op).toBeGreaterThan(0);
      for (const key of keys) named.add(key);
    }
    expect([...named].toSorted()).toEqual([...PULSE_SENTENCE_KEYS].toSorted());
  });
});

// ---------------------------------------------------------------------------
// The per-op table, pinned by real changes
// ---------------------------------------------------------------------------

/** What `text` of a change is: the product's fixed sentence, or its writer's own words. */
type TextOf = "fixed" | "writer";
/**
 * What `spoken` of a change is (change pulse-writing-language): no fixed
 * sentence is ever spoken. A change no agent wrote is silent, its
 * summary's first sentence kept in `spoken_summary` where the product
 * cut one; a fixed sentence an agent's record of an earlier version
 * carries speaks only that first sentence, the writer's words.
 */
type SpokenOf = "null" | "null, summary kept" | "summary" | "writer";
/** What `language` of a change is: the tag the writing agent stated, or `null`. */
type LanguageOf = "stated" | "null";
/** The tag every agent of the handler's board states (`owner_language`). */
const STATED = "fr-CA";

/** One row of the per-op table the contract document shows. */
interface Row {
  readonly list: "changes" | "project_changes";
  readonly op: string;
  /** Who made the change and how, as the contract names it. */
  readonly made: string;
  readonly actor: string;
  readonly origin: string;
  readonly text: TextOf;
  readonly spoken: SpokenOf;
  readonly key: PulseSentenceKey | null;
  readonly language: LanguageOf;
}

const SPOKEN_WORDS: Readonly<Record<SpokenOf, string>> = {
  null: "`null`",
  "null, summary kept": "`null` (`spoken_summary` kept)",
  summary: "`spoken_summary`",
  writer: "`spoken_text`, else `text`",
};

/** A row as the contract document's table shows it. */
const rowLine = (r: Row): string =>
  `| \`${r.list}\` | \`${r.op}\` | ${r.made} | \`${r.actor}\` | \`${r.origin}\` | ` +
  `${r.text === "fixed" ? "fixed" : "the writer's"} | ${SPOKEN_WORDS[r.spoken]} | ` +
  `${r.key === null ? "`null`" : `\`${r.key}\``} | ` +
  `${r.language === "stated" ? "the writer's tag" : "`null`"} |`;

/**
 * Assert that `change` is what `row` says: its op, actor, origin and key;
 * with a key, the template rendered with its values is its text and its
 * spoken sentence is built from them as the row says; without, its text
 * and spoken sentence are its writer's.
 */
function expectRow(row: Row, change: object | undefined): void {
  expect(change, row.made).toBeDefined();
  const c = change as Change;
  expect([c["op"], c["actor"], c["origin"], c["sentence_key"]], row.made).toEqual([
    row.op,
    row.actor,
    row.origin,
    row.key,
  ]);
  if (row.key === null) {
    expect(c["sentence_values"], row.made).toBeNull();
    expect(row.text).toBe("writer");
  } else {
    const values = c["sentence_values"] as Record<string, string>;
    expect(Object.keys(values).toSorted(), row.made).toEqual(
      [...PULSE_SENTENCES[row.key].values].toSorted(),
    );
    expect(c["text"], row.made).toBe(pulseSentence(row.key, values));
    expect(row.text).toBe("fixed");
  }
  const sentence = c["text"] as string;
  const summaryTail = c["spoken_summary"] ?? null;
  expect(c["language"], row.made).toBe(row.language === "stated" ? STATED : null);
  switch (row.spoken) {
    case "null":
      expect(c["spoken"], row.made).toBeNull();
      expect(summaryTail, row.made).toBeNull();
      break;
    case "null, summary kept":
      expect(c["spoken"], row.made).toBeNull();
      expect(typeof summaryTail, row.made).toBe("string");
      break;
    case "summary":
      expect(typeof summaryTail, row.made).toBe("string");
      expect(c["spoken"], row.made).toBe(summaryTail);
      break;
    case "writer":
      expect(c["spoken"], row.made).toBe(c["spoken_text"] ?? sentence);
      expect(summaryTail, row.made).toBeNull();
      break;
  }
}

/** A store with a machine config at `config`, opened as device `DEVICE`. */
function machineStore(prefix: string) {
  const store = makeTestStore(prefix);
  stores.push(store);
  const handle = openStore({ root: store.root, device: DEVICE });
  const config = join(dirname(store.root), "config.yaml");
  const m: Machine = { root: store.root, device: DEVICE };
  return { store, handle, config, m };
}

/** A board of the fold: records put, rebuilt at fixed clocks, no command configured. */
function foldBoard(records: ReadonlyArray<StoreRecord>, at: number = BASELINE_AT) {
  const { handle, config, m } = machineStore("o2b-sentence-fold-");
  writeFileSync(config, "agent_name: owner-agent\n");
  const refresh = (now: number): PulseChanges =>
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: () => now, configPath: config })
      .changes;
  putRecords(m, records);
  refresh(at);
  return {
    handle,
    refresh,
    /** The changes of the rebuild after `next` is put. */
    after(next: ReadonlyArray<StoreRecord>, now: number = AFTER_AT): PulseChanges {
      putRecords(m, next);
      return refresh(now);
    },
  };
}

/** The one change of `changes` of `op`. */
const ofOp = (changes: PulseChanges, op: string): object | undefined =>
  [...changes.changes, ...changes.project_changes].find((c) => c.op === op);

/**
 * The changes of a board of the handler: an agent of project `alpha` and
 * the owner write through the shared handler on one machine whose
 * command records every document; the queue is sent when the test says.
 */
function handlerBoard() {
  const { handle, config } = machineStore("o2b-sentence-handler-");
  const out = join(dirname(handle.root), "calls.jsonl");
  writeMachineConfig(config, {
    pulse_command: commandLine(out),
    pulse_command_window_ms: "0",
  });
  const files = pulseTriggerFiles(handle);
  const agent: PulseCaller = {
    project: repoProject("alpha"),
    agent: "agent-1",
    session: "sentence-session",
    authority: "agent",
  };
  const owner: PulseCaller = {
    project: null,
    session: null,
    authority: "human",
  };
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
  const write = (caller: PulseCaller, input: PulseWriteInput) => {
    hold();
    const answer = withDeviceId(DEVICE, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller, configPath: config },
        caller.authority === "agent" ? withChangeText({ owner_language: STATED, ...input }) : input,
      ),
    );
    if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
    return answer.results.map((r) => r.token!);
  };
  let sent = 0;
  return {
    handle,
    config,
    out,
    agent: (input: PulseWriteInput) => write(agent, input),
    owner: (input: PulseWriteInput) => write(owner, input),
    /** Send the queue; the changes of the document it sent. */
    async send(): Promise<Change[]> {
      hold();
      expect(
        await runPulseDispatcher(handle, {
          configPath: config,
          now: Date.now,
          host: pulseDispatcherHost(),
          settings: PULSE_HOST_FACTS,
        }),
      ).toBe(0);
      const calls = commandCalls(out);
      const fresh = calls.slice(sent);
      sent = calls.length;
      return fresh.flatMap((c) => c.changes as Change[]);
    },
  };
}

/** The first change of `changes` of `op` whose item has the token `token`. */
const ofToken = (changes: ReadonlyArray<Change>, op: string, token: string): Change | undefined =>
  changes.find((c) => c["op"] === op && c["token"] === token);

/**
 * The rows of the per-op table, each with the run that makes its change.
 * The order is the contract's.
 */
const ROWS: ReadonlyArray<Row> = [
  {
    list: "changes",
    op: "raised",
    made: "an agent's raise",
    actor: "agent",
    origin: "local",
    text: "writer",
    spoken: "writer",
    key: null,
    language: "stated",
  },
  {
    list: "changes",
    op: "raised",
    made: "a raise of 2.2.0",
    actor: "agent",
    origin: "sync",
    text: "fixed",
    spoken: "summary",
    key: "item.raised_by_earlier_version",
    language: "null",
  },
  {
    list: "changes",
    op: "edited",
    made: "an agent's edit",
    actor: "agent",
    origin: "local",
    text: "writer",
    spoken: "writer",
    key: null,
    language: "stated",
  },
  {
    list: "changes",
    op: "edited",
    made: "an edit of 2.2.0",
    actor: "agent",
    origin: "local",
    text: "fixed",
    spoken: "summary",
    key: "item.edited_by_earlier_version",
    language: "null",
  },
  {
    list: "changes",
    op: "closed",
    made: "an agent's close",
    actor: "agent",
    origin: "local",
    text: "writer",
    spoken: "writer",
    key: null,
    language: "stated",
  },
  {
    list: "changes",
    op: "closed",
    made: "the owner's close from a terminal",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null, summary kept",
    key: "item.closed_by_owner_terminal",
    language: "null",
  },
  {
    list: "changes",
    op: "closed",
    made: "the owner's mark of a notice seen on the page",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null",
    key: "item.seen_by_owner",
    language: "null",
  },
  {
    list: "changes",
    op: "closed",
    made: "a close of 2.2.0",
    actor: "agent",
    origin: "local",
    text: "fixed",
    spoken: "summary",
    key: "item.closed_by_earlier_version",
    language: "null",
  },
  {
    list: "changes",
    op: "withdrawn",
    made: "an agent's withdrawal",
    actor: "agent",
    origin: "local",
    text: "writer",
    spoken: "writer",
    key: null,
    language: "stated",
  },
  {
    list: "changes",
    op: "withdrawn",
    made: "the owner's withdrawal from a terminal",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null, summary kept",
    key: "item.withdrawn_by_owner_terminal",
    language: "null",
  },
  {
    list: "changes",
    op: "withdrawn",
    made: "a withdrawal of 2.2.0",
    actor: "agent",
    origin: "local",
    text: "fixed",
    spoken: "summary",
    key: "item.withdrawn_by_earlier_version",
    language: "null",
  },
  {
    list: "changes",
    op: "reopened",
    made: "an agent's reopen",
    actor: "agent",
    origin: "local",
    text: "writer",
    spoken: "writer",
    key: null,
    language: "stated",
  },
  {
    list: "changes",
    op: "reopened",
    made: "the owner's reopen from a terminal",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null, summary kept",
    key: "item.reopened_by_owner_terminal",
    language: "null",
  },
  {
    list: "changes",
    op: "reopened",
    made: "a reopen of 2.2.0",
    actor: "agent",
    origin: "local",
    text: "fixed",
    spoken: "summary",
    key: "item.reopened_by_earlier_version",
    language: "null",
  },
  {
    list: "changes",
    op: "answered",
    made: "an answer an agent relayed",
    actor: "agent",
    origin: "local",
    text: "writer",
    spoken: "writer",
    key: null,
    language: "stated",
  },
  {
    list: "changes",
    op: "answered",
    made: "the owner's answer from a terminal",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null, summary kept",
    key: "item.answered_by_owner_terminal",
    language: "null",
  },
  {
    list: "changes",
    op: "answered",
    made: "an answer of 2.2.0",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null, summary kept",
    key: "item.answered_by_earlier_version",
    language: "null",
  },
  {
    list: "changes",
    op: "moved",
    made: "the owner's move",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null, summary kept",
    key: "item.moved_by_owner",
    language: "null",
  },
  {
    list: "changes",
    op: "renumbered",
    made: "a renumber of a live item",
    actor: "agent",
    origin: "local",
    text: "fixed",
    spoken: "null",
    key: "item.renumbered",
    language: "null",
  },
  {
    list: "changes",
    op: "raised",
    made: "the sample of `trigger test`",
    actor: "agent",
    origin: "local",
    text: "fixed",
    spoken: "null",
    key: "test.sample",
    language: "null",
  },
  {
    list: "project_changes",
    op: "letters_changed",
    made: "the owner's rename of letters",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null",
    key: "project.letters_changed",
    language: "null",
  },
  {
    list: "project_changes",
    op: "group_adopted",
    made: "an adoption of a 2.2.0 group",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null",
    key: "project.group_adopted",
    language: "null",
  },
  {
    list: "project_changes",
    op: "group_adopted",
    made: "an adoption from a queue an earlier release left, the group not known",
    actor: "owner",
    origin: "local",
    text: "fixed",
    spoken: "null",
    key: "project.group_adopted_unnamed",
    language: "null",
  },
  {
    list: "project_changes",
    op: "agent_stale",
    made: "an agent's three days of silence in a project",
    actor: "product",
    origin: "time",
    text: "fixed",
    spoken: "null",
    key: "project.agent_stale",
    language: "null",
  },
  {
    list: "project_changes",
    op: "agent_stale",
    made: "a silence from a queue an earlier release left, the agent not known",
    actor: "product",
    origin: "time",
    text: "fixed",
    spoken: "null",
    key: "project.agent_stale_unnamed",
    language: "null",
  },
];

/**
 * The keys no delivered change carries since change pulse-causal-scope:
 * a rename's and an adoption's entry in an item's recent changes (the
 * project change stands for them), and the stale mark of a queue 2.2.0
 * left, which the queue's compaction turns into an `agent_stale` change.
 */
const NOT_DELIVERED: ReadonlyArray<PulseSentenceKey> = [
  "item.renamed",
  "item.adopted",
  "item.stale",
  // The board's housekeeping makes no change (change pulse-causal-scope):
  // the sentence of an archive entry in an item's history, and of an
  // archive a queue an earlier release left, which the compaction drops.
  "item.archived",
];

const rowOf = (made: string): Row => {
  const found = ROWS.find((r) => r.made === made);
  if (found === undefined) throw new Error(`no row ${made}`);
  return found;
};

describe("every row of the per-op table, on a real change", () => {
  test("the agent's writes carry no key; the owner's verbs carry theirs, through the handler, the queue and the document", async () => {
    const board = handlerBoard();
    // The baseline: the first write's rebuild queues nothing.
    board.agent({
      changes: [{ action: "raise", kind: "notice", summary: "Seed." }],
    });
    const tokens = board.agent({
      changes: ["one", "two", "three", "four", "five", "six", "seven"].map((n) => ({
        action: "raise",
        kind: "question",
        summary: `Question ${n}. More words after the first sentence.`,
        waiting: "blocked",
      })),
    });
    const raised = await board.send();
    expectRow(rowOf("an agent's raise"), ofToken(raised, "raised", tokens[0]!));
    const [t1, t2, t3, t4, t5, t6, t7] = tokens as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    board.agent({
      changes: [{ action: "edit", number: t1, summary: "Question one, edited." }],
    });
    board.agent({ changes: [{ action: "close", number: t2 }] });
    board.agent({ changes: [{ action: "withdraw", number: t3 }] });
    // An agent relays the owner's answer on the item named by its immutable id.
    const id4 = readPulseSnapshot(board.handle)!
      .groups.flatMap((g) => g.items)
      .find((i) => i.number === t4)!.id;
    board.agent({
      changes: [{ action: "answer", item: id4, text: "Use the first option." }],
    });
    board.owner({ changes: [{ action: "close", number: t5 }] });
    board.owner({ changes: [{ action: "withdraw", number: t6 }] });
    board.owner({
      changes: [{ action: "answer", number: t7, text: "The second one." }],
    });
    const changed = await board.send();
    expectRow(rowOf("an agent's edit"), ofToken(changed, "edited", t1));
    expectRow(rowOf("an agent's close"), ofToken(changed, "closed", t2));
    expectRow(rowOf("an agent's withdrawal"), ofToken(changed, "withdrawn", t3));
    expectRow(rowOf("an answer an agent relayed"), ofToken(changed, "answered", t4));
    expectRow(rowOf("the owner's close from a terminal"), ofToken(changed, "closed", t5));
    expectRow(rowOf("the owner's withdrawal from a terminal"), ofToken(changed, "withdrawn", t6));
    expectRow(rowOf("the owner's answer from a terminal"), ofToken(changed, "answered", t7));
    // A writer's own words: the agent's sentence and its sentence for the ear, as written.
    expect(ofToken(changed, "closed", t2)).toMatchObject({
      spoken_text: SPOKEN_TEXT,
    });
    board.agent({
      changes: [{ action: "reopen", number: t2, reason: "Another case came up." }],
    });
    board.owner({
      changes: [{ action: "reopen", number: t5, reason: "Not done after all." }],
    });
    const reopened = await board.send();
    expectRow(rowOf("an agent's reopen"), ofToken(reopened, "reopened", t2));
    expectRow(rowOf("the owner's reopen from a terminal"), ofToken(reopened, "reopened", t5));
  });

  test("the records of 2.2.0 carry the sentences that claim neither the owner nor an agent", () => {
    const items = ["raise", "edit", "close", "withdraw", "answer", "reopen"].map((label, i) =>
      claimAndItem({
        at: BOARD_T0 + i * 1000,
        project: "notes",
        n: i + 1,
        summary: `Notes ${label}.`,
      }),
    );
    const item = (i: number): string => items[i]!.item;
    const close = ref(BOARD_T0 + 50_000);
    const board = foldBoard([
      ...items.slice(1).flatMap((x) => x.records),
      closeRec({ at: BOARD_T0 + 50_000, item: item(5), ref: close }),
    ]);
    // A 2.2.0 raise another machine wrote, delivered by a sync.
    const synced = claimAndItem({
      at: NEXT_AT,
      device: "dev-b",
      project: "notes",
      n: 1,
      summary: "Notes raise.",
    });
    const changes = board.after([
      ...synced.records,
      editRec({
        at: NEXT_AT,
        item: item(1),
        fields: { summary: "Notes edit, edited." },
      }),
      closeRec({ at: NEXT_AT, item: item(2), ref: ref(NEXT_AT) }),
      closeRec({
        at: NEXT_AT,
        item: item(3),
        ref: ref(NEXT_AT + 1),
        state: "withdrawn",
      }),
      answerRec({ at: NEXT_AT, item: item(4), text: "Yes" }),
      reopenRec({ at: NEXT_AT, item: item(5), closes: close }),
    ]);
    const of = (id: string) => changes.changes.find((c) => c.item === id);
    expectRow(rowOf("a raise of 2.2.0"), of(synced.item));
    expectRow(rowOf("an edit of 2.2.0"), of(item(1)));
    expectRow(rowOf("a close of 2.2.0"), of(item(2)));
    expectRow(rowOf("a withdrawal of 2.2.0"), of(item(3)));
    expectRow(rowOf("an answer of 2.2.0"), of(item(4)));
    expectRow(rowOf("a reopen of 2.2.0"), of(item(5)));
  });

  test("the owner's mark of a notice seen is its own sentence, silent", () => {
    const project = ref(BOARD_T0);
    const notice = ref(BOARD_T0 + 1000);
    const board = foldBoard([
      projectRec({ at: BOARD_T0, key: "alpha", id: project, letters: "al" }),
      raiseRec({
        at: BOARD_T0 + 1000,
        item: notice,
        project_id: project,
        n: 1,
        kind: "notice",
      }),
    ]);
    const changes = board.after([
      transitionRec({
        at: NEXT_AT,
        item: notice,
        op: "closed",
        authority: "human",
        fixed: true,
        via: "seen",
        text: PULSE_STRINGS.seenSentence,
      }),
    ]);
    expectRow(rowOf("the owner's mark of a notice seen on the page"), ofOp(changes, "closed"));
  });

  test("a move, a renumber, a rename and an adoption carry theirs; an archive record makes no change", () => {
    const b = burstBoard();
    const open = itemsIn(b, "alpha", "open")[0]!;
    const fold = (record: StoreRecord) => foldBoard(b.records).after([record]);
    expectRow(
      rowOf("the owner's move"),
      ofOp(fold(moveRec(open.id, b.ids.beta, 41, NEXT_AT)), "moved"),
    );
    const displaced = itemsIn(b, "alpha", "open", true)[0]!;
    expectRow(
      rowOf("a renumber of a live item"),
      ofOp(fold(renumberRec({ at: NEXT_AT, item: displaced.id, n: 70 })), "renumbered"),
    );
    const done = itemsIn(b, "alpha", "done")[0]!;
    const archived = fold(archive2Rec(done.id, NEXT_AT, "retention", done.closeRef));
    expect([archived.changes, archived.line_changes, archived.project_changes]).toEqual([
      [],
      [],
      [],
    ]);
    expectRow(
      rowOf("the owner's rename of letters"),
      ofOp(fold(renameAlpha(b, "human")), "letters_changed"),
    );
    expectRow(rowOf("an adoption of a 2.2.0 group"), ofOp(fold(adoptNotes(b)), "group_adopted"));
  });

  test("time: an agent's silence carries its own; a retention that ends makes no change", () => {
    const b = burstBoard();
    const board = foldBoard(b.records);
    const stale = board.refresh(BOARD_T0 + PULSE_STALE_MS + 2 * 60 * 60 * 1000);
    expectRow(
      rowOf("an agent's three days of silence in a project"),
      stale.project_changes.find((c) => c.op === "agent_stale" && c.project === "alpha"),
    );
    const later = board.refresh(BOARD_T0 + 9 * 24 * 60 * 60 * 1000);
    expect(later.changes.filter((c) => c.op === "archived")).toEqual([]);
  });

  test("the sample of trigger test carries its own", async () => {
    const { handle, config } = machineStore("o2b-sentence-sample-");
    const out = join(dirname(handle.root), "calls.jsonl");
    writeMachineConfig(config, { pulse_command: commandLine(out) });
    const result = await testPulseCommand(handle, config, pulseDispatcherHost(), PULSE_HOST_FACTS);
    expect(result.kind).toBe("ran");
    expectRow(rowOf("the sample of `trigger test`"), commandCalls(out)[0]!.changes[0]);
  });

  test("a queue an earlier release left: an adoption and a silence it cannot name are named by their sentences", async () => {
    const { handle, config, m, store } = machineStore("o2b-sentence-queue-");
    const out = join(dirname(store.root), "calls.jsonl");
    writeMachineConfig(config, {
      pulse_command: commandLine(out),
      pulse_command_window_ms: "0",
    });
    const b = burstBoard();
    putRecords(m, b.records);
    refreshPulse(handle, {
      view: PULSE_VIEW_OPERATIONS,
      now: () => BASELINE_AT,
      configPath: config,
    });
    const at = new Date(NEXT_AT).toISOString();
    // As release 2.6.2 wrote them: an adoption of a project that took no
    // group, and a stale mark of an item no longer on the board.
    const queued = (op: string, item: string, token: string) => ({
      op,
      token,
      previous_token: null,
      item,
      kind: "question",
      project: "alpha",
      project_name: null,
      project_spoken_name: "alpha",
      actor: op === "stale" ? "product" : "owner",
      summary: "an item",
      waiting: "blocked",
      state: "open",
      origin: op === "stale" ? "time" : "local",
      at,
      id: op === "stale" ? null : ref(NEXT_AT),
      text: op === "stale" ? "No news from the agent for three days." : "Moved to its project.",
      spoken_text: null,
      spoken: null,
      details: null,
      changed: null,
      answer: null,
      reason: null,
    });
    const files = pulseTriggerFiles(handle);
    mkdirSync(files.dir, { recursive: true });
    writeFileSync(
      files.pending,
      `${JSON.stringify({
        schema: PULSE_TRIGGER_SCHEMA,
        previous_change_at: null,
        first_queued_at: at,
        changes: [
          queued("adopted", ref(NEXT_AT + 1), "al1"),
          queued("stale", ref(NEXT_AT + 2), "al2"),
        ],
        line_changes: [],
      })}\n`,
    );
    mkdirSync(dirname(files.state), { recursive: true });
    writeFileSync(
      files.state,
      JSON.stringify({
        pid: process.pid,
        started: null,
        beat_at: new Date().toISOString(),
      }),
    );
    expect(
      await runPulseDispatcher(handle, {
        configPath: config,
        now: Date.now,
        host: pulseDispatcherHost(),
        settings: PULSE_HOST_FACTS,
      }),
    ).toBe(0);
    const document = commandCalls(out)[0]! as unknown as {
      project_changes: Change[];
    };
    const of = (op: string) => document.project_changes.find((c) => c["op"] === op);
    expectRow(
      rowOf("an adoption from a queue an earlier release left, the group not known"),
      of("group_adopted"),
    );
    expectRow(
      rowOf("a silence from a queue an earlier release left, the agent not known"),
      of("agent_stale"),
    );
  });

  test("every key is carried by a row, or named as one no delivered change carries", () => {
    const carried = new Set<PulseSentenceKey>(ROWS.flatMap((r) => (r.key === null ? [] : [r.key])));
    for (const key of NOT_DELIVERED) expect(carried.has(key), key).toBe(false);
    expect([...carried, ...NOT_DELIVERED].toSorted()).toEqual([...PULSE_SENTENCE_KEYS].toSorted());
  });

  test("the keys no change carries are still the sentences of the items' recent changes and of the queue reader", () => {
    const b = burstBoard();
    const board = foldBoard(b.records);
    board.after([renameAlpha(b, "human"), adoptNotes(b)]);
    const snapshot = readPulseSnapshot(board.handle)!;
    const entries = snapshot.groups.flatMap((g) => g.items.flatMap((i) => i.diff));
    for (const key of ["item.renamed", "item.adopted"] as const) {
      const entry = entries.find((e) => e.sentence_key === key);
      expect(entry, key).toBeDefined();
      expect(entry!.text).toBe(pulseSentence(key));
      expect(entry!.sentence_values).toEqual({});
    }
    // An archive entry stays in the item's history: an archived item the
    // owner reopens is back on the board with it.
    const archived = itemsIn(b, "alpha", "archived")[0]!;
    board.after([
      transitionRec({
        at: NEXT_AT + 1000,
        item: archived.id,
        op: "reopened",
        closes: archived.closeRef!,
        authority: "human",
        agent: "owner",
        fixed: true,
        text: pulseSentence("item.reopened_by_owner_terminal"),
      }),
    ]);
    const back = readPulseSnapshot(board.handle)!
      .groups.flatMap((g) => g.items)
      .find((i) => i.id === archived.id)!;
    expect(back.diff.find((e) => e.op === "archived")).toMatchObject({
      sentence_key: "item.archived",
      sentence_values: {},
      text: pulseSentence("item.archived"),
    });
    // A stale mark a queue 2.2.0 left, read before the compaction turns it into a project change.
    const stale = namedQueueChanges(
      queueOf({
        ...earlierChange("stale", "Alpha item."),
        actor: "product",
        origin: "time",
        id: null,
        text: pulseSentence("item.stale"),
        spoken: `${pulseSentence("item.stale")} Alpha item.`,
      }),
      snapshot,
    ).changes[0]!;
    expect(stale).toMatchObject({
      sentence_key: "item.stale",
      sentence_values: {},
      spoken_summary: "Alpha item.",
    });
  });
});

// ---------------------------------------------------------------------------
// A queue an earlier release wrote
// ---------------------------------------------------------------------------

/** A change as release 2.6.2 queued it: no key, no values, no spoken summary. */
function earlierChange(op: string, summary: string): Record<string, unknown> {
  return {
    op,
    token: "al1",
    previous_token: null,
    item: "01JD0000000000000000000099",
    kind: "question",
    project: "alpha",
    project_name: null,
    project_spoken_name: "alpha",
    actor: "agent",
    summary,
    waiting: "blocked",
    state: "open",
    origin: "local",
    at: new Date(NEXT_AT).toISOString(),
    id: "01JD0000000000000000000098",
    text: "Done, the index is merged.",
    spoken_text: null,
    spoken: "Done, the index is merged.",
    details: null,
    changed: null,
    answer: null,
    reason: null,
  };
}

const queueOf = (...changes: ReadonlyArray<Record<string, unknown>>): PulseTriggerQueue => ({
  schema: PULSE_TRIGGER_SCHEMA,
  previous_change_at: null,
  first_queued_at: new Date(NEXT_AT).toISOString(),
  changes: changes as unknown as PulseItemChange[],
  line_changes: [],
  project_changes: [],
});

describe("a queue an earlier release wrote", () => {
  test("its changes get a key filled in; their text stands as written, and no fixed sentence is spoken", () => {
    // A sentence 2.6.x stored in another language, for an owner's close the
    // snapshot no longer holds; one in English; and an agent's own words.
    const stored = "Fermé par le propriétaire.";
    const changes = namedQueueChanges(
      queueOf(
        {
          ...earlierChange("closed", "An item."),
          actor: "owner",
          text: stored,
          spoken: `${stored} An item.`,
        },
        {
          ...earlierChange("closed", "An item."),
          actor: "owner",
          text: "Closed by the owner from a terminal.",
          spoken: "Closed by the owner from a terminal. An item.",
        },
        earlierChange("closed", "An item."),
        {
          ...earlierChange("archived", "An item."),
          actor: "product",
          origin: "time",
          id: null,
          text: pulseSentence("item.archived"),
          spoken: null,
        },
      ),
      null,
    ).changes;
    expect(
      changes.map((c) => [
        c.sentence_key,
        c.sentence_values,
        c.text,
        c.spoken_summary,
        c.spoken,
        c.language,
      ]),
    ).toEqual([
      // The sentence cannot be told: the one that claims neither the owner
      // nor an agent. The owner made it: silent, its fixed sentence, in
      // whatever language it was stored, never spoken.
      ["item.closed_by_earlier_version", {}, stored, "An item.", null, null],
      [
        "item.closed_by_owner_terminal",
        {},
        "Closed by the owner from a terminal.",
        "An item.",
        null,
        null,
      ],
      [null, null, "Done, the index is merged.", null, "Done, the index is merged.", null],
      ["item.archived", {}, pulseSentence("item.archived"), null, null, null],
    ]);
  });

  test("a change whose record the snapshot holds takes the key of the record's entry", () => {
    const b = burstBoard();
    const board = foldBoard(b.records);
    const snapshot = readPulseSnapshot(board.handle)!;
    const item = snapshot.groups.flatMap((g) => g.items).find((i) => i.diff.some((e) => e.fixed))!;
    const entry = item.diff.find((e) => e.fixed)!;
    const [delivered] = namedQueueChanges(
      queueOf({
        ...earlierChange(entry.op, item.summary),
        item: item.id,
        id: entry.id,
        actor: "agent",
        text: entry.text,
      }),
      snapshot,
    ).changes;
    // The entry names its key, and the change of the queue takes it.
    expect(typeof entry.sentence_key).toBe("string");
    expect(delivered!.sentence_key).toBe(entry.sentence_key!);
    expect(delivered!.sentence_values).toEqual({});
  });

  test("a change that carries the fields keeps them", () => {
    const [kept] = namedQueueChanges(
      queueOf({
        ...earlierChange("closed", "An item."),
        sentence_key: null,
        sentence_values: null,
        spoken_summary: null,
      }),
      null,
    ).changes;
    expect([kept!.sentence_key, kept!.sentence_values, kept!.spoken_summary]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

// ---------------------------------------------------------------------------
// The contract document
// ---------------------------------------------------------------------------

const DOC = join(import.meta.dir, "../../../docs/brain-store.md");

/** The lines of the section of `docs/brain-store.md` headed `heading`, up to the next heading of its level or above. */
function section(heading: string): string[] {
  const lines = readFileSync(DOC, "utf8").split("\n");
  const start = lines.indexOf(heading);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const level = heading.indexOf(" ");
  const end = lines.findIndex(
    (line, i) => i > start && /^#+ /.test(line) && line.indexOf(" ") <= level,
  );
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

describe("the contract document", () => {
  test("lists exactly the keys of the table, with their values and English templates", () => {
    const rows = section("#### The sentence key")
      .map((line) => /^\| `((?:item|project|test)\.[a-z0-9_]+)` \| (.*) \| `(.*)` \|$/.exec(line))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => [m[1], m[2], m[3]]);
    expect(rows).toEqual(
      PULSE_SENTENCE_KEYS.map((key) => [
        key,
        PULSE_SENTENCES[key].values.length === 0
          ? "none"
          : PULSE_SENTENCES[key].values.map((v) => `\`${v}\``).join(", "),
        PULSE_SENTENCES[key].template,
      ]),
    );
  });

  test("shows the per-op table of this file", () => {
    const lines = section("#### The sentence key").filter((line) =>
      /^\| `(changes|project_changes)` \|/.test(line),
    );
    expect(lines).toEqual(ROWS.map(rowLine));
  });
});
