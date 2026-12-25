/**
 * Property tests of the rule lifecycle laws with fixed seeds and asserted
 * counters: generated histories for each pair and witness, and generated
 * chains up to one hop past MAX_CHAIN_DEPTH.
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";

import { openRules } from "../../../src/core/rules/index.ts";
import { MAX_CHAIN_DEPTH, resolveChainTip } from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { Device, prefState, replayIds, T1, T2, DAY } from "./replay-device.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";

const rules = await openRules().groups("lifecycle", "preferences", "subjects");

setDefaultTimeout(120_000);

// Every device sets the clock; the next test, of this file or another, reads the real one.
afterEach(() => void setSystemTime());

const SEEDS = Array.from({ length: 12 }, (_, index) => index + 1);

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeDevice(prefix: string): Device {
  return new Device(prefix, "dev-prop", replayIds());
}

describe("rule lifecycle properties", () => {
  test("retireKeeps: every generated retirement keeps words and evidence, every forget removes them", () => {
    const dev = makeDevice("o2b-prop-rk-");
    let kept = 0;
    let forgotten = 0;
    let witnesses = 0;
    try {
      for (const seed of SEEDS) {
        const rand = rng(seed * 101);
        const words = `Rule wording ${seed} ${Math.floor(rand() * 1000)}`;
        const count = Math.floor(rand() * 4);
        const auth = rand() < 0.5 ? "agent" : "human";
        const slug = `rk-${seed}`;
        dev.write(slug, words, { authority: auth, topic: "property" });
        for (let i = 0; i < count; i += 1)
          dev.evidence(slug, "applied", new Date(T1.getTime() + i * 1000));
        dev.retire(slug, auth === "human" ? "user-rejected" : "stale-no-evidence", auth, T2);
        const state = prefState(dev, slug)!;
        expect(rules.preferencePresence(dev.env.vault, slug, dev.env.configPath)).toBe("retired");
        expect(state.fields["principle"]).toBe(words);
        expect(state.counters.applied_count).toBe(count);
        expect(state.exists).toBe(true);
        kept += 1;
        if (state.fields["status"] === "retired") witnesses += 1;

        const gone = `gone-${seed}`;
        dev.write(gone, words, { authority: "agent", topic: "property" });
        dev.evidence(gone, "applied", T1);
        dev.appendRaw("preference-remove", { authority: "agent", preference: `pref-${gone}` });
        expect(prefState(dev, gone)?.exists ?? false).toBe(false);
        expect(rules.preferencePresence(dev.env.vault, gone, dev.env.configPath)).toBe("absent");
        forgotten += 1;
      }
      expect(kept).toBeGreaterThanOrEqual(10);
      expect(forgotten).toBeGreaterThanOrEqual(10);
      expect(witnesses).toBeGreaterThanOrEqual(10);
    } finally {
      dev.cleanup();
    }
  });

  test("retiredStays: generated retirements stay refused to merges and create either a new life or stay retired", () => {
    const dev = makeDevice("o2b-prop-rs-");
    let refused = 0;
    let newLife = 0;
    let ownerKept = 0;
    let witnesses = 0;
    try {
      for (const seed of SEEDS) {
        const auth = seed % 3 === 0 ? "human" : seed % 2 === 0 ? "model" : "agent";
        const keep = `rs-keep-${seed}`;
        const drop = `rs-drop-${seed}`;
        dev.write(keep, `Original words ${seed}`, {
          authority: auth,
          topic: "property",
          scope: "work",
        });
        dev.write(drop, `Drop words ${seed}`, {
          authority: "agent",
          topic: "property",
          scope: "work",
        });
        dev.retire(keep, auth === "human" ? "user-rejected" : "stale-no-evidence", auth, T2);
        expect(() =>
          rules.mergePreferences(dev.env.vault, `pref-${keep}`, `pref-${drop}`, {
            policy: testRulePolicy,
            configPath: dev.env.configPath,
            platformDirsEnv: processDirsEnv(),
            now: T2,
            agentName: "merge-agent",
            bypassEntityGuard: true,
          }),
        ).toThrow(rules.BrainMergeError);
        refused += 1;

        const fresh = `rs-fresh-${seed}`;
        dev.write(fresh, `Fresh words ${seed}`, { authority: "agent", topic: "property" });
        dev.retire(fresh, "stale-no-evidence", "agent", T2);
        dev.write(fresh, `New life ${seed}`, { authority: "agent", topic: "new" });
        expect(rules.preferencePresence(dev.env.vault, fresh, dev.env.configPath)).toBe("active");
        expect(prefState(dev, fresh)?.fields["principle"]).toBe(`New life ${seed}`);
        newLife += 1;
        witnesses += 1;

        const owner = `rs-owner-${seed}`;
        dev.write(owner, `Owner words ${seed}`, { authority: "agent", topic: "property" });
        dev.retire(owner, "user-rejected", "human", T2);
        dev.write(owner, `Attempt ${seed}`, { authority: "agent", topic: "property" });
        expect(rules.preferencePresence(dev.env.vault, owner, dev.env.configPath)).toBe("retired");
        ownerKept += 1;
        witnesses += 1;
      }
      expect(refused).toBeGreaterThanOrEqual(10);
      expect(newLife).toBeGreaterThanOrEqual(10);
      expect(ownerKept).toBeGreaterThanOrEqual(10);
      expect(witnesses).toBeGreaterThanOrEqual(20);
    } finally {
      dev.cleanup();
    }
  });

  test("ownerWins: generated owner writes win over later automatic writes for words, status and subject", () => {
    const dev = makeDevice("o2b-prop-ow-");
    let wordsBothOrders = 0;
    let statusBothOrders = 0;
    let subjectBothOrders = 0;
    try {
      for (const seed of SEEDS) {
        for (const ownerFirst of [true, false]) {
          const tag = `${seed}-${ownerFirst ? "a" : "b"}`;
          const words = `ow-words-${tag}`;
          dev.write(words, "Agent start", { authority: "model", topic: "property" });
          if (ownerFirst) {
            dev.write(words, `Owner ${seed}`, {
              authority: "human",
              overwrite: true,
              topic: "property",
            });
            dev.write(words, "Agent later", {
              authority: "agent",
              overwrite: true,
              topic: "property",
            });
          } else {
            dev.write(words, "Agent earlier", {
              authority: "agent",
              overwrite: true,
              topic: "property",
            });
            dev.write(words, `Owner ${seed}`, {
              authority: "human",
              overwrite: true,
              topic: "property",
            });
          }
          expect(prefState(dev, words)?.fields["principle"]).toBe(`Owner ${seed}`);
          wordsBothOrders += 1;

          const status = `ow-status-${tag}`;
          dev.write(status, "Rule words", { authority: "model", topic: "property" });
          if (ownerFirst) {
            dev.retire(status, "user-rejected", "human", T2);
            dev.write(status, "Agent later", {
              authority: "agent",
              overwrite: true,
              topic: "property",
            });
          } else {
            dev.retire(status, "stale-no-evidence", "agent", T1);
            dev.write(status, "Agent earlier", {
              authority: "agent",
              overwrite: true,
              topic: "property",
            });
            dev.retire(status, "user-rejected", "human", T2);
          }
          expect(rules.preferencePresence(dev.env.vault, status, dev.env.configPath)).toBe(
            "retired",
          );
          expect(prefState(dev, status)?.fields["retired_reason"]).toBe("user-rejected");
          statusBothOrders += 1;

          const subject = `ow-subject-${tag}`;
          dev.write(subject, "A rule about the owner's tone", {
            authority: "agent",
            topic: "property",
          });
          if (ownerFirst) {
            dev.classify(`pref-${subject}`, "person", "tone", "human", "owner", T1);
            const outcome = dev.classify(
              `pref-${subject}`,
              "person",
              "working-style",
              "agent",
              "agent-a",
              T2,
            );
            expect(outcome).toBe("owner-holds");
          } else {
            dev.classify(`pref-${subject}`, "project", "alpha", "agent", "agent-a", T1);
            dev.classify(`pref-${subject}`, "person", "tone", "human", "owner", T2);
          }
          const held = rules.readRuleSubjects(dev.env.configPath)?.subjects.get(`pref-${subject}`);
          expect(held?.about).toBe("person");
          expect(held?.facet).toBe("tone");
          expect(held?.authority).toBe("human");
          subjectBothOrders += 1;
        }
      }
      expect(wordsBothOrders).toBeGreaterThanOrEqual(20);
      expect(statusBothOrders).toBeGreaterThanOrEqual(20);
      expect(subjectBothOrders).toBeGreaterThanOrEqual(20);
    } finally {
      dev.cleanup();
    }
  });

  test("mergeOnce: generated evidence sets merge each source once and a retry refuses a retired drop", () => {
    const dev = makeDevice("o2b-prop-mo-");
    let merged = 0;
    let retried = 0;
    let uniqueSources = 0;
    try {
      for (const seed of SEEDS) {
        const keep = `mo-keep-${seed}`;
        const drop = `mo-drop-${seed}`;
        dev.write(keep, `Keep words ${seed}`, { authority: "agent", topic: "property" });
        dev.write(drop, `Drop words ${seed}`, { authority: "agent", topic: "property" });
        const count = 1 + (seed % 4);
        for (let i = 0; i < count; i += 1) {
          dev.evidence(
            drop,
            i % 2 === 0 ? "applied" : "violated",
            new Date(T1.getTime() + i * 1000),
          );
        }
        rules.mergePreferences(dev.env.vault, `pref-${keep}`, `pref-${drop}`, {
          policy: testRulePolicy,
          configPath: dev.env.configPath,
          platformDirsEnv: processDirsEnv(),
          now: T2,
          agentName: "merge-agent",
          bypassEntityGuard: true,
        });
        const state = prefState(dev, keep)!;
        const copies = state.history.filter(
          (record) =>
            record.kind === "preference-evidence" && typeof record.body["merged_from"] === "string",
        );
        expect(state.counters.applied_count + state.counters.violated_count).toBe(count);
        expect(copies.length).toBe(count);
        expect(new Set(copies.map((record) => record.body["merged_from"])).size).toBe(count);
        expect(rules.preferencePresence(dev.env.vault, drop, dev.env.configPath)).toBe("retired");
        merged += 1;
        uniqueSources += copies.length;
        expect(() =>
          rules.mergePreferences(dev.env.vault, `pref-${keep}`, `pref-${drop}`, {
            policy: testRulePolicy,
            configPath: dev.env.configPath,
            platformDirsEnv: processDirsEnv(),
            now: T2,
            agentName: "merge-agent",
            bypassEntityGuard: true,
          }),
        ).toThrow(rules.BrainMergeError);
        retried += 1;
      }
      expect(merged).toBeGreaterThanOrEqual(10);
      expect(retried).toBeGreaterThanOrEqual(10);
      expect(uniqueSources).toBeGreaterThanOrEqual(20);
    } finally {
      dev.cleanup();
    }
  });

  test("chainTip: generated chains resolve, stop at dangling successors and report cycles and exhausted depth", () => {
    let resolved = 0;
    let dangling = 0;
    let cycles = 0;
    let exhausted = 0;
    for (let seed = 1; seed <= 20; seed += 1) {
      const rand = rng(seed * 997);
      const length = 1 + Math.floor(rand() * (MAX_CHAIN_DEPTH + 1));
      const nodes = Array.from({ length: length + 1 }, (_, index) => `N${seed}-${index}`);
      const chain = new Map<string, { supersededBy: string | null }>();
      for (let i = 0; i < length; i += 1) chain.set(nodes[i]!, { supersededBy: nodes[i + 1]! });
      chain.set(nodes[length]!, { supersededBy: null });
      const lookup = (link: string) => chain.get(link) ?? null;
      const result = resolveChainTip(nodes[0]!, lookup);
      if (length < MAX_CHAIN_DEPTH) {
        expect(result).toEqual({
          tip: nodes[length]!,
          steps: length,
          cycle: false,
          resolvedAll: true,
        });
        resolved += 1;
      } else {
        expect(result.steps).toBe(MAX_CHAIN_DEPTH);
        expect(result.cycle).toBe(true);
        expect(result.resolvedAll).toBe(true);
        exhausted += 1;
      }

      const cut = Math.max(1, Math.floor(length / 2));
      const partial = (link: string) => (link === nodes[cut] ? null : (chain.get(link) ?? null));
      const broken = resolveChainTip(nodes[0]!, partial);
      expect(broken.resolvedAll).toBe(false);
      expect(broken.cycle).toBe(false);
      dangling += 1;

      const cyclic = nodes.slice(0, 3 + (seed % 3));
      const ring = new Map<string, { supersededBy: string | null }>();
      for (let i = 0; i < cyclic.length; i += 1) {
        ring.set(cyclic[i]!, { supersededBy: cyclic[(i + 1) % cyclic.length]! });
      }
      const cycleResult = resolveChainTip(cyclic[0]!, (link) => ring.get(link) ?? null);
      expect(cycleResult.cycle).toBe(true);
      expect(cycleResult.resolvedAll).toBe(true);
      cycles += 1;
    }
    const past = new Map<string, { supersededBy: string | null }>();
    for (let i = 0; i < MAX_CHAIN_DEPTH; i += 1) {
      past.set(`D${i}`, { supersededBy: i === MAX_CHAIN_DEPTH - 1 ? null : `D${i + 1}` });
    }
    const boundary = resolveChainTip("D0", (link) => past.get(link) ?? null);
    expect(boundary.tip).toBe(`D${MAX_CHAIN_DEPTH - 1}`);
    expect(boundary.cycle).toBe(false);
    expect(boundary.resolvedAll).toBe(true);
    const onePast = new Map<string, { supersededBy: string | null }>();
    for (let i = 0; i <= MAX_CHAIN_DEPTH + 1; i += 1) {
      onePast.set(`P${i}`, { supersededBy: i === MAX_CHAIN_DEPTH + 1 ? null : `P${i + 1}` });
    }
    const over = resolveChainTip("P0", (link) => onePast.get(link) ?? null);
    expect(over.cycle).toBe(true);
    expect(over.steps).toBe(MAX_CHAIN_DEPTH);
    expect(resolved).toBeGreaterThanOrEqual(10);
    expect(dangling).toBeGreaterThanOrEqual(10);
    expect(cycles).toBeGreaterThanOrEqual(10);
    expect(exhausted).toBeGreaterThanOrEqual(1);
  });

  test("stateOnly: generated state records carry no words and never make a rule exist or return after removal", () => {
    const dev = makeDevice("o2b-prop-so-");
    let stateRecords = 0;
    let aloneAbsent = 0;
    let afterRemoval = 0;
    try {
      for (const seed of SEEDS) {
        const slug = `so-${seed}`;
        dev.write(slug, `Rule words ${seed}`, { authority: "agent", topic: "property" });
        const dual = {
          stream: "events" as const,
          kind: "preference-set",
          agent: "agent-a",
          body: {
            authority: "agent",
            preference: `pref-${slug}`,
            fields: {
              status: seed % 2 === 0 ? "retired" : "confirmed",
              principle: `Content ${seed}`,
              retired_at: T2.toISOString(),
            },
          },
          private: true,
        };
        const made = rules.withRuleState(`pref-${slug}`, [dual], dev.env.configPath);
        expect(made.length).toBe(2);
        expect(made[0]?.body["state_only"]).toBe(true);
        const stateFields = (made[0]?.body["fields"] ?? {}) as Record<string, unknown>;
        expect(stateFields["principle"]).toBeUndefined();
        expect(
          Object.keys(stateFields).every(
            (key) => rules.ruleStateFields({ [key]: stateFields[key] }) !== null,
          ),
        ).toBe(true);
        expect(made[1]?.body["state_only"]).toBeUndefined();
        stateRecords += 1;

        const ghost = `ghost-${seed}`;
        dev.appendRaw("preference-set", {
          authority: "agent",
          preference: `pref-${ghost}`,
          fields: { status: "confirmed" },
          state_only: true,
        });
        expect(prefState(dev, ghost)?.exists ?? false).toBe(false);
        expect(rules.preferencePresence(dev.env.vault, ghost, dev.env.configPath)).toBe("absent");
        aloneAbsent += 1;

        const removed = `removed-${seed}`;
        dev.write(removed, `Removed words ${seed}`, { authority: "agent", topic: "property" });
        dev.appendRaw("preference-remove", { authority: "human", preference: `pref-${removed}` });
        dev.appendRaw("preference-set", {
          authority: "human",
          preference: `pref-${removed}`,
          fields: { status: "confirmed" },
          state_only: true,
        });
        expect(prefState(dev, removed)?.exists ?? false).toBe(false);
        expect(rules.preferencePresence(dev.env.vault, removed, dev.env.configPath)).toBe("absent");
        afterRemoval += 1;
      }
      expect(stateRecords).toBeGreaterThanOrEqual(10);
      expect(aloneAbsent).toBeGreaterThanOrEqual(10);
      expect(afterRemoval).toBeGreaterThanOrEqual(10);
    } finally {
      dev.cleanup();
    }
  });

  test("strikeGate: generated strike sets refuse exactly at the window limit and identity", () => {
    const dev = makeDevice("o2b-prop-st-");
    const base = T2.getTime();
    let refused = 0;
    let accepted = 0;
    let boundaries = 0;
    let outside = 0;
    let belowLimit = 0;
    const inWindow = [-30 * DAY, -15 * DAY, 0, DAY];
    const outWindow = [-31 * DAY, DAY + 1];
    const expectedIn = (offsets: ReadonlyArray<number>) =>
      offsets.filter((offset) => offset >= -30 * DAY && offset <= DAY).length;
    try {
      dev.appendRaw(
        "setting-set",
        { authority: "human", key: "rules.strike_limit", value: 2 },
        "shared",
        "operator",
        "settings",
      );
      for (const seed of SEEDS) {
        const rand = rng(seed * 53);
        for (const side of ["gated", "open"] as const) {
          const slug = `sg-${seed}-${side}`;
          const agent = `agent-${seed}-${side}`;
          dev.write(slug, `Plain rule ${seed} ${side}`, { authority: "agent", topic: "property" });
          // The open side holds one strike inside the window and one outside:
          // one below the limit of two, so a gate that refuses early is caught.
          const second = side === "gated" ? inWindow : outWindow;
          const offsets = [
            inWindow[Math.floor(rand() * inWindow.length)]!,
            second[Math.floor(rand() * second.length)]!,
          ];
          for (const offset of offsets) {
            dev.appendRaw("rule-strike", {
              authority: "agent",
              agent,
              preference: `pref-${slug}`,
              reason: "property strike",
              at: new Date(base + offset).toISOString(),
            });
            if (offset === -30 * DAY || offset === DAY) boundaries += 1;
            if (offset < -30 * DAY || offset > DAY) outside += 1;
          }
          const shouldRefuse = expectedIn(offsets) >= 2;
          if (expectedIn(offsets) === 1) belowLimit += 1;
          const outcome = dev.checkSubject({
            preference: `pref-${slug}`,
            about: "person",
            facet: "tone",
            texts: [`Plain rule ${seed} ${side}`],
            raw: null,
            agent,
            strikeAgent: agent,
            authority: "agent",
            now: T2,
          });
          expect(outcome.refused).toBe(shouldRefuse);
          if (shouldRefuse) refused += 1;
          else accepted += 1;
          expect(
            dev.checkSubject({
              preference: `pref-${slug}`,
              about: "person",
              facet: "tone",
              texts: [`Plain rule ${seed} ${side}`],
              raw: null,
              agent,
              strikeAgent: "someone-else",
              authority: "agent",
              now: T2,
            }).refused,
          ).toBe(false);
          expect(
            dev.checkSubject({
              preference: `pref-${slug}`,
              about: "person",
              facet: "tone",
              texts: [`Plain rule ${seed} ${side}`],
              raw: null,
              agent: "owner",
              authority: "human",
              now: T2,
            }).refused,
          ).toBe(false);
        }
      }
      expect(refused).toBeGreaterThanOrEqual(10);
      expect(accepted).toBeGreaterThanOrEqual(10);
      expect(boundaries).toBeGreaterThanOrEqual(10);
      expect(outside).toBeGreaterThanOrEqual(10);
      expect(belowLimit).toBeGreaterThanOrEqual(10);
    } finally {
      dev.cleanup();
    }
  });

  test("stateAsOne: generated histories reach the owner's return, the retirement reason and the trial deadline", () => {
    const dev = makeDevice("o2b-prop-sa-");
    const reasons = ["user-rejected", "stale-no-evidence", "expired-unconfirmed"] as const;
    const isoAt = (days: number): string => new Date(T1.getTime() + days * DAY).toISOString();
    let returns = 0;
    let reasonsReached = 0;
    let deadlines = 0;
    try {
      for (const seed of SEEDS) {
        const rand = rng(seed * 211);
        const returned = `sa-return-${seed}`;
        const words = `Returned rule ${seed}`;
        dev.write(returned, `Original rule ${seed}`, { authority: "agent", topic: "property" });
        dev.retire(returned, "user-rejected", "human");
        dev.write(returned, words, {
          authority: "human",
          overwrite: true,
          topic: "property",
        });
        const reads = 1 + Math.floor(rand() * 3);
        for (let i = 0; i < reads; i += 1) {
          dev.write(returned, `Agent reading ${seed}-${i}`, {
            authority: "agent",
            overwrite: true,
            topic: "property",
          });
        }
        expect(prefState(dev, returned)?.fields["status"]).toBe("confirmed");
        returns += 1;

        const reason = reasons[Math.floor(rand() * reasons.length)]!;
        const kept = `sa-reason-${seed}`;
        dev.write(kept, `Retired rule ${seed}`, { authority: "agent", topic: "property" });
        dev.retire(kept, reason, reason === "user-rejected" ? "human" : "agent");
        expect(prefState(dev, kept)?.fields).toMatchObject({
          status: "retired",
          retired_reason: reason,
        });
        reasonsReached += 1;

        const trial = `sa-trial-${seed}`;
        const trialWords = `Trial rule ${seed}`;
        const base = 10 + Math.floor(rand() * 40);
        const D1 = isoAt(base);
        const D2 = isoAt(base + 5 + Math.floor(rand() * 20));
        const D3 = isoAt(base + 50 + Math.floor(rand() * 20));
        dev.write(trial, trialWords, {
          authority: "agent",
          status: "unconfirmed",
          until: D1,
          topic: "property",
        });
        dev.write(trial, trialWords, {
          authority: "human",
          status: "unconfirmed",
          until: D2,
          overwrite: true,
          topic: "property",
        });
        const refreshes = 1 + Math.floor(rand() * 3);
        for (let i = 0; i < refreshes; i += 1) {
          dev.write(trial, trialWords, {
            authority: "agent",
            status: "unconfirmed",
            until: D1,
            overwrite: true,
            topic: "property",
          });
        }
        expect(prefState(dev, trial)?.fields["unconfirmed_until"]).toBe(D2);
        if (rand() < 0.5) {
          dev.write(trial, trialWords, {
            authority: "human",
            overwrite: true,
            topic: "property",
          });
        } else {
          dev.retire(trial, "stale-no-evidence", "agent");
        }
        dev.write(trial, trialWords, {
          authority: "agent",
          status: "unconfirmed",
          until: D3,
          overwrite: true,
          topic: "property",
        });
        expect(prefState(dev, trial)?.fields["unconfirmed_until"]).toBe(D3);
        deadlines += 1;
      }
      expect(returns).toBeGreaterThanOrEqual(10);
      expect(reasonsReached).toBeGreaterThanOrEqual(10);
      expect(deadlines).toBeGreaterThanOrEqual(10);
    } finally {
      dev.cleanup();
    }
  });
});
