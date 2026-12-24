import { withTopicPass } from "../../helpers/topic-operations.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { testDreamOperations } from "../../helpers/dream-operations.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { shellWord } from "../../../src/core/shell-quote.ts";
/**
 * The dream pass runs topic planning before its render (task 3.4): on the
 * view writer the summary lists the topic it created with the command
 * that undoes it, and the render that follows writes the topic's page.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { dream } from "../../helpers/dream.ts";
import { dreamQueueOn } from "../../../src/core/dream/queue/queue.ts";
import { withModelWork } from "../../../src/core/dream/queue/pass.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import * as appender from "../../../src/core/store/appender.ts";
import { appendRecord, type AppendInput } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { answerClosedQuestions } from "../../helpers/closed-answers.ts";
import {
  PROGRESS_KIND,
  PROGRESS_REASON,
  type ProgressEvent,
} from "../../../src/core/answers/progress.ts";
import { SafeguardTimeoutError } from "../../../src/core/brain/policy/safeguard.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import {
  AUTO_NOW,
  makeAutoViewEnv,
  makeLegacyDreamVault,
  seedWriterStore,
  type AutoViewEnv,
} from "../view/fixtures/auto-env.ts";

let env: AutoViewEnv;
let vault: string;
let store: StoreHandle;

beforeEach(() => {
  env = makeAutoViewEnv("o2b-topics-dream-");
  vault = makeLegacyDreamVault(env.parent);
  store = seedWriterStore(env.root);
});
afterEach(() => env.cleanup());

const DAY_MS = 86_400_000;

/** A log event of project `o2b` in `session`, dated `at`. */
function eventInput(
  type: string,
  said: Record<string, string>,
  session: string,
  at: number,
): AppendInput {
  return {
    partition: "shared",
    stream: "log",
    kind: "log-event",
    agent: "agent-1",
    body: {
      timestamp: new Date(at).toISOString(),
      event_type: type,
      body: { ...said, project: "o2b", session },
    },
  };
}

/** A decision whose choice is `chosen`. */
const decisionInput = (chosen: string, session: string, at: number): AppendInput =>
  eventInput("decision-record", { chosen }, session, at);

/** A note, written at `at`. */
function seedNote(on: StoreHandle, text: string, session: string, at: number): void {
  appendRecord(on, eventInput("note", { text }, session, at), { now: () => at });
}

/**
 * Five notes of one subject from three sessions on the three days before
 * now: a dream pass plans on the wall clock, and a new topic needs notes
 * from three sessions on three days, the newest recent.
 */
function seedCluster(on: StoreHandle): void {
  const today = Date.now();
  ["s1", "s1", "s2", "s2", "s3"].forEach((session, i) => {
    const days = 2 - Math.ceil(i / 2);
    seedNote(
      on,
      `Release notes list every migration step ${i}`,
      session,
      today - days * DAY_MS + i,
    );
  });
}

describe("topic planning in a dream pass", () => {
  test("the summary lists the created topic with its undo command, and the render writes its page", () => {
    seedCluster(store);
    // The first pass after the claim only waits, in planning and in the
    // render; the second plans, and its render writes the page.
    expect(
      dream(vault, { platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() }).topics
        ?.report.status,
    ).toBe("waiting-for-claim");
    answerClosedQuestions(store);
    const first = dream(vault, {
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    const report = first.topics?.report;
    expect(report?.status).toBe("planned");
    if (report?.status !== "planned") return;
    expect(report.created.map((c) => [c.title, c.undo])).toEqual([
      [
        "Release notes list",
        `o2b topic undo ${report.created[0]!.record} --config ${shellWord(defaultConfigPath())}`,
      ],
    ]);
    expect(first.topics?.summary).toContain("1 topic(s) created");
    expect(readdirSync(join(env.view, "topics"))).toHaveLength(1);
  });

  test("planning-applied answers count in model_work", () => {
    seedCluster(store);
    answerClosedQuestions(store);
    const stub = dream(vault, {
      platformDirsEnv: processDirsEnv(),
      dryRun: true,
      configPath: defaultConfigPath(),
    });
    const pass = {
      queue: dreamQueueOn(store, { place: testPlace(), vault: null, writer: "test" }),
      produced: 0,
      applied: 0,
      abstained: 0,
      warnings: [],
    };
    const out = withTopicPass(
      stub,
      {
        operations: testDreamOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        place: testPlace(defaultConfigPath()),
      },
      undefined,
      pass,
    );
    expect(withModelWork(out, pass).model_work?.applied).toBe(1);
  });

  test("the pass reports the change it made, and plans in the store its config names", () => {
    // The store is named by the config file only, not by the environment.
    delete process.env[STORE_ROOT_ENV];
    const config = join(env.parent, "config.yaml");
    writeFileSync(config, `store_root: ${env.root}\n`);
    seedCluster(store);
    expect(
      dream(vault, { platformDirsEnv: processDirsEnv(), configPath: config }).topics?.report.status,
    ).toBe("waiting-for-claim");
    answerClosedQuestions(store);
    const second = dream(vault, { platformDirsEnv: processDirsEnv(), configPath: config });
    expect(second.topics?.report.status).toBe("planned");
    expect(second.changed).toBe(true);
  });

  test("the progress stream reports the topic and view steps before it finishes", () => {
    seedCluster(store);
    dream(vault, { platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() }); // the claim's wait
    answerClosedQuestions(store);
    const events: ProgressEvent[] = [];
    dream(vault, {
      platformDirsEnv: processDirsEnv(),
      onProgress: (e) => events.push(e),
      configPath: defaultConfigPath(),
    });
    const started = events.filter((e) => e.kind === PROGRESS_KIND.started).map((e) => e.stage);
    // On a large store these two steps are most of the pass; a stream that
    // finished before them read as a pass that hung.
    expect(started.slice(-2)).toEqual(["topics", "view"]);
    expect(events.at(-1)?.kind).toBe(PROGRESS_KIND.finished);
  });

  test("a deadline that passes at the topic step ends the stream stopped, not finished", () => {
    seedCluster(store);
    dream(vault, { platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() }); // the claim's wait
    answerClosedQuestions(store);
    const events: ProgressEvent[] = [];
    let inTopics = false;
    const guard = {
      operation: "dream",
      timeoutMs: 1,
      checkpoint: () => {
        if (inTopics) throw new SafeguardTimeoutError("dream", 1);
      },
    };
    const out = dream(vault, {
      platformDirsEnv: processDirsEnv(),
      safeguard: guard,
      onProgress: (e) => {
        events.push(e);
        if (e.kind === PROGRESS_KIND.started && e.stage === "topics") inTopics = true;
      },
      configPath: defaultConfigPath(),
    });
    expect(out.topics).toBeUndefined();
    const last = events.at(-1);
    expect(last?.kind).toBe(PROGRESS_KIND.stopped);
    expect(last?.stage).toBe("topics");
    expect(last?.reason).toBe(PROGRESS_REASON.timedOut);
    expect(events.some((e) => e.kind === PROGRESS_KIND.finished)).toBe(false);
  });

  test("a failed batch of assignments keeps the earlier batches in the report", () => {
    // Two themes of eight records, each with words of its own (a word
    // every record says joins nothing): each topic's assigns are one
    // batch, and the second topic's batch fails.
    // Session `s<k>` writes on the k-th of the three days before now, the
    // days in order: every theme has records of three sessions on three
    // days. They are decisions, which count toward a topic as notes do and
    // are asked no question of their own, so the queue is synced less.
    const n = 16;
    const today = Date.now();
    for (const k of [0, 1, 2]) {
      // One append per day: every append is synced to the disk.
      const at = today - (2 - k) * DAY_MS;
      const inputs = [];
      for (let i = k; i < n; i += 3) {
        inputs.push(
          decisionInput(`Chose alpha${i >> 3} bravo${i >> 3} delta${i >> 3}`, `s${k}`, at + i),
        );
      }
      appender.appendRecords(store, inputs, { now: () => at });
    }
    // The answers claim the dream owner role themselves, settled.
    answerClosedQuestions(store);
    let assignBatches = 0;
    const real = appender.appendRecords;
    const spy = spyOn(appender, "appendRecords").mockImplementation((s, inputs, opts) => {
      if (inputs.some((input) => input.kind === "assign")) {
        assignBatches += 1;
        if (assignBatches === 2) throw new Error("disk full");
      }
      return real(s, inputs, opts);
    });
    let report;
    try {
      report = dream(vault, { platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() })
        .topics?.report;
    } finally {
      spy.mockRestore();
    }
    expect(report?.status).toBe("error");
    if (report?.status !== "error") return;
    // Before: 0, as if none of the first batch's assigns had landed.
    expect(report.created.reduce((sum, t) => sum + t.members, 0)).toBe(8);
  });

  test("a pass whose deadline has passed plans no topic", () => {
    seedCluster(store);
    dream(vault, { platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() }); // the claim's wait
    answerClosedQuestions(store);
    const stub = dream(vault, {
      platformDirsEnv: processDirsEnv(),
      dryRun: true,
      configPath: defaultConfigPath(),
    });
    const expired = {
      operation: "dream",
      timeoutMs: 1,
      checkpoint: () => {
        throw new Error("deadline passed");
      },
    };
    const out = withTopicPass(stub, {
      operations: testDreamOperations,
      policy: testRulePolicy,
      safeguard: expired,
      platformDirsEnv: processDirsEnv(),
      place: testPlace(defaultConfigPath()),
    });
    expect(out.topics).toBeUndefined();
    const records = readPartition(join(env.root, "shared")).flatMap((s) => s.records);
    expect(records.some((r) => r.kind === "topic-create")).toBe(false);
  });

  test("a pass whose deadline passes while it waits for the planning lock writes no topic", () => {
    seedCluster(store);
    dream(vault, { platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() }); // the claim's wait
    answerClosedQuestions(store);
    const stub = dream(vault, {
      platformDirsEnv: processDirsEnv(),
      dryRun: true,
      configPath: defaultConfigPath(),
    });
    let asked = 0;
    const expiring = {
      operation: "dream",
      timeoutMs: 1,
      // In time before the lock, past the deadline under it.
      checkpoint: () => {
        asked += 1;
        if (asked > 1) throw new Error("deadline passed");
      },
    };
    const out = withTopicPass(stub, {
      operations: testDreamOperations,
      policy: testRulePolicy,
      safeguard: expiring,
      platformDirsEnv: processDirsEnv(),
      place: testPlace(defaultConfigPath()),
    });
    expect(asked).toBe(2);
    expect(out.topics?.report.status).toBe("deferred");
    expect(out.changed).toBe(stub.changed);
    const records = readPartition(join(env.root, "shared")).flatMap((s) => s.records);
    expect(records.some((r) => r.kind === "topic-create")).toBe(false);
  });

  test("a pass that writes only a model verdict reports the change", () => {
    appendRecord(
      store,
      {
        partition: "shared",
        stream: "log",
        kind: "log-event",
        agent: "seed",
        body: {
          timestamp: new Date(AUTO_NOW - 5_000).toISOString(),
          event_type: "note",
          body: { text: "Compaction shipped this week" },
        },
      },
      { now: () => AUTO_NOW - 5_000 },
    );
    dream(vault, { platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() }); // the claim's wait
    // The model answered the note's readability question: keep it.
    const answered = answerClosedQuestions(store, (item) =>
      item.operation === "human-readable" ? { p: 0.9 } : null,
    );
    const stub = dream(vault, {
      platformDirsEnv: processDirsEnv(),
      dryRun: true,
      configPath: defaultConfigPath(),
    });
    expect(stub.changed).not.toBe(true);
    // A kept note's verdict is a write of its own: the note is settled.
    const out = withTopicPass(stub, {
      operations: testDreamOperations,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      place: testPlace(defaultConfigPath()),
    });
    expect(out.topics?.report.status).toBe("planned");
    const records = readPartition(join(env.root, "shared")).flatMap((s) => s.records);
    // One verdict per note answered (the fixture's store holds notes of its own).
    expect(answered).toBeGreaterThan(0);
    expect(records.filter((r) => r.kind === "history-verdict")).toHaveLength(answered);
    expect(out.changed).toBe(true);
  });

  test("the pass plans on the run's own clock: a topic quiet by that date is offered", () => {
    seedCluster(store);
    dream(vault, { platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() }); // the claim's wait
    answerClosedQuestions(store);
    const first = dream(vault, {
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    }).topics?.report;
    if (first?.status !== "planned") throw new Error(String(first?.status));
    const topic = first.created[0]!.topic;
    const later = new Date(Date.now() + 40 * 86_400_000);
    const out = withTopicPass(
      dream(vault, {
        platformDirsEnv: processDirsEnv(),
        dryRun: true,
        configPath: defaultConfigPath(),
      }),
      {
        operations: testDreamOperations,
        policy: testRulePolicy,
        now: later,
        platformDirsEnv: processDirsEnv(),
        place: testPlace(defaultConfigPath()),
      },
    );
    const report = out.topics?.report;
    if (report?.status !== "planned") throw new Error(String(report?.status));
    expect(report.quiet.map((q) => q.topic)).toEqual([topic]);
  });

  test("every undo command names the config the pass ran with", () => {
    delete process.env[STORE_ROOT_ENV];
    const config = join(env.parent, "my config.yaml");
    writeFileSync(config, `store_root: ${env.root}\n`);
    seedCluster(store);
    dream(vault, { platformDirsEnv: processDirsEnv(), configPath: config }); // the claim's wait
    answerClosedQuestions(store);
    const report = dream(vault, { platformDirsEnv: processDirsEnv(), configPath: config }).topics
      ?.report;
    if (report?.status !== "planned") throw new Error(String(report?.status));
    expect(report.created.map((c) => c.undo)).toEqual([
      `o2b topic undo ${report.created[0]!.record} --config '${config}'`,
    ]);
  });
});
