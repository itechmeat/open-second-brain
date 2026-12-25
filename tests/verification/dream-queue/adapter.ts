/**
 * One device with a few rules and the summaries built on them, driven
 * through the door of `core/dream` as `verification/dream-queue/mapping.md`
 * says. The device has its own folder: home, configuration, store and state.
 *
 * A pass is one call of the door, so what the model does between two of its
 * writes happens inside that call: the apply of the summary, taken from the
 * registry of the queue, is wrapped while the pass runs, and gives the turn
 * to `PassHooks` when it is entered and when it has written the note.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { machinePlace } from "../../../src/core/config.ts";
import {
  openDream,
  type DreamOptions,
  type DreamRunSummary,
} from "../../../src/core/dream/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { collectBetweenSteps, processDirsEnv } from "../../../src/core/runtime/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import {
  PREFERENCE_REMOVE_KIND,
  SIGNAL_KIND,
  STORE_ROOT_ENV,
} from "../../../src/core/store/constants.ts";
import { LANE_ENTRY_KIND } from "../../../src/core/store/lane-records.ts";
import { readLanePage } from "../../../src/core/store/lane-pages.ts";
import { configuredStore, readEntitiesOf } from "../../../src/core/store/read/store-entities.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { addQuarantine } from "../../../src/core/store/shard-quarantine-write.ts";
import { lineSha256At } from "../../../src/core/store/shard-quarantine.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { openTopics } from "../../../src/core/topics/index.ts";
import { openUpkeep } from "../../../src/core/upkeep/index.ts";
import { switchDevice } from "../../core/brain/store-only/fixtures.ts";
import { TEST_BOARD } from "../../helpers/board-dream.ts";
import { loadedBoardPageStep } from "../../helpers/board-page-step.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { TRANSITION_IMPORT } from "../../helpers/store-migration-operations.ts";
import { VIEW_PORTS } from "../../helpers/view-ports.ts";

const door = await openDream().groups(
  "creation",
  "executor",
  "operations",
  "owner",
  "pass",
  "queue",
);
const operations = await door.loadDreamOperations();
const rules = await openRules().preferences();
const topics = await openTopics().groups("questions", "step");
const { dreamPassHost, openDreamPassGroups } = await openUpkeep().dreamSteps();
const host = dreamPassHost(
  TEST_BOARD,
  VIEW_PULSE,
  VIEW_BOARD,
  VIEW_PORTS.host,
  loadedBoardPageStep(),
  await openDreamPassGroups(),
  topics.topicDreamPassStep(await topics.loadTopicPassOperations()),
  collectBetweenSteps,
  TRANSITION_IMPORT,
);

export const SUMMARY = "rollup-summary";
const DEVICE = "dev-a";
const REAL_NOW = Date.now;
const START_MS = Date.UTC(2026, 10, 20, 12);
const STEP_MS = 1_000;
const DAY = "2026-11-20";
const APPLIED_KIND = "dream-work-applied";
const WORK_STREAM = "dream-work";
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;
const ENV_KEYS = [
  "O2B_DEVICE_ID",
  STORE_ROOT_ENV,
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "LOCALAPPDATA",
  "APPDATA",
  "HOME",
  "USERPROFILE",
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
  "HERMES_HOME",
  "OPEN_SECOND_BRAIN_CONFIG",
  "VAULT_DIR",
] as const;

export type Item =
  ReturnType<typeof door.readDreamWorkAt>["items"] extends ReadonlyMap<string, infer I> ? I : never;

/** A leased item as the taker was handed it. */
export type Taken = NonNullable<ReturnType<typeof door.takeWork>["item"]>;

/** A rule as a reader of the store finds it. */
export type RuleFact = "there" | "private" | "gone";

/** What happens inside a pass at the two writes of an accepted item. */
export interface PassHooks {
  /** The apply of `item` is entered, before it wrote. */
  readonly begun?: (item: Item) => void;
  /** The apply of `item` returned; its record is not written yet. */
  readonly noted?: (item: Item) => void;
}

/** The loss of the process that runs the pass: no item of the pass catches it. */
export class ProcessLost extends MissingOperationError {
  constructor() {
    super("the process of the pass is gone");
  }
}

export class World {
  private readonly root = mkdtempSync(join(tmpdir(), "o2b-dream-queue-"));
  private readonly vault = join(this.root, "vault");
  private readonly store = join(this.root, "store");
  /** The clock the device reads; it moves with the machine's own. */
  private offset = START_MS - REAL_NOW();
  private sequence = 0;

  constructor(partitions: ReadonlyArray<"shared" | "private"> = ["shared", "private"]) {
    try {
      this.found(partitions);
    } catch (err) {
      this.close();
      throw err;
    }
  }

  /** The folders, the store, and the dream owned by this device. */
  private found(partitions: ReadonlyArray<"shared" | "private">): void {
    for (const dir of ["home", "vault"]) mkdirSync(join(this.root, dir), { recursive: true });
    writeFileSync(join(this.root, "config.yaml"), `vault: ${this.vault}\nagent_name: tester\n`);
    this.as(() => {
      initStore({ root: this.store, partitions: [...partitions] });
      switchDevice(this.store, DEVICE);
      const claim = door.claimDreamOwnerOnCreate(this.store, this.place());
      if (!claim.claimed) throw new Error(claim.message);
      // A claim waits for the first look at it before the role may be used.
      try {
        door.assertDreamOwner(this.vault, { live: true, place: this.place() });
      } catch (err) {
        if (!(err instanceof door.DreamNotOwnerError) || err.reason !== "unsettled") throw err;
      }
    });
  }

  close(): void {
    rmSync(this.root, REMOVE_TREE);
  }

  /** The environment of the device's process: its own folders and no others. */
  environment(): Record<string, string> {
    const at = (...parts: string[]): string => join(this.root, ...parts);
    return {
      O2B_DEVICE_ID: DEVICE,
      [STORE_ROOT_ENV]: this.store,
      XDG_CONFIG_HOME: at("xdg", "config"),
      XDG_DATA_HOME: at("xdg", "data"),
      XDG_STATE_HOME: at("state"),
      XDG_CACHE_HOME: at("xdg", "cache"),
      LOCALAPPDATA: at("state"),
      APPDATA: at("xdg", "config"),
      HOME: at("home"),
      USERPROFILE: at("home"),
      CODEX_HOME: at("home", ".codex"),
      CLAUDE_CONFIG_DIR: at("home", ".claude"),
      HERMES_HOME: at("home", ".hermes"),
      OPEN_SECOND_BRAIN_CONFIG: at("config.yaml"),
    };
  }

  /** Run `fn` as the process of the device, on the clock of this world. */
  private as<T>(fn: () => T): T {
    const saved = ENV_KEYS.map((key) => process.env[key]);
    const clock = Date.now;
    Object.assign(process.env, this.environment());
    delete process.env["VAULT_DIR"];
    Date.now = () => REAL_NOW() + this.offset;
    try {
      return fn();
    } finally {
      Date.now = clock;
      ENV_KEYS.forEach((key, index) => {
        const value = saved[index];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  }

  /** `fn` a moment later than everything written so far. */
  private act<T>(fn: () => T): T {
    this.offset += STEP_MS;
    return this.as(fn);
  }

  private place() {
    return machinePlace(join(this.root, "config.yaml"));
  }

  private open() {
    return openStore({ root: this.store, device: DEVICE, dirs: processDirsEnv() });
  }

  private queue() {
    return door.dreamQueueOn(this.open(), {
      preferencePageProse: operations.preferencePageProse,
      vault: this.vault,
      writer: "o2b",
      place: this.place(),
    });
  }

  // The rules.

  /** Write the rule `slug`, or write it again with another visibility. */
  writeRule(slug: string, isPrivate = false): void {
    this.act(() =>
      rules.writePreference(
        this.vault,
        {
          slug,
          topic: slug,
          principle: `Rule ${slug}`,
          created_at: "2026-10-01T00:00:00Z",
          unconfirmed_until: "2026-10-15T00:00:00Z",
          status: "confirmed",
          evidenced_by: [],
          confirmed_at: "2026-10-05T00:00:00Z",
          applied_count: 3,
          violated_count: 0,
          last_evidence_at: "2026-11-10T00:00:00Z",
          confidence: "medium",
          ...(isPrivate ? { visibility: ["private"] } : {}),
        },
        {
          overwrite: true,
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: join(this.root, "config.yaml"),
        },
      ),
    );
  }

  /** The rule leaves the active ones and keeps its record. */
  retireRule(slug: string): void {
    this.act(() =>
      rules.moveToRetired(
        this.vault,
        join(this.vault, "Brain", "preferences", `pref-${slug}.md`),
        "rebutted",
        { now: new Date(Date.now()), retired_by: "[[test]]" },
      ),
    );
  }

  /** The rule is forgotten: its removal record is all that is left. */
  deleteRule(slug: string): void {
    const isPrivate = this.ruleFact(slug) === "private";
    this.act(() =>
      appendRecord(this.open(), {
        partition: isPrivate ? "private" : "shared",
        stream: "events",
        kind: PREFERENCE_REMOVE_KIND,
        agent: "tester",
        body: { authority: "human", preference: `pref-${slug}` },
      }),
    );
  }

  ruleFact(slug: string): RuleFact {
    return this.as(() => {
      const entry = readEntitiesOf(configuredStore()!).preferences.get(`pref-${slug}`);
      if (
        entry === undefined ||
        entry.state.removed ||
        entry.state.fields["status"] === "retired"
      ) {
        return "gone";
      }
      return entry.private ? "private" : "there";
    });
  }

  // The queue.

  /** Queue a summary over `evidence` on the rung `tier`; its id. */
  produce(
    tier: "fact" | "rollup",
    evidence: ReadonlyArray<string>,
    options: { readonly after?: ReadonlyArray<string>; readonly isPrivate?: boolean } = {},
  ): string {
    this.sequence += 1;
    const sequence = String(this.sequence).padStart(6, "0");
    return this.act(
      () =>
        door.produceWork(this.queue(), {
          operation: SUMMARY,
          subject: `rung:${tier}`,
          occurrence: `${DAY}/${sequence}/${tier}/0000`,
          input: [...evidence],
          prompt_version: "1",
          schema_version: "1",
          answer_schema: { type: "text" },
          after: [...(options.after ?? [])],
          resources: [`rung:${tier}`],
          evidence: [...evidence],
          payload: {
            tier,
            prompt: "Consolidate.",
            schema_hints: [],
            target_path: `Brain/rollups/${tier}-${sequence}.md`,
          },
          sources: [options.isPrivate === true ? "private" : "shared"],
        }).id,
    );
  }

  /** Lease the next item, or `null` when none waits that may be offered. */
  take(): Taken | null {
    return this.act(() => door.takeWork(this.queue(), { run: `run-${this.offset}` }).item);
  }

  /** Answer a leased item with a note that names every source it was asked about. */
  hand({ id, generation, lease_token, evidence }: Taken): string {
    return this.act(
      () =>
        door.answerWork(this.queue(), {
          item: id,
          generation,
          lease_token,
          text: `---\nkind: rollup\n---\nAbout ${evidence.join(", ")}.\n`,
          agent: "tester",
          model: "none",
        }).status,
    );
  }

  /** Take the next item and have its answer accepted; its id, or `null` when none waits. */
  answer(): string | null {
    const taken = this.take();
    if (taken === null) return null;
    const status = this.hand(taken);
    if (status !== "accepted") throw new Error(`the answer was ${status}`);
    return taken.id;
  }

  items(): Item[] {
    return this.as(() => {
      const partitions = configuredStore()!.partitions;
      const state = door.readDreamWorkAt(this.store, partitions);
      return state.order.map((id) => state.items.get(id)!);
    });
  }

  item(id: string): Item {
    const found = this.items().find((item) => item.id === id);
    if (found === undefined) throw new Error(`no item ${id}`);
    return found;
  }

  /** The item that took the place of `id`: the last of the chain of replaced ones. */
  current(id: string): Item {
    const items = new Map(this.items().map((item) => [item.id, item]));
    let item = items.get(id)!;
    while (item.closed?.reason === "superseded" && item.closed.successor !== null) {
      item = items.get(item.closed.successor)!;
    }
    return item;
  }

  /** How many applied records the queue holds of `id`. */
  records(id: string): number {
    return this.recordsOf(WORK_STREAM).filter(
      (record) => record.kind === APPLIED_KIND && record.body["item"] === id,
    ).length;
  }

  private recordsOf(stream: "dream-work" | "events") {
    return this.as(() =>
      [...configuredStore()!.partitions].flatMap(
        (partition) => readStreamRecords(this.store, partition, { stream }).records,
      ),
    );
  }

  // The notes.

  /** The path the note of `id` goes to, under the vault. */
  target(id: string): string {
    return String(this.item(id).body.payload["target_path"]);
  }

  /** The note of `id`, its text and whether it is private; `null` when none is written. */
  note(id: string): { readonly text: string; readonly private: boolean } | null {
    const target = this.target(id);
    return this.as(() => {
      const page = readLanePage(
        this.vault,
        join(this.vault, target),
        join(this.root, "config.yaml"),
      );
      if (page === null) return null;
      const visibility = [page.frontmatter["visibility"] ?? []].flat();
      return { text: page.body, private: visibility.includes("private") };
    });
  }

  /** The number of times a rollup note was written, by path. */
  noteWrites(): ReadonlyMap<string, number> {
    const writes = new Map<string, number>();
    for (const record of this.recordsOf("events")) {
      if (record.kind !== LANE_ENTRY_KIND) continue;
      const { lane, entry } = record.body;
      if (lane !== "rollups") continue;
      const path = `Brain/rollups/${String(entry)}.md`;
      writes.set(path, (writes.get(path) ?? 0) + 1);
    }
    return writes;
  }

  // The pass.

  /** One live pass of the device; `null` when a hook ended its process ({@link ProcessLost}). */
  pass(hooks: PassHooks = {}): DreamRunSummary | null {
    const operation = door.dreamWorkOperation(SUMMARY)! as {
      apply: NonNullable<ReturnType<typeof door.dreamWorkOperation>>["apply"];
    };
    const apply = operation.apply;
    // What a hook throws would be taken for a failure of the item it stops at:
    // it ends the pass instead and is thrown here.
    const thrown: unknown[] = [];
    const turn = (hook: ((item: Item) => void) | undefined, item: Item): void => {
      try {
        hook?.(item);
      } catch (err) {
        if (!(err instanceof ProcessLost)) thrown.push(err);
        throw err instanceof ProcessLost ? err : new ProcessLost();
      }
    };
    operation.apply = (item, answer, context) => {
      turn(hooks.begun, item);
      const effects = apply(item, answer, context);
      turn(hooks.noted, item);
      return effects;
    };
    try {
      return this.act(() =>
        door.dream(
          this.vault,
          {
            operations,
            policy: testRulePolicy,
            platformDirsEnv: processDirsEnv(),
            place: this.place(),
            now: new Date(Date.now()),
          } as DreamOptions,
          host,
        ),
      );
    } catch (err) {
      if (thrown.length > 0) throw thrown[0];
      if (err instanceof ProcessLost) return null;
      throw err;
    } finally {
      operation.apply = apply;
    }
  }

  // The store.

  /**
   * Put a link under the name of the device's shard of rules, which no reader
   * of the store follows, or put the shard back.
   */
  setRulesUnreadable(unreadable: boolean): void {
    const aside = join(this.root, "events-aside");
    if (unreadable === existsSync(aside)) return;
    const folder = join(this.store, "shared", "events", DEVICE);
    const [name] = readdirSync(folder);
    const path = join(folder, name!);
    if (unreadable) {
      renameSync(path, aside);
      // A junction, which Windows lets every user make.
      symlinkSync(join(this.root, "home"), path, "junction");
    } else {
      rmSync(path, { force: true });
      renameSync(aside, path);
    }
  }

  /** A record beside the rules arrives without its body; returns how to set it aside as lost. */
  loseABody(): () => void {
    this.act(() =>
      appendRecord(this.open(), {
        partition: "shared",
        stream: "events",
        kind: SIGNAL_KIND,
        agent: "tester",
        body: { id: "sig-long", frontmatter: { text: "x".repeat(40_000) } },
      }),
    );
    const root = join(this.store, "shared");
    rmSync(join(root, "blobs"), { recursive: true, force: true });
    const folder = join(root, "events", DEVICE);
    const shard = readdirSync(folder).find((name) =>
      readFileSync(join(folder, name), "utf8").includes("blob"),
    )!;
    const path = join(folder, shard);
    const lines = readFileSync(path, "utf8").split("\n");
    const at = lines.findIndex((line) => line.includes("blob"));
    const offset = lines.slice(0, at).reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
    return () =>
      this.as(() =>
        addQuarantine(this.store, {
          partition: "shared",
          shard: `events/${DEVICE}/${shard}`,
          offset,
          sha256: lineSha256At(path, offset, root)!,
          kind: "blob-pending",
          reason: "test",
        }),
      );
  }
}
