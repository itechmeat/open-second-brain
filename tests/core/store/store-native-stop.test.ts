/**
 * A freeze and a held migration gate stop every content write of a brain
 * that keeps its pages, also of the writers whose records live in the
 * store on every machine: topics, cards, placements, milestones, the
 * board's and the topics' part of a pass, the pulse board, the subjects of
 * rules and the content repairs. Each is refused with the error the vault
 * guard gives a page write, before its first write.
 */
import { testBoard } from "../../helpers/board-dream.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { DreamPassStep } from "../../../src/core/dream/index.ts";
import { runBoardAction } from "../../../src/core/board/actions.ts";
import { boardDreamPassStep } from "../../../src/core/board/dream-step.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import { resetFreezeMarkerCache } from "../../../src/core/store/freeze-gate.ts";
import { assertVaultIdentityForWrite } from "../../../src/core/brain/vault-identity.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { holdMigrationGate, releaseMigrationGate } from "../../../src/core/migration-gate.ts";
import { openPulse, type PulseCaller } from "../../../src/core/pulse/index.ts";
import { readBackoffs } from "../../../src/core/repairs/local-state.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { assertStoreNativeWrite } from "../../../src/core/store/content-write-gates.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { testTopicOperations } from "../../helpers/topic-operations.ts";
import { topicDreamPassStep } from "../../../src/core/topics/dream-topic-step.ts";
import { LIFECYCLE_HOST } from "../../helpers/lifecycle-host.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { changedPaths, treeEntries } from "../../helpers/vault-digest.ts";
import { humanContext } from "../board/fixtures/actions.ts";
import { card, milestone, pledge, topic, writeSource } from "../board/fixtures/projection.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { withChangeText } from "../pulse/fixtures/change-text.ts";
import { fixture as leaked } from "../repairs/fixtures/leaked-test-samples.ts";
import { version } from "../repairs/fixtures/rule-subjects-follow-rules.ts";
import { append, repairsOn } from "../repairs/helpers.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const { adoptPulseGroup, movePulseItem, pulseWrite } = await openPulse().groups("call", "owner");
const { bootstrapBrain } = await openInstall().brain();
const { classifyRules } = await openRules().groups("subjects");
const { tombstone } = await openRules().lifecycle();

const RUN = "migrate-1";
const DAY_MS = 24 * 60 * 60 * 1000;

let env: StoreEnv;
let store: StoreHandle;
let restoreRepairs: () => void;

beforeEach(() => {
  restoreRepairs = repairsOn();
});
afterEach(() => {
  restoreRepairs();
  env.cleanup();
  resetFreezeMarkerCache();
});

function brain(options: { readonly switched?: boolean } = {}): void {
  env = makeStoreEnv("o2b-content-stop-", { legacyTree: options.switched !== true });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  writeSource(env.vault);
  if (options.switched === true) switchDevice(env.storeRoot);
}

/** The marker `o2b brain freeze` leaves on a brain that keeps its pages. */
function freeze(): void {
  const path = join(env.vault, "Brain", ".state", "frozen.json");
  mkdirSync(dirname(path), { recursive: true });
  const marker = { schema: 1, frozen_at: "2026-06-19T10:00:00Z", by: "a", device_id: "dev-a" };
  writeFileSync(path, JSON.stringify({ ...marker, reason: "a check" }));
}

const STOPS = [
  ["a freeze", freeze],
  ["a held migration gate", () => holdMigrationGate(env.vault, RUN)],
] as const;

function caught(fn: () => unknown): Error {
  try {
    fn();
  } catch (err) {
    return err as Error;
  }
  throw new Error("the write was not refused");
}

/** Everything of the brain on disk; a clock file is no content. */
const onDisk = (): Map<string, string> => treeEntries(env.parent);
const contentChanges = (before: Map<string, string>): string[] =>
  changedPaths(before, onDisk()).filter((path) => !/clock|\.lock/.test(path));

const human = { humanRequest: true } as const;
const act = (request: Record<string, unknown>): unknown =>
  runBoardAction(env.vault, request as never, humanContext());
const caller: PulseCaller = {
  project: { origin: "repository", name: "atlas", key: "atlas" },
  agent: "agent-1",
  session: null,
  authority: "agent",
};
const raise = (summary: string) =>
  pulseWrite(
    { view: PULSE_VIEW_OPERATIONS, caller, configPath: env.configPath },
    withChangeText({
      changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
    }),
  );
const pulseContext = () => ({
  agent: "owner",
  configPath: env.configPath,
  view: PULSE_VIEW_OPERATIONS,
});
const pass = (step: DreamPassStep, now: Date): unknown =>
  step.run({
    summary: {},
    opts: { now, place: testPlace(env.configPath) },
    vault: env.vault,
    store: configuredBoardStore(OWN_STORE),
    owned: true,
    stages: {},
    queue: null,
  } as never);
const leakedRule = REPAIR_RULES.find((rule) => rule.id === "leaked-test-samples")!;

/** One write of every writer, prepared while the brain is open. */
function writers(): Array<readonly [string, () => unknown]> {
  const slug = pledge(env.vault, "Send the draft", "2026-12-30");
  const first = card(env.vault, "Pay the rent");
  const second = card(env.vault, "Old card");
  const owner = topic("A house", "personal");
  milestone(owner, "m1", "the first step");
  const raised = raise("Which one?");
  const token = raised.status === "ok" ? String(raised.results[0]?.token) : "";
  append(store, [version("shared", "pref-short", "Answer in one line.")]);
  leaked.seed(store);
  const repaired = runRepairs({ store, rules: [leakedRule] });
  const later = new Date(Date.now() + 90 * DAY_MS);
  return [
    [
      "topic create",
      () =>
        runTopicAction(
          { action: "create", title: "New", scope: "personal", authority: "human" },
          human,
        ),
    ],
    [
      "topic status",
      () =>
        runTopicAction(
          { action: "status", topic: owner, status: "waiting", authority: "human" },
          human,
        ),
    ],
    [
      "card capture",
      () =>
        act({
          action: "capture",
          session: "s-1",
          items: [{ kind: "discovered", title: "Found thing", quote: "we found a thing" }],
        }),
    ],
    ["card note", () => act({ action: "note", id: first, progress: "half done" })],
    ["card close", () => act({ action: "close", id: second })],
    ["pledge placement", () => act({ action: "move", id: `pledge:${slug}`, column: "doing" })],
    ["pledge close", () => act({ action: "close", id: `pledge:${slug}` })],
    ["milestone close", () => act({ action: "close", id: `milestone:${owner}/m1` })],
    [
      "the board's part of a pass",
      () => pass(boardDreamPassStep(testBoard(env.configPath)), later),
    ],
    ["the topics' part of a pass", () => pass(topicDreamPassStep(testTopicOperations), later)],
    ["pulse raise", () => raise("Another?")],
    ["pulse move", () => movePulseItem(store, token, "outside", pulseContext())],
    ["pulse adopt", () => adoptPulseGroup(store, "old", "outside", pulseContext())],
    [
      "rule subject",
      () =>
        classifyRules([{ preference: "pref-short", about: "environment" }], {
          agent: "owner",
          authority: "human",
          now: new Date(),
          configPath: env.configPath,
        }),
    ],
    [
      "repair undo",
      () =>
        undoRepairs(store, { run: repaired.runId }, { agent: "owner", configPath: env.configPath }),
    ],
  ];
}

describe("a brain that keeps its pages", () => {
  for (const [name, stop] of STOPS) {
    test(`${name} refuses every store writer as it refuses a page write, before anything is written`, () => {
      brain();
      const all = writers();
      stop();
      const page = caught(() => assertVaultIdentityForWrite(env.vault));
      const seen = all.map(([writer, write]) => {
        const before = onDisk();
        let outcome = "written";
        try {
          write();
        } catch (err) {
          const same = (err as Error).message === page.message;
          outcome = same
            ? (err as Error).name
            : `${(err as Error).name}: ${(err as Error).message}`;
        }
        return [writer, outcome, contentChanges(before)];
      });
      expect(seen).toEqual(all.map(([writer]) => [writer, page.name, []]));
    });

    test(`${name} fails a content repair and writes none of its records`, () => {
      brain();
      leaked.seed(store);
      stop();
      const page = caught(() => assertVaultIdentityForWrite(env.vault));
      const before = treeEntries(env.storeRoot);
      const report = runRepairs({ store, rules: [leakedRule], configPath: env.configPath });
      expect(report.results[0]).toMatchObject({ status: "failed", error: page.message, wrote: 0 });
      expect(changedPaths(before, treeEntries(env.storeRoot))).toEqual([]);
      // The rule did not fail: it owes its work, and repairs at once when the stop is lifted.
      expect(report.pending).toBe(true);
      expect(report.retryAt).toBeGreaterThan(Date.now());
      expect(readBackoffs(store.deviceStateDir).size).toBe(0);
      rmSync(join(env.vault, "Brain", ".state", "frozen.json"), { force: true });
      releaseMigrationGate(env.vault, RUN);
      const after = runRepairs({ store, rules: [leakedRule], configPath: env.configPath });
      expect(after.results[0]).toMatchObject({ status: "repaired" });
    });
  }

  test("every one of them is written once the stop is lifted", () => {
    brain();
    const all = writers().filter(([writer]) => writer !== "the topics' part of a pass");
    freeze();
    rmSync(join(env.vault, "Brain", ".state", "frozen.json"));
    holdMigrationGate(env.vault, RUN);
    releaseMigrationGate(env.vault, RUN);
    // A group that is not there is answered, not written.
    const idle = new Set(["pulse adopt"]);
    const wrote = all.map(([writer, write]) => {
      const before = treeEntries(env.storeRoot);
      const vaultBefore = treeEntries(env.vault);
      write();
      return [
        writer,
        changedPaths(before, treeEntries(env.storeRoot)).length +
          changedPaths(vaultBefore, treeEntries(env.vault)).length >
          0,
      ];
    });
    expect(wrote).toEqual(all.map(([writer]) => [writer, !idle.has(String(writer))]));
  });

  test.skipIf(IS_WINDOWS).each([
    ["itself", "frozen.json"],
    ["a file that is gone", "gone.json"],
  ])("a marker that is a link to %s stops them as a page write", (_name, target) => {
    brain();
    const path = join(env.vault, "Brain", ".state", "frozen.json");
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(join(dirname(path), target), path);
    const page = caught(() => assertVaultIdentityForWrite(env.vault));
    expect(page.message).toContain("cannot be examined");
    expect(caught(() => topic("A house", "personal")).message).toBe(page.message);
    expect(caught(() => card(env.vault, "Pay the rent")).message).toBe(page.message);
  });

  test("a gate held for another vault refuses nothing", () => {
    brain();
    holdMigrationGate(join(env.parent, "another"), RUN);
    expect(topic("A house", "personal")).not.toBe("");
    expect(card(env.vault, "Pay the rent")).not.toBe("");
  });
});

describe("a new brain with no pages yet, whose freeze marker is device-local", () => {
  /** A freeze of it through the command, whose marker lies outside the vault. */
  async function frozenFresh(): Promise<void> {
    env = makeStoreEnv("o2b-content-stop-fresh-", { legacyTree: false, dualWrite: false });
    store = openStore({ root: env.storeRoot, device: "dev-a" });
    const said = await runCli(["brain", "freeze", "--reason", "a check"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath },
    });
    expect(said.returncode).toBe(0);
    expect(existsSync(join(env.vault, "Brain"))).toBe(false);
  }

  test("a freeze refuses a topic, a card and a pulse item as it refuses a page write", async () => {
    await frozenFresh();
    const page = caught(() => assertVaultIdentityForWrite(env.vault));
    expect(page.name).toBe("VaultFrozenError");
    const before = treeEntries(env.storeRoot);
    const create = { action: "create", title: "New", scope: "personal", authority: "human" };
    for (const write of [
      () => runTopicAction(create as never, human),
      () => card(env.vault, "Pay the rent"),
      () => raise("Which one?"),
    ]) {
      expect(caught(write).message).toBe(page.message);
    }
    expect(changedPaths(before, treeEntries(env.storeRoot))).toEqual([]);
  });

  test("a held migration gate refuses a topic and a card as it refuses a page write", () => {
    env = makeStoreEnv("o2b-content-stop-fresh-", { legacyTree: false, dualWrite: false });
    holdMigrationGate(env.vault, RUN);
    const page = caught(() => assertVaultIdentityForWrite(env.vault));
    expect(page.name).toBe("MigrationInProgressError");
    expect(caught(() => topic("A house", "personal")).message).toBe(page.message);
    expect(caught(() => card(env.vault, "Pay the rent")).message).toBe(page.message);
  });
});

/** A configuration with its own vault and store; the environment names it. */
function configuration(name: string, pages: boolean): { vault: string; config: string } {
  const vault = join(env.parent, name);
  const root = join(env.parent, `${name}-store`);
  const config = join(env.parent, `${name}.yaml`);
  mkdirSync(vault);
  writeFileSync(
    config,
    `vault: ${vault}\nstore_root: ${root}\ndevice_id: dev-a\nagent_name: ${name}\n`,
  );
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = config;
  if (pages) bootstrapBrain(vault);
  initStore({ root, partitions: ["shared", "private"] });
  return { vault, config };
}

describe("a write that names its configuration while the environment names another", () => {
  for (const pages of [true, false]) {
    test(`stops for the freeze of the brain it names, ${pages ? "kept in its vault" : "which has no pages yet"}`, async () => {
      env = makeStoreEnv("o2b-content-stop-two-", { legacyTree: false, partitions: [] });
      delete process.env[STORE_ROOT_ENV];
      delete process.env["O2B_DEVICE_ID"];
      const own = configuration("own", pages);
      const froze = await runCli(["brain", "freeze", "--reason", "a check"], {
        env: { OPEN_SECOND_BRAIN_CONFIG: own.config },
      });
      expect(froze.returncode).toBe(0);
      expect(existsSync(join(own.vault, "Brain"))).toBe(pages);
      const page = caught(() => assertVaultIdentityForWrite(own.vault));
      const other = configuration("other", false);
      switchDevice(join(env.parent, "other-store"));
      const refused = caught(() => assertStoreNativeWrite({ configPath: own.config }));
      expect([refused.name, refused.message]).toEqual([page.name, page.message]);
      // The other brain is not frozen, and neither is the one named once it is lifted.
      expect(() => assertStoreNativeWrite({ configPath: other.config })).not.toThrow();
      const lifted = await runCli(["brain", "unfreeze"], {
        env: { OPEN_SECOND_BRAIN_CONFIG: own.config },
      });
      expect(lifted.returncode).toBe(0);
      expect(() => assertStoreNativeWrite({ configPath: own.config })).not.toThrow();
    });
  }
});

test("a rule tombstone stops for the freeze of the switched brain its configuration names", async () => {
  env = makeStoreEnv("o2b-content-stop-two-", { legacyTree: false, partitions: [] });
  delete process.env[STORE_ROOT_ENV];
  delete process.env["O2B_DEVICE_ID"];
  const own = configuration("own", false);
  switchDevice(join(env.parent, "own-store"));
  const froze = await runCli(["brain", "freeze", "--reason", "a check"], {
    env: { OPEN_SECOND_BRAIN_CONFIG: own.config },
  });
  expect(froze.returncode).toBe(0);
  const other = configuration("other", false);
  switchDevice(join(env.parent, "other-store"));
  const refusal = (brain: { vault: string; config: string }) =>
    caught(() =>
      tombstone({
        policy: testRulePolicy,
        vault: brain.vault,
        host: LIFECYCLE_HOST,
        path: "pref-absent",
        reason: "wrong",
        agent: "a",
        configPath: brain.config,
      }),
    ).name;
  expect(refusal(own)).toBe("VaultFrozenError");
  // The brain that is not frozen gets as far as looking for the page.
  expect(refusal(other)).toBe("TombstoneError");
});

describe("a brain served from the store", () => {
  test("a gate left naming its vault refuses nothing", () => {
    brain({ switched: true });
    holdMigrationGate(env.vault, RUN);
    expect(topic("A house", "personal")).not.toBe("");
    expect(card(env.vault, "Pay the rent")).not.toBe("");
  });
});

describe("the commands", () => {
  test("a frozen refusal under --json names the freeze and the way out", async () => {
    brain();
    freeze();
    const said = await runCli(["topic", "create", "New", "--scope", "personal", "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath, HOME: join(env.parent, "home") },
    });
    expect(said.returncode).toBe(1);
    expect(JSON.parse(said.stdout)).toMatchObject({
      ok: false,
      code: "vault_frozen",
      reason: "a check",
      next_command: "o2b brain unfreeze",
    });
  });

  for (const [name, stop] of STOPS) {
    test(`${name} ends topic, board and pulse commands as it ends brain feedback`, async () => {
      brain();
      const id = card(env.vault, "Pay the rent");
      const raised = raise("Which one?");
      const token = raised.status === "ok" ? String(raised.results[0]?.token) : "";
      stop();
      const cli = (args: string[]) =>
        runCli(args, {
          env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath, HOME: join(env.parent, "home") },
        });
      const feedback = await cli([
        "brain",
        "feedback",
        "--topic",
        "short-answers",
        "--signal",
        "positive",
        "--principle",
        "Answer in one line",
      ]);
      const reason = caught(() => assertVaultIdentityForWrite(env.vault)).message;
      expect([feedback.returncode, feedback.stderr.includes(reason)]).toEqual([1, true]);
      for (const args of [
        ["topic", "create", "New", "--scope", "personal"],
        ["brain", "board", "note", id, "--progress", "half done"],
        ["brain", "pulse", "move", token, "outside"],
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- one command at a time on one brain
        const said = await cli(args);
        expect({ args, code: said.returncode, said: said.stderr }).toEqual({
          args,
          code: feedback.returncode,
          said: `error: ${reason}\n`,
        });
      }
    });
  }
});
