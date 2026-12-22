import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * Unit tests for `auditMoc`. Given a hub note id whose outbound
 * wikilinks form a cluster, classify each member into well-covered /
 * fragile / candidate-missing / suggested-next buckets.
 *
 * The MOC heuristic is purely structural: outbound link count + body
 * link-density must cross configured thresholds. No vocabulary
 * detection of "this looks like a MOC because the title says so".
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  auditMoc,
  isHubBody,
  resolveHubThresholds,
  MocAuditError,
} from "../../../../src/core/brain/link-graph/moc-audit.ts";
import { bootstrapBrain } from "../../../../src/core/install/init.ts";
import { openPolicy } from "../../../../src/core/brain/policy/index.ts";
import { linkGraphSettings } from "../../../helpers/policy-capabilities.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";

let vault: string;

const DERIVED_KEYS = new Set([
  "status",
  "applied_count",
  "violated_count",
  "last_evidence_at",
  "confidence",
  "confidence_value",
  "evidenced_by",
  "contradicted_by",
  "lifecycle",
  "confirmed_at",
]);

function writePref(slug: string, fm: Record<string, string>, body = ""): void {
  const lines = ["---"];
  for (const [k, v] of Object.entries(fm)) {
    const key = DERIVED_KEYS.has(k) ? `_${k}` : k;
    lines.push(`${key}: ${v}`);
  }
  lines.push("---", "", body);
  writeFileSync(join(vault, "Brain", "preferences", `${slug}.md`), lines.join("\n"));
}

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-moc-audit-"));
  bootstrapBrain(vault);
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  mkdirSync(join(vault, "Brain", "retired"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("auditMoc - MOC detection threshold", () => {
  test("note with too few outbound links is rejected as non-MOC", () => {
    writePref(
      "pref-not-moc",
      {
        kind: "preference",
        topic: "n",
        status: "confirmed",
        principle: "p",
      },
      "Just [[pref-a]] and [[pref-b]] here.",
    );
    expect(() =>
      auditMoc(vault, "pref-not-moc", {
        policy: testRulePolicy,
        configPath: defaultConfigPath(),
        settings: linkGraphSettings,
      }),
    ).toThrow(MocAuditError);
  });

  test("note with high outbound link count + link density qualifies", () => {
    writePref("pref-a", { kind: "preference", topic: "a", status: "confirmed", principle: "p" });
    writePref("pref-b", { kind: "preference", topic: "b", status: "confirmed", principle: "p" });
    writePref("pref-c", { kind: "preference", topic: "c", status: "confirmed", principle: "p" });
    writePref("pref-d", { kind: "preference", topic: "d", status: "confirmed", principle: "p" });
    writePref("pref-e", { kind: "preference", topic: "e", status: "confirmed", principle: "p" });
    writePref("pref-f", { kind: "preference", topic: "f", status: "confirmed", principle: "p" });
    writePref(
      "pref-hub",
      {
        kind: "preference",
        topic: "hub",
        status: "confirmed",
        principle: "p",
      },
      "[[pref-a]] [[pref-b]] [[pref-c]] [[pref-d]] [[pref-e]] [[pref-f]]",
    );
    const r = auditMoc(vault, "pref-hub", {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      settings: linkGraphSettings,
    });
    expect(r.hubId).toBe("pref-hub");
    expect(r.outboundCount).toBe(6);
  });
});

describe("auditMoc - bucket classification", () => {
  test("well-covered: cluster member with multiple backlinks + body above floor", () => {
    // Hub references pref-popular. Two other prefs also reference pref-popular.
    // Body of pref-popular is long.
    const longBody = "Long body content. ".repeat(20);
    writePref(
      "pref-popular",
      { kind: "preference", topic: "p", status: "confirmed", principle: "p" },
      longBody,
    );
    writePref(
      "pref-a",
      { kind: "preference", topic: "a", status: "confirmed", principle: "p" },
      "Refers to [[pref-popular]].",
    );
    writePref(
      "pref-b",
      { kind: "preference", topic: "b", status: "confirmed", principle: "p" },
      "Also [[pref-popular]].",
    );
    writePref("pref-c", { kind: "preference", topic: "c", status: "confirmed", principle: "p" });
    writePref("pref-d", { kind: "preference", topic: "d", status: "confirmed", principle: "p" });
    writePref("pref-e", { kind: "preference", topic: "e", status: "confirmed", principle: "p" });
    writePref(
      "pref-hub",
      { kind: "preference", topic: "hub", status: "confirmed", principle: "p" },
      "[[pref-popular]] [[pref-a]] [[pref-b]] [[pref-c]] [[pref-d]] [[pref-e]]",
    );
    const r = auditMoc(vault, "pref-hub", {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      settings: linkGraphSettings,
    });
    const wellNames = r.wellCovered.map((c) => c.id);
    expect(wellNames).toContain("pref-popular");
  });

  test("fragile: cluster member with only one backlink and short body", () => {
    writePref(
      "pref-thin",
      { kind: "preference", topic: "t", status: "confirmed", principle: "p" },
      "short",
    );
    writePref("pref-a", { kind: "preference", topic: "a", status: "confirmed", principle: "p" });
    writePref("pref-b", { kind: "preference", topic: "b", status: "confirmed", principle: "p" });
    writePref("pref-c", { kind: "preference", topic: "c", status: "confirmed", principle: "p" });
    writePref("pref-d", { kind: "preference", topic: "d", status: "confirmed", principle: "p" });
    writePref("pref-e", { kind: "preference", topic: "e", status: "confirmed", principle: "p" });
    writePref(
      "pref-hub",
      { kind: "preference", topic: "hub", status: "confirmed", principle: "p" },
      "[[pref-thin]] [[pref-a]] [[pref-b]] [[pref-c]] [[pref-d]] [[pref-e]]",
    );
    const r = auditMoc(vault, "pref-hub", {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      settings: linkGraphSettings,
    });
    const fragileNames = r.fragile.map((c) => c.id);
    expect(fragileNames).toContain("pref-thin");
  });

  test("candidate-missing: hub references a target with no on-disk artifact", () => {
    writePref("pref-a", { kind: "preference", topic: "a", status: "confirmed", principle: "p" });
    writePref("pref-b", { kind: "preference", topic: "b", status: "confirmed", principle: "p" });
    writePref("pref-c", { kind: "preference", topic: "c", status: "confirmed", principle: "p" });
    writePref("pref-d", { kind: "preference", topic: "d", status: "confirmed", principle: "p" });
    writePref("pref-e", { kind: "preference", topic: "e", status: "confirmed", principle: "p" });
    writePref(
      "pref-hub",
      { kind: "preference", topic: "hub", status: "confirmed", principle: "p" },
      "[[pref-a]] [[pref-b]] [[pref-c]] [[pref-d]] [[pref-e]] [[pref-missing]]",
    );
    const r = auditMoc(vault, "pref-hub", {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      settings: linkGraphSettings,
    });
    const missingNames = r.candidateMissing.map((c) => c.id);
    expect(missingNames).toContain("pref-missing");
  });

  test("suggested-next: highest-leverage candidate-missing (most mentions across cluster)", () => {
    // pref-popular-missing referenced from hub + 2 cluster members.
    // pref-rare-missing referenced from hub only.
    writePref(
      "pref-a",
      { kind: "preference", topic: "a", status: "confirmed", principle: "p" },
      "see [[pref-popular-missing]]",
    );
    writePref(
      "pref-b",
      { kind: "preference", topic: "b", status: "confirmed", principle: "p" },
      "again [[pref-popular-missing]]",
    );
    writePref("pref-c", { kind: "preference", topic: "c", status: "confirmed", principle: "p" });
    writePref("pref-d", { kind: "preference", topic: "d", status: "confirmed", principle: "p" });
    writePref("pref-e", { kind: "preference", topic: "e", status: "confirmed", principle: "p" });
    writePref(
      "pref-hub",
      { kind: "preference", topic: "hub", status: "confirmed", principle: "p" },
      "[[pref-a]] [[pref-b]] [[pref-c]] [[pref-d]] [[pref-e]] [[pref-popular-missing]] [[pref-rare-missing]]",
    );
    const r = auditMoc(vault, "pref-hub", {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      settings: linkGraphSettings,
    });
    expect(r.suggestedNext?.id).toBe("pref-popular-missing");
  });
});

describe("auditMoc - shape", () => {
  test("returned object is frozen", () => {
    writePref("pref-a", { kind: "preference", topic: "a", status: "confirmed", principle: "p" });
    writePref("pref-b", { kind: "preference", topic: "b", status: "confirmed", principle: "p" });
    writePref("pref-c", { kind: "preference", topic: "c", status: "confirmed", principle: "p" });
    writePref("pref-d", { kind: "preference", topic: "d", status: "confirmed", principle: "p" });
    writePref("pref-e", { kind: "preference", topic: "e", status: "confirmed", principle: "p" });
    writePref(
      "pref-hub",
      { kind: "preference", topic: "hub", status: "confirmed", principle: "p" },
      "[[pref-a]] [[pref-b]] [[pref-c]] [[pref-d]] [[pref-e]] [[pref-a]]",
    );
    const r = auditMoc(vault, "pref-hub", {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      settings: linkGraphSettings,
    });
    expect(Object.isFrozen(r)).toBe(true);
    expect(Object.isFrozen(r.wellCovered)).toBe(true);
    expect(Object.isFrozen(r.fragile)).toBe(true);
    expect(Object.isFrozen(r.candidateMissing)).toBe(true);
  });
});

describe("isHubBody - the shared structural hub predicate (t_23bd347d)", () => {
  const THRESHOLDS = { minOutbound: 5, minRatio: 0.3 };

  test("a body crossing both thresholds is a hub", () => {
    expect(isHubBody("[[a]] [[b]] [[c]] [[d]] [[e]]", THRESHOLDS)).toBe(true);
  });

  test("a body below the outbound floor is not a hub", () => {
    expect(isHubBody("[[a]] [[b]] [[c]] [[d]]", THRESHOLDS)).toBe(false);
  });

  test("a body below the link ratio is not a hub even with enough targets", () => {
    const prose = `${"plain prose. ".repeat(40)}[[a]] [[b]] [[c]] [[d]] [[e]]`;
    expect(isHubBody(prose, THRESHOLDS)).toBe(false);
  });

  test("duplicate and self targets count once", () => {
    const body = "[[a]] [[a]] [[b]] [[b]] [[c]] [[c]] [[d]] [[e]]";
    // Without the self-exclusion the unique count is 5 (a..e); with it, e is
    // the page itself and the count is 4.
    expect(isHubBody(body, THRESHOLDS)).toBe(true);
    expect(isHubBody(body, THRESHOLDS, { selfTarget: "e" })).toBe(false);
  });

  test("an empty body is not a hub", () => {
    expect(isHubBody("", THRESHOLDS)).toBe(false);
  });

  test("resolveHubThresholds falls back to the shipped link_graph defaults", () => {
    const thresholds = resolveHubThresholds(vault, defaultConfigPath(), linkGraphSettings);
    expect(thresholds.minOutbound).toBe(5);
    expect(thresholds.minRatio).toBe(0.3);
  });

  test("resolveHubThresholds falls back to the defaults when the settings file is invalid", () => {
    writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: [unclosed\n");
    expect(() => linkGraphSettings.loadBrainConfig(vault, defaultConfigPath())).toThrow();
    const thresholds = resolveHubThresholds(vault, defaultConfigPath(), linkGraphSettings);
    expect(thresholds.minOutbound).toBe(5);
    expect(thresholds.minRatio).toBe(0.3);
  });

  test("resolveHubThresholds falls back to the defaults on any failure of the settings read", () => {
    // A store-only machine reports an unreadable store with errors of the
    // store, not of the settings: the read fails and the defaults answer.
    const failingRead = {
      ...linkGraphSettings,
      loadBrainConfig: (): never => {
        throw new Error("the store cannot be read");
      },
    };
    const thresholds = resolveHubThresholds(vault, defaultConfigPath(), failingRead);
    expect(thresholds.minOutbound).toBe(5);
    expect(thresholds.minRatio).toBe(0.3);
  });

  test("resolveHubThresholds surfaces a closed settings handle instead of the defaults", async () => {
    const policy = openPolicy({ vault: null, configPath: "unused" });
    const { loadBrainConfig, resolveLinkGraph, BRAIN_LINK_GRAPH_DEFAULTS, DEFAULT_BRAIN_CONFIG } =
      await policy.settings();
    policy.close();
    const closed = {
      loadBrainConfig,
      resolveLinkGraph,
      BRAIN_LINK_GRAPH_DEFAULTS,
      DEFAULT_BRAIN_CONFIG,
    };
    expect(() => resolveHubThresholds(vault, defaultConfigPath(), closed)).toThrow(
      /policy handle is closed/,
    );
  });

  test("resolveHubThresholds refuses a settings port that lacks a member", () => {
    for (const name of [
      "loadBrainConfig",
      "resolveLinkGraph",
      "BRAIN_LINK_GRAPH_DEFAULTS",
      "DEFAULT_BRAIN_CONFIG",
    ] as const) {
      const partial = {
        ...linkGraphSettings,
        [name]: undefined,
      } as unknown as typeof linkGraphSettings;
      expect(() => resolveHubThresholds(vault, defaultConfigPath(), partial)).toThrow(
        new RegExp(`require ${name} from their caller`),
      );
    }
  });

  test("auditMoc refusal messages stay byte-identical through the shared predicate", () => {
    writePref(
      "pref-not-moc",
      { kind: "preference", topic: "n", status: "confirmed", principle: "p" },
      "Just [[pref-a]] and [[pref-b]] here.",
    );
    expect(() =>
      auditMoc(vault, "pref-not-moc", {
        policy: testRulePolicy,
        configPath: defaultConfigPath(),
        settings: linkGraphSettings,
      }),
    ).toThrow("not a MOC: outbound link count 2 < threshold 5");
    writePref(
      "pref-thin-links",
      { kind: "preference", topic: "t", status: "confirmed", principle: "p" },
      `${"prose. ".repeat(30)}[[pref-a]] [[pref-b]] [[pref-c]] [[pref-d]] [[pref-e]]`,
    );
    expect(() =>
      auditMoc(vault, "pref-thin-links", {
        policy: testRulePolicy,
        configPath: defaultConfigPath(),
        settings: linkGraphSettings,
      }),
    ).toThrow(/link ratio .* < threshold 0.3/);
  });
});
