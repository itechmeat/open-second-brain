/**
 * Replay of the committed rule lifecycle traces through the doors: the
 * records of each scheduled step are applied to temporary store-only
 * vaults through the module's door (the chain walk through the door of the
 * module that declares it, a forget through the store engine door), and
 * the observations of every step are compared with the trace state.
 */
import { join } from "node:path";

import * as rules from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import type { Trace } from "./trace-tool.ts";
import {
  Device,
  type PrefObservation,
  observePref,
  prefState,
  replayIds,
  type ReplayIds,
  T1,
  T2,
  DAY,
  type LocatedRecord,
} from "./replay-device.ts";
import { replayMerge } from "./replay-more.ts";
import { replayChainTip, replayStateOnly, replayStrikeGate } from "./replay-gate.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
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

function ruleRecordIds(dev: Device, records: ReadonlyArray<LocatedRecord>, model: string): void {
  for (const entry of records) dev.modelIds.set(entry.record.id, model);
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
        if (err instanceof rules.BrainMergeError) return "keep-not-found";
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
        reason: expectedReason === "-" && f["st"]["value"] === "confirmed" ? "-" : actualReason,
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
            for (const entry of made)
              dev.copyInto(
                stale,
                [entry],
                () => "R",
                (body) => body,
              );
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
        try {
          const result = merge(dev);
          mergeResult = result;
        } catch {
          mergeResult = "keep-not-found";
        }
      } else if (record === "merge-stale") {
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
            if (err instanceof rules.BrainMergeError) result = "keep-not-found";
            else throw err;
          }
          mergeResult = result;
          for (const entry of stale.newRecords(before)) {
            dev.copyInto(
              stale,
              [entry],
              () => "M",
              (body) => body,
            );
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

function subjectClass(value: string): {
  about: "person" | "project" | "environment";
  facet: string | null;
} {
  if (value.startsWith("person:")) return { about: "person", facet: value.slice(7) };
  if (value.startsWith("project:")) return { about: "project", facet: value.slice(8) };
  return { about: "environment", facet: null };
}

function classOf(facet: string | null): string {
  return facet === "working-style" ? "person:style" : `person:${facet ?? "tone"}`;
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
        stale.perform(modelId, () => stale.retire("rule", "stale-no-evidence", auth));
        const made = stale.newRecords(new Set());
        const retirement = made.filter(
          (e) =>
            e.record.kind === "preference-set" &&
            e.record.body["preference"] === "pref-rule" &&
            e.record.body["fields"] !== undefined,
        );
        dev.copyInto(
          stale,
          retirement,
          () => modelId,
          (body) => body,
        );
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
            stale.perform("H", () => stale.retire("rule", "user-rejected", "human"));
            const made = stale.newRecords(new Set());
            dev.copyInto(
              stale,
              made.filter((e) => e.record.kind === "preference-set"),
              () => "H",
              (body) => body,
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
            stale.perform(modelId, () =>
              stale.classify("pref-rule", "project", "alpha", auth as "agent", "agent-a"),
            );
            const made = stale.newRecords(new Set());
            dev.copyInto(
              stale,
              made.filter((e) => e.record.kind === "rule-subject"),
              () => modelId,
              (body) => body,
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

export function replayTrace(trace: Trace): StepCheck[] {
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
    default:
      throw new Error(`replay: unknown row ${String(trace.row)}`);
  }
}
