/**
 * The device, record delivery and observation helpers of the rule lifecycle
 * replay: temporary store-only vaults with explicit instants, records read
 * and copied between them, and the model record identities mapped to the
 * store records the door writes.
 */
import { setSystemTime } from "bun:test";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { compareRecords } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { makeStoreEnv, type StoreEnv } from "../../core/store/fixtures/store-env.ts";
import { switchDevice } from "../../core/brain/store-only/fixtures.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { LIFECYCLE_HOST } from "../../helpers/lifecycle-host.ts";

const rules = await openRules().groups("evidence", "lifecycle", "preferences", "subjects");

export const T0 = new Date("2026-11-01T10:00:00.000Z");
export const T1 = new Date("2026-11-02T10:00:00.000Z");
export const T2 = new Date("2026-11-03T10:00:00.000Z");
export const DAY = 86_400_000;

/**
 * The clock of every replayed device. Two stores that have not seen each
 * other order their records by the wall clock alone, so each turn of a
 * device starts one second after the turn before it: a step of the
 * machine's clock cannot turn the order of the trace around.
 * `replayTrace` gives the real clock back, and a test that makes a device
 * itself does so after it.
 */
let clock = T2.getTime() + DAY;
function tick(): void {
  clock += 1_000;
  setSystemTime(new Date(clock));
}

export interface LocatedRecord {
  readonly partition: "shared" | "private";
  readonly record: StoreRecord;
}

export interface PrefWriteOptions {
  readonly authority?: "agent" | "model" | "human";
  readonly overwrite?: boolean;
  readonly topic?: string;
  readonly scope?: string;
  readonly slug?: string;
  readonly evidence?: number;
  readonly created?: string;
  readonly status?: "confirmed" | "unconfirmed";
  readonly until?: string;
}

export class Device {
  readonly env: StoreEnv;
  readonly device: string;
  readonly modelIds: Map<string, string>;
  readonly copyWriter: Map<string, "A" | "B">;
  readonly copySource: Map<string, string>;
  readonly seenIds = new Set<string>();

  constructor(prefix: string, device: string, ids: ReplayIds) {
    tick();
    this.env = makeStoreEnv(prefix, { dualWrite: false, legacyTree: false, device });
    switchDevice(this.env.storeRoot, device);
    this.device = device;
    this.modelIds = ids.modelIds;
    this.copyWriter = ids.copyWriter;
    this.copySource = ids.copySource;
    this.activate();
  }

  activate(): void {
    tick();
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = this.env.configPath;
    process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = this.env.storeRoot;
    process.env["O2B_DEVICE_ID"] = this.device;
    process.env["HOME"] = join(this.env.parent, "home");
    process.env["XDG_STATE_HOME"] = join(this.env.parent, "state");
    process.env["LOCALAPPDATA"] = join(this.env.parent, "state");
  }

  cleanup(): void {
    this.env.cleanup();
  }

  prefInput(slug: string, principle: string, topic: string, scope?: string) {
    return {
      slug,
      topic,
      principle,
      created_at: "2026-11-01T00:00:00Z",
      unconfirmed_until: "2026-11-30T00:00:00Z",
      status: "confirmed" as const,
      evidenced_by: [],
      ...(scope !== undefined ? { scope } : {}),
    };
  }

  write(slug: string, principle: string, opts: PrefWriteOptions = {}): string {
    this.activate();
    const result = rules.writePreference(
      this.env.vault,
      {
        ...this.prefInput(slug, principle, opts.topic ?? "shared-topic", opts.scope),
        ...(opts.status !== undefined ? { status: opts.status } : {}),
        ...(opts.until !== undefined ? { unconfirmed_until: opts.until } : {}),
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: this.env.configPath,
        warn: () => undefined,
        authority: opts.authority ?? "agent",
        ...(opts.overwrite === true ? { overwrite: true } : {}),
      },
    );
    return result.path;
  }

  retire(
    slug: string,
    reason: "stale-no-evidence" | "expired-unconfirmed" | "user-rejected",
    authority: "agent" | "model" | "human" = "agent",
    now = T2,
  ): void {
    this.activate();
    rules.moveToRetired(
      this.env.vault,
      join(this.env.vault, "Brain", "preferences", `pref-${slug}.md`),
      reason,
      {
        now,
        retired_by: "replay-agent",
        authority,
        ...(reason === "user-rejected" ? { user_rejected_reason: "owner rejected" } : {}),
      },
    );
  }

  evidence(slug: string, result: "applied" | "violated" = "applied", at = T1): string {
    this.activate();
    return rules.appendApplyEvidence(
      this.env.vault,
      { pref_id: `pref-${slug}`, artifact: "[[notes/replayed]]", result, agent: "evidence-agent" },
      { platformDirsEnv: processDirsEnv(), now: at },
    ).logged_at;
  }

  supersede(predecessor: string, successor: string, path?: string, now = T2): void {
    this.activate();
    rules.supersede({
      policy: testRulePolicy,
      host: LIFECYCLE_HOST,
      vault: this.env.vault,
      predecessor: path ?? join(this.env.vault, "Brain", "preferences", `pref-${predecessor}.md`),
      successor,
      reason: "superseded",
      agent: "replay-agent",
      now,
      configPath: this.env.configPath,
    });
  }

  classify(
    preference: string,
    about: "person" | "project" | "environment",
    facet: string | null,
    authority: "agent" | "human",
    agent: string,
    at = T1,
  ): string {
    this.activate();
    return (
      rules.classifyRules(
        [
          {
            preference,
            about,
            ...(about === "person" ? { facet: facet as "identity" } : {}),
            ...(about === "project" ? { project: facet ?? "alpha" } : {}),
          },
        ],
        { agent, authority, now: at, configPath: this.env.configPath },
      )[0]?.status ?? "unknown"
    );
  }

  checkSubject(args: {
    preference: string;
    about?: "person" | "project" | "environment";
    facet?: string;
    texts: ReadonlyArray<string>;
    raw?: string | null;
    agent: string;
    strikeAgent?: string;
    authority: "agent" | "human";
    now: Date;
    ownerQuote?: string | null;
  }): { readonly refused: boolean; readonly code?: string; readonly message?: string } {
    this.activate();
    try {
      rules.checkSubject({
        preference: args.preference,
        subject: {
          about: args.about ?? "person",
          ...(args.facet !== undefined ? { facet: args.facet as "tone" } : {}),
          ...(args.about === "project" ? { project: "alpha" } : {}),
        },
        texts: args.texts,
        raw: args.raw ?? null,
        agent: args.agent,
        ...(args.strikeAgent !== undefined ? { strikeAgent: args.strikeAgent } : {}),
        authority: args.authority,
        now: args.now,
        configPath: this.env.configPath,
        ...(args.ownerQuote !== undefined ? { ownerQuote: args.ownerQuote } : {}),
      });
      return { refused: false };
    } catch (err) {
      if (err instanceof rules.RuleSubjectRefusedError) {
        return { refused: true, code: err.code, message: err.message };
      }
      throw err;
    }
  }

  appendRaw(
    kind: string,
    body: Record<string, unknown>,
    partition: "shared" | "private" = "shared",
    agent = "agent-a",
    stream: "events" | "settings" = "events",
  ): string {
    this.activate();
    return appendRecord(openStore({ root: this.env.storeRoot, device: this.device }), {
      partition,
      stream,
      kind,
      agent,
      body,
    }).record.id;
  }

  records(): ReadonlyArray<LocatedRecord> {
    const out: LocatedRecord[] = [];
    for (const partition of ["shared", "private"] as const) {
      for (const shard of readPartition(join(this.env.storeRoot, partition))) {
        for (const record of shard.all) out.push({ partition, record });
      }
    }
    return out.toSorted((a, b) => compareRecords(a.record, b.record));
  }

  eventRecords(): ReadonlyArray<LocatedRecord> {
    const events = this.records().filter((entry) => entry.record.kind !== "device-switched");
    return events;
  }

  newRecords(before: ReadonlySet<string>): ReadonlyArray<LocatedRecord> {
    return this.eventRecords().filter((entry) => !before.has(entry.record.id));
  }

  perform<T>(
    modelId: string | null,
    fn: () => T,
  ): { value: T; records: ReadonlyArray<LocatedRecord> } {
    const before = new Set(this.eventRecords().map((entry) => entry.record.id));
    const value = fn();
    const created = this.newRecords(before);
    if (modelId !== null) for (const entry of created) this.modelIds.set(entry.record.id, modelId);
    for (const entry of this.eventRecords()) this.seenIds.add(entry.record.id);
    return { value, records: created };
  }

  copyInto(
    source: Device,
    entries: ReadonlyArray<LocatedRecord>,
    modelIdFor: (entry: LocatedRecord) => string | null,
    rewrite?: (body: Record<string, unknown>) => Record<string, unknown>,
  ): ReadonlyArray<string> {
    const created: string[] = [];
    for (const entry of entries) {
      // A delivery keeps the record's envelope, id and clock included
      // (mapping.md item 1); only a record whose body the merge translation
      // rewrites is appended anew, since its checksum covers the body.
      let id: string;
      if (rewrite === undefined) {
        this.deliverRawCopy(entry.record, entry.partition);
        id = entry.record.id;
      } else {
        id = this.appendRaw(
          entry.record.kind,
          rewrite(entry.record.body),
          entry.partition,
          entry.record.agent,
        );
      }
      const modelId = modelIdFor(entry);
      if (modelId !== null) this.modelIds.set(id, modelId);
      created.push(id);
    }
    return created;
  }

  allRecordsCopy(): ReadonlyArray<LocatedRecord> {
    return this.eventRecords();
  }

  /** Deliver one stored record to this store by copying its envelope unchanged. */
  deliverRawCopy(record: StoreRecord, partition: "shared" | "private" = "shared"): void {
    const physical = Number(record.hlc.split(".")[0]);
    const month = new Date(physical).toISOString().slice(0, 7);
    const dir = join(this.env.storeRoot, partition, "events", record.device);
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(record)}\n`);
  }

  recordById(id: string): StoreRecord | undefined {
    return this.records().find((entry) => entry.record.id === id)?.record;
  }
}

export interface ReplayIds {
  readonly modelIds: Map<string, string>;
  readonly copyWriter: Map<string, "A" | "B">;
  readonly copySource: Map<string, string>;
}

export function replayIds(): ReplayIds {
  return { modelIds: new Map(), copyWriter: new Map(), copySource: new Map() };
}

export interface PrefObservation {
  readonly exists: boolean;
  readonly status: string;
  readonly statusAuth: string;
  readonly statusWinner: string;
  readonly words: string;
  readonly wordsAuth: string;
  readonly wordsWinner: string;
  readonly reason: string;
  readonly principle: string;
  readonly deadline: string;
  readonly deadlineWinner: string;
  readonly subject: string;
  readonly subjectAuth: string;
  readonly subjectWinner: string;
  readonly applied: number;
  readonly violated: number;
  readonly history: ReadonlyArray<StoreRecord>;
  readonly modelIds: Map<string, string>;
}

function authOf(
  state: {
    readonly history: ReadonlyArray<StoreRecord>;
    readonly fieldWinners: Readonly<Record<string, string>>;
  },
  field: string,
): string {
  const winner = state.fieldWinners[field];
  const record = state.history.find((entry) => entry.id === winner);
  return record === undefined ? "none" : String(record.body["authority"] ?? "none");
}

function winnerOf(
  state: { readonly fieldWinners: Readonly<Record<string, string>> },
  field: string,
): string {
  return state.fieldWinners[field] ?? "-";
}

export function observePref(
  dev: Device,
  slug: string,
  modelIds: Map<string, string>,
): PrefObservation {
  dev.activate();
  const read = rules.readRuleSubjects(dev.env.configPath);
  const state = read?.prefs.get(`pref-${slug}`);
  const subject = read?.subjects.get(`pref-${slug}`);
  const subjectValue =
    subject === undefined
      ? "unclassified"
      : subject.about === "person"
        ? `person:${subject.facet}`
        : subject.about === "project"
          ? `project:${subject.project}`
          : "environment";
  return {
    exists: state?.exists ?? false,
    status: state === undefined ? "none" : String(state.fields["status"] ?? "none"),
    statusAuth: state === undefined ? "none" : authOf(state, "status"),
    statusWinner:
      state === undefined
        ? "-"
        : (modelIds.get(winnerOf(state, "status")) ?? winnerOf(state, "status")),
    words: state === undefined ? "" : String(state.fields["principle"] ?? ""),
    wordsAuth: state === undefined ? "none" : authOf(state, "principle"),
    wordsWinner:
      state === undefined
        ? "-"
        : (modelIds.get(winnerOf(state, "principle")) ?? winnerOf(state, "principle")),
    reason:
      state === undefined
        ? ""
        : typeof state.fields["retired_reason"] === "string"
          ? state.fields["retired_reason"]
          : "-",
    principle: state === undefined ? "" : String(state.fields["topic"] ?? ""),
    // A deadline means something only while the rule is on trial.
    deadline:
      state?.fields["status"] === "unconfirmed"
        ? String(state.fields["unconfirmed_until"] ?? "-")
        : "-",
    deadlineWinner:
      state?.fields["status"] === "unconfirmed"
        ? (modelIds.get(winnerOf(state, "unconfirmed_until")) ??
          winnerOf(state, "unconfirmed_until"))
        : "-",
    subject: subjectValue,
    subjectAuth: subject?.authority ?? "none",
    subjectWinner:
      subject === undefined ? "-" : (modelIds.get(subject.recordId) ?? subject.recordId),
    applied: state?.counters.applied_count ?? 0,
    violated: state?.counters.violated_count ?? 0,
    history: state?.history ?? [],
    modelIds,
  };
}

export function prefState(dev: Device, slug: string) {
  dev.activate();
  return rules.readRuleSubjects(dev.env.configPath)?.prefs.get(`pref-${slug}`);
}
