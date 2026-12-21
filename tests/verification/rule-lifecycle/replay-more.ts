/**
 * Replay of the mergeOnce row of the rule lifecycle model through the
 * module's door: partial merge deliveries, retries and a second device's
 * merge.
 */
import * as rules from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import type { Trace } from "./trace-tool.ts";
import {
  Device,
  prefState,
  replayIds,
  T1,
  T2,
  type LocatedRecord,
  type ReplayIds,
} from "./replay-device.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import type { StepCheck } from "./replay.ts";

type Fact = Record<string, any>;

function factOf(trace: Trace, index: number): Fact {
  const state = trace.states[index]!;
  const vars = state.vars as Record<string, any>;
  return vars["st"]["facts"]["1"] as Fact;
}

function recordOf(trace: Trace, index: number): string {
  const state = trace.states[index]!;
  const picks = state.picks as Record<string, unknown>;
  const picked = (picks["x"] ?? null) as string | null;
  return picked ?? String((state.vars as Record<string, any>)["record"] ?? "");
}

interface MergeSetup {
  readonly keep: string;
  readonly drop: string;
  readonly e1: string;
  readonly e2: string;
}

function setupMergeDevice(dev: Device, ids: Map<string, string>): MergeSetup {
  dev.activate();
  dev.write("keep", "Keep the canonical rule", { authority: "agent", topic: "shared-topic" });
  const drop = dev.write("drop", "Drop these words", {
    authority: "agent",
    topic: "shared-topic",
  });
  dev.activate();
  rules.writePreference(
    dev.env.vault,
    {
      ...dev.prefInput("drop", "Drop these words", "shared-topic"),
      evidenced_by: ["sig-drop"],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: dev.env.configPath,
      warn: () => undefined,
      authority: "agent",
      overwrite: true,
    },
  );
  dev.activate();
  rules.appendApplyEvidence(
    dev.env.vault,
    { pref_id: "pref-drop", artifact: "[[notes/one]]", result: "applied", agent: "evidence-agent" },
    { platformDirsEnv: processDirsEnv(), now: T1 },
  );
  rules.appendApplyEvidence(
    dev.env.vault,
    { pref_id: "pref-drop", artifact: "[[notes/two]]", result: "applied", agent: "evidence-agent" },
    { platformDirsEnv: processDirsEnv(), now: T2 },
  );
  const recs = dev.eventRecords();
  const keepSet = recs.filter(
    (e) => e.record.kind === "preference-set" && e.record.body["preference"] === "pref-keep",
  );
  const dropSet = recs.filter(
    (e) => e.record.kind === "preference-set" && e.record.body["preference"] === "pref-drop",
  );
  const evidence = recs.filter(
    (e) => e.record.kind === "preference-evidence" && e.record.body["preference"] === "pref-drop",
  );
  const keepId = keepSet.at(-1)!.record.id;
  const dropId = dropSet.at(-1)!.record.id;
  const e1 = evidence[0]!.record.id;
  const e2 = evidence[1]!.record.id;
  ids.set(keepId, "K");
  ids.set(dropId, "D");
  ids.set(e1, "E1");
  ids.set(e2, "E2");
  void drop;
  return { keep: keepId, drop: dropId, e1, e2 };
}

function setupFreshMerge(
  prefix: string,
  device: string,
  ids: ReplayIds,
): { dev: Device; setup: MergeSetup } {
  const dev = new Device(prefix, device, ids);
  const setup = setupMergeDevice(dev, ids.modelIds);
  return { dev, setup };
}

function countMergeCopies(
  keep: { readonly history: ReadonlyArray<StoreRecord> } | undefined,
  reader: MergeSetup,
  ids: ReplayIds,
): { cA1: number; cA2: number; cAE: number; cB1: number; cB2: number; cBE: number } {
  const out = { cA1: 0, cA2: 0, cAE: 0, cB1: 0, cB2: 0, cBE: 0 };
  for (const record of keep?.history ?? []) {
    if (record.kind !== "preference-evidence") continue;
    const from = record.body["merged_from"];
    if (typeof from !== "string") continue;
    const source =
      from === reader.e1 ? "E1" : from === reader.e2 ? "E2" : (ids.modelIds.get(from) ?? "");
    const writer = ids.copyWriter.get(record.id) ?? "A";
    if (writer === "A") {
      if (source === "E1") out.cA1 += 1;
      else if (source === "E2") out.cA2 += 1;
      else if (source === "E3") out.cAE += 1;
    } else {
      if (source === "E1") out.cB1 += 1;
      else if (source === "E2") out.cB2 += 1;
      else if (source === "E3") out.cBE += 1;
    }
  }
  return out;
}

function runMergeOnce(trace: Trace): StepCheck[] {
  interface WriterPrepared {
    readonly dev: Device;
    readonly setup: MergeSetup;
    readonly copyRecords: ReadonlyArray<LocatedRecord>;
    readonly retire: ReadonlyArray<LocatedRecord>;
  }
  const ids = replayIds();
  const { dev, setup } = setupFreshMerge(`o2b-mo-${trace.schedule}-`, "dev-mo", ids);
  const checks: StepCheck[] = [];
  const writerRef: { current: WriterPrepared | null } = { current: null };
  const deliveredA = new Set<"E1" | "E2">();
  let completedA = false;
  let completedB = false;
  let mergeReported = false;
  let sawOH = false;
  let sawRetry = false;
  let retriedInterrupted = false;
  let firstCopiedA = false;
  let lateOnDropped = 0;

  const prepareWriterA = () => {
    if (writerRef.current !== null) return writerRef.current;
    const created = setupFreshMerge(`o2b-mo-w-${trace.schedule}-`, "dev-aw", ids);
    created.dev.activate();
    const before = new Set(created.dev.eventRecords().map((e) => e.record.id));
    rules.mergePreferences(created.dev.env.vault, "pref-keep", "pref-drop", {
      policy: testRulePolicy,
      configPath: created.dev.env.configPath,
      platformDirsEnv: processDirsEnv(),
      now: T2,
      agentName: "merge-agent",
      bypassEntityGuard: true,
    });
    const made = created.dev.newRecords(before);
    const copies = made.filter(
      (e) =>
        e.record.kind === "preference-evidence" &&
        e.record.body["preference"] === "pref-keep" &&
        typeof e.record.body["merged_from"] === "string",
    );
    for (const entry of copies) {
      const sourceId = String(entry.record.body["merged_from"]);
      const source = ids.modelIds.get(sourceId);
      ids.modelIds.set(entry.record.id, source === "E2" ? "CA2" : "CA1");
      ids.copyWriter.set(entry.record.id, "A");
    }
    const copyRecords = copies.toSorted((a, b) => {
      const sa = ids.modelIds.get(String(a.record.body["merged_from"]));
      const sb = ids.modelIds.get(String(b.record.body["merged_from"]));
      return sa === "E1" ? -1 : sb === "E1" ? 1 : 0;
    });
    const retire = made.filter(
      (e) =>
        e.record.kind === "preference-set" &&
        e.record.body["preference"] === "pref-drop" &&
        e.record.body["fields"] !== undefined,
    );
    for (const entry of retire) ids.modelIds.set(entry.record.id, "RA");
    const prepared: WriterPrepared = {
      dev: created.dev,
      setup: created.setup,
      copyRecords,
      retire,
    };
    writerRef.current = prepared;
    return prepared;
  };

  const deliverA = (entries: ReadonlyArray<LocatedRecord>) => {
    for (const entry of entries) {
      const aSetup = writerRef.current!.setup;
      const sourceModel = ids.modelIds.get(String(entry.record.body["merged_from"]));
      const rewrite = (body: Record<string, unknown>) => {
        if (sourceModel === "E1") return { ...body, merged_from: setup.e1 };
        if (sourceModel === "E2") return { ...body, merged_from: setup.e2 };
        return { ...body };
      };
      const [newId] = dev.copyInto(writerRef.current!.dev, [entry], () => "copy", rewrite);
      if (newId === undefined) continue;
      ids.copyWriter.set(newId, "A");
      voids(aSetup);
      if (sourceModel === "E2") deliveredA.add("E2");
      else deliveredA.add("E1");
      firstCopiedA = true;
    }
  };
  const voids = (value: unknown) => value;

  const deliverB = (entries: ReadonlyArray<LocatedRecord>) => {
    for (const entry of entries) {
      const sourceModel = ids.modelIds.get(String(entry.record.body["merged_from"]));
      const rewrite = (body: Record<string, unknown>) => {
        if (sourceModel === "E1") return { ...body, merged_from: setup.e1 };
        if (sourceModel === "E2") return { ...body, merged_from: setup.e2 };
        return { ...body };
      };
      const model = sourceModel === "E1" ? "CB1" : sourceModel === "E2" ? "CB2" : "CBE";
      const [newId] = dev.copyInto(freshB!.dev, [entry], () => model, rewrite);
      if (newId !== undefined) {
        ids.copyWriter.set(newId, "B");
        if (sourceModel === "E2") ids.copySource.set(newId, "E2");
      }
    }
  };
  let freshB: { dev: Device; setup: MergeSetup } | null = null;

  const cloneReaderInto = (
    prefix: string,
    device: string,
    skipWriterB: boolean,
  ): { dev: Device; setup: MergeSetup } => {
    const clone = new Device(prefix, device, ids);
    const setupClone = setupMergeDevice(clone, ids.modelIds);
    const readerEvents = dev.eventRecords();
    for (const entry of readerEvents) {
      if (skipWriterB && ids.copyWriter.get(entry.record.id) === "B") continue;
      const model = ids.modelIds.get(entry.record.id);
      if (
        entry.record.kind === "preference-set" &&
        (entry.record.body["preference"] === "pref-keep" ||
          entry.record.body["preference"] === "pref-drop")
      ) {
        continue;
      }
      if (
        entry.record.kind === "preference-evidence" &&
        entry.record.body["merged_from"] !== undefined
      ) {
        const newId = clone.appendRaw(
          entry.record.kind,
          {
            ...entry.record.body,
            merged_from:
              ids.modelIds.get(String(entry.record.body["merged_from"])) === "E2"
                ? setupClone.e2
                : setupClone.e1,
          },
          entry.partition,
          entry.record.agent,
        );
        ids.modelIds.set(newId, model ?? "copy");
        const writer = ids.copyWriter.get(entry.record.id);
        if (writer !== undefined) ids.copyWriter.set(newId, writer);
      }
    }
    return { dev: clone, setup: setupClone };
  };

  const check = (index: number) => {
    const f = factOf(trace, index);
    const keep = prefState(dev, "keep");
    const drop = prefState(dev, "drop");
    const counts = countMergeCopies(keep, setup, ids);
    const dropWinner = drop?.fieldWinners["status"];
    const dropRecord = drop?.history.find((r) => r.id === dropWinner);
    const dropAuth =
      dropRecord === undefined ? "none" : String(dropRecord.body["authority"] ?? "none");
    const expectedDropAuth = f["dropped"]["auth"] as string;
    const expected = {
      cA1: f["cA1"],
      cA2: f["cA2"],
      cAE: f["cAE"],
      cB1: f["cB1"],
      cB2: f["cB2"],
      cBE: f["cBE"],
      completedA: f["completedA"],
      completedB: f["completedB"],
      mergeReported: f["mergeReported"],
      lateOnDropped: f["lateOnDropped"],
      sawOH: f["sawOH"],
      sawRetry: f["sawRetry"],
      retriedInterrupted: f["retriedInterrupted"],
      droppedStatus: f["dropped"]["value"],
      droppedAuth: expectedDropAuth === "none" ? "none" : expectedDropAuth,
    };
    const actual = {
      ...counts,
      completedA,
      completedB,
      mergeReported,
      lateOnDropped,
      sawOH,
      sawRetry,
      retriedInterrupted,
      droppedStatus: drop === undefined ? "none" : String(drop.fields["status"] ?? "none"),
      droppedAuth: expectedDropAuth === "none" ? "none" : dropAuth,
    };
    checks.push({
      trace: trace.schedule,
      step: index,
      record: index === 0 ? "init" : recordOf(trace, index),
      actual,
      expected,
    });
  };

  try {
    check(0);
    for (let i = 1; i <= trace.steps.length; i += 1) {
      const record = recordOf(trace, i);
      if (
        record === "mergeA-shared" ||
        record === "mergeA-private" ||
        record === "mergeA-complete"
      ) {
        const prepared = prepareWriterA();
        if (record === "mergeA-shared") {
          const shared = prepared.copyRecords.filter(
            (e) => ids.modelIds.get(String(e.record.body["merged_from"])) === "E1",
          );
          deliverA(shared.length > 0 ? shared : prepared.copyRecords.slice(0, 1));
        } else if (record === "mergeA-private") {
          const priv = prepared.copyRecords.filter(
            (e) => ids.modelIds.get(String(e.record.body["merged_from"])) === "E2",
          );
          deliverA(priv.length > 0 ? priv : prepared.copyRecords.slice(1, 2));
        } else {
          for (const entry of prepared.retire) {
            const newId = dev.appendRaw(
              entry.record.kind,
              { ...entry.record.body },
              entry.partition,
              entry.record.agent,
            );
            ids.modelIds.set(newId, "RA");
          }
          completedA = true;
          mergeReported = true;
        }
      } else if (record === "retryA") {
        const clone = cloneReaderInto(`o2b-mo-r-${trace.schedule}-`, "dev-rt", true);
        try {
          for (const source of deliveredA) {
            const sourceId = source === "E1" ? clone.setup.e1 : clone.setup.e2;
            const id = clone.dev.appendRaw("preference-evidence", {
              preference: "pref-keep",
              result: "applied",
              artifact: "[[notes/replayed]]",
              merged_from: sourceId,
            });
            void id;
          }
          const before = new Set(clone.dev.eventRecords().map((e) => e.record.id));
          clone.dev.activate();
          let mergeOk = true;
          try {
            rules.mergePreferences(clone.dev.env.vault, "pref-keep", "pref-drop", {
              policy: testRulePolicy,
              configPath: clone.dev.env.configPath,
              platformDirsEnv: processDirsEnv(),
              now: T2,
              agentName: "merge-agent",
              bypassEntityGuard: true,
            });
          } catch (err) {
            if (err instanceof rules.BrainMergeError) mergeOk = false;
            else throw err;
          }
          if (!mergeOk) throw new Error("retry replay: merge refused");
          const made = clone.dev.newRecords(before);
          for (const entry of made) {
            if (
              entry.record.kind === "preference-evidence" &&
              entry.record.body["preference"] === "pref-keep" &&
              typeof entry.record.body["merged_from"] === "string"
            ) {
              const src = ids.modelIds.get(String(entry.record.body["merged_from"]));
              const model = src === "E2" ? "CA2R" : "CA1R";
              const [newId] = dev.copyInto(
                clone.dev,
                [entry],
                () => model,
                (body) => ({
                  ...body,
                  merged_from:
                    ids.modelIds.get(String(body["merged_from"])) === "E2" ? setup.e2 : setup.e1,
                }),
              );
              if (newId !== undefined) ids.copyWriter.set(newId, "A");
            } else if (
              entry.record.kind === "preference-set" &&
              entry.record.body["preference"] === "pref-drop" &&
              entry.record.body["fields"] !== undefined
            ) {
              const newId = dev.appendRaw(
                entry.record.kind,
                { ...entry.record.body },
                entry.partition,
                entry.record.agent,
              );
              ids.modelIds.set(newId, "RA");
            }
          }
          retriedInterrupted = firstCopiedA && !completedA;
          sawRetry = true;
          completedA = true;
          mergeReported = true;
        } finally {
          clone.dev.cleanup();
        }
      } else if (record === "mergeB") {
        const clone = cloneReaderInto(`o2b-mo-b-${trace.schedule}-`, "dev-mb", false);
        try {
          const before = new Set(clone.dev.eventRecords().map((e) => e.record.id));
          clone.dev.activate();
          rules.mergePreferences(clone.dev.env.vault, "pref-keep", "pref-drop", {
            policy: testRulePolicy,
            configPath: clone.dev.env.configPath,
            platformDirsEnv: processDirsEnv(),
            now: T2,
            agentName: "merge-agent",
            bypassEntityGuard: true,
          });
          const made = clone.dev.newRecords(before);
          freshB = clone;
          deliverB(
            made.filter(
              (e) =>
                (e.record.kind === "preference-evidence" &&
                  e.record.body["preference"] === "pref-keep") ||
                (e.record.kind === "preference-set" &&
                  e.record.body["preference"] === "pref-drop" &&
                  e.record.body["fields"] !== undefined),
            ),
          );
          for (const entry of made) {
            if (
              entry.record.kind === "preference-set" &&
              entry.record.body["preference"] === "pref-drop"
            ) {
              const newId = dev.appendRaw(
                entry.record.kind,
                { ...entry.record.body },
                entry.partition,
                entry.record.agent,
              );
              ids.modelIds.set(newId, "RB");
              completedB = true;
              mergeReported = true;
            }
          }
        } finally {
          // Keep the clone alive only until delivery; the records were copied.
          clone.dev.cleanup();
        }
      } else if (record === "lateEvidence") {
        const stale = new Device(`o2b-mo-l-${trace.schedule}-`, "dev-le", ids);
        try {
          stale.perform("K", () =>
            stale.write("keep", "Keep the canonical rule", {
              authority: "agent",
              topic: "shared-topic",
            }),
          );
          stale.perform("D", () =>
            stale.write("drop", "Drop these words", { authority: "agent", topic: "shared-topic" }),
          );
          stale.activate();
          const before = new Set(stale.eventRecords().map((e) => e.record.id));
          rules.appendApplyEvidence(
            stale.env.vault,
            {
              pref_id: "pref-drop",
              artifact: "[[notes/late]]",
              result: "applied",
              agent: "evidence-agent",
            },
            { platformDirsEnv: processDirsEnv(), now: T2 },
          );
          for (const entry of stale.newRecords(before)) {
            if (entry.record.kind === "preference-evidence") {
              const newId = dev.appendRaw(
                entry.record.kind,
                { ...entry.record.body },
                entry.partition,
                entry.record.agent,
              );
              ids.modelIds.set(newId, "ELATE");
            }
          }
          if (completedA) lateOnDropped += 1;
        } finally {
          stale.cleanup();
        }
      } else if (record === "ownerStatus") {
        const id = dev.appendRaw(
          "preference-set",
          {
            authority: "human",
            preference: "pref-drop",
            fields: { status: "confirmed" },
          },
          "shared",
          "owner",
        );
        ids.modelIds.set(id, "OH");
        sawOH = true;
      } else {
        throw new Error(`mergeOnce replay: unknown record ${record}`);
      }
      check(i);
    }
    return checks;
  } finally {
    writerRef.current?.dev.cleanup();
    dev.cleanup();
  }
}

export function replayMerge(trace: Trace): StepCheck[] {
  return runMergeOnce(trace);
}
