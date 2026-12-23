import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writePreference, type WritePreferenceInput } from "../../../src/core/rules/preference.ts";
import { buildSchemaReport } from "../../../src/core/claims/schema-report.ts";
import { writeSignal } from "../../../src/core/rules/signal.ts";
import { BRAIN_CONFIDENCE, BRAIN_PREFERENCE_STATUS } from "../../../src/core/brain/types.ts";
import { BRAIN_SIGNAL_SIGN } from "../../../src/core/paths/index.ts";
import { signalPageRaw, storePagesIn } from "../../../src/core/rules/memory-pages.ts";
import {
  parsePreference,
  parsePreferenceMeta,
  parseRetired,
  parseRetiredMeta,
} from "../../../src/core/rules/preference.ts";
import { parseSignal, parseStoreSignal } from "../../../src/core/rules/signal.ts";
import type { FrontmatterMap } from "../../../src/core/text/index.ts";
import { loadBrainConfig } from "../../helpers/policy-capabilities.ts";

// The memory page reads and parsers the schema command supplies (`SchemaReportReads`).
const SCHEMA_REPORT_READS = {
  storePagesIn,
  signalPageRaw,
  parsePreference: (path: string) => parsePreference(path),
  parsePreferenceMeta: (meta: FrontmatterMap, path: string) => parsePreferenceMeta(meta, path),
  parseRetired: (path: string) => parseRetired(path),
  parseRetiredMeta: (meta: FrontmatterMap, path: string) => parseRetiredMeta(meta, path),
  parseSignal: (path: string) => parseSignal(path),
  parseStoreSignal: (
    path: string,
    frontmatter: Readonly<Record<string, unknown>>,
    raw: string | null,
  ) => parseStoreSignal(path, frontmatter, raw),
  loadBrainConfig,
};

/** Schema tokens used by the cases below. */
const RESEARCH = "research";
const EXTERNAL = "external";
const DECISION = "decision";
const OBSERVATION = "observation";
const MILESTONE = "milestone";
const UNUSED_PAGE = "unused-page";
const UNUSED_EVENT = "unused-event";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-schema-report-"));
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  mkdirSync(join(vault, "Brain", "retired"), { recursive: true });
  mkdirSync(join(vault, "Brain", "inbox"), { recursive: true });
  mkdirSync(join(vault, "Brain", "inbox", "processed"), { recursive: true });
  mkdirSync(join(vault, "Brain", "log"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function writeBrainConfig(body: string): void {
  writeFileSync(join(vault, "Brain", "_brain.yaml"), body, "utf8");
}

function basePref(
  slug: string,
  overrides: Partial<WritePreferenceInput> = {},
): WritePreferenceInput {
  return {
    slug,
    topic: "research",
    principle: `Principle for ${slug}`,
    created_at: "2026-05-30T12:00:00Z",
    unconfirmed_until: "2026-06-06T12:00:00Z",
    status: BRAIN_PREFERENCE_STATUS.confirmed,
    evidenced_by: [],
    confirmed_at: "2026-05-30T13:00:00Z",
    confidence: BRAIN_CONFIDENCE.low,
    pinned: false,
    ...overrides,
  };
}

describe("buildSchemaReport", () => {
  test("returns resolved vocabulary, usage counts, and lint findings", () => {
    writeBrainConfig(
      [
        "schema_version: 1",
        "schema:",
        "  preference_types: [research, decision]",
        "  signal_types: [observation]",
        "  page_types: [paper, unused-page]",
        "  log_event_kinds: [milestone, unused-event]",
      ].join("\n"),
    );
    writePreference(
      vault,
      basePref("research-pref", {
        schema_type: "research",
      }),
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    writeSignal(
      vault,
      {
        topic: "research",
        signal: BRAIN_SIGNAL_SIGN.positive,
        agent: "tester",
        principle: "unknown signal schema type",
        created_at: "2026-05-30T12:00:00Z",
        date: "2026-05-30",
        slug: "external",
        schema_type: "external",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    mkdirSync(join(vault, "Papers"), { recursive: true });
    writeFileSync(
      join(vault, "Papers", "paper.md"),
      ["---", "title: Paper", "schema_type: paper", "---", "", "Body"].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(vault, "Brain", "log", "2026-05-30.md"),
      [
        "# Brain log — 2026-05-30",
        "",
        "## 12:00:00 milestone",
        "- text: shipped schema report",
      ].join("\n"),
      "utf8",
    );

    const report = buildSchemaReport(vault, SCHEMA_REPORT_READS, defaultConfigPath());

    expect(report.vocabulary.preference_types).toEqual(["preference", "research", "decision"]);
    expect(report.vocabulary.signal_types).toEqual(["feedback", "observation"]);
    expect(report.usage.preference_types).toEqual([{ token: RESEARCH, count: 1 }]);
    expect(report.usage.signal_types).toEqual([{ token: EXTERNAL, count: 1 }]);
    expect(report.usage.page_types).toEqual([{ token: "paper", count: 1 }]);
    expect(report.usage.log_event_kinds).toEqual([{ token: MILESTONE, count: 1 }]);
    expect(report.findings).toContainEqual({
      kind: "unknown-token",
      category: "signal_types",
      token: EXTERNAL,
      path: "Brain/inbox/sig-2026-05-30-external.md",
    });
    expect(report.findings).toContainEqual({
      kind: "unused-declaration",
      category: "preference_types",
      token: DECISION,
    });
    expect(report.findings).toContainEqual({
      kind: "unused-declaration",
      category: "signal_types",
      token: OBSERVATION,
    });
    expect(report.findings).toContainEqual({
      kind: "unused-declaration",
      category: "page_types",
      token: UNUSED_PAGE,
    });
    expect(report.findings).toContainEqual({
      kind: "unused-declaration",
      category: "log_event_kinds",
      token: UNUSED_EVENT,
    });
  });

  /**
   * a-label-is-not-a-boundary, U12: one malformed artifact used to cost
   * the caller the whole report - the parse escaped `buildSchemaReport`
   * and every finding in the vault went with it.
   */
  test("a malformed artifact becomes a finding and the rest of the report survives", () => {
    writeBrainConfig(
      ["schema_version: 1", "schema:", "  preference_types: [research, decision]"].join("\n"),
    );
    writePreference(vault, basePref("research-pref", { schema_type: "research" }), {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    // Missing `retired_at`: `parseRetired` raises with the absolute path.
    writeFileSync(
      join(vault, "Brain", "retired", "ret-broken.md"),
      ["---", "kind: brain-retired", "_status: retired", "id: ret-broken", "---", "", "x"].join(
        "\n",
      ),
      "utf8",
    );

    const report = buildSchemaReport(vault, SCHEMA_REPORT_READS, defaultConfigPath());

    expect(report.findings).toContainEqual({
      kind: "unreadable-artifact",
      category: "preference_types",
      path: "Brain/retired/ret-broken.md",
      detail: "preference missing field: retired_at",
    });
    // The readable half of the vault is still measured and still linted.
    expect(report.usage.preference_types).toEqual([{ token: RESEARCH, count: 1 }]);
    expect(report.findings).toContainEqual({
      kind: "unused-declaration",
      category: "preference_types",
      token: DECISION,
    });
  });

  test("default vault has built-in vocabulary and no findings", () => {
    writeBrainConfig("schema_version: 1\n");

    const report = buildSchemaReport(vault, SCHEMA_REPORT_READS, defaultConfigPath());

    expect(report.vocabulary.preference_types).toEqual(["preference"]);
    expect(report.usage.preference_types).toEqual([]);
    expect(report.findings).toEqual([]);
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.findings)).toBe(true);
  });
});

test("a log event header inside a fenced code block of an event body is not counted", () => {
  writeBrainConfig(["schema_version: 1", "schema:", "  log_event_kinds: [milestone]"].join("\n"));
  writeFileSync(
    join(vault, "Brain", "log", "2026-05-30.md"),
    [
      "# Brain log — 2026-05-30",
      "",
      "## 12:00:00Z — milestone",
      "- text: quoting the log format",
      "",
      "```",
      "## 12:00:01Z — milestone",
      "```",
      "",
      "~~~",
      "## 12:00:02Z — mystery",
      "~~~",
    ].join("\n"),
    "utf8",
  );
  const report = buildSchemaReport(vault, SCHEMA_REPORT_READS, defaultConfigPath());
  expect(report.usage.log_event_kinds).toEqual([{ token: MILESTONE, count: 1 }]);
  expect(
    report.findings.filter((f) => "category" in f && f.category === "log_event_kinds"),
  ).toEqual([]);
});
