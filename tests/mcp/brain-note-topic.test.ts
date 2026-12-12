/**
 * `brain_note` with `topic` (change topics-by-project, advice section 2):
 * the working agent grows the topics of its own project. A note that names
 * an open topic of the caller's project joins it at once with the agent's
 * authority and moves its activity (a dormant topic wakes); a name that is
 * no open topic of that project writes nothing, lists the open topics and
 * creates none.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { readPartition } from "../../src/core/store/state-digest.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { runTopicAction } from "../../src/core/topics/actions.ts";
import { readTopics } from "../../src/core/topics/read.ts";
import { FEEDBACK_TOOLS } from "../../src/mcp/brain/feedback-tools.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

let env: StoreEnv;
let ctx: ServerContext;
let workspace: string;

/** A repository whose remote names project `atlas`, under the fixture's parent. */
function atlasCheckout(parent: string): string {
  const dir = join(parent, "work", "atlas-checkout");
  mkdirSync(join(dir, ".git"), { recursive: true });
  writeFileSync(join(dir, ".git", "config"), '[remote "origin"]\n\turl = git@h:o/atlas.git\n');
  return dir;
}

beforeEach(() => {
  env = makeStoreEnv("o2b-note-topic-", { legacyTree: false });
  workspace = atlasCheckout(env.parent);
  ctx = {
    vault: env.vault,
    configPath: env.configPath,
    repoRoot: null,
    agentName: "claude",
    reach: TRANSPORT_REACH.local,
    ruleScope: { workspaceDir: workspace, harness: "claude-code" },
  };
});
afterEach(() => env.cleanup());

const note = FEEDBACK_TOOLS.find((t) => t.name === "brain_note")!.handler;
type Answer = Record<string, unknown>;
const call = async (args: Answer): Promise<Answer> => (await note(ctx, args)) as Answer;

function create(title: string, scope: string): string {
  return runTopicAction(
    { action: "create", title, scope, private: false },
    { configPath: env.configPath },
  )["topic"] as string;
}

function logNotes(): number {
  return ["shared", "private"]
    .flatMap((p) => readPartition(join(env.storeRoot, p)))
    .filter((s) => s.stream === "log")
    .flatMap((s) => s.records)
    .filter((r) => r.body["event_type"] === "note").length;
}

async function refusal(pending: Promise<unknown>): Promise<MCPError> {
  try {
    await pending;
  } catch (err) {
    if (err instanceof MCPError) return err;
    throw err;
  }
  throw new Error("expected a refusal");
}

describe("brain_note with a topic", () => {
  test("a note naming an open topic of the caller's project joins it at once", async () => {
    const topic = create("Sync engine rewrite", "project:atlas");
    const before = readTopics(env.configPath).fold.topics.get(topic)!.updatedAt;
    const answer = await call({
      text: "Chose CRDT merge for the sync engine",
      topic: "Sync engine rewrite",
    });
    const joined = answer["topic"] as Answer;
    expect(joined).toMatchObject({ attached: true, id: topic, name: "sync-engine-rewrite" });
    const fold = readTopics(env.configPath).fold;
    const assigned = [...fold.assignments].filter(([, t]) => t === topic);
    expect(assigned.length).toBe(1);
    expect(fold.topics.get(topic)!.updatedAt).toBeGreaterThanOrEqual(before);
    // The agent's authority, never the owner's.
    const assign = readPartition(join(env.storeRoot, "shared"))
      .filter((s) => s.stream === "topics")
      .flatMap((s) => s.records)
      .find((r) => r.kind === "assign")!;
    expect(assign.body["authority"]).toBe("agent");
    expect(assign.body["record"]).toBe(assigned[0]![0]);
  });

  test("an unknown name writes nothing, lists the project's open topics and creates no topic", async () => {
    create("Sync engine rewrite", "project:atlas");
    create("Billing export", "project:other");
    const notes = logNotes();
    const topics = readTopics(env.configPath).fold.topics.size;
    const err = await refusal(call({ text: "Something else", topic: "Brand new feature" }));
    expect(err.message).toContain("names no open topic of project atlas");
    expect(err.message).toContain("sync-engine-rewrite (Sync engine rewrite)");
    expect(err.message).not.toContain("Billing export");
    expect(logNotes()).toBe(notes);
    expect(readTopics(env.configPath).fold.topics.size).toBe(topics);
    // Another project's topic is not the caller's to name.
    const other = await refusal(call({ text: "x", topic: "Billing export" }));
    expect(other.message).toContain("names no open topic of project atlas");
  });

  test("a dormant topic wakes when a note joins it", async () => {
    const topic = create("Offline mode", "project:atlas");
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    appendRecord(store, {
      partition: "shared",
      stream: "topics",
      kind: "topic-dormant",
      agent: "open-second-brain-repair",
      topic,
      body: {
        authority: "product",
        quiet_since: "2026-01-01",
        repair: {
          rule: "topics-by-project",
          version: "2.7.0",
          run: "r",
          key: "k",
          target: `topic:${topic}`,
        },
      },
    });
    expect(readTopics(env.configPath).fold.topics.get(topic)!.status).toBe("dormant");
    const answer = await call({ text: "Back on offline mode", topic: "offline-mode" });
    expect((answer["topic"] as Answer)["attached"]).toBe(true);
    expect(readTopics(env.configPath).fold.topics.get(topic)!.status).toBe("active");
  });

  test("without a topic the answer is what it was, and outside a project only personal topics count", async () => {
    const plain = await call({ text: "Plain note" });
    expect(plain["topic"]).toBeUndefined();
    create("Sync engine rewrite", "project:atlas");
    const outside = join(env.parent, "outside");
    mkdirSync(outside, { recursive: true });
    ctx = { ...ctx, ruleScope: { workspaceDir: outside, harness: "claude-code" } };
    const err = await refusal(call({ text: "x", topic: "Sync engine rewrite" }));
    expect(err.message).toContain("names no open topic of the personal scope");
  });
});
