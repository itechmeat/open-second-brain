/**
 * A writer that renders a page whole from a parsed record knows its own
 * keys only. What a person added to the page stays through the change: the
 * reservation (`visibility`), the owner, their tags, and a key no writer
 * knows. One case per writer, on page files and on store records. A page
 * that is there and cannot be read is not replaced: what it holds is unknown.
 */
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { testMarkerGrammar, testRulePolicy } from "../../helpers/rule-policy.ts";
import { testPortabilityPolicy } from "../../helpers/portability-policy.ts";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

import { cmdBrainForesight } from "../../../src/cli/brain/verbs/foresight.ts";
import { writeExactState } from "../../../src/core/commitments/exact-state.ts";
import { exactStatePath } from "../../../src/core/brain/paths.ts";
import {
  closeThesis,
  recordThesis,
  recordThesisSupport,
  updateThesis,
} from "../../helpers/theses.ts";
import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { openNotes } from "../../../src/core/brain/notes/index.ts";
import { openPortability } from "../../../src/core/brain/portability/index.ts";
import { writeProfileDoc } from "../../../src/core/brain/temporal/profile-doc.ts";
import {
  discardOpenDecision,
  openDecision,
  resolveOpenDecision,
} from "../../../src/core/commitments/decisions/open-store.ts";
import {
  backfillOutcome,
  recordDecision,
  updateRating,
} from "../../../src/core/commitments/decisions/record.ts";
import { setIntention } from "../../../src/core/commitments/intentions.ts";
import { addObligation, completeObligation } from "../../../src/core/commitments/obligations.ts";
import {
  createTriggers,
  markTriggersDelivered,
  transitionTrigger,
} from "../../../src/core/commitments/triggers/store.ts";
import { defaultConfigPath, resolveAgentName } from "../../../src/core/config.ts";
import { writeHandoffNote } from "../../../src/core/delivery/handoff.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { distillSource } from "../../../src/core/sources/distill/distill-source.ts";
import { ingestSource } from "../../../src/core/sources/ingest/ingest.ts";
import { isPathReadableAtReach } from "../../../src/core/sources/provenance/reach-read.ts";
import { writeResearchReport } from "../../../src/core/sources/research/research.ts";
import {
  parseLanePage,
  readLanePage,
  writeLanePage,
  writeLaneText,
} from "../../../src/core/store/lane-pages.ts";
import { parseFrontmatter, writeFrontmatterAtomic } from "../../../src/core/vault.ts";
import { openClaims } from "../../../src/core/claims/index.ts";
import { openDream } from "../../../src/core/dream/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { testDreamOperations } from "../../helpers/dream-operations.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { TEST_WORK } from "../../helpers/dream-queue-fixtures.ts";
import { makeLaneEnv, type LaneEnv } from "./fixtures/lane-env.ts";

// The executor group registers the rollup work it hands out.
const { dreamWorkOperation } = await openDream().groups("queue", "executor");

const { archiveEntity, relateEntities, upsertEntity } = await openClaims().groups("entities");
const { importVaultGraph } = await openPortability().groups("graph");
const { writeBridgeProposals, computeHallways, writeHallwaysProposals } =
  await openLinkGraph().groups("bridges", "hallways");
const {
  activeDigestPathForRead,
  lessonsDigestPathForRead,
  regenerateActive,
  regenerateLessons,
  writePreference,
} = await openRules().groups("digests", "preferences");

const NOW = new Date("2026-11-07T12:00:00Z");
const LATER = new Date("2026-11-08T12:00:00Z");
const HELD = {
  visibility: ["private"],
  owner: "someone",
  tags: ["mine"],
  house_key: "kept",
};
const NOTE = "Articles/a.md";

let lane: LaneEnv | null = null;
afterEach(() => {
  setSystemTime();
  lane?.cleanup();
  lane = null;
});

/** One writer: `create` makes the page and answers its path, `change` is the rewrite. */
interface Writer {
  readonly name: string;
  readonly create: (vault: string) => string;
  readonly change: (vault: string, path: string) => unknown;
  /** The writer keeps its pages as files in every mode. */
  readonly filesOnly?: true;
}

const ENTITY = { platformDirsEnv: processDirsEnv(), category: "people", agent: "t" };
const entityWriter = (name: string, change: (vault: string) => unknown): Writer => ({
  name,
  create: (vault) => upsertEntity(vault, { ...ENTITY, name: "Zed", now: NOW }).entity.path,
  change,
});

/** Create and change are the same call at two instants. */
const again = (name: string, write: (vault: string, now: Date) => string): Writer => ({
  name,
  create: (vault) => write(vault, NOW),
  change: (vault) => write(vault, LATER),
});

function note(vault: string): void {
  mkdirSync(dirname(join(vault, NOTE)), { recursive: true });
  writeFileSync(join(vault, NOTE), "# A\n\nSlashing. ^p1\n");
}

const slugOf = (path: string, prefix = ""): string => basename(path, ".md").slice(prefix.length);

const decision = (vault: string): string =>
  recordDecision(vault, { title: "Ship the parser", chosen: "ship", agent: "@t", now: NOW }).record
    .path;
const open = (vault: string): string =>
  openDecision(vault, {
    title: "Importer",
    question: "Do we keep the legacy importer?",
    options: ["keep", "drop"],
    agent: "@t",
    now: NOW,
  }).path;
const thesis = (vault: string): string =>
  recordThesis(vault, { statement: "Small changes ship faster", agent: "@t", now: NOW }).path;
const candidate = {
  kind: "contradiction",
  urgency: "high",
  reason: "a contradicts b",
  suggestedAction: "Retire one",
  sourceArtifacts: ["[[pref-a]]", "[[pref-b]]"],
  contextSnippets: ["pref-a: do X"],
  cooldownKey: "contradiction:pref-a:pref-b",
} as const;
const trigger = (vault: string): string =>
  createTriggers(vault, [candidate], { now: NOW }).created[0]!.path;
const sourceOptions = (now: Date) => ({
  ...testMarkerGrammar,
  policy: testRulePolicy,
  readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
  agent: "tester",
  now,
  platformDirsEnv: processDirsEnv(),
});
const preference = {
  slug: "tabs",
  topic: "tabs",
  principle: "Use tabs.",
  created_at: "2026-05-01T00:00:00Z",
  unconfirmed_until: "2026-05-08T00:00:00Z",
  status: "confirmed",
  evidenced_by: [],
} as const;
const preferenceOptions = {
  policy: testRulePolicy,
  platformDirsEnv: processDirsEnv(),
  configPath: defaultConfigPath(),
};
const graphImport = (mode: "merge" | "overwrite"): Writer => ({
  name: `a graph import that ${mode}s`,
  filesOnly: true,
  create: (vault) => {
    note(vault);
    return join(vault, NOTE);
  },
  change: (vault) =>
    importVaultGraph(
      vault,
      { nodes: [{ path: NOTE, title: "A", links: ["b"], relations: {} }] },
      {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
        mode,
      },
    ),
});

const WRITERS: ReadonlyArray<Writer> = [
  {
    name: "a decision's outcome",
    create: decision,
    change: (vault, path) =>
      backfillOutcome(vault, { slug: slugOf(path, "decision-"), outcome: "done", agent: "@t" }),
  },
  {
    name: "a decision's rating",
    create: decision,
    change: (vault, path) =>
      updateRating(vault, { slug: slugOf(path, "decision-"), rating: 4, agent: "@t" }),
  },
  {
    name: "a resolved open decision",
    create: open,
    change: (vault, path) =>
      resolveOpenDecision(vault, slugOf(path), { choice: "drop", actor: "@t", now: LATER }),
  },
  {
    name: "a discarded open decision",
    create: open,
    change: (vault, path) =>
      discardOpenDecision(vault, slugOf(path), { reason: "moot", actor: "@t", now: LATER }),
  },
  {
    name: "a completed obligation",
    create: (vault) =>
      addObligation(vault, { title: "Water plants", cadence: "weekly", agent: "@t", now: NOW })
        .path,
    change: (vault, path) => completeObligation(vault, { slug: slugOf(path), now: LATER }),
  },
  {
    name: "a revised thesis",
    create: thesis,
    change: (vault, path) =>
      updateThesis(vault, { slug: slugOf(path, "thesis-"), notes: "n", now: LATER }),
  },
  {
    name: "a supported thesis",
    create: thesis,
    change: (vault, path) => recordThesisSupport(vault, slugOf(path, "thesis-"), { now: LATER }),
  },
  {
    name: "a closed thesis",
    create: thesis,
    change: (vault, path) => closeThesis(vault, slugOf(path, "thesis-")),
  },
  again(
    "an intention's next version",
    (vault, now) =>
      setIntention(vault, { scope: "work", text: `Text at ${now.toISOString()}`, agent: "@t", now })
        .path,
  ),
  {
    name: "a dismissed trigger",
    create: trigger,
    change: (vault, path) => transitionTrigger(vault, slugOf(path), "dismiss", { now: LATER }),
  },
  {
    name: "a delivered trigger",
    create: trigger,
    change: (vault, path) => markTriggersDelivered(vault, [slugOf(path)], { now: LATER }),
  },
  again(
    "a day's handoff note",
    (vault, now) =>
      writeHandoffNote(vault, {
        sessionId: "session-1",
        agent: "@t",
        turns: [],
        now,
        targetPath: join(vault, "Brain", "handoffs", "2026-11-07-session-1.md"),
      }).path,
  ),
  again("a research report run again", (vault) => {
    note(vault);
    const input = {
      title: "Restaking risk",
      sources: [NOTE],
      findings: [{ statement: "Slashing compounds", sources: [NOTE] }],
    };
    return join(vault, writeResearchReport(vault, input, { agent: "@t", now: NOW }).reportPath);
  }),
  again("a source ingested again", (vault, now) => {
    note(vault);
    const input = {
      sourcePath: NOTE,
      summary: `Summary at ${now.toISOString()}`,
      extraction: { entities: [], relations: [] },
    };
    return join(vault, ingestSource(vault, input, SNAPSHOT_GATE, sourceOptions(now)).summaryPath);
  }),
  again("a source distilled again", (vault, now) => {
    note(vault);
    const input = { sourcePath: NOTE, claims: [{ text: `Claim at ${now.toISOString()}` }] };
    return join(vault, distillSource(vault, input, sourceOptions(now)).distillationPath);
  }),
  {
    ...again("an exact state", (vault, now) => {
      writeExactState(vault, "budget", now.toISOString(), now.getTime());
      return exactStatePath(vault, "budget");
    }),
    filesOnly: true,
  },
  {
    ...again("a preference", (vault, now) => {
      const input = { ...preference, principle: `Use tabs since ${now.toISOString()}.` };
      return writePreference(vault, input, { ...preferenceOptions, overwrite: true }).path;
    }),
    filesOnly: true,
  },
  graphImport("merge"),
  graphImport("overwrite"),
  again("the bridge proposals", (vault, now) =>
    writeBridgeProposals(
      vault,
      { vecAvailable: true, proposals: [], scannedCandidates: 0 },
      { now },
    ),
  ),
  again("the hallway proposals", (vault, now) =>
    writeHallwaysProposals(vault, computeHallways(vault), { now }),
  ),
  again("the profile", (vault, now) => {
    writeProfileDoc(vault, { policy: testRulePolicy, now }, defaultConfigPath());
    return join(vault, "Brain", "profile.md");
  }),
];

/** An entity keeps its reservation and the keys nobody knows; its tags are the registry's. */
const ENTITY_WRITERS: ReadonlyArray<Writer> = [
  entityWriter("an entity that is set", (vault) =>
    upsertEntity(vault, { ...ENTITY, name: "Zed", aliases: ["zz"], now: LATER }),
  ),
  entityWriter("an entity that is related", (vault) => {
    upsertEntity(vault, { ...ENTITY, name: "Other", now: NOW });
    relateEntities(vault, {
      from: { query: "Zed" },
      relation: "related",
      to: { query: "Other" },
      now: LATER,
    });
  }),
  entityWriter("an entity that is archived", (vault) =>
    archiveEntity(vault, { query: "Zed" }, { now: LATER }),
  ),
];

function hold(vault: string, path: string, filesOnly: boolean): void {
  if (filesOnly) {
    const [meta, body] = parseFrontmatter(path);
    writeFrontmatterAtomic(path, { ...meta, ...HELD }, body, { overwrite: true });
    return;
  }
  const page = readLanePage(vault, path);
  if (page === null) throw new Error(`no page at ${path}`);
  writeLanePage(vault, path, { ...page.frontmatter, ...HELD }, page.body, { overwrite: true });
}

describe.each(["legacy", "store"] as const)("a rewritten page (%s)", (mode) => {
  test.each(WRITERS.filter((w) => mode === "legacy" || w.filesOnly !== true))(
    "$name keeps what a person added",
    ({ create, change, filesOnly }) => {
      lane = makeLaneEnv(mode);
      const { vault } = lane;
      const read = () =>
        filesOnly === true
          ? parseFrontmatter(path)
          : [readLanePage(vault, path)!.frontmatter, readLanePage(vault, path)!.body];
      const path = create(vault);
      hold(vault, path, filesOnly === true);
      const before = JSON.stringify(read());
      change(vault, path);
      const [meta] = read() as [Record<string, unknown>, string];

      expect(JSON.stringify(read())).not.toBe(before);
      expect(meta).toMatchObject({ owner: HELD.owner, house_key: HELD.house_key });
      expect([meta["visibility"]].flat()).toContain("private");
      expect(meta["tags"]).toContain("mine");
      const rel = relative(vault, path);
      expect(isPathReadableAtReach(vault, rel, TRANSPORT_REACH.remote, new Map())).toBe(false);
    },
  );
});

test.each([...WRITERS, ...ENTITY_WRITERS])(
  "$name keeps a page closed whose mark it cannot read",
  (writer) => {
    lane = makeLaneEnv("legacy");
    const { vault } = lane;
    const path = writer.create(vault);
    hold(vault, path, writer.filesOnly === true);
    const plain = readFileSync(path, "utf8");
    const marked = plain.replace(/^visibility: .*$/m, () => '"visibility": private');
    expect(marked).not.toBe(plain);
    writeFileSync(path, marked);
    writer.change(vault, path);

    expect(readFileSync(path, "utf8")).not.toBe(marked);
    const rel = relative(vault, path);
    expect(isPathReadableAtReach(vault, rel, TRANSPORT_REACH.remote, new Map())).toBe(false);
  },
);

/** What `write` leaves of the page at `path` when the page cannot be read meanwhile. */
function afterUnreadable(path: string, write: () => unknown): { text: string; refused: boolean } {
  let refused = false;
  chmodSync(path, 0o000);
  try {
    write();
  } catch {
    refused = true;
  } finally {
    chmodSync(path, 0o600);
  }
  return { text: readFileSync(path, "utf8"), refused };
}

describe.skipIf(CHMOD_CANNOT_DENY)("a page that cannot be read", () => {
  test.each(WRITERS)("$name leaves it as it is", ({ create, change, filesOnly }) => {
    lane = makeLaneEnv("legacy");
    const { vault } = lane;
    const path = create(vault);
    hold(vault, path, filesOnly === true);
    const before = readFileSync(path, "utf8");
    expect(afterUnreadable(path, () => change(vault, path)).text).toBe(before);
  });

  test.each(["active", "lessons"] as const)("the %s digest is refused, not replaced", (name) => {
    lane = makeLaneEnv("legacy");
    const { vault } = lane;
    const path = join(vault, "Brain", `${name}.md`);
    const before = "---\nvisibility: private\n---\n\nOld body.\n";
    writeFileSync(path, before);
    const outcome = afterUnreadable(path, () =>
      name === "active"
        ? regenerateActive(vault, { policy: testRulePolicy, configPath: defaultConfigPath() })
        : regenerateLessons(vault, defaultConfigPath(), { policy: testRulePolicy }),
    );
    expect(outcome).toEqual({ text: before, refused: true });
  });

  test.each(["active", "lessons"] as const)(
    "the device's own cache of the %s digest is rendered again for a session start",
    (name) => {
      lane = makeLaneEnv("store");
      const { vault } = lane;
      const read = (): string =>
        name === "active"
          ? activeDigestPathForRead(vault, {
              policy: testRulePolicy,
              configPath: defaultConfigPath(),
            })
          : lessonsDigestPathForRead(vault, defaultConfigPath(), { policy: testRulePolicy });
      const path = read();
      chmodSync(path, 0o000);
      expect(read()).toBe(path);
      expect(readFileSync(path, "utf8")).toContain("generated_at:");
    },
  );
});

describe("the generated rule digests", () => {
  test.each([
    [
      "active",
      (vault: string, now: Date) =>
        regenerateActive(vault, { policy: testRulePolicy, now, configPath: defaultConfigPath() }),
    ],
    [
      "lessons",
      (vault: string, now: Date) =>
        regenerateLessons(vault, defaultConfigPath(), { policy: testRulePolicy, now }),
    ],
  ] as const)("%s keeps what a person added", (_name, regenerate) => {
    lane = makeLaneEnv("legacy");
    const { vault } = lane;
    const write = (principle: string, now: Date): string => {
      writePreference(
        vault,
        { ...preference, principle },
        { ...preferenceOptions, overwrite: true },
      );
      return regenerate(vault, now).path;
    };
    const path = write("Use tabs.", NOW);
    writeFileSync(path, `---\nvisibility: private\nhouse_key: kept\n---\n\nOld body.\n`);
    write("Use spaces.", LATER);
    expect(parseFrontmatter(path)[0]).toMatchObject({ visibility: "private", house_key: "kept" });
    expect(parseFrontmatter(path)[1]).not.toContain("Old body.");
  });
});

describe("what a private record hands on", () => {
  test("the decision an open question becomes, and its review, are reserved", () => {
    lane = makeLaneEnv("legacy");
    const { vault } = lane;
    const path = open(vault);
    hold(vault, path, false);
    const { decision: id } = resolveOpenDecision(vault, slugOf(path), {
      choice: "drop",
      actor: "@t",
      now: LATER,
    });
    for (const rel of [
      `Brain/decisions/${id}.md`,
      "Brain/obligations/review-decision-importer.md",
    ]) {
      expect(parseFrontmatter(join(vault, rel))[0]["visibility"]).toEqual(["private"]);
    }
  });
});

describe.each(["legacy", "store"] as const)("a rollup note written again (%s)", (mode) => {
  test("keeps what a person added", () => {
    lane = makeLaneEnv(mode);
    const { vault, env } = lane;
    const target = "Brain/rollups/month/2026-11.md";
    const apply = (id: string) =>
      dreamWorkOperation("rollup-summary")!.apply!(
        {
          id,
          partition: "shared",
          body: { payload: { target_path: target, tier: "week" }, evidence: [] },
        } as never,
        {
          record: "rec",
          generation: 1,
          lease_token: "x",
          receipt: "r",
          text: `---\nkind: rollup\n---\nSummary ${id}.\n`,
          agent: "agent",
          model: "model",
        },
        {
          store: openStore({ root: env.storeRoot, device: "dev-a" }),
          vault,
          place: testPlace(),
          now: Date.now(),
          work: TEST_WORK,
          preferencePageProse: testDreamOperations.preferencePageProse,
        },
      );
    apply("one");
    const path = join(vault, target);
    hold(vault, path, false);
    apply("two");
    const page = readLanePage(vault, path)!;
    expect(page.body).toContain("Summary two.");
    expect(page.frontmatter).toMatchObject({ visibility: ["private"], house_key: "kept" });
  });
});

test("a persona keeps a key a person added", async () => {
  lane = makeLaneEnv("legacy");
  const { vault } = lane;
  const { setPersona } = await openNotes().groups("session");
  setPersona(vault, { slug: "legal", lens: "law", prompt: "Read as a lawyer." });
  const path = join(vault, "Brain", "personas", "legal.md");
  const [meta, body] = parseFrontmatter(path);
  writeFrontmatterAtomic(path, { ...meta, house_key: "kept" }, body, { overwrite: true });
  setPersona(vault, { slug: "legal", lens: "law", prompt: "Read as a judge." });
  expect(parseFrontmatter(path)[0]["house_key"]).toBe("kept");
});

test("the foresight page of the day keeps what a person added", async () => {
  lane = makeLaneEnv("legacy");
  const { vault } = lane;
  // Both runs fall on one day whenever the test runs.
  setSystemTime(NOW);
  const run = () => cmdBrainForesight(["--vault", vault, "--write", "--json"]);
  expect(await run()).toBe(0);
  const path = join(vault, "Brain", "foresight", `${NOW.toISOString().slice(0, 10)}.md`);
  hold(vault, path, false);
  expect(await run()).toBe(0);
  expect(parseFrontmatter(path)[0]).toMatchObject({
    visibility: HELD.visibility,
    owner: HELD.owner,
    house_key: HELD.house_key,
  });
});

test.each(["legacy", "store"] as const)(
  "a page whose visibility cannot be read is still closed when its parsed fields are written (%s)",
  (mode) => {
    lane = makeLaneEnv(mode, "o2b-unclear-rewrite-");
    const { vault } = lane;
    const path = join(vault, "Brain", "gaps", "one.md");
    writeLaneText(vault, path, '---\ntitle: One\n"visibility": private\n---\n\ntext\n');
    const [fields, body] = parseLanePage(vault, path);
    writeLanePage(vault, path, { ...fields, status: "closed" }, body, { overwrite: true });
    expect(parseLanePage(vault, path)[0]["status"]).toBe("closed");
    expect(
      isPathReadableAtReach(vault, "Brain/gaps/one.md", TRANSPORT_REACH.remote, new Map()),
    ).toBe(false);
  },
);
