/**
 * Topics characterization (topics-door, task 1.1): the stored agent of the
 * four writers, the planning report's undo commands with and without a
 * configuration path, topic review on a standing merge verdict, the
 * `## Topics` section of the digest, the digest resource and the brief
 * view, and a milestone completion through the board.
 */
import { runTopicPlanning } from "../helpers/topic-operations.ts";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../helpers/own-store.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { readPartition } from "../../src/core/store/state-digest.ts";
import { shellWord } from "../../src/core/shell-quote.ts";
import { runTopicAction } from "../../src/core/topics/actions.ts";
import type { TopicPlanningReport } from "../../src/core/topics/planning.ts";
import { readTopicsOf } from "../../src/core/topics/read.ts";
import { completeItem } from "../../src/core/board/route-completion.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { runCli } from "../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { withToolCall } from "../helpers/in-process-cli.ts";
import { FakeDecisionProvider } from "../helpers/fake-decision-provider.ts";
import { answerClosedQuestions } from "../helpers/closed-answers.ts";
import { closedFixture, type ClosedFixture } from "../core/topics/fixtures/closed-fixture.ts";
import { ask, plan } from "../core/topics/fixtures/closed-run.ts";
import {
  milestone as seedMilestone,
  topic as seedTopic,
  writeSource,
} from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { BOARD_TOPICS } from "../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const mkTemp = tempDirs();

let env: StoreEnv | undefined;
let store: TestStore | undefined;
let f: ClosedFixture | undefined;
const savedEnv = new Map<string, string | undefined>();

function remember(key: string): void {
  if (!savedEnv.has(key)) savedEnv.set(key, process.env[key]);
}

afterEach(() => {
  env?.cleanup();
  env = undefined;
  store?.cleanup();
  store = undefined;
  f?.cleanup();
  f = undefined;
  answerClosedQuestionsReset();
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
});

let resets: Array<() => void> = [];
function answerClosedQuestionsReset(): void {
  for (const reset of resets.splice(0)) reset();
}

function records(root: string) {
  return (["shared", "private"] as const).flatMap((partition) =>
    readPartition(join(root, partition)).flatMap((shard) => shard.records),
  );
}

function topicsFixture(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix, { legacyTree: false });
  writeFileSync(
    env.configPath,
    `vault: ${env.vault}\nstore_root: ${env.storeRoot}\ndevice_id: dev-a\nagent_name: env-agent\n`,
  );
  return env;
}

interface HarnessFixture {
  readonly harness: McpHarness;
  readonly store: TestStore;
}

function harnessFixture(prefix: string): HarnessFixture {
  const made = (store = makeTestStore(`o2b-topics-char-${prefix}-`));
  const before = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  remember("OPEN_SECOND_BRAIN_CONFIG");
  const harness = mcpHarness(mkTemp, { brain: false, config: "agent_name: config-agent\n" });
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = harness.configPath;
  resets.push(() => {
    if (before === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
    else process.env["OPEN_SECOND_BRAIN_CONFIG"] = before;
  });
  return { harness, store: made };
}

describe("the stored agent of the four writers", () => {
  test("brain_topic writes the token caller's agent", async () => {
    const { harness, store: made } = harnessFixture("token");
    const response = await withToolCall("brain_topic token", () =>
      harness.server.handleRequest(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "brain_topic",
            arguments: { action: "create", title: "Token topic", scope: "personal" },
          },
        },
        { agent: "token-agent", via: "token" },
      ),
    );
    expect(response?.error).toBeUndefined();
    const create = records(made.root).find(
      (r) => r.kind === "topic-create" && r.body["title"] === "Token topic",
    );
    expect(create?.agent).toBe("token-agent");
  });

  test("brain note --agent with a topic stores the explicit agent", async () => {
    const e = topicsFixture("o2b-topics-char-note-cli-");
    runTopicAction(
      { action: "create", title: "Cli topic", scope: "personal", private: false },
      { configPath: e.configPath, agent: "seed-agent" },
    );
    const r = await runCli(
      ["brain", "note", "cli progress", "--agent", "cli-agent", "--topic", "Cli topic", "--json"],
      { env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath }, cwd: e.parent },
    );
    expect({ code: r.returncode, stderr: r.stderr }).toEqual({ code: 0, stderr: "" });
    const parsed = JSON.parse(r.stdout) as {
      agent: string;
      topic?: { attached: boolean; note: string };
    };
    expect(parsed.agent).toBe("cli-agent");
    expect(parsed.topic).toMatchObject({ attached: true });
    const all = records(e.storeRoot);
    expect(
      all.find((record) => record.kind === "assign" && record.body["record"] === parsed.topic?.note)
        ?.agent,
    ).toBe("cli-agent");
    expect(
      all.find(
        (record) =>
          record.kind === "log-event" &&
          record.body["event_type"] === "note" &&
          JSON.stringify(record.body["body"]).includes("cli progress"),
      )?.agent,
    ).toBe("cli-agent");
  });

  test("brain_note through mcpHarness with a topic stores the agent", async () => {
    const { harness, store: made } = harnessFixture("note-tool");
    runTopicAction(
      { action: "create", title: "Tool topic", scope: "personal", private: false },
      { configPath: harness.configPath, agent: "seed-agent" },
    );
    const outcome = await harness.call("brain_note", {
      text: "tool progress",
      agent: "tool-agent",
      topic: "Tool topic",
    });
    expect(outcome.isError).toBe(false);
    const structured = outcome.structured as {
      agent: string;
      topic?: { attached: boolean; note: string };
    };
    expect(structured.agent).toBe("tool-agent");
    expect(structured.topic).toMatchObject({ attached: true });
    const all = records(made.root);
    expect(
      all.find((r) => r.kind === "assign" && r.body["record"] === structured.topic?.note)?.agent,
    ).toBe("tool-agent");
  });

  test("o2b topic --config naming another agent_name stores the configured agent of the base", async () => {
    const e = topicsFixture("o2b-topics-char-config-");
    const other = join(e.parent, "other-config.yaml");
    writeFileSync(
      other,
      `vault: ${e.vault}\nstore_root: ${e.storeRoot}\ndevice_id: dev-a\nagent_name: other-agent\n`,
    );
    const r = await runCli(
      ["topic", "create", "Other config topic", "--scope", "personal", "--config", other, "--json"],
      { env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath }, cwd: e.parent },
    );
    expect(r.returncode).toBe(0);
    const create = records(e.storeRoot).find(
      (rec) => rec.kind === "topic-create" && rec.body["title"] === "Other config topic",
    );
    expect(create?.agent).toBe("env-agent");
  });
});

describe("the undo commands of the planning report", () => {
  function planWithConfig(configPath?: string): TopicPlanningReport {
    const fx = (f = closedFixture());
    for (let i = 0; i < 5; i++) {
      fx.nextDay();
      fx.held(`Shard compaction keeps monthly shard files small ${i}`, {
        session: `s${i % 3}`,
      });
    }
    answerClosedQuestions(fx.a, undefined, { now: fx.now });
    return runTopicPlanning(fx.a, {
      agent: "dream",
      now: fx.now,
      ...(configPath !== undefined ? { configPath } : {}),
    });
  }

  test("without a configuration path the undo names no --config", () => {
    const report = planWithConfig();
    expect(report.status).toBe("planned");
    if (report.status !== "planned") return;
    expect(report.created).toHaveLength(1);
    const created = report.created[0]!;
    expect(created.undo).toBe(`o2b topic undo ${created.record}`);
  });

  test("with a configuration path the undo names that --config", () => {
    const configPath = join(mkTemp("o2b-topics-char-cfg-"), "config.yaml");
    const report = planWithConfig(configPath);
    expect(report.status).toBe("planned");
    if (report.status !== "planned") return;
    expect(report.created).toHaveLength(1);
    const created = report.created[0]!;
    expect(created.undo).toBe(`o2b topic undo ${created.record} --config ${shellWord(configPath)}`);
  });
});

describe("topic review, digest, resource and brief on a standing merge verdict", () => {
  async function mergeFixture(): Promise<{ fx: ClosedFixture; a: string; b: string }> {
    const fx = (f = closedFixture());
    const a = fx.seedTopic("Shard compaction window tuning");
    const b = fx.seedTopic("Shard compaction window settings");
    fx.tune("topic_same", { same_min: 0.7 });
    await ask(
      fx,
      "topic_same:enforce",
      new FakeDecisionProvider({
        answer: (id) => (id.startsWith("pair_") ? "same" : undefined),
        probability: 0.9,
      }),
    );
    plan(fx);
    return { fx, a, b };
  }

  test("topic review answers the judged same merge", async () => {
    const { fx } = await mergeFixture();
    const review = await runCli(["topic", "review", "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: fx.configPath },
      cwd: fx.vault,
    });
    expect(review.returncode).toBe(0);
    const parsed = JSON.parse(review.stdout) as {
      merges: Array<{ topics: string[]; judged?: string }>;
    };
    expect(parsed.merges[0]?.judged).toBe("same");
  });

  test("the digest verb, the digest resource and the brief view carry the ## Topics section", async () => {
    const { fx, a, b } = await mergeFixture();
    const envFor = { OPEN_SECOND_BRAIN_CONFIG: fx.configPath, VAULT_DIR: fx.vault };
    const digest = await runCli(["brain", "digest", "--vault", fx.vault], {
      env: envFor,
      cwd: fx.vault,
    });
    expect(digest.returncode).toBe(0);
    expect(digest.stdout).toContain("## Topics");
    expect(digest.stdout).toContain("A decision model judged them the same subject.");
    expect(digest.stdout).toContain(`o2b topic merge ${b} --into ${a}`);

    remember("OPEN_SECOND_BRAIN_CONFIG");
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = fx.configPath;
    const harness = mcpHarness(mkTemp, { brain: false, config: "agent_name: config-agent\n" });
    const resource = await harness.request("resources/read", { uri: "o2b://digest/latest" });
    expect(resource.error).toBeUndefined();
    const text = ((resource.result as { contents?: Array<{ text?: string }> }).contents?.[0]
      ?.text ?? "") as string;
    expect(text).toContain("## Topics");
    expect(text).toContain("A decision model judged them the same subject.");

    const brief = await harness.call("brain_brief", { view: "digest", format: "markdown" });
    expect(brief.isError).toBe(false);
    expect(JSON.stringify(brief.structured ?? brief.text)).toContain("## Topics");

    // Without a server configuration file the resource reads the same section.
    (harness.server as unknown as { configPath: string | null }).configPath = null;
    const without = await harness.request("resources/read", { uri: "o2b://digest/latest" });
    expect(without.error).toBeUndefined();
    const withoutText = ((without.result as { contents?: Array<{ text?: string }> }).contents?.[0]
      ?.text ?? "") as string;
    expect(withoutText).toContain("## Topics");
    expect(withoutText).toContain("A decision model judged them the same subject.");
  });
});

describe("a milestone completion through the board", () => {
  test("completes the milestone in the configured store and records its done", () => {
    env = makeStoreEnv("o2b-topics-char-milestone-");
    writeSource(env.vault);
    const topic = seedTopic("Board milestone", "project:app");
    seedMilestone(topic, "m1", "Ship it");
    const identity = `milestone:${topic}/m1`;
    expect(
      completeItem(env.vault, identity, {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
      }),
    ).toBe("done");
    const handle = openStore({ root: env.storeRoot, device: "dev-a" });
    const item = readTopicsOf(handle)
      .fold.topics.get(topic)
      ?.items.find((i) => i.id === "m1");
    expect(item?.done).toBeDefined();
  });
});
