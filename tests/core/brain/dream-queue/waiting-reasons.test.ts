import { doctorRulePolicy } from "../../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { testAgentStateDir, testPlace } from "../../../helpers/dream-place.ts";
/**
 * Why closed questions wait, as the surfaces show it (change
 * `dream-closed-questions`, design D7; spec "Waiting is visible and
 * explained"): the reasons are derived from the queue's records and this
 * machine's decision model settings, grouped per operation with the
 * count and the oldest age; doctor names the setting that answers an
 * operation nothing answers (`dream-queue-no-executor`, per operation)
 * and explains every waiting closed question (`dream-questions-waiting`).
 */

import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { dreamQueueCheck } from "../../../../src/core/brain/doctor/dream-queue-check.ts";
import type { DoctorFindings } from "../../../../src/core/brain/doctor/check.ts";
import { queueStatusAt, releaseWork, takeWork } from "../../../../src/core/dream/queue/queue.ts";
import {
  describeQueueStatus,
  waitingByOperation,
} from "../../../../src/core/dream/queue/status-view.ts";
import { dayCompletion, readQueueFacts } from "../../../../src/core/dream/trigger/outcome.ts";
import { resolveDreamAgentConfig } from "../../../../src/core/dream/queue/agent-config.ts";
import {
  recordDreamAgentLastRun,
  recordDreamAgentVerification,
  type DreamAgentLastRun,
} from "../../../../src/core/dream/queue/agent-verified.ts";
import { FakeDecisionProvider } from "../../../helpers/fake-decision-provider.ts";
import { closedFixture, type ClosedFixture } from "../../topics/fixtures/closed-fixture.ts";
import { ask } from "../../topics/fixtures/closed-run.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { testDreamStatus } from "../../../helpers/dream-operations.ts";

let f: ClosedFixture;

beforeEach(() => {
  f = closedFixture();
  f.seedTopic("Shard compaction keeps monthly shard files small");
  f.signal("Shard compaction thresholds were tuned today");
});

afterEach(() => {
  f.cleanup();
});

function groups(uses: string | null, extraEnv: Record<string, string> = {}) {
  const status = queueStatusAt(f.m.root("dev-a"), { now: f.still() });
  return waitingByOperation(status, {
    decisions: testDreamStatus.decisions,
    platformDirsEnv: processDirsEnv(),
    protectToOwner: restrictToOwner,
    place: testPlace(f.configPath),
    env: uses === null ? {} : { ...f.env(uses), ...extraEnv },
    now: f.still(),
  });
}

function route(fail?: "timeout") {
  return new FakeDecisionProvider({
    answer: (id) => (id.startsWith("route_") ? "T0" : undefined),
    probability: 0.9,
    ...(fail !== undefined ? { fail } : {}),
  });
}

describe("the reasons a closed question waits", () => {
  test("no decision model in force: no-model, with the setting that changes it", async () => {
    await ask(f, "topic_route:off", route());
    const [group] = groups(null);
    expect(group).toMatchObject({ operation: "topic-route", use: "topic_route", count: 1 });
    expect(group!.reasons).toEqual({ "no-model": 1 });
    expect(groups("topic_route:off")[0]!.reasons).toEqual({ "no-model": 1 });
    const status = queueStatusAt(f.m.root("dev-a"), { now: f.still() });
    const text = describeQueueStatus(status, groups(null)).join("\n");
    expect(text).toContain("1 topic-route item(s) wait");
    expect(text).toContain("`topic_route:enforce`");
  });

  test("a use in shadow, asked for the item's input: shadow", async () => {
    await ask(f, "topic_route:shadow", route());
    expect(groups("topic_route:shadow")[0]!.reasons).toEqual({ shadow: 1 });
  });

  test("private evidence and a hosted chain: needs-local-executor", async () => {
    f.signal("Shard compaction thresholds were tuned again", { partition: "private" });
    await ask(f, "topic_route:shadow", route());
    const reasons = groups("topic_route:shadow")[0]!.reasons;
    expect(reasons["needs-local-executor"]).toBe(1);
    const local = { OPEN_SECOND_BRAIN_DECISION_MODEL_BASE_URL: "http://127.0.0.1:9/v1" };
    expect(groups("topic_route:shadow", local)[0]!.reasons).not.toHaveProperty(
      "needs-local-executor",
    );
    const proxied = { ...local, HTTP_PROXY: "http://proxy.example:3128" };
    expect(groups("topic_route:shadow", proxied)[0]!.reasons).toMatchObject({
      "needs-local-executor": 1,
    });
  });

  test("a failed attempt: retry-at", async () => {
    f.tune("topic_route", { route_min: 0.6 });
    await ask(f, "topic_route:enforce", route("timeout"));
    expect(groups("topic_route:enforce")[0]!.reasons).toEqual({ "retry-at": 1 });
  });

  test("a daily cost gate release names its own reason and setting", async () => {
    await ask(f, "topic_route:off", route());
    const lease = takeWork(f.queue, { run: "cost-gate-status" }).item!;
    releaseWork(f.queue, {
      item: lease.id,
      generation: lease.generation,
      lease_token: lease.lease_token,
      reason: "cost_gate",
    });
    const waiting = groups("topic_route:enforce")[0]!;
    expect(waiting.reasons).toEqual({ "cost-gate": 1 });
    expect(
      describeQueueStatus(queueStatusAt(f.m.root("dev-a"), { now: f.still() }), [waiting]).join(
        "\n",
      ),
    ).toContain("decision_model_cost_gate_usd");
  });

  test("ready and answerable, not taken: not-reached", async () => {
    await ask(f, "topic_route:off", route());
    expect(groups("topic_route:enforce")[0]!.reasons).toEqual({ "not-reached": 1 });
  });
});

/** The text of the queue status where a verified dream agent answers, after its last run `last`. */
function agentText(uses: string, last: Partial<DreamAgentLastRun> | null): string {
  const agent: Record<string, string> = {
    XDG_STATE_HOME: join(f.vault, "..", "agent-state"),
    LOCALAPPDATA: join(f.vault, "..", "agent-state"),
    OPEN_SECOND_BRAIN_DREAM_AGENT_COMMAND: JSON.stringify(["fake-agent"]),
  };
  const saved = Object.keys(agent).map((k) => [k, process.env[k]] as const);
  Object.assign(process.env, agent);
  try {
    const { command } = resolveDreamAgentConfig({ config: {}, env: agent });
    recordDreamAgentVerification(
      command!,
      { agent: "custom", model: "m", programVersion: null },
      testAgentStateDir(),
    );
    if (last !== null) {
      recordDreamAgentLastRun(
        {
          at: new Date(f.still()).toISOString(),
          status: "ran",
          agent: "custom",
          model: "m",
          answered: 3,
          ended: "exited 0",
          failed: false,
          ...last,
        },
        testAgentStateDir(),
      );
    }
    const status = queueStatusAt(f.m.root("dev-a"), { now: f.still() });
    const waiting = waitingByOperation(status, {
      decisions: testDreamStatus.decisions,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      place: testPlace(f.configPath),
      env: { ...f.env(uses), ...agent },
      now: f.still(),
    });
    expect(waiting[0]!.reasons).toEqual({ "not-reached": 1 });
    return describeQueueStatus(status, waiting).join("\n");
  } finally {
    for (const [k, value] of saved) {
      if (value === undefined) delete process.env[k];
      else process.env[k] = value;
    }
  }
}

describe("why an item was not reached names what held it", () => {
  test.each([
    [
      "no time was left for the agent",
      { status: "no-time" },
      "`safeguard_timeout_dream_seconds`",
      "`dream_agent_budget_ms` when it is set below 30000",
    ],
    [
      "the agent's session used its time",
      { ended: "timed-out", failed: true },
      "`dream_agent_budget_ms`",
    ],
    [
      "the agent's session ended early",
      { ended: "exited 1", failed: true },
      "`o2b dream owner`",
      "`o2b dream agent check`",
    ],
    ["the agent's session ended before it", {}, "a later pass answers it"],
    ["the agent has not run yet", null, "has not been started for it yet"],
  ] as ReadonlyArray<readonly [string, object | null, ...string[]]>)(
    "%s",
    async (_title, last, ...named) => {
      await ask(f, "topic_route:off", route());
      const text = agentText("topic_route:off", last);
      for (const one of named) expect(text).toContain(one);
      // The time of the decision model, which was never asked, changes nothing here.
      expect(text).not.toContain("dream.model_budget_ms");
    },
  );

  test("a decision model answers the use: its own time is named", async () => {
    await ask(f, "topic_route:off", route());
    expect(agentText("topic_route:enforce", { status: "no-time" })).toContain(
      "dream.model_budget_ms",
    );
  });
});

describe("doctor", () => {
  test("routing items wait and the routing use is off: the count and the setting are named", async () => {
    await ask(f, "topic_route:off", route());
    const out: DoctorFindings = { issues: [], uncertain: [] };
    dreamQueueCheck.run(
      {
        policy: doctorRulePolicy,
        vault: null,
        configPath: f.configPath,
        now: new Date(f.still()),
        dbPath: "",
        readable: true,
        reach: "local",
        withholdsPrivate: false,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env: process.env,
        host: diagnosticHost,
      } as never,
      out,
    );
    const noExecutor = out.uncertain.filter((u) => u.code === "dream-queue-no-executor");
    expect(noExecutor).toHaveLength(1);
    expect(noExecutor[0]!.message).toContain("1 topic-route item(s) wait");
    expect(noExecutor[0]!.message).toContain("`topic_route:enforce`");
    const waiting = out.uncertain.filter((u) => u.code === "dream-questions-waiting");
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.message).toContain("1 no-model");
  });
});

/** The queue facts a pass would record, under the decision model `uses`. */
function facts(uses: string, extra: Record<string, string> = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, f.env(uses), extra);
  try {
    return readQueueFacts(
      null,
      testPlace(f.configPath),
      f.still(),
      restrictToOwner,
      processDirsEnv(),
      testDreamStatus.decisions,
    ).facts!;
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

describe("what keeps the day of a pass open (change `dream-session-trigger`)", () => {
  test("an item a use in shadow was asked about is not answerable here", async () => {
    await ask(f, "topic_route:shadow", route());
    const queue = facts("topic_route:shadow");
    expect(queue.answerable).toEqual({});
    expect(queue.unanswerable).toEqual({ "topic-route": 1 });
    expect(dayCompletion(null, queue).complete).toBe(true);
  });

  test("private evidence the chain may not receive is not answerable here", async () => {
    f.signal("Shard compaction thresholds were tuned again", { partition: "private" });
    await ask(f, "topic_route:shadow", route());
    const queue = facts("topic_route:enforce");
    expect(queue.answerable["topic-route"]).toBeUndefined();
    expect(queue.unanswerable["topic-route"]).toBeGreaterThan(0);
  });

  test("private work the verified agent may not take is not answerable here", async () => {
    f.signal("Shard compaction thresholds were tuned again", { partition: "private" });
    await ask(f, "topic_route:off", route());
    const agent = {
      XDG_STATE_HOME: join(f.vault, "..", "agent-state"),
      OPEN_SECOND_BRAIN_DREAM_AGENT_COMMAND: JSON.stringify(["fake-agent"]),
    };
    const saved = process.env["XDG_STATE_HOME"];
    process.env["XDG_STATE_HOME"] = agent.XDG_STATE_HOME;
    try {
      const { command } = resolveDreamAgentConfig({ config: {}, env: agent });
      recordDreamAgentVerification(
        command!,
        { agent: "custom", model: "m", programVersion: null },
        testAgentStateDir(),
      );
    } finally {
      if (saved === undefined) delete process.env["XDG_STATE_HOME"];
      else process.env["XDG_STATE_HOME"] = saved;
    }
    const allowed = facts("topic_route:off", agent);
    expect(allowed.answerable["topic-route"]).toBeGreaterThan(0);
    const refused = facts("topic_route:off", {
      ...agent,
      OPEN_SECOND_BRAIN_DREAM_AGENT_PRIVATE: "off",
    });
    const privateItems = f.items("topic-route").filter((i) => i.partition === "private").length;
    expect(privateItems).toBeGreaterThan(0);
    expect(refused.unanswerable).toEqual({ "topic-route": privateItems });
  });

  test("an item not reached under an enforcing use keeps the day open", async () => {
    await ask(f, "topic_route:off", route());
    const queue = facts("topic_route:enforce");
    expect(queue.answerable).toEqual({ "topic-route": 1 });
    expect(dayCompletion(null, queue).complete).toBe(false);
  });
});
