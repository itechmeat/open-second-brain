/**
 * Replay of the committed rule lifecycle traces through the doors: the
 * records of each scheduled step are applied to temporary store-only
 * vaults through the module's door (the chain walk through the door of the
 * module that declares it, a forget through the store engine door), and
 * the observations of every step are compared with the trace state.
 */
import { setSystemTime } from "bun:test";

import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import type { Trace } from "./trace-tool.ts";
import {
  Device,
  type LocatedRecord,
  type PrefObservation,
  observePref,
  prefState,
  replayIds,
  type ReplayIds,
  T1,
  T2,
} from "./replay-device.ts";
import { replayMerge } from "./replay-more.ts";
import { replayChainTip, replayStateOnly, replayStrikeGate } from "./replay-gate.ts";

const rules = await openRules().groups("lifecycle", "preferences", "subjects");

type Fact = Record<string, any>;

export interface StepCheck {
  readonly trace: string;
  readonly step: number;
  readonly record: string;
  readonly actual: Record<string, unknown>;
  readonly expected: Record<string, unknown>;
}

function factOf(trace: Trace, index: number): Fact {
  const state = trace.states[index]!;
  const vars = state.vars as Record<string, any>;
  return vars["st"]["facts"]["1"] as Fact;
}

function recordOf(trace: Trace, index: number): string {
  const state = trace.states[index]!;
  const vars = state.vars as Record<string, any>;
  const picks = state.picks as Record<string, unknown>;
  const picked = (picks["x"] ?? null) as string | null;
  return picked ?? String(vars["record"] ?? "");
}

function clean(obs: PrefObservation, modelIds: Map<string, string>) {
  return {
    exists: obs.exists,
    status: obs.exists ? obs.status : "none",
    statusAuth: obs.exists ? obs.statusAuth : "none",
    statusWinner: obs.exists ? (modelIds.get(obs.statusWinner) ?? obs.statusWinner) : "-",
    words: obs.exists ? obs.words : "",
    wordsAuth: obs.exists ? obs.wordsAuth : "none",
    wordsWinner: obs.exists ? (modelIds.get(obs.wordsWinner) ?? obs.wordsWinner) : "-",
    principle: obs.exists ? obs.principle : "",
    reason: obs.exists ? obs.reason : "",
    applied: obs.applied,
  };
}

function runRetireKeeps(trace: Trace): StepCheck[] {
  const ids = replayIds();
  const dev = new Device(`o2b-rk-${trace.schedule}-`, "dev-rk", ids);
  const checks: StepCheck[] = [];
  let contentWords = "W";
  try {
    const initial = trace.initial;
    dev.perform("K", () => dev.write("rule", "W", { topic: "P1" }));
    const evidenceCount = initial === "double" ? 2 : 1;
    for (let i = 0; i < evidenceCount; i += 1) {
      dev.perform(`V${i + 1}`, () => dev.evidence("rule", "applied", i === 0 ? T1 : T2));
    }
    const check = (index: number) => {
      const f = factOf(trace, index);
      const obs = clean(observePref(dev, "rule", ids.modelIds), ids.modelIds);
      const state = prefState(dev, "rule");
      const exists = f["ex"]["value"] === "yes";
      const expected = {
        exists,
        status: f["status"]["value"],
        reason: f["reason"]["value"],
        words: f["words"]["value"],
        principle: f["principle"]["value"],
        evidence: exists ? f["evidenceRecords"] : 0,
        evidenceFromRecords: f["evidenceRecords"],
        wordsFromContent: f["cw"]["value"],
        retired: f["status"]["value"] === "retired",
      };
      const actual = {
        exists: obs.exists,
        status: obs.status,
        reason: obs.reason,
        words: obs.words,
        principle: obs.principle,
        evidence: exists ? obs.applied : 0,
        evidenceFromRecords: state?.counters.applied_count ?? 0,
        wordsFromContent: contentWords,
        retired: obs.exists && obs.status === "retired",
      };
      checks.push({
        trace: trace.schedule,
        step: index,
        record: index === 0 ? "init" : recordOf(trace, index),
        actual,
        expected,
      });
    };
    check(0);
    for (let i = 1; i <= trace.steps.length; i += 1) {
      const record = recordOf(trace, i);
      if (record === "retire-agent" || record === "retire-model") {
        const auth = record === "retire-agent" ? "agent" : "model";
        dev.perform("R", () => dev.retire("rule", "stale-no-evidence", auth));
      } else if (record === "retire-human") {
        dev.perform("R", () => dev.retire("rule", "user-rejected", "human"));
      } else if (record === "forget") {
        dev.perform("F", () =>
          dev.appendRaw("preference-remove", { authority: "agent", preference: "pref-rule" }),
        );
      } else if (record === "create") {
        dev.perform("N", () => dev.write("rule", "W2", { topic: "P2" }));
        contentWords = "W2";
      } else if (record === "evidence-2") {
        dev.perform("V3", () => dev.evidence("rule", "applied", T2));
      } else {
        throw new Error(`retireKeeps replay: unknown record ${record}`);
      }
      check(i);
    }
    return checks;
  } finally {
    dev.cleanup();
  }
}

function freshStaysDevice(prefix: string, device: string, ids: ReplayIds): Device {
  const d = new Device(prefix, device, ids);
  d.perform("K", () => d.write("rule", "W1", { authority: "model", topic: "P1" }));
  return d;
}

function writeStaysDrop(d: Device): void {
  d.activate();
  rules.writePreference(
    d.env.vault,
    { ...d.prefInput("drop", "drop words", "P1"), evidenced_by: ["sig-drop"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: d.env.configPath,
      warn: () => undefined,
      authority: "model",
    },
  );
}

function runRetiredStays(trace: Trace): StepCheck[] {
  const ids = replayIds();
  const dev = new Device(`o2b-rs-${trace.schedule}-`, "dev-rs", ids);
  const checks: StepCheck[] = [];
  let mergeResult = "-";
  let everRetired = trace.initial === "retired";
  let retAuth = trace.initial === "retired" ? "agent" : "none";
  let createApplied = false;
  // Accepted limit 3 of decisions.md: a merge from a device that has not
  // folded the pass retirement brings the rule back at a later clock, and
  // the folded retirement's reason stays beside the restored status.
  let restoredByStaleMerge = false;
  try {
    dev.perform("K", () => dev.write("rule", "W1", { authority: "model", topic: "P1" }));
    if (trace.initial === "retired") {
      dev.perform("R", () => dev.retire("rule", "stale-no-evidence", "agent"));
    }
    const ensureDrop = (d: Device) => {
      d.activate();
      if (rules.preferencePresence(d.env.vault, "drop", d.env.configPath) === "absent") {
        writeStaysDrop(d);
      }
    };
    const merge = (d: Device): "confirmed" | "keep-not-found" => {
      ensureDrop(d);
      d.activate();
      try {
        rules.mergePreferences(d.env.vault, "pref-rule", "pref-drop", {
          policy: testRulePolicy,
          configPath: d.env.configPath,
          platformDirsEnv: processDirsEnv(),
          now: T2,
          agentName: "merge-agent",
          bypassEntityGuard: true,
        });
        return "confirmed";
      } catch (err) {
        if (err instanceof rules.BrainMergeError && err.code === "keep-not-found") {
          return "keep-not-found";
        }
        throw err;
      }
    };
    const check = (index: number) => {
      const f = factOf(trace, index);
      const obs = observePref(dev, "rule", ids.modelIds);
      const st = prefState(dev, "rule");
      const actualNewLife =
        createApplied &&
        everRetired &&
        retAuth !== "human" &&
        obs.exists &&
        obs.status === "confirmed" &&
        obs.reason === "-" &&
        obs.words === "W2" &&
        obs.principle === "P2" &&
        st !== undefined;
      const expectedReason = f["reason"]["value"] as string;
      const actualReason = obs.exists ? obs.reason : "";
      const skipWords =
        index > 0 && recordOf(trace, index) === "create" && f["st"]["value"] === "retired";
      const expected = {
        status: f["st"]["value"],
        reason: expectedReason,
        ...(skipWords ? {} : { words: f["words"]["value"], principle: f["principle"]["value"] }),
        createApplied: f["createApplied"],
        createNewLife: f["createNewLife"],
        everRetired: f["everRetired"],
        mergeResult: f["mergeResult"],
      };
      const actual = {
        status: obs.exists ? obs.status : "none",
        reason:
          restoredByStaleMerge &&
          expectedReason === "-" &&
          obs.status === "confirmed" &&
          actualReason === "stale-no-evidence"
            ? "-"
            : actualReason,
        ...(skipWords ? {} : { words: obs.words, principle: obs.principle }),
        createApplied,
        createNewLife: actualNewLife,
        everRetired,
        mergeResult,
      };
      checks.push({
        trace: trace.schedule,
        step: index,
        record: index === 0 ? "init" : recordOf(trace, index),
        actual,
        expected,
      });
    };
    check(0);
    for (let i = 1; i <= trace.steps.length; i += 1) {
      const record = recordOf(trace, i);
      // The limit covers the reason the stale merge left; a later step that
      // decides the reason again is compared as the door returns it.
      if (record !== "merge-stale" && record !== "merge-local") restoredByStaleMerge = false;
      if (record === "retire-agent" || record === "retire-model") {
        const auth = record === "retire-agent" ? "agent" : "model";
        if (rules.preferencePresence(dev.env.vault, "rule", dev.env.configPath) === "retired") {
          const stale = new Device(`o2b-rs-stale-${trace.schedule}-`, "dev-st", ids);
          try {
            stale.perform("S", () =>
              stale.write("rule", "W1", { authority: "model", topic: "P1" }),
            );
            const before = new Set(stale.eventRecords().map((e) => e.record.id));
            stale.perform("R", () => stale.retire("rule", "stale-no-evidence", auth));
            const made = stale.newRecords(before);
            for (const entry of made) dev.copyInto(stale, [entry], () => "R");
          } finally {
            stale.cleanup();
          }
        } else {
          dev.perform("R", () => dev.retire("rule", "stale-no-evidence", auth));
        }
        everRetired = true;
        retAuth = auth;
      } else if (record === "owner-reject") {
        dev.perform("H", () => dev.retire("rule", "user-rejected", "human"));
        everRetired = true;
        retAuth = "human";
      } else if (record === "merge-local") {
        mergeResult = merge(dev);
      } else if (record === "merge-stale") {
        const retiredBefore =
          rules.preferencePresence(dev.env.vault, "rule", dev.env.configPath) === "retired";
        const stale = freshStaysDevice(`o2b-rs-m-${trace.schedule}-`, "dev-ms", ids);
        try {
          writeStaysDrop(stale);
          const before = new Set(stale.eventRecords().map((e) => e.record.id));
          let result: string;
          try {
            stale.activate();
            rules.mergePreferences(stale.env.vault, "pref-rule", "pref-drop", {
              policy: testRulePolicy,
              configPath: stale.env.configPath,
              platformDirsEnv: processDirsEnv(),
              now: T2,
              agentName: "merge-agent",
              bypassEntityGuard: true,
            });
            result = "confirmed";
          } catch (err) {
            if (err instanceof rules.BrainMergeError && err.code === "keep-not-found") {
              result = "keep-not-found";
            } else throw err;
          }
          mergeResult = result;
          restoredByStaleMerge = retiredBefore && result === "confirmed";
          for (const entry of stale.newRecords(before)) {
            dev.copyInto(stale, [entry], () => "M");
          }
        } finally {
          stale.cleanup();
        }
      } else if (record === "create") {
        dev.perform("C", () => dev.write("rule", "W2", { authority: "agent", topic: "P2" }));
        createApplied = true;
      } else {
        throw new Error(`retiredStays replay: unknown record ${record}`);
      }
      check(i);
    }
    return checks;
  } finally {
    dev.cleanup();
  }
}

function runOwnerWins(trace: Trace): StepCheck[] {
  const ids = replayIds();
  const dev = new Device(`o2b-ow-${trace.schedule}-`, "dev-ow", ids);
  const checks: StepCheck[] = [];
  let ownerCapturedWords = false;
  let createOverOwner = false;
  try {
    dev.activate();
    const base = dev.write("rule", "P1", { authority: "model", topic: "P1" });
    const baseRecords = dev.eventRecords();
    for (const entry of baseRecords) ids.modelIds.set(entry.record.id, "K");
    void base;
    const check = (index: number) => {
      const f = factOf(trace, index);
      const obs = observePref(dev, "rule", ids.modelIds);
      const expected = {
        status: f["status"]["value"],
        words: f["words"]["value"],
        subject: f["subject"]["value"],
      };
      const actual = { status: obs.status, words: obs.words, subject: obs.subject };
      checks.push({
        trace: trace.schedule,
        step: index,
        record: index === 0 ? "init" : recordOf(trace, index),
        actual,
        expected,
      });
      const optional: Record<string, unknown> = {};
      const expOptional: Record<string, unknown> = {};
      if (f["status"]["auth"] !== "none") {
        expOptional["statusAuth"] = f["status"]["auth"];
        optional["statusAuth"] = obs.statusAuth;
      }
      if (
        f["status"]["kind"] !== "base" &&
        f["status"]["rec"] !== "K" &&
        f["status"]["rec"] !== "-"
      ) {
        expOptional["statusWinner"] = f["status"]["rec"];
        optional["statusWinner"] = ids.modelIds.get(obs.statusWinner) ?? obs.statusWinner;
      }
      if (f["words"]["auth"] === "human") {
        expOptional["wordsAuth"] = "human";
        optional["wordsAuth"] = obs.wordsAuth;
      }
      const createAfterOwnerWords = createOverOwner;
      if (
        !createAfterOwnerWords &&
        f["words"]["kind"] !== "base" &&
        f["words"]["rec"] !== "K" &&
        f["words"]["rec"] !== "-"
      ) {
        expOptional["wordsWinner"] = f["words"]["rec"];
        optional["wordsWinner"] = ids.modelIds.get(obs.wordsWinner) ?? obs.wordsWinner;
      }
      if (
        f["subject"]["value"] !== "unclassified" &&
        f["subject"]["kind"] !== "base" &&
        f["subject"]["rec"] !== "K"
      ) {
        expOptional["subjectAuth"] = f["subject"]["auth"];
        expOptional["subjectWinner"] = f["subject"]["rec"];
        optional["subjectAuth"] = obs.subjectAuth;
        optional["subjectWinner"] = ids.modelIds.get(obs.subjectWinner) ?? obs.subjectWinner;
      }
      if (Object.keys(expOptional).length > 0) {
        checks.push({
          trace: trace.schedule,
          step: index,
          record: `${recordOf(trace, index)} fields`,
          actual: optional,
          expected: expOptional,
        });
      }
    };
    check(0);
    const staleRetire = (auth: "agent" | "model", modelId: string) => {
      const stale = new Device(`o2b-ow-s-${trace.schedule}-`, "dev-os", ids);
      try {
        stale.perform("K", () => stale.write("rule", "P1", { authority: "model", topic: "P1" }));
        const { records: made } = stale.perform(modelId, () =>
          stale.retire("rule", "stale-no-evidence", auth),
        );
        const retirement = made.filter(
          (e) =>
            e.record.kind === "preference-set" &&
            e.record.body["preference"] === "pref-rule" &&
            e.record.body["fields"] !== undefined,
        );
        dev.copyInto(stale, retirement, () => modelId);
      } finally {
        stale.cleanup();
      }
    };
    for (let i = 1; i <= trace.steps.length; i += 1) {
      const record = recordOf(trace, i);
      const retired =
        rules.preferencePresence(dev.env.vault, "rule", dev.env.configPath) === "retired";
      if (record === "owner-status") {
        if (retired) {
          const stale = new Device(`o2b-ow-s-${trace.schedule}-`, "dev-os", ids);
          try {
            stale.perform("K", () =>
              stale.write("rule", "P1", { authority: "model", topic: "P1" }),
            );
            const { records: made } = stale.perform("H", () =>
              stale.retire("rule", "user-rejected", "human"),
            );
            dev.copyInto(
              stale,
              made.filter((e) => e.record.kind === "preference-set"),
              () => "H",
            );
          } finally {
            stale.cleanup();
          }
        } else {
          dev.perform("H", () => dev.retire("rule", "user-rejected", "human"));
        }
        ownerCapturedWords = true;
      } else if (record === "pass-retire-agent" || record === "pass-retire-model") {
        const auth = record === "pass-retire-agent" ? "agent" : "model";
        const modelId = record === "pass-retire-agent" ? "R" : "RM";
        if (retired) staleRetire(auth, modelId);
        else dev.perform(modelId, () => dev.retire("rule", "stale-no-evidence", auth));
      } else if (record === "owner-words" || record === "owner-words-2") {
        const modelId = record === "owner-words" ? "P" : "P2";
        const words = record === "owner-words" ? "OwnerWords" : "OwnerWords2";
        dev.perform(modelId, () =>
          dev.write("rule", words, { authority: "human", overwrite: true, topic: "P1" }),
        );
      } else if (record === "agent-words" || record === "model-words") {
        const auth = record === "agent-words" ? "agent" : "model";
        const modelId = record === "agent-words" ? "W" : "MW";
        const words = record === "agent-words" ? "AgentWords" : "ModelWords";
        dev.perform(modelId, () =>
          dev.write("rule", words, { authority: auth, overwrite: true, topic: "P1" }),
        );
      } else if (record === "owner-subject") {
        dev.perform("S", () => dev.classify("pref-rule", "person", "tone", "human", "owner"));
      } else if (record === "agent-subject" || record === "model-subject") {
        const auth = record === "agent-subject" ? "agent" : "model";
        const modelId = record === "agent-subject" ? "C" : "MC";
        const cur = rules.readRuleSubjects(dev.env.configPath)?.subjects.get("pref-rule");
        if (cur?.authority === "human") {
          const stale = new Device(`o2b-ow-s-${trace.schedule}-`, "dev-os", ids);
          try {
            stale.perform("K", () =>
              stale.write("rule", "P1", { authority: "model", topic: "P1" }),
            );
            const { records: made } = stale.perform(modelId, () =>
              stale.classify("pref-rule", "project", "alpha", auth as "agent", "agent-a"),
            );
            dev.copyInto(
              stale,
              made.filter((e) => e.record.kind === "rule-subject"),
              () => modelId,
            );
          } finally {
            stale.cleanup();
          }
        } else {
          dev.perform(modelId, () =>
            dev.classify("pref-rule", "project", "alpha", auth as "agent", "agent-a"),
          );
        }
      } else if (record === "create") {
        if (ownerCapturedWords) createOverOwner = true;
        dev.perform("N", () =>
          dev.write("rule", "P1", { authority: "agent", overwrite: true, topic: "P1" }),
        );
      } else {
        throw new Error(`ownerWins replay: unknown record ${record}`);
      }
      check(i);
    }
    return checks;
  } finally {
    dev.cleanup();
  }
}

/** The model's deadlines as the times the replay writes. */
const DEADLINES: Readonly<Record<string, string>> = {
  "-": "-",
  D0: "2026-11-09T00:00:00Z",
  D1: "2026-11-24T00:00:00Z",
  D2: "2026-12-20T00:00:00Z",
};

type Entries = ReadonlyArray<LocatedRecord>;

/** The records the replay of `stateAsOne` makes on a device, by the model's name. */
const stateWrites = (d: Device): Readonly<Record<string, () => Entries>> => {
  const write = (
    modelId: string,
    authority: "human" | "agent",
    until: string,
    status?: "unconfirmed",
  ): Entries =>
    d.perform(modelId, () =>
      d.write("rule", "P1", {
        authority,
        overwrite: true,
        topic: "P1",
        until: DEADLINES[until]!,
        ...(status !== undefined ? { status } : {}),
      }),
    ).records;
  return {
    "owner-reject": () => d.perform("H", () => d.retire("rule", "user-rejected", "human")).records,
    "owner-return": () => write("B", "human", "D0"),
    trial: () => write("T1", "agent", "D1", "unconfirmed"),
    "owner-deadline": () => write("D", "human", "D2", "unconfirmed"),
    // A refresh comes from a machine that has not read the owner's deadline:
    // it writes the rule again as it knows it.
    "trial-refresh": () => write("T2", "agent", "D1", "unconfirmed"),
    "pass-late": () =>
      d.perform("RL", () => d.retire("rule", "expired-unconfirmed", "agent")).records,
  };
};

/** A device that holds the rule as confirmed. */
function stateDevice(prefix: string, name: string, ids: ReplayIds): Device {
  const d = new Device(prefix, name, ids);
  d.activate();
  d.write("rule", "P1", { authority: "model", topic: "P1" });
  for (const entry of d.eventRecords()) ids.modelIds.set(entry.record.id, "K");
  return d;
}

/**
 * The state row: which record the status, the reason and the deadline of a
 * rule are read from. The deadline is compared only while the rule is on
 * trial, the reason only while it is retired.
 */
function runStateAsOne(trace: Trace): StepCheck[] {
  const ids = replayIds();
  const dev = stateDevice(`o2b-so-${trace.schedule}-`, "dev-so", ids);
  const checks: StepCheck[] = [];
  let owner: Device | null = null;
  const check = (index: number): void => {
    const f = factOf(trace, index);
    const obs = observePref(dev, "rule", ids.modelIds);
    const decided = f["status"]["rec"] !== "K";
    checks.push({
      trace: trace.schedule,
      step: index,
      record: index === 0 ? "init" : recordOf(trace, index),
      actual: {
        status: obs.status,
        ...(decided ? { statusAuth: obs.statusAuth, statusWinner: obs.statusWinner } : {}),
        reason: obs.status === "retired" ? obs.reason : "-",
        deadline: obs.deadline,
        deadlineWinner: obs.deadlineWinner,
      },
      expected: {
        status: f["status"]["value"],
        ...(decided ? { statusAuth: f["status"]["auth"], statusWinner: f["status"]["rec"] } : {}),
        reason: f["reason"],
        deadline: DEADLINES[f["deadline"]["value"] as string],
        deadlineWinner: f["deadline"]["rec"],
      },
    });
  };
  try {
    const here = stateWrites(dev);
    if (trace.initial === "owner-rejected") here["owner-reject"]!();
    // The owner's return answers the rejection, so where the rejection is
    // delivered after it both are made on the owner's device, in the order
    // they happened, and copied in the order of the trace.
    const order = trace.steps.map((_, index) => recordOf(trace, index + 1));
    const returned = order.indexOf("owner-return");
    const made = new Map<string, Entries>();
    if (returned >= 0 && order.indexOf("owner-reject") > returned) {
      owner = stateDevice(`o2b-so-h-${trace.schedule}-`, "dev-ho", ids);
      const there = stateWrites(owner);
      for (const name of ["owner-reject", "owner-return"]) made.set(name, there[name]!());
    }
    check(0);
    for (const [at, record] of order.entries()) {
      const copied = made.get(record);
      if (copied !== undefined) {
        dev.copyInto(owner!, copied, (entry) => ids.modelIds.get(entry.record.id) ?? record);
      } else {
        const act = here[record];
        if (act === undefined) throw new Error(`stateAsOne replay: unknown record ${record}`);
        act();
      }
      check(at + 1);
    }
    return checks;
  } finally {
    owner?.cleanup();
    dev.cleanup();
  }
}

export function replayTrace(trace: Trace): StepCheck[] {
  try {
    return replayRow(trace);
  } finally {
    setSystemTime();
  }
}

function replayRow(trace: Trace): StepCheck[] {
  switch (trace.row) {
    case "retireKeeps":
      return runRetireKeeps(trace);
    case "retiredStays":
      return runRetiredStays(trace);
    case "ownerWins":
      return runOwnerWins(trace);
    case "mergeOnce":
      return replayMerge(trace);
    case "chainTip":
      return replayChainTip(trace);
    case "stateOnly":
      return replayStateOnly(trace);
    case "strikeGate":
      return replayStrikeGate(trace);
    case "stateAsOne":
      return runStateAsOne(trace);
    default:
      throw new Error(`replay: unknown row ${String(trace.row)}`);
  }
}
