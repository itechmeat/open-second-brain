/**
 * A server started for one vault while its configuration names another:
 * a topic or a pulse item written through it stops while the served vault
 * is frozen, as every other write of that server does, and goes on once it
 * is not.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { openTopics } from "../../src/core/topics/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { markerOperation } from "../helpers/store-migration-site.ts";

const { bootstrapBrain } = await openInstall().brain();

const TITLE = "Sync engine rewrite";

let env: StoreEnv;
let served: string;

beforeEach(() => {
  env = makeStoreEnv("o2b-topic-served-", { legacyTree: false });
  served = join(env.parent, "served");
  mkdirSync(served);
  bootstrapBrain(served, { configPath: env.configPath, ...markerOperation(env.configPath) });
});
afterEach(() => env.cleanup());

const freeze = () =>
  openPolicy({
    vault: served,
    configPath: env.configPath,
    deviceProvider: () => "test-device",
  }).freeze();
const freezeServed = async () =>
  (await freeze()).freezeVault({ agent: "@operator", reason: "maintenance" });
const unfreezeServed = async () => (await freeze()).unfreezeVault({ agent: "@operator" });

const titles = () =>
  readStreamRecords(env.storeRoot, "shared", { stream: "topics" }).records.map(
    (record) => record.body["title"],
  );

test("brain_topic writes nothing while the vault of its server is frozen", async () => {
  const server = new MCPServer(
    { vault: served, configPath: env.configPath },
    { reach: TRANSPORT_REACH.local },
  );
  const create = () =>
    server.callTool("brain_topic", { action: "create", title: TITLE, scope: "project:atlas" });
  await freezeServed();
  await expect(create()).rejects.toThrow(/frozen/);
  expect(titles()).toEqual([]);
  // Reading goes on, and so does writing once the stop is lifted.
  await server.callTool("brain_topic", { action: "list" });
  await unfreezeServed();
  await create();
  expect(titles()).toEqual([TITLE]);
});

test("brain_pulse writes nothing while the vault of its server is frozen", async () => {
  const workspaceDir = join(env.parent, "work", "atlas");
  mkdirSync(join(workspaceDir, ".git"), { recursive: true });
  const server = new MCPServer(
    { vault: served, configPath: env.configPath },
    { reach: TRANSPORT_REACH.local, workspaceDir },
  );
  const raised = () =>
    readStreamRecords(env.storeRoot, "shared", { stream: "pulse" }).records.filter(
      (r) => r.kind === "pulse-raise",
    ).length;
  const raise = () =>
    server.callTool("brain_pulse", {
      op: "write",
      changes: [
        {
          action: "raise",
          kind: "notice",
          summary: "The copy is made",
          change_text: "The copy of the notes is made.",
          spoken_text: "The copy of the notes is made.",
        },
      ],
    });
  await freezeServed();
  await expect(raise()).rejects.toThrow(/frozen/);
  expect(raised()).toBe(0);
  await unfreezeServed();
  await raise();
  expect(raised()).toBe(1);
});

test("a note is not attached while the vault of its server is frozen", async () => {
  const { configPath } = env;
  const { runTopicAction } = await openTopics().actions();
  const { attachNoteToTopic, planNoteTopic } = await openTopics().note();
  runTopicAction({ action: "create", title: TITLE, scope: "project:atlas" }, { configPath });
  const plan = planNoteTopic(TITLE, "atlas", configPath);
  const note = appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "log",
    kind: "log-event",
    agent: "claude",
    body: { event_type: "note", timestamp: "2026-12-22T10:00:00Z", body: { text: "A step" } },
  }).record.id;
  const attach = () => attachNoteToTopic(plan, note, { configPath, servedVault: served });
  await freezeServed();
  const outcome = attach();
  expect(outcome).toMatchObject({ attached: false, reason: expect.stringMatching(/frozen/) });
  await unfreezeServed();
  expect(attach().attached).toBe(true);
});
