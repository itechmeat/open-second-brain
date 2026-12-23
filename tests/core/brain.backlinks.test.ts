import { testRulePolicy } from "../helpers/rule-policy.ts";
import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { backlinkCount, buildBacklinkIndex } from "../../src/core/brain/link-graph/backlinks.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { writePreference, moveToRetired } from "../../src/core/rules/preference.ts";
import { writeSignal } from "../../src/core/rules/signal.ts";
import { appendApplyEvidence } from "../../src/core/rules/apply-evidence.ts";
import { preferencePath } from "../../src/core/brain/paths.ts";
import { brainArtifactSlug, stripBrainIdPrefix } from "../../src/core/brain/wikilink.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";

let vault: string;
let configHome: string;
let configPath: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-backlinks-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-backlinks-cfg-"));
  configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

describe("buildBacklinkIndex — empty Brain", () => {
  test("returns an empty index", () => {
    const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });
    expect(idx.size).toBe(0);
    expect(backlinkCount(idx, "pref-foo")).toBe(0);
  });
});

describe("buildBacklinkIndex — preference evidenced_by", () => {
  test("indexes signal refs from evidenced_by[]", () => {
    writeSignal(
      vault,
      {
        topic: "rule",
        signal: "negative",
        agent: "claude",
        principle: "test",
        created_at: "2026-05-14T10:00:00Z",
        date: "2026-05-14",
        slug: "alpha",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    writePreference(
      vault,
      {
        slug: "rule",
        topic: "rule",
        principle: "test",
        created_at: "2026-05-14T11:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "unconfirmed",
        evidenced_by: ["[[sig-2026-05-14-alpha]]"],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );

    const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });
    expect(backlinkCount(idx, "sig-2026-05-14-alpha")).toBe(1);
    const refs = idx.get("sig-2026-05-14-alpha")!;
    expect(refs[0]!.source).toBe("pref-rule");
    expect(refs[0]!.sourceKind).toBe("preference");
    expect(refs[0]!.field).toBe("evidenced_by");
  });
});

describe("buildBacklinkIndex — retired bookkeeping", () => {
  test("indexes superseded_by / retired_by on retired entries", () => {
    writePreference(
      vault,
      {
        slug: "old",
        topic: "old",
        principle: "old",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-15T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-05-02T00:00:00Z",
        evidenced_by: [],
        applied_count: 1,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    writePreference(
      vault,
      {
        slug: "new",
        topic: "old",
        principle: "new",
        created_at: "2026-05-10T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-05-11T00:00:00Z",
        evidenced_by: [],
        applied_count: 1,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    moveToRetired(vault, preferencePath(vault, "old"), "rebutted", {
      now: new Date("2026-05-12T00:00:00Z"),
      retired_by: "[[Brain/log/2026-05-12]]",
      superseded_by: "[[pref-new]]",
    });

    const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });
    // ret-old references pref-new via superseded_by
    expect(backlinkCount(idx, "pref-new")).toBeGreaterThanOrEqual(1);
    const refs = idx.get("pref-new")!;
    const supersededRef = refs.find((r) => r.field === "superseded_by");
    expect(supersededRef).toBeDefined();
    expect(supersededRef!.source).toBe("ret-old");
    expect(supersededRef!.sourceKind).toBe("retired");
  });
});

describe("buildBacklinkIndex — log apply-evidence entries", () => {
  test("indexes preference references from log payloads", () => {
    writePreference(
      vault,
      {
        slug: "logged",
        topic: "logged",
        principle: "rule",
        created_at: "2026-05-01T00:00:00Z",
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
    appendApplyEvidence(
      vault,
      { pref_id: "logged", artifact: "[[some-file]]", result: "applied", agent: "claude" },
      { platformDirsEnv: processDirsEnv(), now: new Date("2026-05-05T10:00:00Z") },
    );

    const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });
    expect(backlinkCount(idx, "pref-logged")).toBeGreaterThanOrEqual(1);
    const refs = idx.get("pref-logged")!;
    const logRef = refs.find((r) => r.sourceKind === "log-apply-evidence");
    expect(logRef).toBeDefined();
    expect(logRef!.source).toMatch(/^log-\d{4}-\d{2}-\d{2}$/);
    expect(logRef!.timestamp).toBe("2026-05-05T10:00:00Z");
  });
});

describe("buildBacklinkIndex — self-reference skip", () => {
  test("does not record a pref as a backlink to itself", () => {
    writePreference(
      vault,
      {
        slug: "self",
        topic: "self",
        principle: "rule referencing [[pref-self]] in body",
        created_at: "2026-05-01T00:00:00Z",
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
    const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });
    const refs = idx.get("pref-self") ?? [];
    expect(refs.find((r) => r.source === "pref-self")).toBeUndefined();
  });
});

describe("brainArtifactSlug — the key both sides of a reverse lookup fold to", () => {
  test("every spelling of a retired rule folds to one key", () => {
    writePreference(
      vault,
      {
        slug: "folded",
        topic: "folded",
        principle: "test",
        created_at: "2026-05-01T00:00:00Z",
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
    moveToRetired(vault, preferencePath(vault, "folded"), "rebutted", {
      now: new Date("2026-05-12T00:00:00Z"),
      retired_by: "[[Brain/log/2026-05-12]]",
    });

    // The index resolves the pre-rename spelling through the alias the
    // retirement left behind; the helper folds both names to one key, so
    // a consumer citing either lands on the same record.
    const canonical = brainArtifactSlug("ret-folded");
    expect(canonical).toBe("folded");
    for (const spelling of [
      "pref-folded",
      "ret-folded",
      "[[pref-folded]]",
      "[[ret-folded|Folded rule]]",
      "Brain/retired/ret-folded.md",
      "[[Brain/preferences/pref-folded.md#Principle]]",
    ]) {
      expect(brainArtifactSlug(spelling)).toBe(canonical);
    }
  });

  test("a reference that is not a Brain rule keeps its own basename", () => {
    // `sig-` is a different artifact, not a second spelling of a rule,
    // so folding it away would merge a signal into a same-slug rule.
    expect(brainArtifactSlug("[[sig-2026-05-01-alpha]]")).toBe("sig-2026-05-01-alpha");
    expect(brainArtifactSlug("Notes/Meeting.md")).toBe("Meeting");
  });

  test("stripBrainIdPrefix trims before it matches, and leaves a bare slug alone", () => {
    expect(stripBrainIdPrefix("  pref-padded  ")).toBe("padded");
    expect(stripBrainIdPrefix("padded")).toBe("padded");
  });
});

describe("buildBacklinkIndex — frozen result", () => {
  test("returned arrays are frozen", () => {
    writePreference(
      vault,
      {
        slug: "frozen",
        topic: "frozen",
        principle: "test",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "unconfirmed",
        evidenced_by: ["[[sig-2026-05-01-x]]"],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });
    const refs = idx.get("sig-2026-05-01-x");
    expect(refs).toBeDefined();
    expect(() => (refs as Array<unknown>).push({} as never)).toThrow();
  });
});
