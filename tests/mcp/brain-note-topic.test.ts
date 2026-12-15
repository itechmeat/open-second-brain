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
import { attachNoteToTopic, planNoteTopic } from "../../src/core/topics/note-topic.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { FEEDBACK_TOOLS } from "../../src/mcp/brain/feedback-tools.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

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
    protectToOwner: restrictToOwner,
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

/** The id of a note written with `text` and attached to the topic "Sync engine rewrite". */
async function attach(text: string): Promise<string> {
  return ((await call({ text, topic: "Sync engine rewrite" }))["topic"] as Answer)[
    "note"
  ] as string;
}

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

/** A call as the server runs a remote caller's tools/call: below local reach. */
const remote = (args: Answer): Promise<Answer> => withPrivateWithheld(true, () => call(args));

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

  test("a private note joins a shared topic in private: neither its id nor its topic reaches shared", async () => {
    const topic = create("Sync engine rewrite", "project:atlas");
    const answer = await call({
      text: "Public progress <private>codename</private>",
      topic: "Sync engine rewrite",
    });
    expect((answer["topic"] as Answer)["attached"]).toBe(true);
    const noteId = (answer["topic"] as Answer)["note"] as string;
    const topicsIn = (partition: string) =>
      readPartition(join(env.storeRoot, partition))
        .filter((s) => s.stream === "topics")
        .flatMap((s) => s.records)
        .filter((r) => r.kind === "assign");
    expect(JSON.stringify(topicsIn("shared"))).not.toContain(noteId);
    expect(topicsIn("private").map((r) => [r.topic, r.body["record"]])).toEqual([[topic, noteId]]);
    // This machine still sees the note in its topic.
    expect(readTopics(env.configPath).fold.assignments.get(noteId)).toBe(topic);
    // A public note still joins it in shared.
    const plain = await call({ text: "Public progress only", topic: "Sync engine rewrite" });
    const shared = (plain["topic"] as Answer)["note"] as string;
    expect(topicsIn("shared").map((r) => r.body["record"])).toEqual([shared]);
  });

  test("an unassign or a split of a private note on a shared topic stays private; a public one stays shared", async () => {
    const topic = create("Sync engine rewrite", "project:atlas");
    const other = create("Offline mode", "project:atlas");
    const secret = await attach("Progress <private>codename</private>");
    const moved = await attach("More progress <private>codename</private>");
    const plain = await attach("Public progress only");
    const sharedTopics = () =>
      JSON.stringify(
        readPartition(join(env.storeRoot, "shared"))
          .filter((s) => s.stream === "topics")
          .flatMap((s) => s.records),
      );
    const run = (input: Record<string, unknown>) =>
      runTopicAction(input as never, { configPath: env.configPath });
    run({ action: "unassign", topic, record: secret });
    run({ action: "split", topic, into: other, records: [moved] });
    expect(sharedTopics()).not.toContain(secret);
    expect(sharedTopics()).not.toContain(moved);
    const fold = readTopics(env.configPath).fold;
    expect(fold.assignments.get(secret) ?? null).toBeNull();
    expect(fold.assignments.get(moved)).toBe(other);
    // A held record this machine no longer has: its private assignment keeps the removal private.
    const gone = "01JZZZZZZZZZZZZZZZZZZZZZZZ";
    appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
      partition: "private",
      stream: "topics",
      kind: "assign",
      agent: "claude",
      topic,
      body: { authority: "agent", record: gone },
    });
    run({ action: "unassign", topic, record: gone });
    expect(sharedTopics()).not.toContain(gone);
    // A public note's removal stays shared.
    run({ action: "unassign", topic, record: plain });
    const unassigns = readPartition(join(env.storeRoot, "shared"))
      .filter((s) => s.stream === "topics")
      .flatMap((s) => s.records)
      .filter((r) => r.kind === "unassign")
      .map((r) => r.body["record"]);
    expect(unassigns).toEqual([plain]);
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
          version: "2.6.3",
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

describe("brain_note with a topic: reach, no vault, a failed attachment", () => {
  test("a remote caller sees no private topic and no private region in the refusal", async () => {
    runTopicAction(
      { action: "create", title: "Secret merger", scope: "personal", private: true },
      { configPath: env.configPath },
    );
    create("Plan <private>codename</private>", "personal");
    create("Public roadmap", "personal");
    ctx = { ...ctx, reach: TRANSPORT_REACH.remote };
    const notes = logNotes();
    const err = await refusal(remote({ text: "x", topic: "nonexistent" }));
    expect(err.message).toContain("public-roadmap (Public roadmap)");
    for (const hidden of ["Secret merger", "secret-merger", "codename"]) {
      expect(err.message).not.toContain(hidden);
    }
    const named = await refusal(remote({ text: "x", topic: "Secret merger" }));
    expect(named.message).not.toContain("Secret merger (");
    expect(logNotes()).toBe(notes);
  });

  test("a machine with no vault still names the project and attaches the note", async () => {
    const topic = create("Sync engine rewrite", "project:atlas");
    ctx = { ...ctx, vaultOrNull: null };
    const answer = await call({ text: "Store-only note", topic: "Sync engine rewrite" });
    expect(answer["topic"]).toMatchObject({ attached: true, id: topic });
  });

  test("the answer names the note, attached or not, so it can be assigned without a second note", async () => {
    const topic = create("Sync engine rewrite", "project:atlas");
    const answer = await call({ text: "Named note", topic: "Sync engine rewrite" });
    const joined = answer["topic"] as Answer;
    const fold = readTopics(env.configPath).fold;
    expect(fold.assignments.get(joined["note"] as string)).toBe(topic);
    const plan = planNoteTopic("Sync engine rewrite", "atlas", env.configPath);
    const gone = { ...plan, topic: { ...plan.topic, id: "01JZZZZZZZZZZZZZZZZZZZZZZZ" } };
    const failed = attachNoteToTopic(gone, "01JNOTE0000000000000000000", {
      configPath: env.configPath,
    });
    expect(failed).toMatchObject({ attached: false, note: "01JNOTE0000000000000000000" });
  });

  test("a topic merged away between the plan and the attachment: the answer names where the note went", async () => {
    const planned = create("Sync engine rewrite", "project:atlas");
    const home = create("Sync engine", "project:atlas");
    const plan = planNoteTopic("Sync engine rewrite", "atlas", env.configPath);
    // Another process merges the planned topic before the note is attached.
    runTopicAction({ action: "merge", topic: planned, into: home }, { configPath: env.configPath });
    const seeded = await call({ text: "A note for the merged topic" });
    expect(seeded["topic"]).toBeUndefined();
    const notes = readPartition(join(env.storeRoot, "shared"))
      .filter((s) => s.stream === "log")
      .flatMap((s) => s.records);
    const record = notes.at(-1)!.id;
    const outcome = attachNoteToTopic(plan, record, { configPath: env.configPath });
    expect(readTopics(env.configPath).fold.assignments.get(record)).toBe(home);
    expect(outcome).toMatchObject({
      attached: true,
      id: home,
      name: "sync-engine",
      title: "Sync engine",
    });
  });
});
