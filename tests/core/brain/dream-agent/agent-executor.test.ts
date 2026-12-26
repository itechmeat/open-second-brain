/**
 * The launched agent as an executor (change `dream-launched-agent`,
 * design D4; spec "The launch command is a machine setting with
 * fallbacks", "A run is bounded", "The session works only through three
 * operations", "The agent answers closed questions nobody else answers";
 * task 3.1). Every session is the fake agent (`fake-dream-agent.ts`)
 * talking to a real `o2b mcp --tool-profile dream-executor` server.
 */
import {
  CLOSED_OPERATIONS,
  readTopicQuestionState,
  produceTopicQuestions,
} from "../../../helpers/topic-operations.ts";
import { testAgentStateDir, testPlace } from "../../../helpers/dream-place.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { agentOperations, runAgentExecutor } from "../../../helpers/dream-assembly.ts";
import { readDreamAgentLastRun } from "../../../../src/core/dream/queue/agent-verified.ts";
import { dreamRunsDir } from "../../../../src/core/dream/queue/run-record.ts";
import { prepareClosedQuestions } from "../../../helpers/dream-assembly.ts";
import { TOPIC_ASSIGN_KIND } from "../../../../src/core/topics/constants.ts";
import { readPartition } from "../../../../src/core/store/state-digest.ts";
import { join, relative } from "node:path";
import { plan } from "../../topics/fixtures/closed-run.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { agentFixture, AGENT_TEXT, type AgentFixture } from "./fixture.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { testDreamStatus } from "../../../helpers/dream-operations.ts";

let x: AgentFixture;

beforeEach(() => {
  x = agentFixture();
});

afterEach(() => {
  x.cleanup();
});

function run(
  mode: string,
  extra: Record<string, string> = {},
  options: Record<string, unknown> = {},
) {
  const command = x.command(mode);
  x.verify(command);
  return runAgentExecutor(x.f.queue, x.owner(), {
    platformDirsEnv: processDirsEnv(),
    protectToOwner: restrictToOwner,
    place: testPlace(x.f.configPath),
    env: x.env(command, { OPEN_SECOND_BRAIN_DREAM_AGENT_BUDGET_MS: "30000", ...extra }),
    ...options,
  });
}

function states(): string[] {
  return x.f.items(AGENT_TEXT).map((i) => i.state);
}

function leftovers(): string[] {
  const dir = dreamRunsDir(x.f.a.deviceStateDir);
  return existsSync(dir) ? readdirSync(dir).filter((n) => n !== "last-session.log") : [];
}

describe("runAgentExecutor", () => {
  test("a session that answers everything: accepted with the run's agent and the stated model", async () => {
    x.text("a");
    x.text("b");
    const result = await run("answer-all");
    expect(result).toMatchObject({ status: "ran", answered: 2 });
    for (const item of x.f.items(AGENT_TEXT)) {
      expect(item.state).toBe("accepted");
      expect(item.answer).toMatchObject({ agent: "custom", model: "fake-model-1" });
    }
    expect(leftovers()).toEqual([]);
    expect(readDreamAgentLastRun(testAgentStateDir())).toMatchObject({
      status: "ran",
      agent: "custom",
      model: "fake-model-1",
      answered: 2,
      failed: false,
    });
  }, 60_000);

  test("a session that stops at its item budget is followed by another while work and time last", async () => {
    for (const s of ["a", "b", "c", "d", "e"]) x.text(s);
    const result = await run("answer-all", {
      OPEN_SECOND_BRAIN_DREAM_AGENT_ITEMS: "2",
      OPEN_SECOND_BRAIN_DREAM_AGENT_BATCH: "2",
    });
    expect(result.status === "ran" && result.runs.map((r) => r.answered)).toEqual([2, 2, 1]);
    expect(result).toMatchObject({ status: "ran", answered: 5 });
    expect(states()).toEqual(["accepted", "accepted", "accepted", "accepted", "accepted"]);
    expect(leftovers()).toEqual([]);
    expect(readDreamAgentLastRun(testAgentStateDir())).toMatchObject({
      status: "ran",
      answered: 5,
      failed: false,
    });
  }, 90_000);

  test("a session that exits early: its lease is released and the item is offered again", async () => {
    x.text("a");
    const result = await run("exit-early");
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect(result.runs[0]).toMatchObject({ ended: "exited 1", failed: true, answered: 0 });
    expect(states()).toEqual(["waiting"]);
    expect(leftovers()).toEqual([]);
  }, 60_000);

  test("a session that never calls the tools answers nothing", async () => {
    x.text("a");
    const result = await run("no-tools");
    expect(result.status === "ran" && result.runs[0]).toMatchObject({
      ended: "exited 0",
      answered: 0,
      failed: true,
      calls: [],
    });
    expect(states()).toEqual(["waiting"]);
  }, 60_000);

  test("after a failure the fallback is tried once and the run records which answered", async () => {
    x.text("a");
    const first = x.command("fail");
    const second = x.command("answer-all");
    const third = x.command("answer-all-again");
    for (const c of [first, second, third]) x.verify(c);
    const result = await runAgentExecutor(x.f.queue, x.owner(), {
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      place: testPlace(x.f.configPath),
      env: x.env(first, { OPEN_SECOND_BRAIN_DREAM_AGENT_BUDGET_MS: "30000" }, [second, third]),
    });
    expect(result.status === "ran" && result.runs.map((r) => [r.ended, r.answered])).toEqual([
      ["exited 3", 0],
      ["exited 0", 1],
    ]);
    expect(states()).toEqual(["accepted"]);
  }, 60_000);

  test("no command, or no verified command: nothing is started", async () => {
    x.text("a");
    const none = await runAgentExecutor(x.f.queue, x.owner(), {
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      place: testPlace(x.f.configPath),
      env: { ...process.env },
    });
    expect(none).toEqual({ status: "skipped", reason: "no-command" });
    const unverified = await runAgentExecutor(x.f.queue, x.owner(), {
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      place: testPlace(x.f.configPath),
      env: x.env(x.command("answer-all")),
    });
    expect(unverified).toEqual({ status: "skipped", reason: "unverified" });
    expect(states()).toEqual(["waiting"]);
  });

  test("the budget is clamped to the caller's time less the reserve; under the minimum, no-time", async () => {
    x.text("a");
    const result = await run("answer-all", {}, { callerRemainingMs: 100_000 });
    expect(result).toEqual({ status: "skipped", reason: "no-time" });
    expect(readDreamAgentLastRun(testAgentStateDir())?.status).toBe("no-time");
    expect(states()).toEqual(["waiting"]);
  });

  test("inside a dream session no session is started (no recursion)", async () => {
    x.text("a");
    const result = await run("answer-all", {
      OPEN_SECOND_BRAIN_DREAM_RUN: "0b0c3a2e-1111-4222-8333-444455556666",
    });
    expect(result).toEqual({ status: "skipped", reason: "inside-session" });
  });

  test("nothing ready for an agent: nothing is started", async () => {
    expect(await run("answer-all")).toEqual({ status: "skipped", reason: "no-work" });
  });

  test("private items are withheld when dream_agent_private is off", async () => {
    x.text("secret", ["private"]);
    const result = await run("answer-all", { OPEN_SECOND_BRAIN_DREAM_AGENT_PRIVATE: "off" });
    expect(result).toEqual({ status: "skipped", reason: "no-work" });
    x.text("open");
    const second = await run("answer-all", { OPEN_SECOND_BRAIN_DREAM_AGENT_PRIVATE: "off" });
    expect(second).toMatchObject({ status: "ran", answered: 1 });
    const byPartition = Object.fromEntries(
      x.f.items(AGENT_TEXT).map((i) => [i.partition, i.state]),
    );
    expect(byPartition).toEqual({ private: "waiting", shared: "accepted" });
  }, 60_000);
});

describe("closed questions nobody else answers", () => {
  test("with no decision model the session answers routing items and the records are routed", async () => {
    const topic = x.f.seedTopic("Shard compaction keeps monthly shard files small");
    const record = x.f.signal("Shard compaction thresholds were tuned today");
    produceTopicQuestions(x.f.queue, readTopicQuestionState(x.f.a, x.f.still())!, {
      until: Number.POSITIVE_INFINITY,
      clock: x.f.still,
    });
    const result = await run("answer-all");
    expect(result).toMatchObject({ status: "ran", answered: 1 });
    const [item] = x.f.items("topic-route");
    expect(item!.answer?.value).toMatchObject({
      choice: topic,
      confidence: 0.9,
      provider: "custom",
      model: "fake-model-1",
    });
    plan(x.f);
    const assigns = readPartition(join(x.f.m.root("dev-a"), "shared"))
      .flatMap((s) => s.records)
      .filter((r) => r.kind === TOPIC_ASSIGN_KIND);
    expect(assigns.map((r) => [r.topic, r.body["record"]])).toEqual([[topic, record]]);
    expect(assigns[0]!.body["verdict"]).toMatchObject({
      provider: "custom",
      model: "fake-model-1",
    });
  }, 60_000);
});

describe("the environment of a session", () => {
  test("a pass started by a host that only reads still gets its answers", async () => {
    x.text("a");
    const result = await run("answer", { OPEN_SECOND_BRAIN_MCP_READ_ONLY: "1" });
    expect(result).toMatchObject({ status: "ran", answered: 1 });
  }, 60_000);

  test("names the config the pass was given, not the one of the environment", async () => {
    x.text("a");
    const seen = join(x.f.m.parent, "seen-config.txt");
    const command = {
      label: "custom",
      preset: null,
      program: process.execPath,
      args: [
        "-e",
        `require("node:fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify([process.env.OPEN_SECOND_BRAIN_CONFIG, JSON.parse(process.argv[1])]))`,
        "{mcp_args_json}",
        "{mcp_config}",
        "{prompt}",
      ],
    };
    x.verify(command);
    await runAgentExecutor(x.f.queue, x.owner(), {
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      // As `--config ./config.yaml` hands it on; the agent has a folder of its own.
      place: testPlace(relative(process.cwd(), x.f.configPath)),
      env: x.env(command, {
        OPEN_SECOND_BRAIN_DREAM_AGENT_BUDGET_MS: "30000",
        OPEN_SECOND_BRAIN_CONFIG: join(x.f.m.parent, "another-brain.yaml"),
      }),
    });
    const [config, serverArgs] = JSON.parse(readFileSync(seen, "utf8")) as [string, string[]];
    expect(config).toBe(x.f.configPath);
    expect(serverArgs[serverArgs.indexOf("--config") + 1]).toBe(x.f.configPath);
  }, 60_000);
});

describe("the files of a run", () => {
  // They hold the session's token and leases. Windows ignores file modes, so
  // the folder is handed to the host's owner restriction before any of them.
  test("their folder is restricted to the owner while it is still empty", async () => {
    x.text("a");
    const dir = dreamRunsDir(x.f.a.deviceStateDir);
    const seen: string[] = [];
    const protect = Object.assign(
      (path: string, kind: string) => {
        if (path === dir) seen.push(`${kind}: ${readdirSync(path).join(",")}`);
        return true;
      },
      { warn: () => {} },
    ) as unknown as typeof restrictToOwner;
    const result = await run("answer", {}, { protectToOwner: protect });
    expect(result.status).toBe("ran");
    expect(seen[0]).toBe("directory: ");
  }, 60_000);

  test("a folder that cannot be restricted writes no run file", async () => {
    x.text("a");
    const dir = dreamRunsDir(x.f.a.deviceStateDir);
    let asked = 0;
    const refuse = Object.assign(
      (path: string) => {
        if (path !== dir) return true;
        asked += 1;
        return false;
      },
      { warn: () => {} },
    ) as unknown as typeof restrictToOwner;
    await expect(run("answer-all", {}, { protectToOwner: refuse })).rejects.toThrow(
      "runs folder could not be restricted to its owner",
    );
    expect(asked).toBe(1);
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
    expect(readDreamAgentLastRun(testAgentStateDir())).toMatchObject({
      status: "ran",
      agent: "custom",
      answered: 0,
      failed: true,
    });
    expect(readDreamAgentLastRun(testAgentStateDir())?.ended).toContain(
      "runs folder could not be restricted to its owner",
    );
  }, 60_000);
});

describe("the front door", () => {
  // The MCP dream tool and the lane task hand the front door what is left
  // of their shared deadline (`deadlineMs`); the dream verb hands none.
  test("a caller's deadline under the reserve and the minimum starts no session", async () => {
    x.text("a");
    const command = x.command("answer-all");
    x.verify(command);
    const ran = await prepareClosedQuestions(null, {
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      place: testPlace(x.f.configPath),
      env: x.env(command),
      deadlineMs: 100_000,
    });
    expect(ran?.agent).toEqual({ status: "skipped", reason: "no-time", answered: 0 });
    expect(states()).toEqual(["waiting"]);
  });

  test("the verb's pass runs the session under the setting", async () => {
    x.text("a");
    const command = x.command("answer-all");
    x.verify(command);
    const ran = await prepareClosedQuestions(null, {
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      place: testPlace(x.f.configPath),
      env: x.env(command, { OPEN_SECOND_BRAIN_DREAM_AGENT_BUDGET_MS: "30000" }),
    });
    expect(ran?.agent).toEqual({ status: "ran", answered: 1 });
    expect(states()).toEqual(["accepted"]);
  }, 60_000);
});

describe("agentOperations", () => {
  test("text operations always; closed ones only when the decision model does not answer them", () => {
    const none = agentOperations(
      testPlace(x.f.configPath),
      {},
      restrictToOwner,
      processDirsEnv(),
      testDreamStatus.decisions,
    );
    expect(none).toContain(AGENT_TEXT);
    expect(none).toEqual(expect.arrayContaining([...CLOSED_OPERATIONS]));
    x.f.tune("topic_route", { route_min: 0.6 });
    const some = agentOperations(
      testPlace(x.f.configPath),
      x.f.env("topic_route:enforce,topic_new:off"),
      restrictToOwner,
      processDirsEnv(),
      testDreamStatus.decisions,
    );
    expect(some).toContain(AGENT_TEXT);
    expect(some).toContain("topic-new");
    expect(some).not.toContain("topic-route");
  });
});
