/**
 * Replay of the chainTip, stateOnly and strikeGate rows of the rule
 * lifecycle model through the doors.
 */
import { openRules } from "../../../src/core/rules/index.ts";
import { resolveChainTip } from "../../../src/core/paths/index.ts";
import type { DualWriteRecord } from "../../../src/core/store/dual-write.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import type { Trace } from "./trace-tool.ts";
import { DAY, Device, prefState, replayIds, T0, T2 } from "./replay-device.ts";
import type { StepCheck } from "./replay.ts";

const rules = await openRules().groups("lifecycle", "preferences", "subjects");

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

// ----- chainTip -------------------------------------------------------------

function runChainTip(trace: Trace): StepCheck[] {
  const ids = replayIds();
  const dev = new Device(`o2b-ct-${trace.schedule}-`, "dev-ct", ids);
  const checks: StepCheck[] = [];
  try {
    dev.perform("A", () =>
      dev.write("a", "The predecessor rule", { authority: "agent", topic: "chain" }),
    );
    const initialFact = factOf(trace, 0);
    const maxDepth = Number(initialFact["maxDepth"] ?? 2);
    const check = (index: number) => {
      const f = factOf(trace, index);
      dev.activate();
      const lookup = rules.buildChainLookup(dev.env.vault);
      const result = resolveChainTip("pref-a", lookup, { maxDepth });
      const tip = result.tip === "pref-a" ? "A" : result.tip === "pref-b" ? "B" : result.tip;
      const existsA = rules.preferencePresence(dev.env.vault, "a", dev.env.configPath) !== "absent";
      const existsB = prefState(dev, "b")?.exists ?? false;
      const expected = {
        tip: f["tip"],
        steps: f["steps"],
        cycle: f["cycle"],
        resolvedAll: f["resolvedAll"],
        existsA: f["existsA"],
        ...(f["existsB"] === true ? { existsB: true } : {}),
      };
      const actual = {
        tip,
        steps: result.steps,
        cycle: result.cycle,
        resolvedAll: result.resolvedAll,
        existsA,
        ...(f["existsB"] === true ? { existsB } : {}),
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
      if (record === "supersede-A-B" || record === "supersede-A-B-2") {
        dev.supersede("a", "pref-b");
      } else if (record === "supersede-B-A") {
        if (prefState(dev, "b") === undefined) {
          dev.write("b", "The successor rule", { authority: "agent", topic: "chain" });
        }
        dev.supersede("b", "pref-a");
      } else if (record === "rule-B") {
        dev.write("b", "The successor rule", { authority: "agent", topic: "chain" });
      } else {
        throw new Error(`chainTip replay: unknown record ${record}`);
      }
      check(i);
    }
    return checks;
  } finally {
    dev.cleanup();
  }
}

// ----- stateOnly ------------------------------------------------------------

const STATE_FIELDS = new Set([
  "status",
  "confirmed_at",
  "retired_at",
  "unconfirmed_until",
  "expiration_date",
]);

function recordOfHistory(
  state: {
    readonly history: ReadonlyArray<StoreRecord>;
    readonly fieldWinners: Readonly<Record<string, string>>;
  },
  field: string,
): StoreRecord | undefined {
  return state.history.find((r) => r.id === state.fieldWinners[field]);
}

function runStateOnly(trace: Trace): StepCheck[] {
  const ids = replayIds();
  const dev = new Device(`o2b-so-${trace.schedule}-`, "dev-so", ids);
  const staging = new Device(`o2b-so-st-${trace.schedule}-`, "dev-stg", ids);
  const checks: StepCheck[] = [];
  let removed = trace.initial === "already-removed";
  let sawState = false;
  let sawSource = false;
  try {
    dev.perform("K", () => dev.write("rule", "W", { authority: "agent", topic: "P1" }));
    staging.activate();
    const removeId = staging.appendRaw("preference-remove", {
      authority: "agent",
      preference: "pref-rule",
    });
    const sourceDual: DualWriteRecord = {
      stream: "events",
      kind: "preference-set",
      agent: "agent-a",
      body: {
        authority: "agent",
        preference: "pref-rule",
        fields: { status: "retired", principle: "W2", topic: "P1" },
      },
      private: true,
    };
    dev.activate();
    const made = rules.withRuleState("pref-rule", [sourceDual], dev.env.configPath);
    if (made.length !== 2) throw new Error("stateOnly replay: the state pair was not built");
    const madeIds = made.map((rec) =>
      staging.appendRaw(
        rec.kind,
        { ...(rec.body as Record<string, unknown>) },
        "shared",
        rec.agent ?? "agent-a",
        "events",
      ),
    );
    const madeRecords = madeIds.map((id) => staging.recordById(id)!);
    const stateRecord = madeRecords.find((record) => {
      const fields = (record.body["fields"] ?? {}) as Record<string, unknown>;
      return !("principle" in fields);
    });
    const sourceRecord = madeRecords.find((record) => {
      const fields = (record.body["fields"] ?? {}) as Record<string, unknown>;
      return "principle" in fields;
    });
    if (stateRecord === undefined || sourceRecord === undefined) {
      throw new Error("stateOnly replay: the state and source records were not distinguished");
    }
    const removeRecord = staging.recordById(removeId)!;
    if (removed) dev.deliverRawCopy(removeRecord);

    const check = (index: number) => {
      const f = factOf(trace, index);
      const state = prefState(dev, "rule");
      const winner = state === undefined ? undefined : recordOfHistory(state, "status");
      const winnerKind =
        winner === undefined
          ? "none"
          : winner.kind === "preference-remove"
            ? "remove"
            : winner.body["state_only"] === true
              ? "state"
              : "content";
      const rawStatus = state?.fields["status"];
      const baseOnlyRemoved =
        state !== undefined && !state.exists && (rawStatus === "confirmed" || rawStatus === "none");
      const statusValue = baseOnlyRemoved ? "none" : (rawStatus ?? "none");
      const statusKind = statusValue === "none" ? "remove" : winnerKind;
      const exists = state?.exists ?? false;
      const words = exists ? String(state?.fields["principle"] ?? "") : "";
      const stateRecordWords = madeRecords
        .filter((record) => record.id === stateRecord.id)
        .reduce((count, record) => {
          const fields = (record.body["fields"] ?? {}) as Record<string, unknown>;
          const extra = Object.keys(fields).filter((key) => !STATE_FIELDS.has(key));
          return count + (extra.length > 0 ? 1 : 0);
        }, 0);
      const expectedExists = f["ex"]["value"] === "yes";
      const expected = {
        ruleExists: expectedExists,
        words: f["words"]["value"],
        contentExists: f["contentEx"]["value"] === "yes",
        stateWordCount: f["stateWordCount"],
        sawRemoval: f["sawRemoval"],
        sawState: f["sawState"],
        sawSource: f["sawSource"],
        ...(expectedExists
          ? { status: f["status"]["value"], statusWinnerKind: f["status"]["kind"] }
          : {}),
      };
      const actual = {
        ruleExists: exists,
        words,
        contentExists: exists,
        stateWordCount: stateRecordWords,
        sawRemoval: removed,
        sawState,
        sawSource,
        ...(expectedExists ? { status: statusValue, statusWinnerKind: statusKind } : {}),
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
      if (record === "remove") {
        dev.deliverRawCopy(removeRecord);
        removed = true;
      } else if (record === "state") {
        dev.deliverRawCopy(stateRecord);
        sawState = true;
      } else if (record === "source") {
        dev.deliverRawCopy(sourceRecord);
        sawSource = true;
      } else {
        throw new Error(`stateOnly replay: unknown record ${record}`);
      }
      check(i);
    }
    return checks;
  } finally {
    staging.cleanup();
    dev.cleanup();
  }
}

// ----- strikeGate -----------------------------------------------------------

const STRIKES: Readonly<Record<string, { id: string; agent: string; stamp: number }>> = {
  "strike-a-31": { id: "SA31", agent: "agent-a", stamp: -62 },
  "strike-a-31t": { id: "SA31T", agent: "agent-a", stamp: -62 },
  "strike-a-30": { id: "SA30", agent: "agent-a", stamp: -60 },
  "strike-a-30t": { id: "SA30T", agent: "agent-a", stamp: -60 },
  "strike-a-29": { id: "SA29", agent: "agent-a", stamp: -58 },
  "strike-a-half": { id: "SAH", agent: "agent-a", stamp: 1 },
  "strike-a-plus1": { id: "SAP1", agent: "agent-a", stamp: 2 },
  "strike-a-plus15": { id: "SAP15", agent: "agent-a", stamp: 3 },
  "strike-b-30": { id: "SB30", agent: "agent-b", stamp: -60 },
  "strike-b-30t": { id: "SB30T", agent: "agent-b", stamp: -60 },
};

const HALF_DAY = 12 * 60 * 60 * 1000;
const PRINCIPLE = "Keep rules about person tone short today";
const OWNER_RAW = "Please keep rules short today";

function modelStamp(at: number, base: number): number {
  return Math.round((at - base) / HALF_DAY);
}

function subjectProjection(
  subject:
    | {
        readonly about: string;
        readonly facet: string | null;
        readonly project: string | null;
      }
    | undefined,
): string {
  if (subject === undefined) return "unclassified";
  if (subject.about === "person") {
    return subject.facet === "working-style" ? "person:style" : `person:${subject.facet}`;
  }
  if (subject.about === "project") return `project:${subject.project}`;
  return "environment";
}

function runStrikeGate(trace: Trace): StepCheck[] {
  const ids = replayIds();
  const dev = new Device(`o2b-sg-${trace.schedule}-`, "dev-sg", ids);
  const checks: StepCheck[] = [];
  const delivered = new Set<string>();
  const results: Array<Record<string, unknown>> = [];
  const base = T2.getTime();
  const writeOffset = trace.initial === "write-later" ? 1 : 0;
  const writeAt = base + writeOffset * HALF_DAY;
  try {
    dev.perform("SUBJ", () => {
      dev.write("rule", PRINCIPLE, { authority: "agent", topic: "P1" });
      dev.activate();
      rules.classifyRules([{ preference: "pref-rule", about: "person", facet: "tone" }], {
        agent: "agent-a",
        authority: "agent",
        now: T0,
        configPath: dev.env.configPath,
      });
    });
    dev.appendRaw(
      "setting-set",
      { authority: "human", key: "rules.strike_limit", value: 2 },
      "shared",
      "operator",
      "settings",
    );
    for (const entry of dev.eventRecords()) {
      if (entry.record.kind === "rule-subject") ids.modelIds.set(entry.record.id, "SUBJ");
    }
    const read = () => rules.readRuleSubjects(dev.env.configPath)!;
    const strikesModel = () =>
      read().strikes.map((s) => ({ agent: s.agent, stamp: modelStamp(s.at, base) }));
    const subjectNow = () => read().subjects.get("pref-rule");
    const subjectModel = () => {
      const subject = subjectNow();
      return {
        value: subjectProjection(subject),
        auth: subject?.authority ?? "none",
      };
    };
    const check = (index: number, actionResult: Record<string, unknown> | null) => {
      const f = factOf(trace, index);
      const expectedStrikes = (f["strikes"] as Array<{ agent: string; stamp: number }>).map(
        (s) => ({ agent: s.agent, stamp: s.stamp }),
      );
      const expectedSubject = { value: f["subject"]["value"], auth: f["subject"]["auth"] };
      const actual = {
        strikes: strikesModel(),
        subject: subjectModel(),
        results: results.length,
        ...(actionResult !== null ? { result: actionResult } : {}),
      };
      const expected = {
        strikes: expectedStrikes,
        subject: expectedSubject,
        results: (f["results"] as unknown[]).length,
        ...(actionResult !== null ? { result: (f["results"] as unknown[]).at(-1) } : {}),
      };
      checks.push({
        trace: trace.schedule,
        step: index,
        record: index === 0 ? "init" : recordOf(trace, index),
        actual,
        expected,
      });
    };
    check(0, null);

    for (let i = 1; i <= trace.steps.length; i += 1) {
      const record = recordOf(trace, i);
      const beforeStrikes = strikesModel();
      const beforeSubject = subjectModel();
      let newResult: Record<string, unknown> | null = null;
      const strike = STRIKES[record];
      if (strike !== undefined) {
        if (!delivered.has(strike.id)) {
          delivered.add(strike.id);
          const at = base + strike.stamp * HALF_DAY;
          const id = dev.appendRaw("rule-strike", {
            authority: "agent",
            agent: strike.agent,
            preference: "pref-rule",
            reason: "misfiled person rule",
            at: new Date(at).toISOString(),
          });
          ids.modelIds.set(id, strike.id);
        }
      } else if (record.startsWith("feedback-") || record === "owner-write") {
        const isFeedback = record.startsWith("feedback-");
        const sentence =
          record === "feedback-valid"
            ? "valid"
            : record === "feedback-fabricated"
              ? "fabricated"
              : "none";
        const suppliedName = record === "feedback-supplied" ? "agent-b" : "agent-a";
        const raw = sentence === "none" ? null : OWNER_RAW;
        const ownerQuote = sentence === "fabricated" ? "Those are not the owner's words" : null;
        let outcome: Record<string, unknown>;
        if (record === "owner-write") {
          const res = dev.checkSubject({
            preference: "pref-rule",
            about: "person",
            facet: "tone",
            texts: [PRINCIPLE],
            raw: null,
            agent: "owner",
            authority: "human",
            now: new Date(writeAt),
          });
          outcome = {
            kind: "owner-write",
            writerIdentity: "-",
            suppliedName: "-",
            writeAt: writeOffset,
            visibleStrikes: beforeStrikes,
            requestedClass: "-",
            foldedClass: beforeSubject.value,
            foldedAuth: beforeSubject.auth,
            sentence: "-",
            outcome: res.refused ? "refused" : "accepted",
            reason: res.refused ? "person_rule_gated" : "-",
            remedy: "-",
          };
        } else {
          const res = dev.checkSubject({
            preference: "pref-rule",
            about: "person",
            facet: "tone",
            texts: [PRINCIPLE],
            raw,
            agent: suppliedName,
            strikeAgent: "agent-a",
            authority: "agent",
            now: new Date(writeAt),
            ownerQuote,
          });
          const quote = res.message?.includes("The raw given is not the owner's") ?? false;
          outcome = {
            kind: "feedback",
            writerIdentity: "agent-a",
            suppliedName,
            writeAt: writeOffset,
            visibleStrikes: beforeStrikes,
            requestedClass: "-",
            foldedClass: beforeSubject.value,
            foldedAuth: beforeSubject.auth,
            sentence: isFeedback ? sentence : "-",
            outcome: res.refused ? "refused" : "accepted",
            reason: res.refused ? "person_rule_gated" : "-",
            remedy: res.refused ? (quote ? "gate-remedy+owner-quote" : "gate-remedy") : "-",
          };
        }
        newResult = outcome;
      } else if (
        record === "owner-class" ||
        record === "classification-new" ||
        record === "classification-project" ||
        record === "classification-same"
      ) {
        const owner = record === "owner-class";
        const item =
          record === "classification-project"
            ? { preference: "pref-rule", about: "project" as const, project: "alpha" }
            : record === "classification-same"
              ? { preference: "pref-rule", about: "person" as const, facet: "tone" as const }
              : {
                  preference: "pref-rule",
                  about: "person" as const,
                  facet: "working-style" as const,
                };
        const requested =
          record === "classification-project"
            ? "project:alpha"
            : record === "classification-new"
              ? "person:style"
              : record === "classification-same"
                ? "person:tone"
                : "-";
        dev.activate();
        // The remedy names the writer's strikes the gate counts: its own,
        // from the window's start to one day after the write.
        const counted = read().strikes.filter(
          (s) => s.agent === "agent-a" && s.at >= writeAt - 30 * DAY && s.at <= writeAt + DAY,
        ).length;
        const outcome = rules.classifyRules([item], {
          agent: owner ? "owner" : "agent-a",
          authority: owner ? "human" : "agent",
          now: new Date(writeAt),
          configPath: dev.env.configPath,
        })[0]!;
        const gated =
          outcome.status === "refused" && outcome.reason === rules.strikeGateRemedy(counted);
        const mapped =
          outcome.status === "classified"
            ? "accepted"
            : outcome.status === "refused"
              ? "refused"
              : outcome.status;
        newResult = {
          kind: owner ? "owner-class" : "classification",
          writerIdentity: owner ? "-" : "agent-a",
          suppliedName: owner ? "-" : "agent-a",
          writeAt: writeOffset,
          visibleStrikes: beforeStrikes,
          requestedClass: requested,
          foldedClass: beforeSubject.value,
          foldedAuth: beforeSubject.auth,
          sentence: "-",
          outcome: mapped,
          reason: mapped === "refused" ? (gated ? "person_rule_gated" : outcome.reason) : "-",
          remedy: mapped === "refused" ? (gated ? "gate-remedy" : "-") : "-",
        };
      } else {
        throw new Error(`strikeGate replay: unknown record ${record}`);
      }
      if (newResult !== null) results.push(newResult);
      check(i, newResult);
    }
    return checks;
  } finally {
    dev.cleanup();
  }
}

export function replayChainTip(trace: Trace): StepCheck[] {
  return runChainTip(trace);
}

export function replayStateOnly(trace: Trace): StepCheck[] {
  return runStateOnly(trace);
}

export function replayStrikeGate(trace: Trace): StepCheck[] {
  return runStrikeGate(trace);
}
