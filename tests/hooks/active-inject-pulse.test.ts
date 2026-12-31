/**
 * The session start context carries the pulse block of the session's
 * group (design D11; spec `pulse-session` "The session start context
 * carries the group's board", "The block survives a compaction", "The
 * session block stays within its budget", "The block is charged before
 * the heads and the pinned context"): after the scoped rules and before
 * the topic heads, inside the untrusted fence, charged before the heads
 * and the pinned context are sized; nothing at all without a group or a
 * store, and, on an empty board, the block with the turn reminder only
 * (change pulse-notices, design D11).
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { HOST_CONTEXT_CEILING_CHARS } from "../../hooks/lib/host-context-ceiling.ts";
import { PULSE_STREAM } from "../../src/core/pulse/constants.ts";
import { PULSE_NOTICE_RULE } from "../../src/core/pulse/notice-rule.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { newUlid } from "../../src/core/store/ulid.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { homeEnv } from "../helpers/platform.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";
import { TEST_DEVICE_ID } from "../helpers/test-vault.ts";
import { appendForeignItem } from "../core/pulse/fixtures/foreign-item.ts";
import { homeConfig, linkProject } from "../helpers/link-project.ts";
import { storeSetting } from "../helpers/pinned-note.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "hooks",
  "active-inject.ts",
);

let parent: string;
let vault: string;
let storeRoot: string;
let projectDir: string;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-hook-pulse-"));
  vault = join(parent, "vault");
  storeRoot = join(parent, "store");
  projectDir = join(parent, "work", "o2b");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(join(parent, "home"), { recursive: true });
  linkProject(projectDir, vault, homeConfig(join(parent, "home")));
  writeFileSync(join(vault, "Brain", "active.md"), "Memory body line.\n");
});

afterEach(async () => {
  await waitForSelfHealChildren(vault);
  rmSync(parent, { recursive: true, force: true });
});

async function runHook(payload: unknown, env: Record<string, string> = {}): Promise<string> {
  const proc = Bun.spawn(["bun", "run", HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(join(parent, "home")),
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      VAULT_DIR: vault,
      OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
      O2B_DEVICE_ID: TEST_DEVICE_ID,
      ...lingerGuardEnv(),
      ...env,
    },
  });
  proc.stdin.write(JSON.stringify(payload));
  await proc.stdin.end();
  const [stdout] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  expect(await proc.exited).toBe(0);
  return stdout;
}

function injected(stdout: string): string {
  return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;
}

const start = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  hook_event_name: "SessionStart",
  source: "startup",
  session_id: "pulse-session-1",
  cwd: projectDir,
  ...extra,
});

function ensureStore(): void {
  // An earlier seeding in this test created it; any other failure of the
  // initialisation surfaces here instead of later, in a confusing place.
  if (existsSync(storeRoot)) return;
  initStore({ root: storeRoot });
}

/** `count` open items of `project`, each with a summary of about `length` characters. */
function seedItems(count: number, project = "o2b", length = 60): void {
  ensureStore();
  const store = openStore({ root: storeRoot, device: TEST_DEVICE_ID });
  const claim = newUlid(Date.now());
  appendRecord(store, {
    partition: "shared",
    stream: PULSE_STREAM,
    kind: "pulse-slot",
    agent: "seed",
    body: { ref: claim, slot: 1, replaces: null, authority: "agent" },
  });
  for (let i = 0; i < count; i++) {
    appendRecord(store, {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: "pulse-item",
      agent: "seed",
      body: {
        ref: newUlid(Date.now()),
        claim,
        n: i + 1,
        project,
        kind: "question",
        summary: `Question ${i} for the owner: ${"which way should it go ".repeat(10)}`.slice(
          0,
          length,
        ),
        details: null,
        waiting: "blocked",
        meanwhile: null,
        deadline: null,
        key: null,
        session: null,
        authority: "agent",
      },
    });
  }
}

function seedTopics(count: number): void {
  ensureStore();
  const store = openStore({ root: storeRoot, device: TEST_DEVICE_ID });
  for (let i = 0; i < count; i++) {
    appendRecord(store, {
      partition: "shared",
      stream: "topics",
      kind: "topic-create",
      agent: "seed",
      topic: newUlid(Date.UTC(2026, 10, 1) + i * 1000),
      body: { authority: "agent", title: `Topic number ${i}`, scope: "project:o2b" },
    });
  }
}

function writeScopedRules(count: number): void {
  const scoped = join(vault, "Brain", "standing-rules", "project");
  mkdirSync(scoped, { recursive: true });
  writeFileSync(
    join(scoped, "o2b.md"),
    Array.from({ length: count }, (_, i) => `- Project rule ${i}: run the full gate.`).join("\n"),
  );
}

/** The fenced block of `origin` in the context, or "" without one. */
function fencedBlock(context: string, origin: string): string {
  const match = new RegExp(
    `<untrusted_source origin="${origin}">[\\s\\S]*?</untrusted_source>`,
  ).exec(context);
  return match === null ? "" : match[0];
}

describe("the pulse block at session start", () => {
  test("sits after the scoped rules and before the topic heads, inside the untrusted fence", async () => {
    writeScopedRules(3);
    seedTopics(2);
    seedItems(2);
    const context = injected(await runHook(start()));
    const block = fencedBlock(context, "pulse-board");
    expect(block).toContain("Pulse board, project o2b: 2 open, 0 answered, 0 notices, 0 stale.");
    expect(block).toContain("=1 question blocked: Question 0 for the owner");
    const scoped = context.indexOf("Project rule 0");
    const pulse = context.indexOf('<untrusted_source origin="pulse-board">');
    const heads = context.indexOf('<untrusted_source origin="topic-heads">');
    expect(scoped).toBeGreaterThanOrEqual(0);
    expect(heads).toBeGreaterThan(0);
    expect(scoped).toBeLessThan(pulse);
    expect(pulse).toBeLessThan(heads);
  });

  test("a start after a compaction carries the block, and PostCompact prints nothing", async () => {
    seedItems(1);
    const context = injected(await runHook(start({ source: "compact" })));
    expect(fencedBlock(context, "pulse-board")).toContain("project o2b: 1 open");
    const post = await runHook({
      hook_event_name: "PostCompact",
      session_id: "s",
      cwd: projectDir,
    });
    expect(post.trim()).toBe("");
  });

  test("near the host's ceiling the payload fits with the block in it and the memory cut", async () => {
    writeFileSync(
      join(vault, "Brain", "active.md"),
      [
        "# Active Brain Preferences",
        "",
        "## Confirmed (300)",
        "",
        ...Array.from(
          { length: 300 },
          (_, i) =>
            `- \`pref-confirmed-${i}\` — Rule ${i}: ${"keep the claims sourced ".repeat(6)}`,
        ),
      ].join("\n"),
    );
    writeFileSync(
      join(vault, "Brain", "standing-rules.md"),
      Array.from({ length: 80 }, (_, i) => `- Standing rule ${i}: never skip the review.`).join(
        "\n",
      ),
    );
    writeScopedRules(60);
    seedItems(3, "o2b", 200);
    const context = injected(await runHook(start()));
    expect(context.length).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
    expect(fencedBlock(context, "pulse-board")).toContain("project o2b: 3 open");
    expect(context).toContain("Injection truncated to budget");
  });

  test("with a block the heads and the pinned context get the smaller caps", async () => {
    ensureStore();
    // A pinned note lives on the store, where the settings are records too.
    switchDevice(storeRoot, TEST_DEVICE_ID);
    for (const [key, value] of [
      ["brain.active.inject_budget_chars", 3000],
      ["brain.active.pinned_max_chars", 1500],
      ["brain.active.topic_heads_max_chars", 1500],
    ] as const) {
      storeSetting(storeRoot, key, value, TEST_DEVICE_ID);
    }
    appendRecord(openStore({ root: storeRoot, device: TEST_DEVICE_ID }), {
      partition: "private",
      stream: "events",
      kind: "pinned-project-set",
      agent: "seed",
      body: {
        authority: "agent",
        project: "o2b",
        origin: null,
        content: "pinned context words ".repeat(400),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    seedTopics(40);
    const before = injected(await runHook(start()));
    const without = fencedBlock(before, "pinned-context");
    const headsWithout = fencedBlock(before, "topic-heads");
    seedItems(3, "o2b", 120);
    const context = injected(await runHook(start()));
    const pulse = fencedBlock(context, "pulse-board");
    const pinned = fencedBlock(context, "pinned-context");
    const heads = fencedBlock(context, "topic-heads");
    expect(pulse).not.toBe("");
    expect(without.length).toBeGreaterThan(0);
    expect(pinned.length).toBeGreaterThan(0);
    expect(pinned.length).toBeLessThan(without.length);
    // The topic heads are charged for the block too.
    expect(headsWithout.length).toBeGreaterThan(0);
    expect(heads.length).toBeLessThan(headsWithout.length);
  });

  test("a start over a due archive and a displaced item appends nothing", async () => {
    seedItems(2);
    const store = openStore({ root: storeRoot, device: TEST_DEVICE_ID });
    const first = readStreamRecords(storeRoot, "shared", { stream: PULSE_STREAM }).records.find(
      (r) => r.kind === "pulse-item",
    )!;
    // Item 1 closed, kept until yesterday: an archive record is due.
    appendRecord(store, {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: "pulse-state",
      agent: "seed",
      body: {
        ref: newUlid(Date.now()),
        item: first.body["ref"],
        round: 1,
        state: "done",
        answer: null,
        keep_until: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
        checkpoint: null,
        authority: "agent",
      },
    });
    // dev-b numbered an item under a claim of slot 1 it lost: a renumbering is due.
    appendForeignItem(openStore({ root: storeRoot, device: "dev-b" }), {
      project: "o2b",
      summary: "From dev-b",
    });
    const count = () =>
      readStreamRecords(storeRoot, "shared", { stream: PULSE_STREAM }).records.length;
    const before = count();
    expect(fencedBlock(injected(await runHook(start())), "pulse-board")).toContain("project o2b");
    expect(count()).toBe(before);
  });

  test("no items, no group or no store: the block follows the rule of D11", async () => {
    const absent = { OPEN_SECOND_BRAIN_STORE_ROOT: join(parent, "absent-store") };
    // No store: no block at all.
    const withoutStore = injected(await runHook(start(), absent));
    expect(withoutStore).not.toContain('origin="pulse-board"');
    ensureStore();
    // No items: the block carries the turn reminder (change pulse-notices,
    // D11) and nothing else of the board.
    const empty = injected(await runHook(start()));
    expect(empty).toContain('origin="pulse-board"');
    expect(empty).toContain(PULSE_NOTICE_RULE.footer);
    expect(empty).not.toContain("=1 ");
    // Items of another group: the session's board stays empty, the same block.
    seedItems(2, "beta");
    expect(injected(await runHook(start()))).toBe(empty);
    // A file system root names the Outside projects group: its empty board
    // carries the reminder; with no store, no block.
    const noGroup = start({ cwd: parse(parent).root });
    const outside = injected(await runHook(noGroup));
    expect(outside).toContain("project Outside projects");
    expect(outside).toContain(PULSE_NOTICE_RULE.footer);
    expect(injected(await runHook(noGroup, absent))).not.toContain('origin="pulse-board"');
  });
});
