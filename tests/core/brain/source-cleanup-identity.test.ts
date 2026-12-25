/**
 * A source is forgotten by any path that names its file: every page, citation
 * and manifest row of it is found and removed, however each spells the path
 * and whichever spelling the caller gives, and nothing of another file is, on
 * a machine that keeps its pages as files and on one that keeps them in the
 * store.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as fc from "fast-check";

import { listContinuityRecords } from "../../../src/core/audit/continuity/store.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { oneRecoveryPointGate } from "../../../src/core/snapshots/snapshot-gate.ts";
import { readManifest, updateManifest } from "../../../src/core/sources/ingest/content-manifest.ts";
import {
  deleteBySource,
  searchBySourceFile,
  type DeleteBySourceOptions,
  type SourceCleanupPlan,
} from "../../../src/core/sources/source-cleanup.ts";
import { lanePageExists, writeLanePage } from "../../../src/core/store/lane-pages.ts";
import { formatFrontmatter } from "../../../src/core/vault.ts";
import { checkProperty } from "../../helpers/check-property.ts";
import { SOURCE_CLEANUP_EFFECTS } from "../../helpers/destructive-effects.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { makeLaneEnv, type LaneEnv } from "../lanes/fixtures/lane-env.ts";

const NOW = new Date("2026-06-13T12:00:00Z");

const { writePreference, writeSignal } = await openRules().groups("preferences", "signals");

let lane: LaneEnv;
let vault: string;
let made = 0;

/** One machine for the tests of a block; every test takes a document of its own. */
function oneMachine(mode: "legacy" | "store"): void {
  beforeAll(() => {
    lane = makeLaneEnv(mode, "o2b-forget-identity-");
    vault = lane.vault;
  });
  afterAll(() => lane.cleanup());
}

/** The place of a page on the disk, its folder made. */
function at(rel: string): string {
  mkdirSync(dirname(join(vault, rel)), { recursive: true });
  return join(vault, rel);
}

function document(rel: string): string {
  mkdirSync(dirname(join(vault, rel)), { recursive: true });
  writeFileSync(join(vault, rel), "The first line.\n");
  return rel;
}

/** The ways to write the path of a document that name the one file. */
const SPELLINGS: ReadonlyArray<(folder: string, name: string) => string> = [
  (folder, name) => `${folder}/${name}`,
  (folder, name) => `./${folder}/${name}`,
  (folder, name) => `${folder}/./${name}`,
  (folder, name) => `${folder}/../${folder}/${name}`,
];

/** What of a source a page holds: its own page, a link in its provenance, a link in its text. */
const FORMS = ["page", "derived", "mention"] as const;
type Form = (typeof FORMS)[number];

/** The spellings each page was written with, by its path. */
const spellingsOn = new Map<string, ReadonlyArray<string>>();

/** Write a page of `form` that names its source as `spellings`; answers its path. */
function pageOf(form: Form, spellings: ReadonlyArray<string>): string {
  const n = (made += 1);
  const links = spellings.map((spelling) => `[[${spelling}]]`);
  const [rel, meta] = {
    page: [
      `Brain/sources/p${n}.md`,
      { kind: "brain-source", source_path: spellings[0]!, created_at: "2026-01-02T03:04:05Z" },
    ],
    derived: [`Brain/entities/concept/e${n}.md`, { kind: "brain-entity", source: links }],
    mention: [`Brain/reports/2026-06-12-r${n}.md`, { kind: "brain-report" }],
  }[form] as [string, Record<string, string | string[]>];
  spellingsOn.set(rel, spellings);
  writeLanePage(vault, join(vault, rel), meta, `See ${links.join(" and ")}.`);
  return rel;
}

/** A signal that cites `sources`, written as the product writes it on this machine. */
function signalOf(sources: ReadonlyArray<string>): { readonly id: string; readonly rel: string } {
  const slug = `s${(made += 1)}`;
  const { id } = writeSignal(
    vault,
    {
      topic: slug,
      signal: "positive",
      agent: "tester",
      principle: `Garder le titre ${slug}.`,
      created_at: "2026-06-12T00:00:00Z",
      date: "2026-06-12",
      slug,
      source: sources.map((source) => `[[${source}]]`),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  );
  return { id, rel: `Brain/inbox/${id}.md` };
}

/** A rule folded from one signal; answers its path. */
function ruleOn(signalId: string): string {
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
      evidenced_by: [`[[${signalId}]]`],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  return `Brain/preferences/pref-${slug}.md`;
}

/** One recovery point for the forgettings of a block, as a command takes one for all of its own. */
const snapshotGate = oneRecoveryPointGate(() => ({ configPath: defaultConfigPath() }));
const forget = (asked: string, opts: Partial<DeleteBySourceOptions> = {}) =>
  deleteBySource(
    vault,
    asked,
    { ...SOURCE_CLEANUP_EFFECTS, snapshotGate },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      now: NOW,
      ...opts,
    },
  );
const held = (rel: string): boolean => lanePageExists(vault, join(vault, rel));

/** The brain pages of one document, and of its neighbour, and the spelling a caller gives. */
interface Drawn {
  readonly folder: string;
  readonly name: string;
  readonly pages: ReadonlyArray<{ readonly form: Form; readonly spellings: ReadonlyArray<number> }>;
  readonly rows: ReadonlyArray<number>;
  readonly asked: number;
}
const spelling = fc.nat({ max: SPELLINGS.length - 1 });
const drawn = fc.record<Drawn>({
  folder: fc.constantFrom("Articles", "Été", "Deux mots"),
  name: fc.constantFrom("a.md", "Idée.md", "un titre long.md", "data.txt"),
  pages: fc.array(
    fc.record({
      form: fc.constantFrom(...FORMS),
      spellings: fc.uniqueArray(spelling, { minLength: 1, maxLength: 2 }),
    }),
    { minLength: 1, maxLength: 3 },
  ),
  rows: fc.uniqueArray(spelling, { maxLength: 2 }),
  asked: spelling,
});

interface Seen {
  otherSpelling: number;
  twoSpellings: number;
  mentions: number;
  olderRows: number;
}
const nothingSeen = (): Seen => ({ otherSpelling: 0, twoSpellings: 0, mentions: 0, olderRows: 0 });

/** The pages a forgetting removes and those it reports, for the spelling asked. */
type Trace = (asked: string) => { readonly derived: string[]; readonly mentions: string[] };

/** The law over the drawn brains; every one takes a document of its own in the vault. */
function law(trace: Trace, seen: Seen) {
  return fc.property(drawn, ({ folder, name, pages, rows, asked }) => {
    const home = `${folder} ${(made += 1)}`;
    const doc = document(`${home}/${name}`);
    // The same name in another folder, named by the same kinds of path.
    const neighbour = document(`${home} bis/${name}`);
    const spelled = (at: number) => SPELLINGS[at]!(home, name);
    const written = pages.map(({ form, spellings }) => ({
      form,
      rel: pageOf(form, spellings.map(spelled)),
    }));
    const [{ form, spellings }] = pages as [Drawn["pages"][number]];
    const other = pageOf(
      form,
      spellings.map((at) => SPELLINGS[at]!(`${home} bis`, name)),
    );
    updateManifest(vault, [...rows.map(spelled), neighbour], {}, {});
    if (pages.some((page) => !page.spellings.includes(asked))) seen.otherSpelling += 1;
    if (pages.some((page) => page.spellings.length > 1)) seen.twoSpellings += 1;
    if (pages.some((page) => page.form === "mention")) seen.mentions += 1;
    if (rows.some((at) => at !== asked)) seen.olderRows += 1;

    const of = (wanted: (form: Form) => boolean) =>
      written.filter(({ form }) => wanted(form)).map(({ rel }) => rel);
    const derived = of((form) => form !== "mention");
    const mentions = of((form) => form === "mention");
    const got = trace(spelled(asked));
    expect(got.derived.toSorted()).toEqual(derived.toSorted());
    expect(got.mentions.toSorted()).toEqual(mentions.toSorted());
    expect(derived.filter(held)).toEqual([]);
    expect([...mentions, other].every(held)).toBe(true);
    const left = Object.keys(readManifest(vault).entries);
    expect(left.filter((row) => rows.map(spelled).includes(row))).toEqual([]);
    expect(left).toContain(neighbour);
    expect(existsSync(join(vault, doc))).toBe(true);
  });
}

const RUNS = { seed: 20261225, numRuns: 12 };
const TIMEOUT_MS = 60_000;
const pathsOf = ({ derived, mentions }: SourceCleanupPlan): ReturnType<Trace> => ({
  derived: derived.map((entry) => entry.path),
  mentions: mentions.map((entry) => entry.path),
});
const traced: Trace = (asked) => pathsOf(forget(asked));
const forgotten: Trace = (asked) => {
  const plan = forget(asked, { confirm: true });
  expect([plan.failed, plan.deleted]).toEqual([[], plan.derived.map((entry) => entry.path)]);
  return pathsOf(plan);
};

describe.each(["legacy", "store"] as const)("forgetting a source on a %s machine", (mode) => {
  oneMachine(mode);

  test(
    "finds and removes what is of the file, and nothing else, for every spelling",
    async () => {
      const seen = nothingSeen();
      const run = await checkProperty(law(forgotten, seen), RUNS);
      expect(run.errorInstance ?? null).toBeNull();
      expect(run.failed).toBe(false);
      expect(Object.values(seen).every((count) => count > 0)).toBe(true);
    },
    TIMEOUT_MS,
  );

  test("the original goes with it when the caller asks for that, under any spelling", () => {
    const doc = document(`Articles ${(made += 1)}/a.md`);
    const page = pageOf("page", [`./${doc}`]);
    const plan = forget(`${dirname(doc)}/../${doc}`, { confirm: true, includeOriginals: true });
    expect(plan.deleted).toEqual([page, doc]);
    expect(existsSync(join(vault, doc))).toBe(false);
  });

  test("a file at the top is one source, whichever path was trusted", () => {
    document("Articles/a.md");
    const doc = document(`notes${(made += 1)}.txt`);
    const pages = [pageOf("page", [doc]), pageOf("page", [`Articles/../${doc}`])];
    for (const asked of [doc, `./${doc}`, `Articles/../${doc}`]) {
      expect(traced(asked).derived.toSorted()).toEqual(pages.toSorted());
    }
  });

  test("a path that ends at the vault itself names no source", () => {
    const rel = `Brain/entities/concept/e${(made += 1)}.md`;
    writeLanePage(vault, join(vault, rel), { kind: "brain-entity" }, "See [[#Nesting]].");
    const paths = ["Articles/..", "Articles/../.", "Articles/../Articles/..", "./", "././", "."];
    for (const asked of [...paths, "v1.2/.."]) {
      expect(traced(asked)).toEqual({ derived: [], mentions: [] });
      expect(forget(asked, { confirm: true }).deleted).toEqual([]);
    }
    expect(held(rel)).toBe(true);
  });

  test("a link of another spelling is found behind brackets that were left open", () => {
    const doc = document(`Articles ${(made += 1)}/a.md`);
    const rel = `Brain/reports/2026-06-12-r${(made += 1)}.md`;
    const text = `Type [[ for a link, as in [[./${doc}]].`;
    writeLanePage(vault, join(vault, rel), { kind: "brain-report" }, text);
    expect(traced(doc)).toEqual({ derived: [], mentions: [rel] });
  });

  test("a session, a title and a heading are read in another spelling too", () => {
    const doc = document(`Articles ${(made += 1)}/a.md`);
    const session = `Brain/entities/concept/e${(made += 1)}.md`;
    writeLanePage(vault, join(vault, session), { session_ref: `./${doc}` }, "A name.");
    const linked = ["|Un titre", "#Un chapitre", "#Un chapitre|Un titre"].flatMap((tail) => {
      const derived = `Brain/entities/concept/e${(made += 1)}.md`;
      const mention = `Brain/reports/2026-06-12-r${(made += 1)}.md`;
      const link = `[[./${doc}${tail}]]`;
      writeLanePage(vault, join(vault, derived), { source: [link] }, "A name.");
      writeLanePage(vault, join(vault, mention), { kind: "brain-report" }, `See ${link}.`);
      return [{ derived, mention }];
    });
    for (const asked of [doc, `./${doc}`]) {
      const got = traced(asked);
      expect(got.derived.toSorted()).toEqual(
        [session, ...linked.map(({ derived }) => derived)].toSorted(),
      );
      expect(got.mentions.toSorted()).toEqual(linked.map(({ mention }) => mention).toSorted());
    }
  });

  test("a file with the sign of a heading in its name is cited in full", () => {
    const doc = document(`Articles ${(made += 1)}/C#.md`);
    const pages = [doc, `./${doc}`].map((path) => pageOf("derived", [path]));
    const heading = pageOf("mention", [`./${doc}#Un chapitre`]);
    for (const asked of [doc, `./${doc}`]) {
      const got = traced(asked);
      expect(got.derived.toSorted()).toEqual(pages.toSorted());
      expect(got.mentions).toEqual([heading]);
    }
  });

  test("the page of another source stays, whatever its text links to", () => {
    const [doc, other] = [document(`B ${(made += 1)}/a.md`), document(`B ${(made += 1)}/b.md`)];
    const page = `Brain/sources/p${(made += 1)}.md`;
    const meta = { kind: "brain-source", source_path: other };
    writeLanePage(vault, join(vault, page), meta, `It answers [[${doc}]], see [[${other}]].`);
    expect(forget(doc, { confirm: true }).deleted).toEqual([]);
    expect(traced(doc)).toEqual({ derived: [], mentions: [page] });
    expect(traced(other)).toEqual({ derived: [page], mentions: [] });
  });

  test.each(["https://example.org", "example.org"])(
    "what is of an address of %s with a fragment stays when the one without it goes",
    (host) => {
      const address = `${host}/${(made += 1)}`;
      // An entity an ingest made names its source in its text only.
      const entity = `Brain/entities/concept/e${(made += 1)}.md`;
      const cited = `## Sources\n\n- [[${address}#/a]]\n`;
      writeLanePage(vault, join(vault, entity), { kind: "brain-entity" }, cited);
      const signal = `Brain/inbox/sig-2026-06-12-s${(made += 1)}.md`;
      const rule = `Brain/preferences/pref-r${made}.md`;
      const id = `sig-2026-06-12-s${made}`;
      const fields = { kind: "brain-signal", id, source: [`[[${address}#/a]]`] };
      writeFileSync(at(signal), formatFrontmatter(fields, "Un titre."));
      const folded = { kind: "brain-preference", _evidenced_by: [`[[${id}]]`] };
      writeFileSync(at(rule), formatFrontmatter(folded, "Un titre."));
      const pages = [
        pageOf("page", [`${address}#/a`]),
        pageOf("derived", [`${address}#/a`]),
        entity,
        ...(mode === "legacy" ? [signal] : []),
      ];
      const own = pageOf("derived", [address]);
      const titled = pageOf("mention", [`${address}|Un titre`]);
      const got = traced(address);
      expect(got.derived).toEqual([own]);
      expect(got.mentions.toSorted()).toEqual([titled, ...pages].toSorted());
      expect(traced(`${address}#/a`).derived.toSorted()).toEqual(
        [...pages, ...(mode === "legacy" ? [rule] : [])].toSorted(),
      );
    },
  );

  test("a part after the sign of a heading is protected for every spelling asked", () => {
    const doc = document(`notes${(made += 1)}.txt`);
    // Of a file at the top the part could belong to an address of its own.
    const entity = pageOf("derived", [`${doc}#part`]);
    for (const asked of [doc, `./${doc}`, `Articles/../${doc}`]) {
      expect(traced(asked)).toEqual({ derived: [], mentions: [entity] });
    }
  });

  test("a rule stays with a signal that also cites another source", () => {
    const [doc, other] = [document(`B ${(made += 1)}/a.md`), document(`B ${(made += 1)}/b.md`)];
    const signal = signalOf([`./${doc}`, other]);
    const rule = ruleOn(signal.id);
    expect(traced(doc)).toEqual({ derived: [], mentions: [signal.rel, rule] });
    expect(forget(doc, { confirm: true }).deleted).toEqual([]);
    expect(traced(doc)).toEqual({ derived: [], mentions: [signal.rel, rule] });
  });

  // The store holds one record of an id; a folder can hold two files that give the same one.
  test.if(mode === "legacy").each([true, false])(
    "a rule stays while a page with the id of its signal stays (it cites the source too: %p)",
    (both) => {
      const [doc, other] = [document(`B ${(made += 1)}/a.md`), document(`B ${(made += 1)}/b.md`)];
      const signal = signalOf([doc]);
      const rule = ruleOn(signal.id);
      const copy = `Brain/inbox/processed/${signal.id}.md`;
      const cited = both ? [doc, other] : [other];
      const fields = {
        kind: "brain-signal",
        id: signal.id,
        source: cited.map((source) => `[[${source}]]`),
      };
      writeFileSync(at(copy), formatFrontmatter(fields, "Un titre."));
      const mentions = both ? [copy, rule] : [rule];
      expect(forgotten(doc)).toEqual({ derived: [signal.rel], mentions });
      expect([copy, rule].every(held)).toBe(true);
    },
  );

  test("a colon in the name of a file makes no address of it", () => {
    const n = (made += 1);
    // Not made on the disk: a system may refuse such a name.
    for (const doc of [`Note: un titre ${n}.md`, `Notes: Été ${n}/a.md`]) {
      const page = pageOf("derived", [`${doc}#Un chapitre`]);
      expect(traced(doc)).toEqual({ derived: [page], mentions: [] });
    }
  });

  test("a file below a folder with a dot in its name is one source with ./ and without", () => {
    const doc = document(`v${(made += 1)}.2/a.md`);
    const folder = dirname(doc);
    const paths = [doc, `./${doc}`, `Articles/../${doc}`, `${folder}/../${folder}/./a.md`];
    const pages = paths.map((path) => pageOf("page", [path]));
    for (const asked of paths) {
      expect(traced(asked).derived.toSorted()).toEqual(pages.toSorted());
    }
  });

  test("a link is found whatever stands before it or in its title", () => {
    const doc = document(`Articles ${(made += 1)}/a.md`);
    const texts = [
      `[[Articles|[[a [[${doc}]]`,
      `[[${doc}|a [1]]`,
      `[[./${doc}|a [1]]`,
      `[[a] [[./${doc}#Un chapitre#Une partie]]`,
      `[[${doc}|open [[./${doc}]]`,
    ];
    const pages = texts.map((text) => {
      const rel = `Brain/reports/2026-06-12-r${(made += 1)}.md`;
      writeLanePage(vault, join(vault, rel), { kind: "brain-report" }, text);
      return rel;
    });
    const aside = `Brain/reports/2026-06-12-r${(made += 1)}.md`;
    const none = `[[${doc}] [[./${doc}|open] [[${doc}x]] [[]] [[|${doc}]] [[x${doc}]]`;
    writeLanePage(vault, join(vault, aside), { kind: "brain-report" }, none);
    for (const asked of [doc, `./${doc}`]) {
      expect(traced(asked).mentions.toSorted()).toEqual(pages.toSorted());
    }
  });

  test("the record of a forgetting says how many manifest rows went", () => {
    const doc = document(`Articles ${(made += 1)}/a.md`);
    updateManifest(vault, [doc, `./${doc}`], {}, {});
    const plan = forget(doc, { confirm: true });
    expect([plan.manifestEntry, plan.manifestEntryRemoved]).toEqual([doc, true]);
    expect(Object.keys(readManifest(vault).entries).filter((row) => row.endsWith(doc))).toEqual([]);
    const record = listContinuityRecords(vault).find(({ id }) => id === plan.auditRecordId);
    expect(JSON.stringify(record)).toContain("kept under 2 spellings");
  });

  test("a page of two files is reported for either and removed for none", () => {
    const [doc, other] = [document(`B ${(made += 1)}/a.md`), document(`B ${(made += 1)}/b.md`)];
    const shared = pageOf("derived", [`./${doc}`, other]);
    for (const asked of [doc, `./${other}`]) {
      expect(traced(asked)).toEqual({ derived: [], mentions: [shared] });
    }
  });

  test("an address is compared as it is written", () => {
    const address = `https://example.org/${(made += 1)}`;
    const page = pageOf("page", [`${address}/a`]);
    expect(searchBySourceFile(vault, `${address}/a`).map((e) => e.path)).toEqual([page]);
    for (const asked of [`${address}//a`, `${address}/./a`, `./${address}/a`]) {
      expect(searchBySourceFile(vault, asked)).toEqual([]);
    }
  });

  test("a source the caller may not read is answered as one that is nowhere", () => {
    const doc = document(`Hidden ${(made += 1)}/a.md`);
    const page = pageOf("page", [`./${doc}`]);
    updateManifest(vault, [`./${doc}`], {}, {});
    const include = (rel: string): boolean => rel !== doc && rel !== page;
    const answer = (asked: string) =>
      JSON.stringify(forget(asked, { include })).replaceAll(
        /(?:Hidden \d+|Absent)\/a\.md/gu,
        "DOC",
      );
    const nowhere = answer("Absent/a.md");
    for (const asked of [doc, `./${doc}`]) expect(answer(asked)).toBe(nowhere);
  });

  test("a file at the top that the caller may not read keeps its manifest row", () => {
    const doc = document(`closed${(made += 1)}.txt`);
    const row = `Articles/../${doc}`;
    updateManifest(vault, [row], {}, {});
    const include = (rel: string): boolean => rel !== doc;
    for (const asked of [doc, row]) {
      expect(forget(asked, { include }).manifestEntry).toBeNull();
      expect(forget(asked, { include, confirm: true }).manifestEntryRemoved).toBe(false);
    }
    expect(readManifest(vault).entries[row]).toBeDefined();
    expect(forget(doc).manifestEntry).toBe(row);
  });
});

describe("the time a long page takes", () => {
  oneMachine("legacy");

  // Each is far over the limit when the search starts over at every bracket.
  const LENGTH = 262_144;
  const DOC = "Articles/a.md";
  test.each(["[", "[[a|", `[[${DOC}|`, `[[./${DOC}#`, `[[./${DOC}|`, "#", `/${DOC}#`])(
    "follows its length for a run of %s",
    (part) => {
      document(DOC);
      const rel = "Brain/reports/2026-06-12-long.md";
      const run = part.repeat(Math.floor(LENGTH / part.length));
      // Only a run of headings is a link: the others never close.
      const text = part.startsWith("[") ? run : `[[${run}]]`;
      // As a sync or an editor leaves it: the time is that of the search alone.
      mkdirSync(dirname(join(vault, rel)), { recursive: true });
      writeFileSync(join(vault, rel), `---\nkind: brain-report\n---\n\n${text}\n`);
      const started = performance.now();
      expect(searchBySourceFile(vault, DOC)).toEqual([]);
      expect(performance.now() - started).toBeLessThan(2_000);
    },
    TIMEOUT_MS,
  );
});

describe("the law of forgetting", () => {
  oneMachine("legacy");

  test("is broken by a comparison of spellings", async () => {
    // It forgets as the product does and answers only what is spelled as asked.
    const bySpelling: Trace = (asked) => {
      const same = (rel: string) => spellingsOn.get(rel)!.includes(asked);
      const all = forgotten(asked);
      return { derived: all.derived.filter(same), mentions: all.mentions.filter(same) };
    };
    const run = await checkProperty(law(bySpelling, nothingSeen()), {
      ...RUNS,
      endOnFailure: true,
    });
    expect(run.failed).toBe(true);
  });
});
