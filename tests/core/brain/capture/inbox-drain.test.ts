import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * Inbox-drain classify-and-route pass (Knowledge intake suite, I2,
 * t_b0bba8cb).
 *
 * Walks staged captures via the seam-1 contract, classifies each
 * structurally (source-reference by URL-shaped body, obligation by explicit
 * marker, otherwise atomic idea), and routes on apply. Dry-run is the
 * default and writes nothing; a rerun after apply is a no-op.
 */

import { testMarkerGrammar, testRulePolicy } from "../../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CAPTURED_IDEA_KIND,
  CAPTURE_OBLIGATION_MARKER,
  CAPTURED_NOTES_DIR_REL,
  drainInbox,
} from "../../../../src/core/sources/capture/inbox-drain.ts";
import {
  listStagedCaptures,
  listArchivedCaptures,
  writeCaptureNote,
  type CaptureProvenance,
} from "../../../../src/core/sources/capture/capture-note.ts";
import { capturesProcessedDir } from "../../../../src/core/brain/paths.ts";
import { listObligations } from "../../../../src/core/commitments/obligations.ts";
import { capitalised, ideographs, wordsOutsideLatin } from "../../../helpers/unicode-samples.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";
import { openLinkGraph } from "../../../../src/core/brain/link-graph/index.ts";
import { CAPTURE_DRAIN_OBLIGATIONS } from "../../../../src/core/commitments/obligations.ts";
import { admitIngest } from "../../../helpers/upkeep-ports.ts";
import { withStepBeforeLock, withStepBeforeName } from "../../../helpers/held-note.ts";
import { linkGraphSettings } from "../../../helpers/policy-capabilities.ts";

const { createIdeaHubStager } = await openLinkGraph().hubs();

const NOW = new Date("2026-07-19T12:00:00Z");
/** Two ideographs: a word of a script written without word spaces, with no Latin slug. */
const IDEOGRAPH_WORD = ideographs(2).join("");
/** A word of nine lowercase letters outside the Latin script. */
const MARKED_WORD = wordsOutsideLatin(1, 9, "lower")[0]!;

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-inbox-drain-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function prov(seconds: number): CaptureProvenance {
  const ss = String(seconds).padStart(2, "0");
  return { source: "telegram", sender: "100", capturedAt: `2026-07-19T12:00:${ss}Z` };
}

function seed() {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: "https://example.com/article",
    provenance: prov(1),
  });
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${CAPTURE_OBLIGATION_MARKER}:weekly review the backlog`,
    provenance: prov(2),
  });
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: "a standalone atomic idea",
    provenance: prov(3),
  });
}

test("dry-run is the default: it classifies every capture and writes nothing", () => {
  seed();
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: false,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.mode).toBe("dry-run");
  expect(report.items.map((i) => i.classification)).toEqual([
    "source-reference",
    "obligation",
    "idea",
  ]);
  // Nothing routed, nothing archived, everything still staged.
  expect(report.routed).toBe(0);
  expect(listStagedCaptures(vault)).toHaveLength(3);
  expect(listArchivedCaptures(vault)).toHaveLength(0);
  expect(existsSync(join(vault, CAPTURED_NOTES_DIR_REL))).toBe(false);
  expect(listObligations(vault, { now: NOW })).toHaveLength(0);
});

test("apply routes each class and archives the processed captures", () => {
  seed();
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.mode).toBe("apply");
  expect(report.routed).toBe(3);
  expect(report.items.map((i) => i.action)).toEqual(["ingest-source", "open-obligation", "note"]);
  // Every routed capture carries a resolved target and reason.
  expect(report.items.every((i) => i.target !== null && i.reason.length > 0)).toBe(true);
  // Obligation opened, idea note written, captures archived.
  expect(listObligations(vault, { now: NOW }).map((o) => o.title)).toContain("review the backlog");
  expect(existsSync(join(vault, CAPTURED_NOTES_DIR_REL))).toBe(true);
  expect(listStagedCaptures(vault)).toHaveLength(0);
  expect(listArchivedCaptures(vault)).toHaveLength(3);
});

test("rerun after apply is a no-op via the processed-marker idempotency", () => {
  seed();
  drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  const obligationsBefore = listObligations(vault, { now: NOW }).length;
  const rerun = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(rerun.items).toHaveLength(0);
  expect(rerun.routed).toBe(0);
  expect(listObligations(vault, { now: NOW })).toHaveLength(obligationsBefore);
  expect(listStagedCaptures(vault)).toHaveLength(0);
});

test("an idea whose slug already exists merges instead of forking", () => {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: "shared idea title",
    provenance: prov(1),
  });
  drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: "shared idea title",
    provenance: prov(2),
  });
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.items[0]!.action).toBe("note");
  expect(report.items[0]!.reason.toLowerCase()).toContain("merge");
  // One note file, not two.
  const notes = existsSync(join(vault, CAPTURED_NOTES_DIR_REL))
    ? readdirSync(join(vault, CAPTURED_NOTES_DIR_REL))
    : [];
  expect(notes).toHaveLength(1);
});

test.each([
  ["before its lock", withStepBeforeLock],
  ["after its last look", withStepBeforeName],
])("an idea whose note another drain makes %s is added to it", async (_, withStep) => {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: "twin idea",
    provenance: prov(1),
  });
  const note = join(vault, CAPTURED_NOTES_DIR_REL, "twin-idea.md");
  const report = await withStep(
    note,
    () => writeFileSync(note, "---\nkind: brain-captured-idea\n---\n\nThe other idea.\n"),
    () =>
      drainInbox(vault, SNAPSHOT_GATE, {
        policy: testRulePolicy,
        stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
        obligations: CAPTURE_DRAIN_OBLIGATIONS,
        admitIngest,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        apply: true,
        agent: "tester",
        now: NOW,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      }),
  );
  expect(report.routed).toBe(1);
  expect(readFileSync(note, "utf8")).toContain("The other idea.\n\ntwin idea");
});

test.skipIf(process.platform === "win32")("a new idea note is open to its owner alone", () => {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: "quiet idea",
    provenance: prov(1),
  });
  drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  const note = join(vault, CAPTURED_NOTES_DIR_REL, "quiet-idea.md");
  expect(statSync(note).mode & 0o777).toBe(0o600);
});

test("an obligation marker without a title is unroutable and left in place", () => {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${CAPTURE_OBLIGATION_MARKER}:weekly   `,
    provenance: prov(1),
  });
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.items[0]!.classification).toBe("unroutable");
  expect(report.unroutable).toBe(1);
  expect(report.routed).toBe(0);
  // Left in place, not archived.
  expect(listStagedCaptures(vault)).toHaveLength(1);
  expect(listArchivedCaptures(vault)).toHaveLength(0);
});

test.each([".ssh", "Brain/preferences"])(
  "a folder of idea notes that leads into %s takes none, and the capture stays",
  (folder) => {
    mkdirSync(join(vault, folder), { recursive: true });
    symlinkSync(join(vault, folder), join(vault, CAPTURED_NOTES_DIR_REL), "junction");
    writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "an idea without a place",
      provenance: prov(1),
    });
    for (const apply of [false, true]) {
      const report = drainInbox(vault, SNAPSHOT_GATE, {
        policy: testRulePolicy,
        stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
        obligations: CAPTURE_DRAIN_OBLIGATIONS,
        admitIngest,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        apply,
        agent: "tester",
        now: NOW,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
      expect(report.items.map((item) => item.classification)).toEqual(["unroutable"]);
      expect(JSON.stringify(report.items)).toContain("no note is written where the path leads");
    }
    expect(readdirSync(join(vault, folder))).toEqual([]);
    expect(listStagedCaptures(vault)).toHaveLength(1);
  },
);

test("a route that succeeds but whose archive fails is a distinct state; a re-run does not duplicate the idea note", () => {
  const body = "an idea that survives a broken archive";
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body,
    provenance: prov(1),
  });

  // Plant a FILE where the processed dir must be created, so archiveCapture's
  // mkdir throws AFTER plan.execute() has already written the idea note.
  const processed = capturesProcessedDir(vault);
  writeFileSync(processed, "blocker");

  const first = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(first.items[0]!.classification).toBe("archive-failed");
  expect(first.archiveFailed).toBe(1);
  expect(first.routed).toBe(0);
  expect(first.unroutable).toBe(0);
  // The route ran: the idea note exists and the capture is still staged.
  expect(existsSync(join(vault, CAPTURED_NOTES_DIR_REL))).toBe(true);
  expect(listStagedCaptures(vault)).toHaveLength(1);

  // Clear the blocker; the re-run archives without re-appending the idea body.
  rmSync(processed, { force: true });
  const rerun = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(rerun.routed).toBe(1);
  expect(rerun.archiveFailed).toBe(0);
  expect(listStagedCaptures(vault)).toHaveLength(0);
  expect(listArchivedCaptures(vault)).toHaveLength(1);

  // The idea note contains the captured body exactly once - no duplicate merge.
  const dir = join(vault, CAPTURED_NOTES_DIR_REL);
  const files = readdirSync(dir);
  expect(files).toHaveLength(1);
  const noteBody = readFileSync(join(dir, files[0]!), "utf8");
  expect(noteBody.split(body).length - 1).toBe(1);
});

// ── capacity admission: the drain's ingest route walks the same wall as brain_ingest_source ──

describe("the drain's ingest route under a capacity cap", () => {
  function configureCriticalCap(): void {
    // A cap everything clears: any capture makes the vault measure past
    // the critical tier, which is the only tier that refuses ingest.
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\n\nstorage:\n  cap_bytes: 10\n",
      "utf8",
    );
  }

  test("a critical vault refuses the source-reference route by name, in both modes", () => {
    configureCriticalCap();
    writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "https://example.com/article",
      provenance: prov(1),
    });
    for (const apply of [false, true]) {
      const report = drainInbox(vault, SNAPSHOT_GATE, {
        policy: testRulePolicy,
        stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
        obligations: CAPTURE_DRAIN_OBLIGATIONS,
        admitIngest,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        apply,
        agent: "tester",
        now: NOW,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
      expect(report.items).toHaveLength(1);
      expect(report.items[0]!.action).toBe("skip");
      expect(report.items[0]!.classification).toBe("unroutable");
      expect(report.items[0]!.reason).toContain("capacity_exhausted");
      expect(report.routed).toBe(0);
      // Left staged: the route never ran, so a rerun after the operator
      // reclaims space converges.
      expect(listStagedCaptures(vault)).toHaveLength(1);
      expect(listArchivedCaptures(vault)).toHaveLength(0);
    }
  });

  test("an invalid storage block refuses the ingest route, as brain_ingest_source does", () => {
    // pause_percent at or above critical is refused by the storage block's
    // own validation; reading it as "no cap" would ingest past the bound.
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\n\nstorage:\n  cap_bytes: 10\n  pause_percent: 99\n",
      "utf8",
    );
    writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "https://example.com/article",
      provenance: prov(1),
    });
    const report = drainInbox(vault, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: true,
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(report.items[0]!.classification).toBe("unroutable");
    expect(report.items[0]!.reason).toContain("config_invalid");
    expect(existsSync(join(vault, "Brain", "sources"))).toBe(false);
    expect(listStagedCaptures(vault)).toHaveLength(1);
  });

  test("an invalid unrelated block does not wedge the ingest route", () => {
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\n\nmaintenance:\n  host_pressure_percent: not-a-number\n",
      "utf8",
    );
    writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "https://example.com/article",
      provenance: prov(1),
    });
    const report = drainInbox(vault, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: true,
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(report.items[0]!.classification).toBe("source-reference");
    expect(report.routed).toBe(1);
  });

  test("the refusal never writes a summary page", () => {
    configureCriticalCap();
    writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "https://example.com/article",
      provenance: prov(1),
    });
    drainInbox(vault, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: true,
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(existsSync(join(vault, "Brain", "sources"))).toBe(false);
  });

  test("non-ingest routes still work while ingest is refused", () => {
    // The admission wall gates INGEST, exactly like brain_ingest_source:
    // an idea note writes no source bytes, so the capture inbox keeps
    // moving while the wall is closed.
    configureCriticalCap();
    writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "https://example.com/article",
      provenance: prov(1),
    });
    writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "a standalone atomic idea",
      provenance: prov(2),
    });
    const report = drainInbox(vault, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: true,
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(report.items.map((i) => i.classification).toSorted()).toEqual(["idea", "unroutable"]);
    expect(report.routed).toBe(1);
    expect(existsSync(join(vault, CAPTURED_NOTES_DIR_REL))).toBe(true);
  });
});

test("an obligation marker defaults the cadence when none is given", () => {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${CAPTURE_OBLIGATION_MARKER} tidy the desk`,
    provenance: prov(1),
  });
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.items[0]!.action).toBe("open-obligation");
  expect(listObligations(vault, { now: NOW }).map((o) => o.title)).toContain("tidy the desk");
});

// ── t_151a564c: the drained idea's stamped kind obeys a declared vocabulary ──

describe("writeIdeaNote — declared page_types vocabulary (t_151a564c)", () => {
  function writeConfig(pageTypes: string[] | null): void {
    if (pageTypes === null) return;
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      `schema:\n  page_types: [${pageTypes.join(", ")}]\n`,
      "utf8",
    );
  }

  function seedIdea(): void {
    writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "a standalone atomic idea",
      provenance: prov(1),
    });
  }

  test("a pack declaring page_types without captured-idea refuses the route and leaves the capture staged", () => {
    seedIdea();
    writeConfig(["note"]);
    const report = drainInbox(vault, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: true,
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(report.routed).toBe(0);
    expect(report.items).toHaveLength(1);
    const item = report.items[0]!;
    expect(item.classification).toBe("unroutable");
    expect(item.reason).toContain("captured-idea");
    expect(item.reason).toContain("_brain.yaml");
    // No idea note landed and the capture is still staged for a rerun
    // after the operator declares the kind.
    expect(existsSync(join(vault, CAPTURED_NOTES_DIR_REL))).toBe(false);
    expect(listStagedCaptures(vault)).toHaveLength(1);
  });

  test("the dry-run plan reports the same declared-vocabulary refusal apply will", () => {
    // The refusal is deterministic from config, so the preview must show it:
    // a dry run that calls the idea route routable while apply refuses it
    // per item is a report the operator cannot act on.
    seedIdea();
    writeConfig(["note"]);
    const report = drainInbox(vault, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: false,
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(report.mode).toBe("dry-run");
    expect(report.routed).toBe(0);
    expect(report.unroutable).toBe(1);
    const item = report.items[0]!;
    expect(item.classification).toBe("unroutable");
    expect(item.action).toBe("skip");
    expect(item.routed).toBe(false);
    expect(item.reason).toContain("captured-idea");
    expect(item.reason).toContain("_brain.yaml");
    // Nothing written, capture still staged.
    expect(existsSync(join(vault, CAPTURED_NOTES_DIR_REL))).toBe(false);
    expect(listStagedCaptures(vault)).toHaveLength(1);
  });

  test("a declared set containing captured-idea routes as before", () => {
    seedIdea();
    writeConfig(["note", "captured-idea"]);
    const report = drainInbox(vault, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: true,
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(report.routed).toBe(1);
    expect(report.items[0]!.classification).toBe("idea");
    expect(existsSync(join(vault, CAPTURED_NOTES_DIR_REL))).toBe(true);
    expect(listStagedCaptures(vault)).toHaveLength(0);
  });

  test("absent config fails open and the idea note is byte-shaped as today", () => {
    seedIdea();
    const report = drainInbox(vault, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: true,
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(report.routed).toBe(1);
    const dir = join(vault, CAPTURED_NOTES_DIR_REL);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const raw = readFileSync(join(dir, files[0]!), "utf8");
    expect(raw).toContain(`kind: ${CAPTURED_IDEA_KIND}`);
    expect(raw).toContain("a standalone atomic idea");
  });
});

test("two ideas that differ only in their words outside the Latin script land in two notes, not one", () => {
  // Words of cased letters outside the Latin script: both ideas share the
  // old Latin-only slug `release-checklist`.
  const [a = "", b = "", c = ""] = wordsOutsideLatin(3, 4, "lower");
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${capitalised(a)}-${b} release checklist`,
    provenance: prov(1),
  });
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${capitalised(c)} release checklist`,
    provenance: prov(2),
  });
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.items.map((i) => i.reason)).toEqual([
    "atomic idea (create note)",
    "atomic idea (create note)",
  ]);
  expect(readdirSync(join(vault, CAPTURED_NOTES_DIR_REL)).toSorted()).toEqual(
    [`${a}-${b}-release-checklist.md`, `${c}-release-checklist.md`].toSorted(),
  );
});

test("an idea whose words are a Windows device name never lands in a note named for the device", () => {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: "COM¹",
    provenance: prov(1),
  });
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: "nul",
    provenance: prov(2),
  });
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.items.map((i) => i.reason)).toEqual([
    "atomic idea (create note)",
    "atomic idea (create note)",
  ]);
  const names = readdirSync(join(vault, CAPTURED_NOTES_DIR_REL)).toSorted();
  expect(names).toHaveLength(2);
  for (const name of names) {
    expect(name).toMatch(/^(?:com¹|nul)-[0-9a-f]{8}\.md$/u);
  }
});

test("an idea stored under its old Latin-only slug takes the same idea again, a different one gets its own note", () => {
  // Words of caseless letters outside the Latin script beside Latin words.
  const [same = "", other = ""] = wordsOutsideLatin(2, 5, "caseless");
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${same} release checklist`,
    provenance: prov(1),
  });
  drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  const dir = join(vault, CAPTURED_NOTES_DIR_REL);
  // An older release named this note by its Latin words only.
  renameSync(join(dir, `${same}-release-checklist.md`), join(dir, "release-checklist.md"));

  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${same} release checklist`,
    provenance: prov(2),
  });
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${other} release checklist`,
    provenance: prov(3),
  });
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.items.map((i) => i.reason)).toEqual([
    "atomic idea (merge into existing note)",
    "atomic idea (create note)",
  ]);
  expect(readdirSync(dir).toSorted()).toEqual(
    ["release-checklist.md", `${other}-release-checklist.md`].toSorted(),
  );
});

test("a replayed multiline idea resolves to the old Latin-only note that holds it and is not appended twice", () => {
  const body = `${IDEOGRAPH_WORD} release\n\nchecklist`;
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body,
    provenance: prov(1),
  });
  drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  const dir = join(vault, CAPTURED_NOTES_DIR_REL);
  const [created] = readdirSync(dir);
  // An older release named this note by its Latin words only.
  renameSync(join(dir, created!), join(dir, "release-checklist.md"));

  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body,
    provenance: prov(2),
  });
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.items.map((i) => i.reason)).toEqual(["atomic idea (merge into existing note)"]);
  expect(readdirSync(dir)).toEqual(["release-checklist.md"]);
  const text = readFileSync(join(dir, "release-checklist.md"), "utf8");
  expect(text.split(`${IDEOGRAPH_WORD} release`).length - 1).toBe(1);
});

test("a multiline idea replayed into its own note is not appended twice", () => {
  const body = `${IDEOGRAPH_WORD} release\n\nchecklist`;
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body,
    provenance: prov(1),
  });
  drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body,
    provenance: prov(2),
  });
  drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  const dir = join(vault, CAPTURED_NOTES_DIR_REL);
  const names = readdirSync(dir);
  expect(names).toHaveLength(1);
  const text = readFileSync(join(dir, names[0]!), "utf8");
  expect(text.split(`${IDEOGRAPH_WORD} release`).length - 1).toBe(1);
});

test("an obligation marker whose title an older release stored under the Latin-only slug is not opened twice", () => {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${CAPTURE_OBLIGATION_MARKER} ${MARKED_WORD} release checklist`,
    provenance: prov(1),
  });
  drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  const [first] = listObligations(vault, { now: NOW });
  const dir = join(vault, "Brain", "obligations");
  renameSync(join(dir, `${first!.slug}.md`), join(dir, "release-checklist.md"));

  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body: `${CAPTURE_OBLIGATION_MARKER} ${MARKED_WORD} release checklist`,
    provenance: prov(2),
  });
  const report = drainInbox(vault, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
    obligations: CAPTURE_DRAIN_OBLIGATIONS,
    admitIngest,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    apply: true,
    agent: "tester",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
  expect(report.items[0]!.classification).toBe("unroutable");
  expect(report.items[0]!.reason).toContain("obligation already exists: release-checklist");
  expect(listObligations(vault, { now: NOW })).toHaveLength(1);
});

describe("required operations", () => {
  const omissions = [
    "stageIdeaHub",
    "obligations",
    "admitIngest",
    "readMarkdownNeutralizeMode",
  ] as const;
  function fullOptions() {
    return {
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: true,
      agent: "tester",
      now: NOW,
    };
  }
  function expectNothingRouted() {
    expect(listStagedCaptures(vault)).toHaveLength(3);
    expect(listArchivedCaptures(vault)).toHaveLength(0);
    expect(existsSync(join(vault, CAPTURED_NOTES_DIR_REL))).toBe(false);
    expect(listObligations(vault, { now: NOW })).toHaveLength(0);
  }
  for (const operation of omissions) {
    test(`an applied drain without ${operation} refuses naming only it and routes nothing`, () => {
      seed();
      const { [operation]: _omitted, ...partial } = fullOptions();
      expect(() =>
        drainInbox(vault, SNAPSHOT_GATE, partial as unknown as Parameters<typeof drainInbox>[2]),
      ).toThrow(`drainInbox requires ${operation} from the entry`);
      expectNothingRouted();
    });
  }

  test("an obligation register without one of its operations is refused as missing", () => {
    seed();
    const { isRefusal: _omitted, ...register } = CAPTURE_DRAIN_OBLIGATIONS;
    const options = { ...fullOptions(), obligations: register };
    expect(() =>
      drainInbox(vault, SNAPSHOT_GATE, options as unknown as Parameters<typeof drainInbox>[2]),
    ).toThrow("drainInbox requires obligations from the entry");
    expectNothingRouted();
  });
});

test("an idea joins an existing note without touching its fields, or names the note it left alone", () => {
  const drainIdea = (seconds: number) => {
    writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      body: "a standalone atomic idea",
      provenance: prov(seconds),
    });
    return drainInbox(vault, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      apply: true,
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    }).items.at(-1)!;
  };
  const rel = drainIdea(1).target!;
  const note = join(vault, rel);
  const block = "---\n# mine\nplace:\n  city: Lyon\n";
  writeFileSync(note, `${block}---\nMy text.\n`);
  expect(drainIdea(2).target).toBe(rel);
  const merged = readFileSync(note, "utf8");
  expect(merged.startsWith(`${block}updated_at: `)).toBe(true);
  expect(merged).toEndWith("---\nMy text.\n\na standalone atomic idea\n");

  const latin = Buffer.from("---\ntitle: A\n---\nCaf\xe9\n", "latin1");
  writeFileSync(note, latin);
  const refused = drainIdea(3);
  expect(refused).toMatchObject({ classification: "unroutable", target: null });
  expect(refused.reason).toContain(`${rel} was left as it is`);
  expect(readFileSync(note)).toEqual(latin);
});

/** Every page of the vault, as `path: text`. */
function vaultText(): string {
  return readdirSync(vault, { recursive: true, encoding: "utf8" })
    .filter((rel) => rel.endsWith(".md"))
    .map((rel) => `${rel}: ${readFileSync(join(vault, rel), "utf8")}`)
    .join("\n");
}

describe("a capture marked private", () => {
  const ROUTES: ReadonlyArray<readonly [string, string]> = [
    ["idea", "a standalone clinic idea"],
    ["obligation", `${CAPTURE_OBLIGATION_MARKER}:weekly call the clinic`],
    ["link", "https://example.com/clinic"],
  ];
  for (const [route, body] of ROUTES) {
    for (const mark of ["visibility: private", '"visibility": private']) {
      test(`stays staged and names the reason: ${route}, ${mark}`, () => {
        const capture = writeCaptureNote(vault, {
          ...testMarkerGrammar,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          body,
          provenance: prov(1),
        });
        const path = join(vault, capture.path);
        writeFileSync(path, readFileSync(path, "utf8").replace("---\n", `---\n${mark}\n`));
        const before = vaultText();
        for (const apply of [false, true]) {
          const report = drainInbox(vault, SNAPSHOT_GATE, {
            policy: testRulePolicy,
            stageIdeaHub: createIdeaHubStager(defaultConfigPath(), linkGraphSettings),
            obligations: CAPTURE_DRAIN_OBLIGATIONS,
            admitIngest,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            apply,
            agent: "tester",
            now: NOW,
            platformDirsEnv: processDirsEnv(),
            configPath: defaultConfigPath(),
          });
          expect(report.items.map((i) => [i.classification, i.action, i.routed])).toEqual([
            ["unroutable", "skip", false],
          ]);
          expect(report.items[0]!.reason).toContain("the capture is private");
        }
        expect(listStagedCaptures(vault).map((c) => c.id)).toEqual([capture.id]);
        expect(vaultText()).toBe(before);
      });
    }
  }
});
