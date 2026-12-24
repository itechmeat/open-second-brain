/**
 * Tests for src/core/brain/doctor/run.ts.
 *
 * Each invariant gets its own test: status-vs-folder mismatch, broken
 * wikilink, duplicate id, invalid ISO, malformed log header, unknown
 * schema version. The clean-vault and bootstrap-only cases assert that
 * a freshly initialised Brain layer reports zero issues.
 *
 * Fixtures are built by hand (writeFileSync) when the test specifically
 * needs a malformed file; otherwise we use the canonical writers so the
 * inputs match what the real Brain operations produce.
 */

import { doctorRulePolicy as testRulePolicy } from "../helpers/doctor-policy.ts";
import { testMarkerGrammar } from "../helpers/rule-policy.ts";
import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  brainConfigPath,
  brainDirs,
  logPath,
  preferencePath,
  retiredPath,
  signalPath,
} from "../../src/core/brain/paths.ts";
import { DEFAULT_BRAIN_CONFIG_YAML } from "../../src/core/brain/config-template.ts";
import { writePreference } from "../../src/core/rules/preference.ts";
import { writeSignal } from "../../src/core/rules/signal.ts";
import { runDoctor } from "../../src/core/brain/doctor/run.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { writeCaptureNote } from "../../src/core/sources/capture/capture-note.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../helpers/host-inputs.ts";
import { diagnosticHost } from "../helpers/diagnostic-host.ts";
import { searchOperations } from "../helpers/search-ports.ts";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-brain-doctor-"));
  const dirs = brainDirs(tmp);
  for (const d of [
    dirs.brain,
    dirs.inbox,
    dirs.processed,
    dirs.preferences,
    dirs.retired,
    dirs.log,
    // v0.10.9: bootstrap-matched scaffold. The default _brain.yaml
    // lists `Brain/.snapshots` under `vault.ignore_paths`, so the
    // doctor's `vault-ignore-missing-path` lint expects the directory
    // to exist (real `o2b brain init` creates it).
    dirs.snapshots,
  ]) {
    mkdirSync(d, { recursive: true });
  }
  // Drop a default _brain.yaml — most tests require a valid config so
  // the schema-version check passes silently.
  atomicWriteFileSync(brainConfigPath(tmp), DEFAULT_BRAIN_CONFIG_YAML);
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("clean vault", () => {
  test("brain layer with only the bootstrap config reports zero issues", () => {
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
  });

  test("a vault without Brain/ at all is named, not reported clean", () => {
    // Until context-integrity-gates (Unit J) this asserted zero warnings
    // AND a `clean` trust verdict. That assertion encoded the defect
    // rather than the contract: a root with no Brain layer is exactly
    // the shape a MIS-RESOLVED vault takes, so the one command an
    // operator runs to check the store certified the wrong root as fine.
    // An un-initialized vault is still not an ERROR, so `errors` stays
    // empty; the condition is now a named warning.
    const fresh = mkdtempSync(join(tmpdir(), "o2b-doctor-no-brain-"));
    try {
      const res = runDoctor(
        fresh,
        {
          searchOperations,
          policy: testRulePolicy,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStamp,
          host: diagnosticHost,
          configPath: defaultConfigPath(),
          env: process.env,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        },
        defaultConfigPath(),
      );
      expect(res.errors).toEqual([]);
      expect(res.warnings.map((w) => w.code)).toEqual(["brain-root-absent"]);
      expect(res.trust_verdict).not.toBe("clean");
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });
});

describe("status-vs-folder mismatch", () => {
  test("a file in preferences/ with status=retired raises a status-folder-mismatch warning", () => {
    const path = preferencePath(tmp, "broken");
    writeFileSync(
      path,
      [
        "---",
        "kind: brain-preference",
        "id: pref-broken",
        "created_at: 2026-05-14T10:42:00Z",
        "_confirmed_at: null",
        "unconfirmed_until: 2026-05-28T10:42:00Z",
        "tags: [brain, brain/preference]",
        "topic: broken",
        "_status: retired",
        "principle: Hand-crafted mismatch",
        "_evidenced_by: []",
        "_applied_count: 0",
        "_violated_count: 0",
        "_last_evidence_at: null",
        "_confidence: low",
        "pinned: false",
        "---",
        "",
        "## Principle",
        "Mismatch",
        "",
      ].join("\n"),
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors).toEqual([]);
    expect(res.warnings.some((w) => w.code === "status-folder-mismatch")).toBe(true);
  });
});

describe("broken wikilinks", () => {
  test("a preference whose evidenced_by points at a missing signal raises a broken-wikilink warning", () => {
    writePreference(
      tmp,
      {
        slug: "alpha",
        topic: "alpha",
        principle: "rule",
        created_at: "2026-05-14T10:00:00Z",
        unconfirmed_until: "2026-05-28T10:00:00Z",
        status: "unconfirmed",
        evidenced_by: ["[[sig-never-existed]]"],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors).toEqual([]);
    expect(
      res.warnings.some(
        (w) => w.code === "broken-wikilink" && w.message.includes("sig-never-existed"),
      ),
    ).toBe(true);
  });

  test("a preference with an existing wikilink target produces no broken-wikilink warning", () => {
    // Create a signal first so the wikilink target resolves.
    writeSignal(
      tmp,
      {
        topic: "alpha",
        signal: "negative",
        agent: "claude",
        principle: "rule",
        created_at: "2026-05-13T10:00:00Z",
        date: "2026-05-13",
        slug: "alpha",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    writePreference(
      tmp,
      {
        slug: "alpha",
        topic: "alpha",
        principle: "rule",
        created_at: "2026-05-14T10:00:00Z",
        unconfirmed_until: "2026-05-28T10:00:00Z",
        status: "unconfirmed",
        evidenced_by: ["[[sig-2026-05-13-alpha]]"],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.filter((w) => w.code === "broken-wikilink")).toEqual([]);
  });
});

describe("duplicate id", () => {
  test("two preference files sharing the same id raise a duplicate-id error", () => {
    // Write the canonical pref-alpha, then drop a second file with a
    // different filename basename but the same `id` in frontmatter.
    writePreference(
      tmp,
      {
        slug: "alpha",
        topic: "alpha",
        principle: "rule",
        created_at: "2026-05-14T10:00:00Z",
        unconfirmed_until: "2026-05-28T10:00:00Z",
        status: "unconfirmed",
        evidenced_by: [],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const dirs = brainDirs(tmp);
    const dupPath = join(dirs.preferences, "pref-dup-name.md");
    writeFileSync(
      dupPath,
      [
        "---",
        "kind: brain-preference",
        "id: pref-alpha", // intentional duplicate
        "created_at: 2026-05-14T10:00:00Z",
        "_confirmed_at: null",
        "unconfirmed_until: 2026-05-28T10:00:00Z",
        "tags: [brain, brain/preference]",
        "topic: alpha",
        "_status: unconfirmed",
        "principle: Duplicate id",
        "_evidenced_by: []",
        "_applied_count: 0",
        "_violated_count: 0",
        "_last_evidence_at: null",
        "_confidence: low",
        "pinned: false",
        "---",
        "",
      ].join("\n"),
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors.some((e) => e.code === "duplicate-id")).toBe(true);
  });
});

describe("invalid ISO", () => {
  test("a preference with a malformed unconfirmed_until raises an iso-invalid error", () => {
    const path = preferencePath(tmp, "bad-iso");
    writeFileSync(
      path,
      [
        "---",
        "kind: brain-preference",
        "id: pref-bad-iso",
        "created_at: 2026-05-14T10:42:00Z",
        "_confirmed_at: null",
        "unconfirmed_until: not-a-real-iso",
        "tags: [brain, brain/preference]",
        "topic: bad-iso",
        "_status: unconfirmed",
        "principle: Hand-crafted",
        "_evidenced_by: []",
        "_applied_count: 0",
        "_violated_count: 0",
        "_last_evidence_at: null",
        "_confidence: low",
        "pinned: false",
        "---",
        "",
      ].join("\n"),
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors.some((e) => e.code === "iso-invalid")).toBe(true);
  });
});

describe("malformed log header", () => {
  test("a log file with a bogus event header surfaces a log-malformed warning", () => {
    const path = logPath(tmp, "2026-05-14");
    writeFileSync(
      path,
      [
        "---",
        "kind: brain-log",
        "date: 2026-05-14",
        "tags: [brain, brain/log]",
        "---",
        "",
        "# Brain log — 2026-05-14",
        "",
        "## 10:42:00Z — dream",
        "- run_id: dream-2026-05-14-104200",
        "",
        "## NOT A VALID HEADER", // missing time / em-dash
        "- something: weird",
        "",
        "## 11:00:00Z — totally-bogus-kind", // unknown event
        "- foo: bar",
      ].join("\n"),
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.some((w) => w.code === "log-malformed")).toBe(true);
  });
});

describe("schema_version", () => {
  test("unknown schema_version raises a schema-version-unknown or config-invalid error", () => {
    atomicWriteFileSync(
      brainConfigPath(tmp),
      [
        "schema_version: 999",
        "",
        "dream:",
        "  candidate_threshold: 3",
        "  unconfirmed_window_days: 14",
        "  contradiction_window_days: 14",
        "",
        "retire:",
        "  stale_evidence_days: 90",
        "",
        "confidence:",
        "  low_max_applied: 2",
        "  medium_min: 0.40",
        "  high_min: 0.75",
        "",
        "snapshots:",
        "  retention_count: 10",
        "",
      ].join("\n"),
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(
      res.errors.some((e) => e.code === "schema-version-unknown" || e.code === "config-invalid"),
    ).toBe(true);
  });
});

describe("required fields per kind", () => {
  test("a signal missing a required field is surfaced as an error", () => {
    const dirs = brainDirs(tmp);
    const sigPath = signalPath(tmp, "2026-05-14", "missing-fields");
    void dirs;
    writeFileSync(
      sigPath,
      [
        "---",
        "kind: brain-signal",
        "id: sig-2026-05-14-missing-fields",
        "created_at: 2026-05-14T10:00:00Z",
        "tags: [brain, brain/signal]",
        // topic missing intentionally
        "signal: negative",
        "agent: claude",
        "principle: rule",
        "---",
        "",
        "## Raw",
        "",
        "_(not provided)_",
        "",
      ].join("\n"),
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors.some((e) => e.code === "signal-invalid" && /topic/.test(e.message))).toBe(
      true,
    );
  });
});

describe("retired entries", () => {
  test("a valid retired file linking to its retired_by log produces no warnings", () => {
    // Create the log file the retired entry will link to.
    const dirs = brainDirs(tmp);
    writeFileSync(
      logPath(tmp, "2026-08-12"),
      [
        "---",
        "kind: brain-log",
        "date: 2026-08-12",
        "tags: [brain, brain/log]",
        "---",
        "",
        "# Brain log — 2026-08-12",
        "",
        "## 05:00:00Z — retire",
        "- preference: [[pref-alpha]]",
        "- reason: stale-no-evidence",
        "",
      ].join("\n"),
      "utf8",
    );
    void dirs;
    writeFileSync(
      retiredPath(tmp, "alpha"),
      [
        "---",
        "kind: brain-retired",
        "id: ret-alpha",
        "_status: retired",
        "retired_at: 2026-08-12T05:00:00Z",
        "retired_reason: stale-no-evidence",
        'retired_by: "[[2026-08-12]]"',
        "created_at: 2026-05-14T10:00:00Z",
        "tags: [brain, brain/retired]",
        "topic: alpha",
        "principle: rule",
        "_evidenced_by: []",
        "_applied_count: 0",
        "_violated_count: 0",
        "_last_evidence_at: null",
        "_confidence: low",
        "pinned: false",
        "---",
        "",
        "## Retired",
        "Reason: stale-no-evidence",
        "",
      ].join("\n"),
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors).toEqual([]);
    expect(res.warnings.filter((w) => w.code === "broken-wikilink")).toEqual([]);
  });
});

describe("missing config", () => {
  test("absent _brain.yaml triggers a config-missing error", () => {
    // Remove the config that beforeEach() wrote.
    rmSync(brainConfigPath(tmp));
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors.some((e) => e.code === "config-missing")).toBe(true);
  });
});

describe("duplicate-preferences lint", () => {
  test("flags two confirmed prefs in the same (topic, scope) bucket with similar principles", () => {
    writePreference(
      tmp,
      {
        slug: "a",
        topic: "tidy",
        principle: "Be tidy and consistent in writing",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-05-02T00:00:00Z",
        evidenced_by: [],
        applied_count: 3,
        scope: "writing",
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    writePreference(
      tmp,
      {
        slug: "b",
        topic: "tidy",
        principle: "Be tidy and consistent when writing",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-05-02T00:00:00Z",
        evidenced_by: [],
        applied_count: 3,
        scope: "writing",
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    const dup = res.warnings.find((w) => w.code === "duplicate-preferences");
    expect(dup).toBeDefined();
    expect(dup!.message).toContain("pref-a");
    expect(dup!.message).toContain("pref-b");
  });

  test("does NOT flag prefs in different topics even with identical principles", () => {
    writePreference(
      tmp,
      {
        slug: "x",
        topic: "alpha",
        principle: "Identical principle text here",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-05-02T00:00:00Z",
        evidenced_by: [],
        applied_count: 3,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    writePreference(
      tmp,
      {
        slug: "y",
        topic: "beta",
        principle: "Identical principle text here",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-05-02T00:00:00Z",
        evidenced_by: [],
        applied_count: 3,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.find((w) => w.code === "duplicate-preferences")).toBeUndefined();
  });
});

describe("low-evidence-confirmed lint", () => {
  test("flags confirmed pref with applied_count ≤ low_max_applied past trial window", () => {
    // Default config: low_max_applied=2, unconfirmed_window_days=14.
    writePreference(
      tmp,
      {
        slug: "stagnant",
        topic: "stagnant",
        principle: "Got promoted but never applied",
        created_at: "2026-04-01T00:00:00Z",
        unconfirmed_until: "2026-04-15T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-04-05T00:00:00Z",
        evidenced_by: [],
        applied_count: 1, // ≤ low_max_applied (2)
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const now = new Date("2026-05-15T00:00:00Z"); // 40 days past confirmed_at
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        now,
      },
      defaultConfigPath(),
    );
    const low = res.warnings.find((w) => w.code === "low-evidence-confirmed");
    expect(low).toBeDefined();
    expect(low!.message).toContain("pref-stagnant");
  });

  test("does NOT flag prefs still within the trial window", () => {
    writePreference(
      tmp,
      {
        slug: "fresh",
        topic: "fresh",
        principle: "Just promoted",
        created_at: "2026-05-10T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-05-10T00:00:00Z",
        evidenced_by: [],
        applied_count: 1,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const now = new Date("2026-05-12T00:00:00Z"); // 2 days past confirmed
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        now,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.find((w) => w.code === "low-evidence-confirmed")).toBeUndefined();
  });
});

describe("pinned-without-recent-evidence lint", () => {
  test("flags pinned pref with no evidence", () => {
    writePreference(
      tmp,
      {
        slug: "pinned-empty",
        topic: "pinned-empty",
        principle: "Pinned but never applied",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-05-02T00:00:00Z",
        evidenced_by: [],
        applied_count: 0,
        last_evidence_at: null,
        pinned: true,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    const w = res.warnings.find((x) => x.code === "pinned-without-recent-evidence");
    expect(w).toBeDefined();
    expect(w!.message).toContain("pref-pinned-empty");
  });

  test("flags pinned pref with stale evidence past stale_evidence_days", () => {
    // Default config: stale_evidence_days=30.
    writePreference(
      tmp,
      {
        slug: "pinned-stale",
        topic: "pinned-stale",
        principle: "Pinned but stale",
        created_at: "2026-01-01T00:00:00Z",
        unconfirmed_until: "2026-01-15T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-01-05T00:00:00Z",
        evidenced_by: [],
        applied_count: 5,
        last_evidence_at: "2026-01-10T00:00:00Z",
        pinned: true,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const now = new Date("2026-05-15T00:00:00Z"); // 125 days past last evidence
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        now,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.find((w) => w.code === "pinned-without-recent-evidence")).toBeDefined();
  });

  test("does NOT flag unpinned prefs", () => {
    writePreference(
      tmp,
      {
        slug: "unpinned-stale",
        topic: "unpinned-stale",
        principle: "Stale but not pinned",
        created_at: "2026-01-01T00:00:00Z",
        unconfirmed_until: "2026-01-15T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-01-05T00:00:00Z",
        evidenced_by: [],
        applied_count: 5,
        last_evidence_at: "2026-01-10T00:00:00Z",
        pinned: false,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const now = new Date("2026-05-15T00:00:00Z");
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        now,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.find((w) => w.code === "pinned-without-recent-evidence")).toBeUndefined();
  });
});

describe("malformed-evidence-range lint", () => {
  test("flags an apply-evidence with reversed start-end", () => {
    // Hand-craft a log entry; we don't need a real pref file because
    // doctor's lint walks log entries directly.
    writeFileSync(
      logPath(tmp, "2026-05-14"),
      `---
kind: brain-log
date: 2026-05-14
tags: [brain, brain/log]
---

# Brain Log — 2026-05-14

## 10:00:00Z — apply-evidence

- preference: [[pref-foo]]
- artifact: [[file:120-100]]
- agent: claude
- result: applied
`,
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    const w = res.warnings.find((x) => x.code === "malformed-evidence-range");
    expect(w).toBeDefined();
    expect(w!.message).toContain("120-100");
  });

  test("does NOT flag well-formed ranges or bare wikilinks", () => {
    writeFileSync(
      logPath(tmp, "2026-05-14"),
      `---
kind: brain-log
date: 2026-05-14
tags: [brain, brain/log]
---

# Brain Log — 2026-05-14

## 10:00:00Z — apply-evidence

- preference: [[pref-foo]]
- artifact: [[file:120-145]]
- agent: claude
- result: applied

## 11:00:00Z — apply-evidence

- preference: [[pref-bar]]
- artifact: [[other]]
- agent: claude
- result: applied
`,
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.find((w) => w.code === "malformed-evidence-range")).toBeUndefined();
  });
});

describe("orphan-evidence lint", () => {
  test("flags an apply-evidence whose artifact wikilink doesn't resolve", () => {
    writeFileSync(
      logPath(tmp, "2026-05-14"),
      `---
kind: brain-log
date: 2026-05-14
tags: [brain, brain/log]
---

# Brain Log — 2026-05-14

## 10:00:00Z — apply-evidence

- preference: [[pref-foo]]
- artifact: [[missing-vault-page]]
- agent: claude
- result: applied
`,
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    const w = res.warnings.find((x) => x.code === "orphan-evidence");
    expect(w).toBeDefined();
    expect(w!.message).toContain("missing-vault-page");
  });
});

describe("broken backlinks", () => {
  test("flags a wikilink target that no longer exists as a file", () => {
    // pref-alive references sig-missing, but no such signal file exists.
    writePreference(
      tmp,
      {
        slug: "alive",
        topic: "alive",
        principle: "Live rule",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "unconfirmed",
        evidenced_by: ["[[sig-missing]]"],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );

    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    const broken = res.warnings.filter((w) => w.code === "broken-backlinks");
    expect(broken.length).toBeGreaterThan(0);
    const sigMissing = broken.find((w) => w.message.includes("[[sig-missing]]"));
    expect(sigMissing).toBeDefined();
    expect(sigMissing!.message).toContain("pref-alive");
  });

  test("does not flag references whose targets exist", () => {
    writeSignal(
      tmp,
      {
        topic: "real",
        signal: "negative",
        agent: "claude",
        principle: "test",
        created_at: "2026-05-01T10:00:00Z",
        date: "2026-05-01",
        slug: "present",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    writePreference(
      tmp,
      {
        slug: "real",
        topic: "real",
        principle: "test",
        created_at: "2026-05-01T11:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "unconfirmed",
        evidenced_by: ["[[sig-2026-05-01-present]]"],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.filter((w) => w.code === "broken-backlinks")).toHaveLength(0);
  });

  test("ignores wikilinks pointing outside the Brain namespace", () => {
    // Writing a preference whose principle mentions a Daily/-style
    // wikilink that doesn't match the pref-/ret-/sig- prefix policy.
    // The body wikilink resolves to a non-Brain id and we must NOT
    // flag it — Daily and AI Wiki references are user prose.
    writePreference(
      tmp,
      {
        slug: "with-prose",
        topic: "with-prose",
        principle: "Refer to [[Some Wiki Page]] for details",
        created_at: "2026-05-01T11:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "unconfirmed",
        evidenced_by: [],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.filter((w) => w.code === "broken-backlinks")).toHaveLength(0);
  });
});

describe("vault-ignore-missing-path lint (v0.10.9)", () => {
  test("warns when vault.ignore_paths contains a path-style entry that does not exist", () => {
    atomicWriteFileSync(
      brainConfigPath(tmp),
      `schema_version: 1
vault:
  ignore_paths:
    - Brain/.snapshots
    - Notes/does-not-exist
`,
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    const missing = res.warnings.find((w) => w.code === "vault-ignore-missing-path");
    expect(missing).toBeDefined();
    expect(missing!.message).toContain("Notes/does-not-exist");
    // Brain/.snapshots was created by the test scaffold — no warning
    // for that entry.
    expect(
      res.warnings
        .filter((w) => w.code === "vault-ignore-missing-path")
        .map((w) => w.message)
        .join("\n"),
    ).not.toContain("Brain/.snapshots");
  });

  test("does NOT warn about bare-name entries that have no current match", () => {
    atomicWriteFileSync(
      brainConfigPath(tmp),
      `schema_version: 1
vault:
  ignore_paths:
    - .git
    - node_modules
`,
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.find((w) => w.code === "vault-ignore-missing-path")).toBeUndefined();
  });

  test("does NOT warn when the vault block is absent (defaults source)", () => {
    atomicWriteFileSync(brainConfigPath(tmp), `schema_version: 1\n`);
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.find((w) => w.code === "vault-ignore-missing-path")).toBeUndefined();
  });

  test("a dead include root is an ERROR, not a warning", () => {
    // Severity is the point. A dead exclude entry costs nothing - the
    // path it names is not there to exclude. A dead include root means
    // the index is empty, which is a broken vault reported as such.
    atomicWriteFileSync(
      brainConfigPath(tmp),
      `schema_version: 1
vault:
  include_paths:
    - Brain
    - Notes/does-not-exist
`,
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    const dead = res.errors.find((e) => e.code === "vault-include-missing-path");
    expect(dead).toBeDefined();
    expect(dead!.message).toContain("Notes/does-not-exist");
    expect(res.warnings.find((w) => w.code === "vault-include-missing-path")).toBeUndefined();
    // `Brain` exists in the scaffolded vault - no finding for it.
    expect(res.errors.filter((e) => e.code === "vault-include-missing-path")).toHaveLength(1);
  });

  test("a bare-name include root that lives below the vault root is not a finding", () => {
    // The grammar matches a slashless entry at ANY depth, which is what
    // makes `include_paths: [Brain]` also admit a nested `projects/Brain`.
    // Checking such a rule with existsSync at the vault root asks a
    // question the rule never asked, and reported a WORKING allowlist as
    // broken at error severity.
    mkdirSync(join(tmp, "Notes", "Daily"), { recursive: true });
    atomicWriteFileSync(join(tmp, "Notes", "Daily", "a.md"), "---\ntitle: a\n---\n");
    atomicWriteFileSync(
      brainConfigPath(tmp),
      `schema_version: 1
vault:
  include_paths:
    - Daily
`,
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors.find((e) => e.code === "vault-include-missing-path")).toBeUndefined();
    expect(res.errors.find((e) => e.code === "vault-include-admits-nothing")).toBeUndefined();
  });

  test("an allowlist that admits no file at all is an error naming the roots", () => {
    // The failure the per-entry check was reaching for and could not see:
    // every declared root can be spelled plausibly and still leave the
    // index empty. Measured from the walk rather than inferred from the
    // rules, so it catches a typo in a bare name too.
    atomicWriteFileSync(
      brainConfigPath(tmp),
      `schema_version: 1
vault:
  include_paths:
    - Nowhere
`,
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    const empty = res.errors.find((e) => e.code === "vault-include-admits-nothing");
    expect(empty).toBeDefined();
    expect(empty!.message).toContain("Nowhere");
  });

  test("declaring only include_paths does not lint the built-in exclusions", () => {
    // The ignore side is inherited here, not written. Warning about one of
    // its entries names a key the operator's config does not contain.
    atomicWriteFileSync(
      brainConfigPath(tmp),
      `schema_version: 1
vault:
  include_paths:
    - Brain
`,
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.find((w) => w.code === "vault-ignore-missing-path")).toBeUndefined();
  });

  test("does NOT report when every include root resolves", () => {
    atomicWriteFileSync(
      brainConfigPath(tmp),
      `schema_version: 1
vault:
  include_paths:
    - Brain
`,
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors.find((e) => e.code === "vault-include-missing-path")).toBeUndefined();
  });
});

describe("corrupted principle frontmatter", () => {
  test("a preference whose principle carries leaked tool-call fragments raises principle-corrupted", () => {
    const path = preferencePath(tmp, "leaky");
    writeFileSync(
      path,
      [
        "---",
        "kind: brain-preference",
        "id: pref-leaky",
        "created_at: 2026-05-14T10:42:00Z",
        "_confirmed_at: null",
        "unconfirmed_until: 2026-05-28T10:42:00Z",
        "tags: [brain, brain/preference]",
        "topic: leaky",
        'principle: "real rule.</principle>\\\\n<parameter name=\\\\\\"scope\\\\\\">writing"',
        "_status: unconfirmed",
        "_evidenced_by: []",
        "_applied_count: 0",
        "_violated_count: 0",
        "_last_evidence_at: null",
        "_confidence: low",
        "pinned: false",
        "---",
        "",
        "## Principle",
        "rule",
        "",
      ].join("\n"),
      "utf8",
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.errors).toEqual([]);
    expect(res.warnings.some((w) => w.code === "principle-corrupted" && w.path === path)).toBe(
      true,
    );
  });

  test("clean principles raise no principle-corrupted warning", () => {
    writePreference(
      tmp,
      {
        slug: "clean",
        topic: "clean",
        principle: 'Quote "plain text" freely.',
        created_at: "2026-05-14T10:00:00Z",
        unconfirmed_until: "2026-05-28T10:00:00Z",
        status: "unconfirmed",
        evidenced_by: [],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.filter((w) => w.code === "principle-corrupted")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Registry order for the planted-structure-rows audit (t_c2ac4fc8, lane A).
// The order of DOCTOR_CHECKS is the order findings are reported in, which is
// a report contract: the planted-rows check sits immediately after the
// privacy-marker check, and a vault tripping both reports them in that order.
// ---------------------------------------------------------------------------

describe("doctor registry order: planted-structure-rows after privacy-marker-unstamped", () => {
  test("a vault tripping both checks reports the privacy marker finding first", () => {
    // Privacy marker: an informal reservation with no visibility declaration.
    atomicWriteFileSync(
      join(tmp, "Brain", "reserved.md"),
      ["---", "kind: note", "access: private", "---", "", "a private note", ""].join("\n"),
    );
    // Planted rows: a capture page carrying live structure.
    writeCaptureNote(tmp, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "quotes [[planted-note]] inline",
      provenance: { source: "telegram", sender: "1", capturedAt: "2026-09-01T08:00:00Z" },
    });
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    const privacyIndex = res.warnings.findIndex((w) => w.code === "privacy-marker-unstamped");
    const plantedIndex = res.warnings.findIndex((w) => w.code === "planted-structure-rows");
    expect(privacyIndex).toBeGreaterThanOrEqual(0);
    expect(plantedIndex).toBeGreaterThan(privacyIndex);
  });

  test("the planted-rows audit is silent on a clean vault", () => {
    writePreference(
      tmp,
      {
        slug: "clean-order",
        topic: "clean-order",
        principle: "Keep the registry order honest.",
        created_at: "2026-09-01T08:00:00Z",
        unconfirmed_until: "2026-09-15T08:00:00Z",
        status: "unconfirmed",
        evidenced_by: [],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const res = runDoctor(
      tmp,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(res.warnings.filter((w) => w.code === "planted-structure-rows")).toEqual([]);
  });
});
