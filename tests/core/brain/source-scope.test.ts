/**
 * Forgetting a folder of sources: what belongs to the folder, what goes and
 * what stays with which reason, the two steps with their hash, and every
 * protection of the forget of one source once more for a folder. Each case
 * runs where pages are files and where the brain store holds them, unless it
 * is about one of the two.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as fc from "fast-check";

import { listContinuityRecords } from "../../../src/core/audit/continuity/store.ts";
import { appendLogEvent } from "../../../src/core/brain/log.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import {
  clearOriginChannel,
  ORIGIN_CHANNEL,
  setOriginChannel,
} from "../../../src/core/origin-channel.ts";
import { openDream } from "../../../src/core/dream/index.ts";
import { WriteRefusedError } from "../../../src/core/paths/index.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import {
  readManifest,
  writeManifestAtomic,
} from "../../../src/core/sources/ingest/content-manifest.ts";
import * as archive from "../../../src/core/sources/provenance/source-archive.ts";
import {
  putSourceArchive,
  readSourceArchiveEntry,
} from "../../../src/core/sources/provenance/source-archive.ts";
import {
  deleteBySource,
  openSourceFolder,
  removeDerivedPage,
  SourceFolderError,
  type DeleteBySourceOptions,
  type SourceCleanupPlan,
} from "../../../src/core/sources/source-cleanup.ts";
import * as appender from "../../../src/core/store/appender.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { lanePageExists, writeLanePage } from "../../../src/core/store/lane-pages.ts";
import { LaneEntryWithheldError } from "../../../src/core/store/lane-reach-guard.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { SNAPSHOT_GATE, SOURCE_CLEANUP_EFFECTS } from "../../helpers/destructive-effects.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { makeLaneEnv, type LaneEnv } from "../lanes/fixtures/lane-env.ts";

const { memoryPageExists, moveToRetired, writePreference, writeSignal } = await openRules().groups(
  "pages",
  "preferences",
  "signals",
  "dreamPass",
);

const NOW = new Date("2026-06-13T12:00:00Z");
const FOLDER = "Clients/Acme";
const A = `${FOLDER}/a.md`;
const B = `${FOLDER}/b.md`;
const OUTSIDE = "Clients/Autre/c.md";
const PRIVATE_PART = "<private>Une adresse.</private>";

type Mode = "legacy" | "store";
const MODES: ReadonlyArray<Mode> = ["legacy", "store"];

let lane: LaneEnv;
let vault: string;
let made = 0;
const undo: Array<() => void> = [];

function start(mode: Mode): void {
  lane = makeLaneEnv(mode, "o2b-source-scope-");
  vault = lane.vault;
}
afterEach(() => {
  for (const step of undo.splice(0).toReversed()) step();
  lane.cleanup();
});

function put(rel: string, text = `Une note ${rel}.\n`): string {
  mkdirSync(dirname(join(vault, rel)), { recursive: true });
  writeFileSync(join(vault, rel), text);
  return rel;
}

/** A signal page; `source` is what it states, link by link, as written. */
function signal(
  source: ReadonlyArray<string>,
  rest: { readonly text?: string; readonly closed?: boolean; readonly session?: string } = {},
): string {
  const slug = `s${(made += 1)}`;
  const { id } = writeSignal(
    vault,
    {
      topic: slug,
      signal: "positive",
      agent: "tester",
      principle: `Garder le titre ${slug}. ${rest.text ?? ""}`,
      created_at: "2026-06-12T00:00:00Z",
      date: "2026-06-12",
      slug,
      source: [...source],
      ...(rest.closed === true ? { raw: PRIVATE_PART } : {}),
      ...(rest.session !== undefined ? { session_ref: rest.session } : {}),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  );
  return `Brain/inbox/${id}.md`;
}
const idOf = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1, -".md".length);
const link = (target: string): string => `[[${target}]]`;

function rule(signals: ReadonlyArray<string>, authority: "human" | "agent" = "agent"): string {
  const slug = `r${(made += 1)}`;
  writePreference(
    vault,
    {
      slug,
      topic: slug,
      principle: `Garder le titre ${slug}.`,
      created_at: "2026-06-12T00:00:00Z",
      unconfirmed_until: "2026-06-19T00:00:00Z",
      status: "confirmed",
      evidenced_by: signals.map((rel) => link(idOf(rel))),
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
      authority,
    },
  );
  return `Brain/preferences/pref-${slug}.md`;
}

/** The rule at `rel`, retired by the pass as unused, or by the owner with a reason. */
function retired(rel: string, rejection?: string): string {
  const isRejected = rejection !== undefined;
  moveToRetired(vault, join(vault, rel), isRejected ? "user-rejected" : "stale-no-evidence", {
    now: new Date("2026-06-12T18:00:00Z"),
    retired_by: "[[Brain/log/2026-06-12]]",
    authority: isRejected ? "human" : "agent",
    ...(isRejected ? { user_rejected_reason: rejection } : {}),
  });
  return rel.replace("preferences/pref-", "retired/ret-");
}

function page(rel: string, meta: Record<string, string | string[]>, text = "Un texte."): string {
  writeLanePage(vault, join(vault, rel), meta, text, { overwrite: true });
  return rel;
}
const summary = (source: string, meta: Record<string, string | string[]> = {}): string =>
  page(`Brain/sources/p${(made += 1)}.md`, { kind: "brain-source", source_path: source, ...meta });

const held = (rel: string): boolean =>
  memoryPageExists(vault, rel) || lanePageExists(vault, join(vault, rel));

type Options = Partial<DeleteBySourceOptions>;

/** The preview of the forget of `folder`, or with `confirm` the forget itself. */
async function forget(folder = FOLDER, options: Options = {}): Promise<SourceCleanupPlan> {
  const scope = await openSourceFolder(vault, folder);
  return deleteBySource(vault, folder, effects(), {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    now: NOW,
    ...options,
    scope,
  });
}
/** The effects, with `before` run between the second trace and the removal. */
let before: () => void = () => {};
beforeEach(() => {
  before = () => {};
});
const effects = () => ({
  ...SOURCE_CLEANUP_EFFECTS,
  snapshotGate: ((at, reason, op, opts) =>
    SNAPSHOT_GATE(
      at,
      reason,
      (snapshot) => {
        before();
        return op(snapshot);
      },
      opts,
    )) as typeof SNAPSHOT_GATE,
});

/** The preview and the confirmation that names it. */
async function forgetNow(folder = FOLDER, options: Options = {}): Promise<SourceCleanupPlan> {
  const preview = await forget(folder, options);
  return forget(folder, { ...options, confirm: true, expectHash: preview.purge!.hash! });
}

/** The forget of the one source `source`; its preview without `confirm`. */
const forgetOne = (source: string, options: Options = {}): SourceCleanupPlan =>
  deleteBySource(vault, source, SOURCE_CLEANUP_EFFECTS, {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    ...options,
  });
const textsOf = (plan: SourceCleanupPlan): string[] =>
  (plan.archives ?? []).map(({ path }) => path);

const byPath = (a: { readonly path: string }, b: { readonly path: string }): number =>
  a.path < b.path ? -1 : 1;

const goes = (plan: SourceCleanupPlan): string[] => plan.derived.map(({ path }) => path).toSorted();
/** Why the page stays, or undefined when the plan does not list it. */
const why = (plan: SourceCleanupPlan, rel: string): string | undefined =>
  plan.purge!.staying.find(({ path }) => path === rel)?.reason;

const OTHER_SOURCE = "it names a source outside the folder";
const NO_SOURCE = "it does not state its source, it only mentions the folder";
const CHANGED = "it changed since the preview";
const MAY_BE_CITED = "a part of the brain could not be read, and a page there may cite it";

async function refusal(run: () => Promise<unknown>): Promise<SourceFolderError> {
  try {
    await run();
  } catch (err) {
    expect(err).toBeInstanceOf(SourceFolderError);
    return err as SourceFolderError;
  }
  throw new Error("nothing was refused");
}

describe("which folder is a scope", () => {
  beforeEach(() => start("legacy"));

  test("the vault, the brain, a place outside, a file and an address are refused by name", async () => {
    put(A);
    symlinkSync(tmpdir(), join(vault, "Dehors"), "junction");
    symlinkSync(join(vault, "Brain"), join(vault, "Cerveau"), "junction");
    const said = async (folder: string): Promise<string> =>
      (await refusal(() => openSourceFolder(vault, folder))).message;
    for (const folder of [".", "./", "", "Clients/.."]) {
      expect(await said(folder)).toContain("is the vault itself");
    }
    for (const folder of ["Brain", "Brain/", "Brain/inbox", "./Brain/../Brain", "Cerveau"]) {
      expect(await said(folder)).toContain("Brain/");
    }
    for (const folder of ["../ailleurs", tmpdir(), "Dehors", "Dehors/x"]) {
      expect(await said(folder)).toContain("outside the vault");
    }
    expect(await said("exemple.org/pages")).toContain("reads like the address of a site");
    expect(await said("https://exemple.org/pages")).toContain("reads like the address of a site");
    expect(await said(A)).toContain("is a file");
  });

  test("every spelling of a folder is that folder", async () => {
    put(A);
    for (const folder of [
      FOLDER,
      `${FOLDER}/`,
      `./${FOLDER}`,
      "Clients/x/../Acme",
      join(vault, FOLDER),
    ]) {
      expect((await openSourceFolder(vault, folder)).folder).toBe(FOLDER);
    }
    expect((await openSourceFolder(vault, "Clients")).folder).toBe("Clients");
  });
});

describe.each(MODES)("a folder, %s", (mode) => {
  beforeEach(() => start(mode));

  test("takes what states its sources and has all of them there", async () => {
    const taken = [
      signal([link(A), link(B)]),
      signal([link(A)]),
      summary(A),
      page("Brain/entities/concept/acme.md", { kind: "brain-entity", source: [link(B)] }),
    ];
    taken.push(rule([taken[0]!, taken[1]!]));
    const other = signal([link(OUTSIDE)]);
    const plan = await forget();
    expect([plan.source, plan.confirmed, goes(plan)]).toEqual([FOLDER, false, taken.toSorted()]);
    expect(plan.purge!.staying).toEqual([]);
    expect(plan.purge!.counts).toEqual({ signal: 2, summary: 1, entity: 1, preference: 1 });
    expect(taken.every(held)).toBe(true);
    const done = await forgetNow();
    expect([done.deleted.toSorted(), done.failed, done.purge!.left]).toEqual([
      taken.toSorted(),
      [],
      [],
    ]);
    expect([taken.some(held), held(other)]).toEqual([false, true]);
  });

  test("leaves an entry with one source outside, and says why", async () => {
    const shared = signal([link(A), link(OUTSIDE)]);
    const onShared = rule([shared]);
    const alsoShared = rule([signal([link(A)]), shared]);
    const twoFold = summary(A, { source: [link(OUTSIDE)] });
    const session = page("Brain/sources/session.md", {
      kind: "brain-source",
      source_path: A,
      session_ref: OUTSIDE,
    });
    const plan = await forgetNow();
    for (const rel of [shared, twoFold, session])
      expect([rel, why(plan, rel)]).toEqual([rel, OTHER_SOURCE]);
    expect(why(plan, alsoShared)).toBe(`it rests on ${idOf(shared)}, which stays`);
    expect([shared, onShared, alsoShared, twoFold, session].every(held)).toBe(true);
    expect(plan.deleted).toHaveLength(1);
  });

  test("takes a retired rule that rests on it alone, and leaves one with another source", async () => {
    const [mine, shared] = [signal([link(A)]), signal([link(A), link(OUTSIDE)])];
    const alone = retired(rule([mine]));
    const mixed = retired(rule([mine, shared]));
    const plan = await forget();
    expect(goes(plan)).toEqual([mine, alone].toSorted());
    expect(plan.purge!.counts).toEqual({ signal: 1, retired: 1 });
    expect(why(plan, mixed)).toBe(`it rests on ${idOf(shared)}, which stays`);
    const done = await forgetNow();
    expect([done.deleted.toSorted(), done.failed, done.purge!.left]).toEqual([
      [mine, alone].toSorted(),
      [],
      [],
    ]);
    expect([held(alone), held(mixed)]).toEqual([false, true]);
  });

  test("a rule the owner rejected stays with its rejection, and is named", async () => {
    const rejected = retired(rule([signal([link(A)])]), "Je n'en veux pas.");
    const reason = "the owner rejected this rule, and the page keeps it from being learned again";
    const plan = await forget();
    expect([goes(plan).includes(rejected), why(plan, rejected)]).toEqual([false, reason]);
    const done = forgetOne(A, { confirm: true });
    expect(done.mentions.map(({ path }) => path)).toEqual([rejected]);
    expect([done.failed, held(rejected)]).toEqual([[], true]);
  });

  test("a page that waits to be taken in goes with its text", () => {
    const { hash } = putSourceArchive(vault, "Un texte.\n");
    const meta = { kind: "brain-source", source_path: A, source_archive_hash: hash };
    const waiting = page("Brain/pending/ingest/p.md", meta);
    const plan = forgetOne(A);
    expect([goes(plan), textsOf(plan)]).toEqual([[waiting], [`Brain/.archives/${hash}.txt`]]);
    forgetOne(A, { confirm: true });
    expect([held(waiting), readSourceArchiveEntry(vault, hash)]).toEqual([false, null]);
  });

  test("the forget of one source takes a retired rule that rests on it alone, and names the other", async () => {
    const [mine, shared] = [signal([link(A)]), signal([link(A), link(B)])];
    const alone = retired(rule([mine]));
    const mixed = retired(rule([mine, shared]));
    const plan = forgetOne(A);
    expect(goes(plan)).toEqual([mine, alone].toSorted());
    expect(plan.mentions.map(({ path }) => path).toSorted()).toEqual([shared, mixed].toSorted());
    const done = forgetOne(A, { confirm: true });
    expect([done.deleted.toSorted(), done.failed]).toEqual([[mine, alone].toSorted(), []]);
    expect([held(alone), held(shared), held(mixed)]).toEqual([false, true, true]);
  });

  test("the forget of one source takes the archived text only its pages cite, and names the other", async () => {
    const [mine, shared] = ["Un texte.\n", "Un texte commun.\n"].map((text) =>
      putSourceArchive(vault, text),
    );
    const taken = [mine!, shared!].map(({ hash }) => summary(A, { source_archive_hash: hash }));
    const other = summary(B, { source_archive_hash: shared!.hash });
    const texts = [`Brain/.archives/${mine!.hash}.txt`];
    const kept = [{ path: `Brain/.archives/${shared!.hash}.txt`, reason: `cited by ${other}` }];
    const plan = forgetOne(A);
    expect([textsOf(plan), plan.keptArchives]).toEqual([texts, kept]);
    expect(readSourceArchiveEntry(vault, mine!.hash)).not.toBeNull();
    const done = forgetOne(A, { confirm: true });
    expect([done.deleted.toSorted(), done.failed]).toEqual([taken.toSorted(), []]);
    expect([textsOf(done), done.keptArchives]).toEqual([texts, kept]);
    expect(readSourceArchiveEntry(vault, mine!.hash)).toBeNull();
    expect(readSourceArchiveEntry(vault, shared!.hash)).not.toBeNull();
  });

  test("leaves a page that only links into it, and one that states no source", async () => {
    const text = `Voir ${link(A)}.`;
    const bare = signal([], { text });
    const linking = summary(OUTSIDE, {});
    page(linking, { kind: "brain-source", source_path: OUTSIDE }, text);
    const entity = page("Brain/entities/concept/lie.md", { kind: "brain-entity" }, text);
    const report = page("Brain/reports/lu.md", { kind: "brain-report" }, text);
    const plan = await forgetNow();
    expect(why(plan, bare)).toBe(NO_SOURCE);
    expect(why(plan, entity)).toBe(NO_SOURCE);
    expect(why(plan, linking)).toBe(OTHER_SOURCE);
    expect(why(plan, report)).toBe("it is no page made from one source");
    expect(plan.deleted).toEqual([]);
    expect([bare, linking, entity, report].every(held)).toBe(true);
    // The forget of one source still takes an entry that only mentions it.
    const one = deleteBySource(vault, A, SOURCE_CLEANUP_EFFECTS, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
    });
    expect(one.derived.map(({ path }) => path)).toContain(bare);
    expect("purge" in one).toBe(false);
  });

  test("finds its entries after it was deleted, and not those of a similar name", async () => {
    const mine = signal([link(A)]);
    const near = signal([link("Clients/Acme Ancien/a.md")]);
    const nearer = signal([link("Clients/Acme.md")]);
    const above = signal([link("Clients/a.md")]);
    expect(existsSync(join(vault, FOLDER))).toBe(false);
    const plan = await forgetNow();
    expect(plan.deleted).toEqual([mine]);
    expect([near, nearer, above].every(held)).toBe(true);
    expect(plan.purge!.staying).toEqual([]);
  });

  test("knows a file by every spelling, by a heading and without its ending", async () => {
    const mine = [
      `./${A}`,
      `Clients/Autre/../Acme/a.md`,
      `${FOLDER}/a`,
      `${A}#Un titre`,
      `${A}|Le client`,
      `${A}#Un titre|Le client`,
      `${FOLDER}/sous/dossier/d.md`,
      `${FOLDER}/table.csv`,
    ].map((target) => signal([link(target)]));
    mine.push(signal([A]));
    const plan = await forget();
    expect(goes(plan)).toEqual(mine.toSorted());
  });

  test("does not take a bare name, a link that is partly another file, nor an address", async () => {
    put(A);
    const bare = signal([link("a")]);
    const bareFile = signal([link("a.md")]);
    const site = signal([link("exemple.org/Clients/Acme/a.md")]);
    const partly = signal([link(`${A}#x/../../../Autre/c.md`)]);
    const plan = await forgetNow();
    expect(plan.deleted).toEqual([]);
    expect([bare, bareFile, site, partly].every(held)).toBe(true);
    expect(why(plan, partly)).toBe(OTHER_SOURCE);
    expect(why(plan, bare)).toBeUndefined();
  });

  test("with a # in its name is told from the folder before it", async () => {
    const sharp = signal([link("Clients/C#/a.md#Un titre")]);
    const plain = signal([link("Clients/C/a.md")]);
    expect(goes(await forget("Clients/C#"))).toEqual([sharp]);
    expect(goes(await forget("Clients/C"))).toEqual([plain]);
  });

  test("goes by the real place of a file", async () => {
    put(OUTSIDE);
    put(A);
    symlinkSync(join(vault, "Clients/Autre"), join(vault, FOLDER, "lien"), "junction");
    symlinkSync(join(vault, FOLDER), join(vault, "Raccourci"), "junction");
    const out = signal([link(`${FOLDER}/lien/c.md`)]);
    const into = signal([link("Raccourci/a.md")]);
    const plan = await forgetNow();
    expect(plan.deleted).toEqual([into]);
    expect(why(plan, out)).toBe(OTHER_SOURCE);
    // The link itself names the same folder.
    expect(goes(await forget("Raccourci"))).toEqual([]);
    const again = signal([link(A)]);
    expect(goes(await forget("Raccourci"))).toEqual([again]);
  });
});

describe.each(MODES)("the rows and the originals of a folder, %s", (mode) => {
  beforeEach(() => start(mode));
  const sums = (...rels: string[]): void => {
    const entries = Object.fromEntries(rels.map((rel, n) => [rel, String(n).repeat(64)]));
    writeManifestAtomic(vault, { ...readManifest(vault).entries, ...entries });
  };
  const rows = (): string[] => Object.keys(readManifest(vault).entries).toSorted();

  test("the rows of its files go, with every spelling, and no other", async () => {
    sums(A, `./${B}`, OUTSIDE, "Clients/Acme Ancien/a.md");
    const plan = await forget();
    expect(plan.purge!.rows).toEqual([`./${B}`, A]);
    const done = await forgetNow();
    expect(done.manifestEntryRemoved).toBe(true);
    expect(rows()).toEqual(["Clients/Acme Ancien/a.md", OUTSIDE]);
  });

  test("a row stays when an entry of its own could not be removed, and the others go", async () => {
    sums(A, B);
    const [onA, onB] = [summary(A), summary(B)];
    before = () => {
      page(onA, { kind: "brain-source", source_path: A }, "Un autre texte.");
    };
    const done = await forgetNow();
    expect(done.deleted).toEqual([onB]);
    expect(done.failed.map(({ path, message }) => [path, message])).toEqual([[onA, CHANGED]]);
    expect(rows()).toEqual([A]);
    expect(done.purge!.keptRows).toEqual([
      { path: A, reason: `${onA} made from it was not removed` },
    ]);
    expect(done.purge!.left).toEqual([A, onA].toSorted());
  });

  test("a row that was written again behind the trace stays", async () => {
    sums(A, B);
    before = () =>
      writeManifestAtomic(vault, { [A]: "f".repeat(64), [B]: readManifest(vault).entries[B]! });
    const done = await forgetNow();
    expect(rows()).toEqual([A]);
    expect(done.purge!.keptRows).toEqual([{ path: A, reason: CHANGED }]);
  });

  test("an original goes only when an entry that goes or a row names it", async () => {
    const [byRow, unread, byShared] = [`${FOLDER}/r.md`, `${FOLDER}/libre.md`, `${FOLDER}/deux.md`];
    for (const rel of [A, B, byRow, unread, byShared, OUTSIDE]) put(rel);
    sums(byRow);
    signal([link(`${FOLDER}/a`)]);
    signal([link(`${B}#Un titre`)]);
    signal([link(byShared), link(OUTSIDE)]);
    const plan = await forget(FOLDER, { includeOriginals: true });
    expect(plan.originals).toEqual([A, B, byRow]);
    expect(plan.keptOriginals).toEqual([
      { path: byShared, reason: "only entries that stay name it" },
    ]);
    const kept = await forgetNow();
    expect([
      kept.deleted.length,
      [A, B, byRow].every((rel) => existsSync(join(vault, rel))),
    ]).toEqual([2, true]);
    sums(A, byRow);
    signal([link(B)]);
    const done = await forgetNow(FOLDER, { includeOriginals: true });
    expect(done.failed).toEqual([]);
    expect([A, B, byRow].filter((rel) => existsSync(join(vault, rel)))).toEqual([]);
    expect([unread, byShared, OUTSIDE].every((rel) => existsSync(join(vault, rel)))).toBe(true);
  });

  test("the archived text of a source goes with the last page that cites it", async () => {
    const [mine, shared] = ["Un texte.\n", "Un texte commun.\n"].map((text) =>
      putSourceArchive(vault, text),
    );
    const cites = (hash: string) => ({ source_archive_hash: hash });
    const there = (hash: string): boolean => readSourceArchiveEntry(vault, hash) !== null;
    const path = (hash: string): string => `Brain/.archives/${hash}.txt`;
    const taken = [summary(A, cites(mine!.hash)), summary(B, cites(shared!.hash))];
    const other = summary(OUTSIDE, cites(shared!.hash));
    const kept = [{ path: path(shared!.hash), reason: `cited by ${other}` }];
    const plan = await forget();
    expect([textsOf(plan), plan.keptArchives]).toEqual([[path(mine!.hash)], kept]);
    expect([there(mine!.hash), there(shared!.hash)]).toEqual([true, true]);
    // A page that cites the text by now makes it another plan.
    const late = summary(OUTSIDE, cites(mine!.hash));
    const hash = plan.purge!.hash!;
    const error = await refusal(() => forget(FOLDER, { confirm: true, expectHash: hash }));
    expect([error.code, taken.every(held)]).toEqual(["plan-changed", true]);
    removeDerivedPage(vault, late, SNAPSHOT_GATE);
    const done = await forgetNow();
    expect([done.deleted.toSorted(), done.failed]).toEqual([taken.toSorted(), []]);
    expect([textsOf(done), done.keptArchives]).toEqual([[path(mine!.hash)], kept]);
    expect([there(mine!.hash), there(shared!.hash)]).toEqual([false, true]);
  });

  test("an archived text stays when a page that cites it did or came behind the trace", async () => {
    const [one, two] = ["Un.\n", "Deux.\n"].map((text) => putSourceArchive(vault, text).hash);
    const onA = summary(A, { source_archive_hash: one! });
    summary(B, { source_archive_hash: two! });
    let late = "";
    before = () => {
      page(onA, { kind: "brain-source", source_path: A, source_archive_hash: one! }, "Encore.");
      late = summary(OUTSIDE, { source_archive_hash: two! });
    };
    const done = await forgetNow();
    expect([done.failed.map(({ path }) => path), textsOf(done)]).toEqual([[onA], []]);
    // The preview said they would go, so the answer says why they did not.
    const kept = [
      { path: `Brain/.archives/${one}.txt`, reason: `cited by ${onA}` },
      { path: `Brain/.archives/${two}.txt`, reason: `cited by ${late}` },
    ];
    expect(done.keptArchives).toEqual(kept.toSorted(byPath));
    for (const hash of [one!, two!]) expect(readSourceArchiveEntry(vault, hash)).not.toBeNull();
  });

  test("the text of a page that was written anew behind the trace goes when nothing cites it", async () => {
    const [old, now] = ["Un.\n", "Deux.\n"].map((text) => putSourceArchive(vault, text).hash);
    const onA = summary(A, { source_archive_hash: old! });
    before = () =>
      void page(
        onA,
        { kind: "brain-source", source_path: A, source_archive_hash: now! },
        "Encore.",
      );
    const done = await forgetNow();
    expect([done.failed.map(({ path }) => path), textsOf(done)]).toEqual([
      [onA],
      [`Brain/.archives/${old}.txt`],
    ]);
    expect([old!, now!].map((hash) => readSourceArchiveEntry(vault, hash) !== null)).toEqual([
      false,
      true,
    ]);
    // No page went, and the text did: the record of it is made all the same.
    expect(done.auditRecordId).not.toBeNull();
  });

  test("a source with a # in its name goes, and not the note named like its beginning", async () => {
    const [report, sharp] = [`${FOLDER}/Rapport #3.pdf`, `${FOLDER}/Cours C#.md`];
    const notes = [`${FOLDER}/Rapport.md`, `${FOLDER}/Cours C.md`, `${FOLDER}/Rapport`];
    for (const rel of [report, sharp, ...notes]) put(rel);
    signal([link(report)]);
    summary(sharp);
    const preview = await forget(FOLDER, { includeOriginals: true });
    expect(preview.originals).toEqual([sharp, report].toSorted());
    const done = await forgetNow(FOLDER, { includeOriginals: true });
    expect([existsSync(join(vault, report)), existsSync(join(vault, sharp))]).toEqual([
      false,
      false,
    ]);
    // The sources are gone now: what still names them names no other file.
    sums(sharp);
    signal([link(report)]);
    signal([link(sharp)]);
    signal([link(sharp.slice(0, -".md".length))]);
    const again = await forgetNow(FOLDER, { includeOriginals: true });
    expect([done.failed, again.originals]).toEqual([[], []]);
    for (const rel of notes) expect([rel, existsSync(join(vault, rel))]).toEqual([rel, true]);
  });

  test("a note beside a source that is gone is not that source", async () => {
    const scan = `${FOLDER}/scan.pdf`;
    const note = put(`${scan}.md`, "Mes notes.\n");
    sums(scan);
    summary(scan);
    signal([link(scan)]);
    signal([scan]);
    const done = await forgetNow(FOLDER, { includeOriginals: true });
    expect([done.originals, existsSync(join(vault, note)), rows()]).toEqual([[], true, []]);
  });

  test("a name that leads to no single file is named, and no file goes for it", async () => {
    const files = ["Rapport #3.pdf", "Rapport.md", "v1.2beta.md", "Plan.md", "Plan.pdf"].map(
      (name) => put(`${FOLDER}/${name}`),
    );
    const [part, version, plan, gone, listed] = [
      `${FOLDER}/Rapport #3`,
      `${FOLDER}/v1.2beta`,
      `${FOLDER}/Plan#Un titre`,
      `${FOLDER}/parti.pdf`,
      `${FOLDER}/parti aussi.md`,
    ];
    for (const target of [part, version, plan, gone]) signal([link(target)]);
    sums(listed);
    const unresolved = [
      { path: part, reason: `it can be ${files[1]} or ${files[0]}` },
      {
        path: version,
        reason: `no file of the vault was found under this name; it can be ${files[2]}`,
      },
      { path: gone, reason: "no file of the vault was found under this name" },
      { path: listed, reason: "no file of the vault was found under this name" },
    ].toSorted(byPath);
    const preview = await forget(FOLDER, { includeOriginals: true });
    expect(preview.originals).toEqual([files[3]!]);
    expect(preview.unresolvedOriginals).toEqual(unresolved);
    const done = await forgetNow(FOLDER, { includeOriginals: true });
    expect([done.failed, done.unresolvedOriginals]).toEqual([[], unresolved]);
    expect(files.filter((rel) => !existsSync(join(vault, rel)))).toEqual([files[3]!]);
    // So does the forget of one source; no file is looked for behind an address
    // or a page of the brain.
    expect(forgetOne(gone).unresolvedOriginals).toEqual([
      { path: gone, reason: "no file of the vault was found under this name" },
    ]);
    for (const source of [files[0]!, "https://exemple.org/page", "Brain/inbox/parti.md"])
      expect([source, forgetOne(source).unresolvedOriginals]).toEqual([source, undefined]);
  });

  test("a file in another folder is not what a shortened name can be", async () => {
    const note = put(`${FOLDER}/Rapport.md`);
    const other = put(`${FOLDER}/Rapport #3.1/a.md`);
    signal([link(`${FOLDER}/Rapport #3`)]);
    summary(other);
    const preview = await forget(FOLDER, { includeOriginals: true });
    expect([preview.originals, preview.unresolvedOriginals]).toEqual([
      [other, note].toSorted(),
      undefined,
    ]);
  });

  test("a source that is a link is kept with the file it leads to, and both are named", async () => {
    put(A);
    symlinkSync(join(vault, A), join(vault, "Clients/lien.md"));
    symlinkSync(join(vault, A), join(vault, FOLDER, "proche.md"));
    signal([link("Clients/lien.md")]);
    const kept = (to: string, by: string) => [
      { path: by, reason: `it is a link to ${to}; remove it by hand` },
      { path: to, reason: `only the link ${by} leads to it; remove it by hand` },
    ];
    const done = await forgetNow(FOLDER, { includeOriginals: true });
    expect(done.originals).toEqual([]);
    expect(done.keptOriginals).toEqual(kept(A, "Clients/lien.md").toSorted(byPath));
    expect([A, "Clients/lien.md"].every((rel) => existsSync(join(vault, rel)))).toBe(true);
    // The forget of one source gives the same answer.
    const one = deleteBySource(vault, `${FOLDER}/proche.md`, SOURCE_CLEANUP_EFFECTS, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      includeOriginals: true,
      confirm: true,
    });
    expect([one.originals, one.keptOriginals]).toEqual([[], kept(A, `${FOLDER}/proche.md`)]);
    expect(existsSync(join(vault, FOLDER, "proche.md"))).toBe(true);
    // Named by its own path as well, the file goes and the link is named.
    signal([link("Clients/lien.md"), link(A)]);
    const both = await forgetNow(FOLDER, { includeOriginals: true });
    expect([both.originals, both.keptOriginals]).toEqual([[A], [kept(A, "Clients/lien.md")[0]!]]);
    expect(existsSync(join(vault, A))).toBe(false);
  });

  test("an original in a folder of version control stays, with the reason", async () => {
    const core = put(`${FOLDER}/.git/notes.md`);
    signal([link(core)]);
    const done = await forgetNow(FOLDER, { includeOriginals: true });
    expect(done.originals).toEqual([]);
    expect(done.keptOriginals!.map(({ path }) => path)).toEqual([core]);
    expect(done.keptOriginals![0]!.reason).toContain("version control or key folder");
    expect(existsSync(join(vault, core))).toBe(true);
  });

  test("a note stays when a row states the longer name of a source that is gone", async () => {
    const note = put(`${FOLDER}/Rapport.md`);
    const gone = `${FOLDER}/Rapport #3.pdf`;
    sums(gone);
    signal([link(`${FOLDER}/Rapport #3`)]);
    const done = await forgetNow(FOLDER, { includeOriginals: true });
    expect([done.originals, existsSync(join(vault, note))]).toEqual([[], true]);
    expect(done.unresolvedOriginals!.map(({ path }) => path)).toContain(gone);
  });

  test.each([
    ["the whole link", `${FOLDER}/Rapport #3.pdf`],
    ["the part before a heading", `${FOLDER}/Rapport #3.pdf#page=2`],
    ["a link with spaces", ` ${FOLDER}/Rapport #3.pdf `],
  ])(
    "a note stays when a link states the longer name of a source that is gone, %s",
    async (_, stated) => {
      const note = put(`${FOLDER}/Rapport.md`);
      signal([link(stated)]);
      signal([link(`${FOLDER}/Rapport #3`)]);
      const done = await forgetNow(FOLDER, { includeOriginals: true });
      expect([done.originals, existsSync(join(vault, note))]).toEqual([[], true]);
    },
  );

  test("a source whose name begins with a # lies in its folder", async () => {
    const file = put(`${FOLDER}/#idees.md`);
    sums(file);
    const onIt = summary(file);
    const plan = await forget(FOLDER, { includeOriginals: true });
    expect([goes(plan), plan.purge!.rows, plan.originals]).toEqual([[onIt], [file], [file]]);
  });

  test("an original stays with an entry made from it that changed behind the trace", async () => {
    for (const rel of [A, B]) put(rel);
    sums(A);
    const [onA] = [summary(A), summary(B)];
    before = () => void page(onA!, { kind: "brain-source", source_path: A }, "Encore.");
    const done = await forgetNow(FOLDER, { includeOriginals: true });
    expect(done.failed).toEqual([
      { path: onA!, message: CHANGED },
      { path: A, message: `${onA} made from it was not removed` },
    ]);
    expect([A, B].map((rel) => existsSync(join(vault, rel)))).toEqual([true, false]);
    expect(rows()).toEqual([A]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an original that cannot be read stays and is named, and the rest can be forgotten",
    async () => {
      for (const rel of [A, B]) put(rel);
      const mine = [signal([link(A)]), signal([link(B)])];
      chmodSync(join(vault, A), 0);
      undo.push(() => chmodSync(join(vault, A), 0o600));
      const done = await forgetNow(FOLDER, { includeOriginals: true });
      expect([done.originals, done.keptOriginals!.map(({ path }) => path)]).toEqual([[B], [A]]);
      expect(done.deleted.toSorted()).toEqual([...mine, B].toSorted());
    },
  );

  test("an original that was changed behind the trace stays, and so does its row", async () => {
    put(A);
    sums(A);
    before = () => put(A, "Un nouveau texte.\n");
    const done = await forgetNow(FOLDER, { includeOriginals: true });
    expect(done.failed.map(({ path, message }) => [path, message])).toEqual([[A, CHANGED]]);
    expect([existsSync(join(vault, A)), rows()]).toEqual([true, [A]]);
  });
});

describe.each(MODES)("the two steps, %s", (mode) => {
  beforeEach(() => start(mode));
  /** Put the permissions document `text` in force. */
  const permit = (text: string): void => {
    if (mode === "legacy") return void put("Brain/_permissions.yaml", text);
    appender.appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: "setting-set",
      agent: "tester",
      body: { authority: "human", key: "permissions.document", value: text },
    });
  };
  const refused = (hash: string | undefined, options: Options = {}) =>
    refusal(() =>
      forget(FOLDER, {
        ...options,
        confirm: true,
        ...(hash !== undefined ? { expectHash: hash } : {}),
      }),
    );

  test("the preview writes nothing and says the same thing twice", async () => {
    signal([link(A)]);
    summary(A);
    const tree = () => [lane.vaultHash(), mode === "store" ? lane.laneRecords().length : 0];
    const untouched = tree();
    const first = await forget();
    const second = await forget(`./${FOLDER}/`, { now: new Date("2027-01-01T00:00:00Z") });
    expect(tree()).toEqual(untouched);
    expect(first.purge!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(second.purge!.hash).toBe(first.purge!.hash);
    expect(first.auditRecordId).toBeNull();
  });

  test("a confirmation needs the hash of a preview", async () => {
    const rel = signal([link(A)]);
    expect((await refused(undefined)).code).toBe("hash-missing");
    expect((await refused("0".repeat(64))).code).toBe("plan-changed");
    expect(held(rel)).toBe(true);
  });

  test("every other set is refused, and nothing goes", async () => {
    put(A);
    writeManifestAtomic(vault, { [A]: "0".repeat(64) });
    const first = signal([link(A)]);
    const onA = summary(A);
    const changes: ReadonlyArray<readonly [string, () => void]> = [
      ["an entry arrived", () => void signal([link(B)])],
      ["one left", () => void removeDerivedPage(vault, first, SNAPSHOT_GATE)],
      [
        "one left and one came",
        () => {
          removeDerivedPage(vault, `Brain/inbox/${readySignal()}.md`, SNAPSHOT_GATE);
          signal([link(A)]);
        },
      ],
      [
        "its page was written again",
        () => void page(onA, { kind: "brain-source", source_path: A }, "Encore."),
      ],
      ["its row was written again", () => void writeManifestAtomic(vault, { [A]: "1".repeat(64) })],
      ["the original was changed", () => void put(A, "Un autre texte.\n")],
    ];
    const readySignal = (): string =>
      idOf(lastPlan.derived.find(({ kind }) => kind === "signal")!.path);
    let lastPlan = await forget();
    for (const [what, change] of changes) {
      // oxlint-disable-next-line no-await-in-loop -- one change after another.
      lastPlan = await forget();
      change();
      // oxlint-disable-next-line no-await-in-loop -- one change after another.
      const error = await refused(lastPlan.purge!.hash!);
      expect([what, error.code]).toEqual([what, "plan-changed"]);
    }
    expect(held(onA)).toBe(true);
    const plan = await forget();
    const withOriginals = await forget(FOLDER, { includeOriginals: true });
    expect(withOriginals.purge!.hash).not.toBe(plan.purge!.hash);
    expect((await refused(plan.purge!.hash!, { includeOriginals: true })).code).toBe(
      "plan-changed",
    );
    expect((await forget("Clients")).purge!.hash).not.toBe(plan.purge!.hash);
  });

  test("what changes behind the second trace stays and is named", async () => {
    const [kept, onKept, gone] = [summary(A), signal([link(A)]), signal([link(B)])];
    let late = "";
    before = () => {
      page(kept, { kind: "brain-source", source_path: A }, "Un autre texte.");
      removeDerivedPage(vault, gone, SNAPSHOT_GATE);
      late = signal([link(B)]);
    };
    const done = await forgetNow();
    expect(done.deleted).toEqual([onKept]);
    expect(done.failed).toEqual([{ path: kept, message: CHANGED }]);
    expect(done.purge!.left).toEqual([late, kept].toSorted());
    expect([held(kept), held(late)]).toEqual([true, true]);
  });

  test("the audit record holds the folder, the counts and the hash, and no page", async () => {
    const [rel, blocked] = [signal([link(A)]), summary(A)];
    before = () => void page(blocked, { kind: "brain-source", source_path: A }, "Un autre texte.");
    const preview = await forget();
    const done = await forget(FOLDER, { confirm: true, expectHash: preview.purge!.hash! });
    const audit = listContinuityRecords(vault).find(({ id }) => id === done.auditRecordId)!;
    const text = JSON.stringify(audit);
    expect(text).toContain(FOLDER);
    expect(text).toContain(preview.purge!.hash!);
    expect(text).toContain("signal 1");
    for (const word of [idOf(rel), blocked, A])
      expect([word, text.includes(word)]).toEqual([word, false]);
  });

  test("a rule of the permissions that keeps one source keeps all, before a write", async () => {
    const rel = signal([link(A)]);
    signal([link(`${FOLDER}/b`)]);
    const hash = (await forget()).purge!.hash!;
    permit(
      "version: 1\ndefault_action: allow\nentries:\n  - id: garde\n    agent: codex\n" +
        `    action: ingest\n    target: ${B}\n    verdict: deny\n`,
    );
    const confirm = (): Promise<unknown> =>
      forget(FOLDER, {
        confirm: true,
        expectHash: hash,
        subject: { agent: "codex", via: "token" },
      });
    let error: unknown;
    await confirm().catch((err: unknown) => (error = err));
    expect(error).toBeInstanceOf(WriteRefusedError);
    expect((error as WriteRefusedError).target).toBe(B);
    expect(held(rel)).toBe(true);
  });

  test("below local reach the whole call is refused and gives no hash", async () => {
    signal([link(A)]);
    const scope = await openSourceFolder(vault, FOLDER);
    const call = () =>
      deleteBySource(vault, FOLDER, SOURCE_CLEANUP_EFFECTS, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        scope,
      });
    expect(() => withPrivateWithheld(true, call)).toThrow(LaneEntryWithheldError);
  });
});

describe("in the brain store", () => {
  beforeEach(() => start("store"));

  test.each(["live", "merged"])(
    "a rule the owner decided on stays with the forget of an agent, %s",
    async (life) => {
      const own = signal([link(A)]);
      const written = rule([own], life === "live" ? "human" : "agent");
      if (life === "merged") {
        moveToRetired(vault, join(vault, written), "merged-into", {
          now: new Date("2026-06-12T18:00:00Z"),
          retired_by: "[[Brain/log/2026-06-12]]",
          authority: "human",
          superseded_by: "[[pref-autre]]",
        });
      }
      const kept = life === "live" ? written : written.replace("preferences/pref-", "retired/ret-");
      const plan = await forget();
      expect([goes(plan), why(plan, kept)]).toEqual([
        [own],
        "the owner wrote or ended this rule, and only the owner can remove it",
      ]);
      const done = forgetOne(A, { confirm: true });
      expect([done.deleted, done.failed, done.mentions.map(({ path }) => path)]).toEqual([
        [own],
        [],
        [kept],
      ]);
      expect(held(kept)).toBe(true);
    },
  );

  test("the owner forgets a rule the owner wrote", async () => {
    setOriginChannel(ORIGIN_CHANNEL.cli);
    undo.push(clearOriginChannel);
    const own = signal([link(A)]);
    const written = rule([own], "human");
    const done = forgetOne(A, { confirm: true });
    expect([done.deleted.toSorted(), done.failed]).toEqual([[own, written].toSorted(), []]);
  });

  test("a run that stopped behind the signals leaves rules the next preview still finds", async () => {
    const [one, two, other] = [
      signal([link(A)]),
      signal([link(B)], { closed: true }),
      signal([link(OUTSIDE)]),
    ];
    const [mine, mixed] = [rule([one, two]), rule([one, other])];
    const original = appender.appendRecords;
    let calls = 0;
    const spy = spyOn(appender, "appendRecords").mockImplementation((store, inputs, options) => {
      if (inputs[0]!.kind === "preference-remove" && (calls += 1) === 1) throw new Error("ENOSPC");
      return original(store, inputs, options);
    });
    undo.push(() => spy.mockRestore());
    const broken = await forgetNow();
    expect(broken.deleted.toSorted()).toEqual([one, two].toSorted());
    expect(broken.failed.map(({ path }) => path)).toEqual([mine]);
    expect(broken.purge!.left).toEqual([mine]);
    const next = await forget();
    expect(goes(next)).toEqual([mine]);
    expect(why(next, mixed)).toBe(`it rests on ${idOf(other)}, which stays`);
    const done = await forgetNow();
    expect([done.deleted, held(mixed)]).toEqual([[mine], true]);
  });

  test("a stop behind any append leaves nothing the next preview misses", async () => {
    const { hash } = putSourceArchive(vault, "Un texte.\n");
    const onA = summary(A, { source_archive_hash: hash });
    const sig = signal([link(A)]);
    const kept = rule([sig]);
    const calls: string[][] = [];
    const original = appender.appendRecords;
    const spy = spyOn(appender, "appendRecords").mockImplementation((store, inputs, options) => {
      const isRemoval = inputs.some(({ kind }) => /remove(?:d)?$/u.test(kind));
      if (isRemoval && calls.length > 0) throw new Error("stopped");
      if (isRemoval) calls.push(inputs.map(({ kind }) => kind).toSorted());
      return original(store, inputs, options);
    });
    undo.push(() => spy.mockRestore());
    const run = async (): Promise<ReadonlyArray<string>> => {
      calls.length = 0;
      const done = await forgetNow();
      return done.failed.map(({ path }) => path).toSorted();
    };
    // The text goes before the page that cites it: a page still names what is left.
    const all = [onA, sig, kept].toSorted();
    expect([await run(), calls]).toEqual([all, [["lane-entry-remove"]]]);
    expect([goes(await forget()), readSourceArchiveEntry(vault, hash)]).toEqual([all, null]);
    expect([await run(), calls]).toEqual([[kept], [["lane-entry-remove", "signal-removed"]]]);
    expect(goes(await forget())).toEqual([kept]);
    expect([await run(), calls]).toEqual([[], [["preference-remove"]]]);
  });

  test("a session kept as a file counts as a source of a signal that is gone too", async () => {
    // The first cites the folder in its session alone, the second a file outside.
    const signals = [
      signal([], { session: A }),
      signal([link(A)], { session: OUTSIDE }),
      signal([link(A)], { session: "claude:0d9f" }),
    ];
    const [inside, outside, known] = signals.map((rel) => rule([rel]));
    for (const rel of signals) removeDerivedPage(vault, rel, SNAPSHOT_GATE);
    expect(goes(await forget())).toEqual([inside!, known!].toSorted());
    expect(held(outside!)).toBe(true);
  });

  test("no restore brings back a retired rule that went with the folder", async () => {
    const id = idOf(rule([signal([link(A)])]));
    retired(`Brain/preferences/${id}.md`);
    const used = () =>
      appendLogEvent(
        vault,
        {
          timestamp: "2026-06-12T12:00:00Z",
          eventType: "apply-evidence",
          body: { preference: link(id), artifact: "[[note]]", agent: "claude", result: "applied" },
        },
        { storePrivate: false },
      );
    const { loadRestoreOperations, planRestore } = await openDream().groups(
      "operations",
      "restore",
    );
    const operations = await loadRestoreOperations();
    const listed = () => {
      const plan = planRestore(operations, vault, { configPath: defaultConfigPath() });
      return [...plan.restorable, ...plan.undecided].map(({ preference }) => preference);
    };
    used();
    expect(listed()).toEqual([id]);
    await forgetNow();
    expect(listed()).toEqual([]);
    used();
    expect(listed()).toEqual([]);
  });

  test("the audit record of a private entry is private", async () => {
    const shared = signal([link(A)]);
    const open = await forgetNow();
    signal([link(A)], { closed: true });
    const closed = await forgetNow();
    const where = (id: string | null): string[] =>
      (["shared", "private"] as const).filter((partition) =>
        readdirSync(join(lane.env.storeRoot, partition), { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
          .some((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8").includes(id!)),
      );
    expect(open.deleted).toEqual([shared]);
    expect([where(open.auditRecordId), where(closed.auditRecordId)]).toEqual([
      ["shared"],
      ["private"],
    ]);
  });

  test("a part that cannot be read refuses the confirmation, is named, and gives no hash", async () => {
    const rel = signal([link(A)]);
    const hash = (await forget()).purge!.hash!;
    const unread = "private/events/dev-b/2026-06.jsonl";
    const scope = await openSourceFolder(vault, FOLDER);
    const call = (options: Options) =>
      deleteBySource(
        vault,
        FOLDER,
        { ...SOURCE_CLEANUP_EFFECTS, storeUnreachable: () => [unread] },
        { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), scope, ...options },
      );
    const preview = call({});
    expect([preview.purge!.hash, preview.unreachable]).toEqual([null, [unread]]);
    const error = await refusal(async () => call({ confirm: true, expectHash: hash }));
    expect([error.code, error.message.includes(unread)]).toEqual(["unread", true]);
    expect(held(rel)).toBe(true);
  });

  test("a text a hidden part may cite stays with the forget of one source, and is named", () => {
    const { hash } = putSourceArchive(vault, "Un texte.\n");
    summary(A, { source_archive_hash: hash });
    const done = deleteBySource(
      vault,
      A,
      { ...SOURCE_CLEANUP_EFFECTS, storeUnreachable: () => ["private/events/dev-b/2026-06.jsonl"] },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), confirm: true },
    );
    expect([done.deleted.length, done.archives]).toEqual([1, undefined]);
    expect(done.keptArchives).toEqual([
      { path: `Brain/.archives/${hash}.txt`, reason: MAY_BE_CITED },
    ]);
    expect(readSourceArchiveEntry(vault, hash)).not.toBeNull();
  });

  test("a last look that fails below local reach names no path of this machine", () => {
    let isDone = false;
    const ask = () =>
      deleteBySource(
        vault,
        A,
        {
          ...SOURCE_CLEANUP_EFFECTS,
          snapshotGate: ((...args: Parameters<typeof SNAPSHOT_GATE>) => {
            const gated = SNAPSHOT_GATE(...args);
            isDone = true;
            return gated;
          }) as typeof SNAPSHOT_GATE,
        },
        { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), confirm: true },
      );
    summary(A);
    const { archivesCited } = archive;
    const spy = spyOn(archive, "archivesCited").mockImplementation((...args) => {
      if (isDone) throw Object.assign(new Error(`EIO: read '${vault}/Brain'`), { code: "EIO" });
      return archivesCited(...args);
    });
    undo.push(() => spy.mockRestore());
    const done = withPrivateWithheld(true, ask);
    expect([done.deleted.length, done.unreachable]).toEqual([
      1,
      ["the brain after the removal (EIO)"],
    ]);
  });

  test("a last look that fails takes nothing from the answer", async () => {
    const mine = signal([link(A)]);
    const { hash } = (await forget()).purge!;
    const scope = await openSourceFolder(vault, FOLDER);
    let isDone = false;
    const done = deleteBySource(
      vault,
      FOLDER,
      {
        ...SOURCE_CLEANUP_EFFECTS,
        snapshotGate: ((...args: Parameters<typeof SNAPSHOT_GATE>) => {
          const gated = SNAPSHOT_GATE(...args);
          isDone = true;
          return gated;
        }) as typeof SNAPSHOT_GATE,
        storeUnreachable: () => {
          if (isDone) throw new Error("EIO");
          return [];
        },
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        scope,
        confirm: true,
        expectHash: hash!,
      },
    );
    expect(done.deleted).toEqual([mine]);
    expect([done.auditRecordId !== null, done.unreachable!.join()]).toEqual([
      true,
      expect.stringContaining("EIO"),
    ]);
  });
});

describe("where pages are files", () => {
  beforeEach(() => start("legacy"));

  test("a text that only a page behind a link still cites stays", async () => {
    const { hash } = putSourceArchive(vault, "Un texte commun.\n");
    summary(A, { source_archive_hash: hash });
    const other = summary(OUTSIDE, { source_archive_hash: hash });
    put("Partage/autre.md", readFileSync(join(vault, other), "utf8"));
    removeDerivedPage(vault, other, SNAPSHOT_GATE);
    symlinkSync(join(vault, "Partage"), join(vault, "Brain/sources/partage"), "junction");
    const done = await forgetNow();
    const reason = "cited by Brain/sources/partage/autre.md";
    expect(done.keptArchives).toEqual([{ path: `Brain/.archives/${hash}.txt`, reason }]);
    expect(readSourceArchiveEntry(vault, hash)).not.toBeNull();
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a text a page that cannot be read may cite stays, and is named",
    () => {
      const { hash } = putSourceArchive(vault, "Un texte.\n");
      summary(A, { source_archive_hash: hash });
      const shut = join(vault, summary(OUTSIDE, { source_archive_hash: hash }));
      chmodSync(shut, 0);
      undo.push(() => chmodSync(shut, 0o600));
      const plan = forgetOne(A);
      const kept = [{ path: `Brain/.archives/${hash}.txt`, reason: MAY_BE_CITED }];
      expect([plan.derived.length, plan.archives, plan.keptArchives]).toEqual([1, undefined, kept]);
    },
  );

  test("a text stays while a page of the plan behind a link changed and stays", async () => {
    const { hash } = putSourceArchive(vault, "Un texte commun.\n");
    const first = summary(A, { source_archive_hash: hash });
    const plain = summary(B, { source_archive_hash: hash });
    const text = readFileSync(join(vault, plain), "utf8");
    put("Partage/autre.md", text);
    removeDerivedPage(vault, plain, SNAPSHOT_GATE);
    symlinkSync(join(vault, "Partage"), join(vault, "Brain/sources/partage"), "junction");
    before = () => put("Partage/autre.md", `${text}\nEncore.\n`);
    const done = await forgetNow();
    expect([done.deleted, textsOf(done)]).toEqual([[first], []]);
    expect(done.failed.map(({ path }) => path)).toEqual(["Brain/sources/partage/autre.md"]);
    expect(readSourceArchiveEntry(vault, hash)).not.toBeNull();
  });

  test("the audit record of a folder with a private page is private", async () => {
    summary(A, { visibility: "private" });
    const { auditRecordId } = await forgetNow();
    const shared = readdirSync(join(lane.env.storeRoot, "shared"), {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
    expect(auditRecordId).not.toBeNull();
    expect(shared.some((text) => text.includes(auditRecordId!))).toBe(false);
  });

  test("a rule stays while a page of the inbox has the id of its signal, also behind a link", async () => {
    const mine = signal([link(A)]);
    const onMine = rule([mine]);
    const twin = readFileSync(join(vault, mine), "utf8").replaceAll(A, OUTSIDE);
    put("Ailleurs/copie.md", twin);
    symlinkSync(join(vault, "Ailleurs"), join(vault, "Brain/inbox/lien"), "junction");
    const plan = await forgetNow();
    expect(plan.deleted).toEqual([mine]);
    expect(why(plan, onMine)).toBe(`it rests on ${idOf(mine)}, which stays`);
    expect(held(onMine)).toBe(true);
  });

  test("of two files with one id neither is taken for the other", async () => {
    const mine = signal([link(A)]);
    const text = readFileSync(join(vault, mine), "utf8");
    const twin = put("Brain/inbox/jumeau.md", text.replaceAll(A, OUTSIDE));
    const done = await forgetNow();
    expect([done.deleted, existsSync(join(vault, twin))]).toEqual([[mine], true]);
  });

  test("a page behind a link that leads outside, and one that does not say what it is, stay", async () => {
    const meta = `---\nkind: brain-entity\nsource:\n  - "${link(A)}"\n---\nUn nom.\n`;
    const away = join(lane.env.parent, "dehors");
    mkdirSync(away, { recursive: true });
    writeFileSync(join(away, "loin.md"), meta);
    symlinkSync(away, join(vault, "Brain/entities/dehors"), "junction");
    put("Notes/muet.md", meta.replace("kind: brain-entity\n", ""));
    symlinkSync(join(vault, "Notes"), join(vault, "Brain/entities/notes"), "junction");
    const plan = await forgetNow();
    expect(plan.deleted).toEqual([]);
    for (const rel of ["Brain/entities/dehors/loin.md", "Brain/entities/notes/muet.md"]) {
      expect([rel, why(plan, rel)]).toEqual([
        rel,
        "it lies behind a link and does not belong to this folder of the brain",
      ]);
    }
    expect(existsSync(join(away, "loin.md"))).toBe(true);
    expect(existsSync(join(vault, "Notes/muet.md"))).toBe(true);
  });

  test("nothing is read, removed or written in a closed folder, and the plan names it", async () => {
    const text = `---\nkind: brain-entity\nsource:\n  - "${link(A)}"\n---\nUn nom.\n`;
    put(".ssh/cle.md", text);
    symlinkSync(join(vault, ".ssh"), join(vault, "Brain/entities/cles"), "junction");
    const plan = await forgetNow();
    expect(plan.deleted).toEqual([]);
    expect(plan.purge!.closed).toEqual(["Brain/entities/cles"]);
    expect(readdirSync(join(vault, ".ssh"))).toEqual(["cle.md"]);
    expect(readFileSync(join(vault, ".ssh/cle.md"), "utf8")).toBe(text);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a page that cannot be read refuses the confirmation and is named",
    async () => {
      const mine = signal([link(A)]);
      const hash = (await forget()).purge!.hash!;
      const shut = put("Brain/inbox/ferme.md", "Un texte.\n");
      chmodSync(join(vault, shut), 0);
      undo.push(() => chmodSync(join(vault, shut), 0o600));
      expect((await forget()).purge!.hash).toBeNull();
      const error = await refusal(() => forget(FOLDER, { confirm: true, expectHash: hash }));
      expect([error.code, error.message.includes(shut)]).toEqual(["unread", true]);
      expect(held(mine)).toBe(true);
    },
  );
});

/** What an entry of the property states, by the place of each source. */
const TARGETS = {
  inside: [
    A,
    B,
    `./${A}`,
    `${FOLDER}/sous/d.md`,
    `${A}#Un titre`,
    `${FOLDER}/a`,
    `Clients/x/../Acme/a.md`,
  ],
  outside: [
    OUTSIDE,
    "Clients/Acme Ancien/a.md",
    "Clients/a.md",
    "a",
    "a.md",
    "Clients/Acme.md",
    "exemple.org/Clients/Acme/a.md",
  ],
} as const;
interface Drawn {
  readonly sources: ReadonlyArray<string>;
  readonly mentions: boolean;
}
const target = fc.oneof(
  fc.constantFrom<string>(...TARGETS.inside),
  fc.constantFrom<string>(...TARGETS.inside),
  fc.constantFrom<string>(...TARGETS.outside),
);
const drawnEntries = fc.array(
  fc.record<Drawn>({
    sources: fc.uniqueArray(target, { maxLength: 3 }),
    mentions: fc.boolean(),
  }),
  { minLength: 1, maxLength: 5 },
);
/** The plain rule: it states a source, and every one it states lies in the folder. */
const belongs = ({ sources }: Drawn): boolean =>
  sources.length > 0 &&
  sources.every((one) => (TARGETS.inside as ReadonlyArray<string>).includes(one));

function scopeLaw(seen: Record<string, number>, plain: (entry: Drawn) => boolean) {
  return fc.asyncProperty(fc.constantFrom(...MODES), drawnEntries, async (mode, entries) => {
    start(mode);
    try {
      const rels = entries.map(({ sources, mentions }) =>
        signal(sources.map(link), { text: mentions ? `Voir ${link(A)}.` : "" }),
      );
      const plan = await forgetNow();
      const expected = rels.filter((_, at) => plain(entries[at]!)).toSorted();
      for (const [at, entry] of entries.entries()) {
        const kind = belongs(entry) ? "goes" : entry.sources.length === 0 ? "none" : "stays";
        seen[kind] = (seen[kind] ?? 0) + 1;
        if (kind === "none" && entry.mentions && why(plan, rels[at]!) !== NO_SOURCE) return false;
      }
      return (
        JSON.stringify(plan.deleted.toSorted()) === JSON.stringify(expected) &&
        rels.every((rel) => held(rel) !== expected.includes(rel))
      );
    } finally {
      lane.cleanup();
    }
  });
}

describe("the scope", () => {
  // The property makes a machine of its own for every run.
  beforeEach(() => start("legacy"));
  const RUNS = { seed: 20261226, numRuns: 60 } as const;

  test("takes an entry exactly when it states sources and all of them lie in the folder", async () => {
    lane.cleanup();
    const seen: Record<string, number> = {};
    await fc.assert(scopeLaw(seen, belongs), RUNS);
    for (const kind of ["goes", "stays", "none"])
      expect([kind, (seen[kind] ?? 0) >= 10]).toEqual([kind, true]);
  }, 300_000);

  test("one source in the folder is not enough: the law tells such a rule apart", async () => {
    lane.cleanup();
    const loose = ({ sources }: Drawn): boolean =>
      sources.some((one) => (TARGETS.inside as ReadonlyArray<string>).includes(one));
    await expect(fc.assert(scopeLaw({}, loose), RUNS)).rejects.toThrow();
  }, 300_000);
});

/**
 * The originals: files whose names begin like one another, some of them gone,
 * each named in one of the ways a page or a row can name it, or not at all.
 */
const NAMES = [
  "Rapport.md",
  "Rapport",
  "Rapport #3.pdf",
  "Rapport #3.md",
  "Cours C.md",
  "Cours C#.md",
  "scan.pdf",
  "scan.pdf.md",
  "v1.2.md",
  "v1.md",
] as const;
const WAYS = ["row", "path", "link", "heading", "short"] as const;
interface DrawnFile {
  readonly name: (typeof NAMES)[number];
  readonly there: boolean;
  readonly way: (typeof WAYS)[number] | null;
}
const drawnFiles = fc.uniqueArray(
  fc.record<DrawnFile>({
    name: fc.constantFrom(...NAMES),
    there: fc.boolean(),
    way: fc.oneof(fc.constantFrom(...WAYS), fc.constant(null)),
  }),
  { minLength: 2, maxLength: NAMES.length, selector: ({ name }) => name },
);
/** How a link names the file; a note alone can be named without its ending. */
const targetOf = ({ name, way }: DrawnFile): string => {
  const path = `${FOLDER}/${name}`;
  if (way === "heading") return `${path}#Un titre`;
  return way === "short" && name.endsWith(".md") ? path.slice(0, -".md".length) : path;
};

function originalsLaw(
  seen: Record<string, number>,
  plain: (file: DrawnFile, all: ReadonlyArray<DrawnFile>) => boolean,
) {
  return fc.asyncProperty(fc.constantFrom(...MODES), drawnFiles, async (mode, files) => {
    start(mode);
    try {
      for (const { name, there } of files) if (there) put(`${FOLDER}/${name}`);
      const rows: Record<string, string> = {};
      for (const file of files) {
        const path = `${FOLDER}/${file.name}`;
        if (file.way === "path") summary(path);
        else if (file.way !== null && file.way !== "row") signal([link(targetOf(file))]);
        // A link that leaves the ending out names a file with a # in its name
        // for sure only where a row or a page states that name in full.
        if (file.way === "row" || (file.way === "short" && file.name.includes("#")))
          rows[path] = "0".repeat(64);
      }
      writeManifestAtomic(vault, rows);
      const options = { includeOriginals: true };
      const preview = await forget(FOLDER, options);
      const done = await forgetNow(FOLDER, options);
      const gone = files.filter(
        ({ name, there }) => there && !existsSync(join(vault, FOLDER, name)),
      );
      for (const file of files) {
        const kind = `${file.way ?? "unnamed"}${file.there ? "" : " gone"}`;
        seen[kind] = (seen[kind] ?? 0) + 1;
      }
      const paths = gone.map(({ name }) => `${FOLDER}/${name}`).toSorted();
      return (
        done.failed.length === 0 &&
        JSON.stringify(preview.originals) === JSON.stringify(paths) &&
        files.every((file) => gone.includes(file) === (file.there && plain(file, files)))
      );
    } finally {
      lane.cleanup();
    }
  });
}

/**
 * The plain rule: a file goes exactly when an entry or a row names it. A link
 * without an ending means the file of just that name or the note with `.md`:
 * the one a row or a page states in full, else the first of them that is there.
 */
const isNamed = (file: DrawnFile, all: ReadonlyArray<DrawnFile>): boolean => {
  const meant = (one: DrawnFile): string => {
    const bare = one.way === "short" ? one.name.replace(/\.md$/u, "") : one.name;
    if (one.way === "row" || one.way === "path") return one.name;
    if (/\.(?:md|pdf)$/u.test(bare)) return bare;
    const both = [bare, `${bare}.md`].flatMap(
      (name) => all.find((other) => other.name === name) ?? [],
    );
    const stated = ({ name, way }: DrawnFile): boolean =>
      way === "row" || way === "path" || (way === "short" && name.includes("#"));
    return (both.find(stated) ?? both.find(({ there }) => there) ?? one).name;
  };
  return all.some((one) => one.way !== null && meant(one) === file.name);
};

describe("a page behind a link that its owner locked", () => {
  /** The summary of `A`, moved to a folder of the vault that `Brain/sources` links to. */
  function sharedSummary(mark: string): { readonly page: string; readonly hash: string } {
    start("legacy");
    put(A);
    const { hash } = putSourceArchive(vault, "Un texte.\n");
    const rel = summary(A, { source_archive_hash: hash });
    const text = readFileSync(join(vault, rel), "utf8");
    removeDerivedPage(vault, rel, SNAPSHOT_GATE);
    put("Partage/autre.md", text.replace("---\n", `---\n${mark}`));
    symlinkSync(join(vault, "Partage"), join(vault, "Brain/sources/partage"), "junction");
    return { page: "Brain/sources/partage/autre.md", hash };
  }

  test("it stays with its archived text, and the preview says so", async () => {
    const { page, hash } = sharedSummary("locked: true\n");
    for (const plan of [await forget(), await forgetNow()])
      expect([goes(plan), why(plan, page)]).toEqual([[], "its owner locked it"]);
    forgetOne(A, { confirm: true });
    expect(existsSync(join(vault, "Partage/autre.md"))).toBe(true);
    expect(readSourceArchiveEntry(vault, hash)).not.toBeNull();
  });

  test("a mark set right before the removal keeps the text too", () => {
    const { page, hash } = sharedSummary("");
    const file = join(vault, "Partage/autre.md");
    before = () =>
      writeFileSync(file, readFileSync(file, "utf8").replace("---\n", "---\nlocked: true\n"));
    const done = deleteBySource(vault, A, effects(), {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      confirm: true,
    });
    expect([goes(done), done.deleted]).toEqual([[page], []]);
    expect(done.failed[0]!.message).toContain("PAGE_LOCKED");
    expect(existsSync(file)).toBe(true);
    expect(readSourceArchiveEntry(vault, hash)).not.toBeNull();
  });
});

describe("the originals", () => {
  beforeEach(() => start("legacy"));
  const RUNS = { seed: 20261226, numRuns: 80 } as const;

  test("the files that go are those the preview named, each the source of an entry or a row", async () => {
    lane.cleanup();
    const seen: Record<string, number> = {};
    await fc.assert(originalsLaw(seen, isNamed), RUNS);
    for (const way of [...WAYS, "unnamed"]) {
      for (const kind of [way, `${way} gone`])
        expect([kind, (seen[kind] ?? 0) >= 10]).toEqual([kind, true]);
    }
  }, 300_000);
});
