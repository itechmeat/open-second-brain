/**
 * One document of the vault has one source page: whichever spellings of its
 * path are taken in, in whichever order, on a machine that keeps its pages as
 * files and on one that keeps them as records of the store. A page an earlier
 * version wrote for another spelling is updated in place, and a page the
 * caller may not read answers alike under every name it can lie under.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, posix } from "node:path";
import * as fc from "fast-check";

import { sourcePagePath } from "../../../../src/core/brain/paths.ts";
import { processDirsEnv, loadMarkdownNeutralizeMode } from "../../../../src/core/runtime/index.ts";
import { planBatches } from "../../../../src/core/sources/ingest/batch-plan.ts";
import { readCheckpoint } from "../../../../src/core/sources/ingest/checkpoint.ts";
import {
  hashBytes,
  readManifest,
  updateManifest,
} from "../../../../src/core/sources/ingest/content-manifest.ts";
import {
  appendedExtractionDelta,
  ingestSource,
  type IngestSourceOptions,
} from "../../../../src/core/sources/ingest/ingest.ts";
import { listIngestedSources } from "../../../../src/core/sources/ingest/sources-registry.ts";
import { normalizeSourceIdentity } from "../../../../src/core/sources/intake/source-trust.ts";
import { sourceIdentityHash } from "../../../../src/core/sources/provenance/provenance.ts";
import { withPrivateWithheld } from "../../../../src/core/store/caller-reach.ts";
import { LaneEntryWithheldError } from "../../../../src/core/store/lane-reach-guard.ts";
import {
  parseLanePage,
  readLaneText,
  writeLanePage,
} from "../../../../src/core/store/lane-pages.ts";
import { titleKeySlug } from "../../../../src/core/text/index.ts";
import { checkProperty } from "../../../helpers/check-property.ts";
import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { IS_WINDOWS } from "../../../helpers/platform.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { changedPaths, treeEntries } from "../../../helpers/vault-digest.ts";
import { makeLaneEnv, type LaneEnv } from "../../lanes/fixtures/lane-env.ts";

/** Every drawn history is a run of real ingests: more than a slow machine does in the default limit. */
const TEST_LIMIT_MS = 60_000;
setDefaultTimeout(TEST_LIMIT_MS);

const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();

/** A machine that keeps its pages as files, and one that keeps them in the store. */
const MACHINES = ["legacy", "store"] as const;
const CREATED = "2026-01-02T03:04:05Z";
const NOW = new Date("2026-06-13T12:00:00Z");

let lane: LaneEnv;
let vault: string;
let made = 0;

/** One machine for the tests of a block; every test takes a document of its own. */
function oneMachine(mode: (typeof MACHINES)[number]): void {
  beforeAll(() => {
    lane = makeLaneEnv(mode, "o2b-source-identity-");
    vault = lane.vault;
    mkdirSync(join(vault, "Brain", "sources"), { recursive: true });
  });
  afterAll(() => lane.cleanup());
}

function document(rel: string): string {
  mkdirSync(dirname(join(vault, rel)), { recursive: true });
  writeFileSync(join(vault, rel), "The first line.\n");
  return rel;
}

/** A document no other test names. */
const freshDocument = (): string => document(`Articles ${(made += 1)}/a.md`);

function take(sourcePath: string, opts: Partial<IngestSourceOptions> = {}) {
  return ingestSource(
    vault,
    { sourcePath, summary: "A summary.", extraction: { entities: [] } },
    SNAPSHOT_GATE,
    {
      policy: testRulePolicy,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      agent: "claude",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      ...opts,
    },
  );
}

/** The path of the page a version that compared spellings wrote for `spelling`. */
function pageNamed(spelling: string): string {
  const hash = sourceIdentityHash([spelling]).slice(0, 12);
  return `Brain/sources/${basename(sourcePagePath(vault, `${titleKeySlug(spelling)}-${hash}`))}`;
}

/** The page an earlier version wrote for `spelling`; answers its vault-relative path. */
function olderPage(spelling: string, body = "An older summary."): string {
  const path = pageNamed(spelling);
  writeLanePage(
    vault,
    join(vault, path),
    {
      kind: "brain-source",
      source_path: spelling,
      source_hash: sourceIdentityHash([spelling]),
      created_at: CREATED,
      updated_at: CREATED,
    },
    body,
  );
  return path;
}

/** The pages whose recorded path names `doc`, however they spell it. */
const pagesOf = (doc: string): ReadonlyArray<string> =>
  listIngestedSources(vault)
    .filter((page) => posix.normalize(page.sourcePath ?? "") === doc)
    .map((page) => page.path);
const fieldOf = (rel: string, key: string): unknown =>
  parseLanePage(vault, join(vault, rel))[0][key];
const textOf = (rel: string): string | null => readLaneText(vault, join(vault, rel));
const rowsOf = (doc: string): ReadonlyArray<string> =>
  Object.keys(readManifest(vault).entries).filter((key) => posix.normalize(key) === doc);

/** The spellings a test names, for a document. */
const SPELLED: Readonly<Record<string, (doc: string) => string>> = {
  "the path": (doc) => doc,
  "./ before it": (doc) => `./${doc}`,
  "a link": (doc) => `[[./${doc}#Part|Title]]`,
  "a detour": (doc) => `${dirname(doc)}/../${doc}`,
};
const NAMES = Object.keys(SPELLED);

describe.each(MACHINES)("one source page on a %s machine", (mode) => {
  oneMachine(mode);

  test.each([0, 1, 2])("three spellings in any order give one page (from %d)", (first) => {
    const doc = freshDocument();
    const spellings = [doc, `./${doc}`, SPELLED["a detour"]!(doc)];
    const answers = [0, 1, 2].map((at) => take(spellings[(first + at) % 3]!));
    expect(answers.map((answer) => answer.created)).toEqual([true, false, false]);
    expect(new Set(answers.map((answer) => answer.summaryPath)).size).toBe(1);
    expect(pagesOf(doc)).toEqual([answers[0]!.summaryPath]);
    expect(fieldOf(answers[0]!.summaryPath, "source_path")).toBe(doc);
  });

  test.each(NAMES)("a page of ./ and the path is updated when the spelling is %s", (name) => {
    const doc = freshDocument();
    const older = olderPage(`./${doc}`);
    const answer = take(SPELLED[name]!(doc));
    expect([answer.created, answer.summaryPath]).toEqual([false, older]);
    expect(pagesOf(doc)).toEqual([older]);
    expect(fieldOf(older, "source_path")).toBe(doc);
    expect(fieldOf(older, "source_hash")).toBe(sourceIdentityHash([doc]));
    expect(fieldOf(older, "created_at")).toBe(CREATED);
    expect(textOf(older)).toContain(`[[${doc}]]`);
  });

  test("a page of a third spelling is found by that spelling", () => {
    const doc = freshDocument();
    const older = olderPage(SPELLED["a detour"]!(doc));
    expect(take(SPELLED["a detour"]!(doc)).summaryPath).toBe(older);
    expect(fieldOf(older, "source_path")).toBe(doc);
  });

  test("of two pages the one of the identity is updated and the other is left alone", () => {
    const doc = freshDocument();
    const own = olderPage(doc);
    const other = olderPage(`./${doc}`);
    const before = textOf(other);
    for (const spelling of [`./${doc}`, doc]) expect(take(spelling).summaryPath).toBe(own);
    expect(pagesOf(doc).toSorted()).toEqual([own, other].toSorted());
    expect(textOf(other)).toBe(before);
  });

  test("the manifest names the identity, and an ingest under another spelling meets its row", () => {
    const doc = freshDocument();
    take(`./${doc}`);
    appendFileSync(join(vault, doc), "The second line.\n");
    expect(take(SPELLED["a detour"]!(doc)).extractionDelta?.kind).toBe("appended");
    expect(rowsOf(doc)).toEqual([doc]);
  });

  test("a manifest row of an older spelling is continued and replaced", () => {
    const doc = freshDocument();
    const at = "2026-01-02T03:04:05Z";
    updateManifest(vault, [`./${doc}`], {}, { watermarks: { [`./${doc}`]: { at } } });
    expect(rowsOf(doc)).toEqual([`./${doc}`]);
    appendFileSync(join(vault, doc), "The second line.\n");
    const preview = appendedExtractionDelta(vault, join(vault, doc), doc);
    expect(preview).toBeDefined();
    expect(take(doc).extractionDelta).toEqual({ kind: "appended", ...preview! });
    expect(rowsOf(doc)).toEqual([doc]);
  });

  test("a manifest row of an older spelling is replaced when the file was rewritten", () => {
    const doc = freshDocument();
    const at = "2026-01-02T03:04:05Z";
    updateManifest(vault, [`./${doc}`], {}, { watermarks: { [`./${doc}`]: { at } } });
    writeFileSync(join(vault, doc), "Another line, of another text.\n");
    expect(take(doc).extractionDelta).toBeUndefined();
    expect(rowsOf(doc)).toEqual([doc]);
    expect(readManifest(vault).entries[doc]!.sha256).toBe(
      hashBytes(readFileSync(join(vault, doc))),
    );
  });

  test("a batch plan does not offer a document taken in under another spelling", () => {
    const doc = freshDocument();
    const plan = () =>
      planBatches(vault, dirname(doc), { maxBatchBytes: 1_000_000, maxBatchFiles: 10 });
    const planId = plan().planId;
    expect(plan().totalFiles).toBe(1);
    take(`./${doc}`, { planId });
    expect(plan()).toMatchObject({ totalFiles: 0, skipped: [doc] });
    expect(readCheckpoint(vault, planId)?.completed).toEqual([doc]);
  });

  test("two addresses keep a page each, and neither is looked for under ./", () => {
    const address = `https://example.org/${(made += 1)}`;
    const other = olderPage(`./${address}`);
    const answers = [take(address), take(`${address}#part`)];
    expect(answers.map((answer) => answer.created)).toEqual([true, true]);
    expect(new Set([other, ...answers.map((answer) => answer.summaryPath)]).size).toBe(3);
  });

  test("the spelling decides nothing about trust", () => {
    document("Articles/notes.txt");
    document("notes.txt");
    const trusted = take("Articles/../notes.txt");
    expect(fieldOf(trusted.summaryPath, "untrusted_source")).toBeUndefined();
    expect(fieldOf(take("notes.txt").summaryPath, "untrusted_source")).toBeDefined();
  });

  test.skipIf(IS_WINDOWS)("a link in the folder is a document of its own", () => {
    const doc = freshDocument();
    symlinkSync(join(vault, doc), join(vault, dirname(doc), "b.md"));
    take(doc);
    expect(take(`${dirname(doc)}/b.md`).created).toBe(true);
  });
});

/** Take `spelling` in while `hidden` is out of reach; answers what the caller got and what changed. */
function takeWithout(hidden: string, spelling: string) {
  const before = treeEntries(join(vault, "Brain", "sources"));
  const answer = take(spelling, { readable: (rel) => rel !== hidden });
  return { answer, changed: changedPaths(before, treeEntries(join(vault, "Brain", "sources"))) };
}

describe("a page the caller may not read", () => {
  oneMachine("legacy");

  test.each(NAMES)("answers %s alike under either name, and writes no page and no row", (name) => {
    const doc = freshDocument();
    const spelling = SPELLED[name]!(doc);
    const withheld = [doc, `./${doc}`].map((held) => {
      const page = olderPage(held);
      const got = takeWithout(page, spelling);
      expect(got.changed).toEqual([]);
      expect(rowsOf(doc)).toEqual([]);
      rmSync(join(vault, page));
      return got.answer;
    });
    const absent = take(spelling, { readable: () => true });
    expect(absent.created).toBe(true);
    expect(withheld).toEqual([absent, absent]);
  });

  test("does not stand before a page the caller may read", () => {
    const doc = freshDocument();
    const older = olderPage(`./${doc}`);
    const hidden = olderPage(doc);
    const { answer, changed } = takeWithout(hidden, doc);
    expect([answer.created, answer.summaryPath]).toEqual([false, older]);
    expect(changed).toEqual([basename(older)]);
  });
});

describe("a page the store keeps private", () => {
  oneMachine("store");

  test.each(["the path", "./ before it"])(
    "refuses every spelling with the fixed answer when it lies under %s",
    (name) => {
      const doc = freshDocument();
      olderPage(SPELLED[name]!(doc), "An older summary. <private>kept here</private>");
      const before = [lane.laneRecords().length, treeEntries(vault)];
      for (const spelling of [doc, `./${doc}`]) {
        expect(() =>
          withPrivateWithheld(true, () => take(spelling, { readable: () => true })),
        ).toThrow(LaneEntryWithheldError);
      }
      expect([lane.laneRecords().length, treeEntries(vault)]).toEqual(before);
    },
  );
});

/** One history of a document: its path, what lies there already, and the spellings in order. */
interface History {
  readonly folder: string;
  readonly name: string;
  readonly older: "none" | "identity" | "dot";
  readonly spellings: ReadonlyArray<number>;
}

const SPELLINGS: ReadonlyArray<(folder: string, name: string) => string> = [
  (folder, name) => `${folder}/${name}`,
  (folder, name) => `./${folder}/${name}`,
  (folder, name) => `${folder}/./${name}`,
  (folder, name) => `${folder}/../${folder}/${name}`,
  (folder, name) => `[[${folder}/${name}]]`,
  (folder, name) => `[[./${folder}/${name}#Part|Title]]`,
];

const histories = fc.record<History>({
  folder: fc.constantFrom("Articles", "Été", "Deux mots"),
  name: fc.constantFrom("a.md", "Idée.md", "un titre long.md", "data.txt"),
  older: fc.constantFrom("none", "identity", "dot"),
  spellings: fc.uniqueArray(fc.nat({ max: SPELLINGS.length - 1 }), { minLength: 1, maxLength: 3 }),
});

interface Seen {
  twoSpellings: number;
  olderPages: number;
  citing: number;
}

/** The law over the histories; every history takes a document of its own in the vault. */
function law(ingest: typeof take, seen: Seen) {
  return fc.property(histories, ({ folder, name, older, spellings }) => {
    const home = `${folder} ${(made += 1)}`;
    const doc = document(`${home}/${name}`);
    const cites = join(vault, "Brain", "reports", `2026-06-12-cites-${made}.md`);
    writeLanePage(
      vault,
      cites,
      { kind: "brain-report", source: [`[[${doc}]]`] },
      `See [[${doc}]].`,
    );
    const cited = readLaneText(vault, cites);
    const held = older === "none" ? null : olderPage(older === "identity" ? doc : `./${doc}`);
    const answers = spellings.map((at) => ingest(SPELLINGS[at]!(home, name)));
    if (spellings.length > 1) seen.twoSpellings += 1;
    if (held !== null) seen.olderPages += 1;
    if (cited !== null) seen.citing += 1;

    const [page, ...more] = pagesOf(doc);
    expect(more).toEqual([]);
    expect(fieldOf(page!, "source_path")).toBe(doc);
    expect(fieldOf(page!, "untrusted_source")).toBeUndefined();
    if (held !== null) expect(page).toBe(held);
    expect(answers.map(({ created, summaryPath }) => ({ created, summaryPath }))).toEqual(
      answers.map((_, at) => ({ created: at === 0 && held === null, summaryPath: page! })),
    );
    expect(readLaneText(vault, cites)).toBe(cited);
  });
}

const RUNS = { seed: 20261225, numRuns: 15 };
const nothingSeen = (): Seen => ({ twoSpellings: 0, olderPages: 0, citing: 0 });

describe.each(MACHINES)("the law of one page on a %s machine", (mode) => {
  oneMachine(mode);

  test("holds for every history", async () => {
    const seen = nothingSeen();
    const run = await checkProperty(law(take, seen), RUNS);
    expect(run.errorInstance ?? null).toBeNull();
    expect(run.failed).toBe(false);
    expect(Object.values(seen).every((count) => count > 0)).toBe(true);
  });
});

describe("the law of one page", () => {
  oneMachine("legacy");

  test("is broken by an ingest that compares spellings", async () => {
    const run = await checkProperty(law(takeBySpelling, nothingSeen()), {
      ...RUNS,
      endOnFailure: true,
    });
    expect(run.failed).toBe(true);
  });
});

/** The fault: only a page whose recorded spelling is the one given is met, and it keeps that spelling. */
const takeBySpelling: typeof take = (sourcePath, opts) => {
  const spelling = normalizeSourceIdentity(sourcePath);
  const folder = join(vault, "Brain", "sources");
  const aside = join(vault, "aside");
  mkdirSync(aside, { recursive: true });
  for (const page of listIngestedSources(vault)) {
    if (page.sourcePath === spelling) continue;
    renameSync(join(vault, page.path), join(aside, basename(page.path)));
  }
  const answer = take(sourcePath, opts);
  const written = join(vault, answer.summaryPath);
  const identity = String(fieldOf(answer.summaryPath, "source_path"));
  const named = pageNamed(spelling);
  writeFileSync(
    written,
    readFileSync(written, "utf8").replace(identity, () => spelling),
  );
  renameSync(written, join(vault, named));
  for (const name of readdirSync(aside)) renameSync(join(aside, name), join(folder, name));
  return { ...answer, summaryPath: named };
};
