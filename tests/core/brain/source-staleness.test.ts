/**
 * What the `freshness` detector says of a page whose source is a file of the
 * vault: the source changed, it is missing, two pages stand for it, or the
 * page cannot be checked. Asked on a machine whose pages are files and on one
 * whose pages are records of the store.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import {
  computeSourceStamp,
  formatSourceStampFrontmatter,
} from "../../../src/core/sources/freshness.ts";
import { hashBytes } from "../../../src/core/sources/ingest/content-manifest.ts";
import { SOURCE_HASH_MAX_BYTES } from "../../../src/core/sources/intake/source-trust.ts";
import { restrictToOwner } from "../../../src/core/runtime/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { lanePagesInStore } from "../../../src/core/store/lane-entry-store.ts";
import { writeLanePage } from "../../../src/core/store/lane-pages.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import {
  INTAKE_TRUST,
  sourceContentHashFrontmatter,
  untrustedSourceFrontmatter,
  type FrontmatterMap,
} from "../../../src/core/text/index.ts";
import { openUpkeep, type HygieneFinding } from "../../../src/core/upkeep/index.ts";
import { readableAtContextReach } from "../../../src/mcp/brain/reach-readable.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { hygieneScanPort } from "../../helpers/upkeep-ports.ts";
import { digestVaultTree } from "../../helpers/vault-digest.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

/** Some sweeps read hundreds of megabytes: more than a slow machine does in the default limit. */
const TEST_LIMIT_MS = 60_000;
setDefaultTimeout(TEST_LIMIT_MS);

const MACHINES = [
  ["files", { partitions: [], dualWrite: false }],
  ["the store", { legacyTree: false }],
] as const;

const { runHygieneScan } = await openUpkeep().hygieneScan();

const PRIVATE_FILE = "---\nvisibility: [private]\n---\n\n";

let env: StoreEnv;
let vault: string;

afterEach(() => env.cleanup());

const digestOf = (text: string): string => hashBytes(Buffer.from(text, "utf8"));

function writeSource(rel: string, text: string): void {
  mkdirSync(dirname(join(vault, rel)), { recursive: true });
  writeFileSync(join(vault, rel), text);
}

function writePage(rel: string, meta: FrontmatterMap): string {
  writeLanePage(vault, join(vault, rel), meta, "A summary.\n", { overwrite: true });
  return rel;
}

/** A source page about `source`, as an ingest of a file with this text writes it. */
function sourcePage(name: string, source: string, text?: string, more: FrontmatterMap = {}) {
  return writePage(`Brain/sources/${name}.md`, {
    kind: "brain-source",
    source_path: source,
    ...sourceContentHashFrontmatter(text === undefined ? undefined : digestOf(text)),
    ...more,
  });
}

/** A distillation of `source`, as one of a file with this text is written. */
function distillation(name: string, source: string, text: string): string {
  return writePage(`Brain/distillations/${name}.md`, {
    kind: "brain-distillation",
    source_path: source,
    source_hash: digestOf(text),
    ...sourceContentHashFrontmatter(digestOf(text)),
  });
}

type Readable = (rel: string) => boolean;

/** What the sweep says at the reach of the caller that is asking now. */
function scan(readable?: Readable): ReadonlyArray<HygieneFinding> {
  const report = runHygieneScan(vault, {
    now: new Date("2026-01-01T00:00:00Z"),
    configPath: env.configPath,
    operations: hygieneScanPort,
    detectors: ["freshness"],
    ...(readable !== undefined ? { readable } : {}),
  });
  expect(report.errors).toEqual([]);
  return report.findings;
}

const local = (): ReadonlyArray<HygieneFinding> => scan();

const below = (readable?: Readable): ReadonlyArray<HygieneFinding> =>
  withPrivateWithheld(true, () => scan(readable));

/** The findings for a caller below local reach, with the rule the tool asks by. */
const remote = (): ReadonlyArray<HygieneFinding> =>
  below(
    readableAtContextReach({
      vault,
      configPath: env.configPath,
      reach: TRANSPORT_REACH.remote,
      repoRoot: null,
      protectToOwner: restrictToOwner,
    }),
  );

// The notes a page repeats close the page itself, so the page whose source
// is private is asked with a predicate that refuses the source alone.
const refusing = (refused: string): ReadonlyArray<HygieneFinding> =>
  below((rel) => rel !== refused);

/** The one finding that counts, without the pages it does not name. */
const counted = (findings: ReadonlyArray<HygieneFinding>): unknown =>
  findings.find((finding) => finding.severity === "info")?.evidence;

describe.each(MACHINES)(
  "the sources of the pages on a machine that keeps them in %s",
  (_, kind) => {
    beforeEach(() => {
      env = makeStoreEnv("o2b-source-staleness-", kind);
      ({ vault } = env);
      expect(lanePagesInStore(vault)).toBe(kind === MACHINES[1][1]);
    });

    test("of three sources one changed by a byte, one was removed and one is as it was", () => {
      for (const name of ["a", "b", "c"]) writeSource(`Articles/${name}.md`, `text ${name}\n`);
      const changed = sourcePage("a", "Articles/a.md", "text a\n");
      const missing = sourcePage("b", "Articles/b.md", "text b\n");
      sourcePage("c", "Articles/c.md", "text c\n");
      expect(local()).toEqual([]);

      writeSource("Articles/a.md", "text A\n");
      rmSync(join(vault, "Articles/b.md"));
      const found = local();
      expect(found).toMatchObject([
        {
          targets: [changed],
          severity: "warning",
          proposed_action: "review",
          evidence: {
            source: "Articles/a.md",
            page_digest: digestOf("text a\n"),
            source_digest: digestOf("text A\n"),
          },
        },
        {
          targets: [missing],
          severity: "warning",
          proposed_action: "review",
          evidence: { source: "Articles/b.md", page_digest: digestOf("text b\n") },
        },
      ]);
      expect(found[0]!.title).toContain("has changed");
      expect(found[1]!.title).toContain("is missing");
      expect(found[1]!.evidence).not.toHaveProperty("source_digest");
    });

    test("a distillation is judged like a source page, one of an early version too", () => {
      writeSource("Articles/a.md", "new\n");
      const now = distillation("now", "Articles/a.md", "old\n");
      const early = writePage("Brain/distillations/early.md", {
        kind: "brain-distillation",
        source_path: "Articles/a.md",
        source_hash: digestOf("old\n"),
      });
      writePage("Brain/distillations/gone.md", {
        kind: "brain-distillation",
        source_path: "Articles/none.md",
        source_hash: "missing",
      });
      const lost = distillation("lost", "Articles/none.md", "old\n");
      const found = local();
      expect(found.map(({ targets }) => targets)).toEqual([[early], [lost], [now]]);
      expect(found.map(({ title }) => title.includes("is missing"))).toEqual([false, true, false]);
    });

    test("the identity hash of a source page is not taken for a digest", () => {
      writeSource("Articles/a.md", "text\n");
      sourcePage("a", "Articles/a.md", undefined, { source_hash: digestOf("Articles/a.md") });
      expect(local()).toHaveLength(1);
      expect(counted(local())).toEqual({ without_digest: 1, not_checked: 0 });
    });

    test("a changed line end is a change", () => {
      writeSource("Articles/a.md", "one\r\ntwo\r\n");
      const page = sourcePage("a", "Articles/a.md", "one\ntwo\n");
      expect(local().map(({ targets }) => targets)).toEqual([[page]]);
    });

    test("bytes that are no text are compared as they are", () => {
      const bytes = Buffer.from([0xff, 0xfe, 0x00]);
      writeSource("Articles/a.bin", "");
      writeFileSync(join(vault, "Articles/a.bin"), bytes);
      sourcePage("a", "Articles/a.bin", undefined, sourceContentHashFrontmatter(hashBytes(bytes)));
      expect(local()).toEqual([]);
      writeFileSync(join(vault, "Articles/a.bin"), Buffer.from([0xff, 0xfd, 0x00]));
      expect(local()).toHaveLength(1);
    });

    test("a finding keeps its identifier when the source changes again", () => {
      sourcePage("a", "Articles/a.md", "one\n");
      writeSource("Articles/a.md", "two\n");
      const first = local();
      expect(first).toHaveLength(1);
      expect(local()).toEqual(first);
      writeSource("Articles/a.md", "three\n");
      expect(local().map(({ id }) => id)).toEqual(first.map(({ id }) => id));
    });

    test("the pages of an earlier version are counted in one finding", () => {
      for (let n = 0; n < 12; n += 1) {
        writeSource(`Articles/${n}.md`, `text ${n}\n`);
        sourcePage(`s${n}`, `Articles/${n}.md`);
      }
      const [first, ...others] = local();
      expect(others).toEqual([]);
      expect(first).toMatchObject({
        severity: "info",
        proposed_action: "review",
        evidence: { without_digest: 12, not_checked: 0 },
      });
      expect(first!.title).toContain("12 source page(s)");
      expect(first!.title).toContain("ingest");

      sourcePage("s0", "Articles/0.md", "text 0\n");
      expect(counted(local())).toEqual({ without_digest: 11, not_checked: 0 });
      expect(local()[0]!.id).toBe(first!.id);
    });

    test("a page without a digest is missing its source when the page was trusted", () => {
      const trusted = sourcePage("a", "Articles/a.md");
      sourcePage(
        "b",
        "Articles/b.md",
        undefined,
        untrustedSourceFrontmatter(INTAKE_TRUST.untrusted),
      );
      expect(local().map(({ targets }) => targets)).toEqual([[trusted]]);
      expect(local()[0]!.evidence).toEqual({ source: "Articles/a.md" });
    });

    test("a page about an address is in no finding", () => {
      for (const [name, source] of [
        ["a", "https://example.org/a"],
        ["b", "https://example.org/a"],
        ["c", "example.org/a"],
      ] as const) {
        sourcePage(name, source);
        sourcePage(
          `${name}-marked`,
          source,
          undefined,
          untrustedSourceFrontmatter(INTAKE_TRUST.untrusted),
        );
      }
      expect(local()).toEqual([]);
    });

    test("two pages of one source are one finding with both paths", () => {
      writeSource("Articles/a.md", "text\n");
      const second = sourcePage("z", "Articles/a.md", "text\n");
      const first = sourcePage("b", "./Articles/a.md", "text\n");
      distillation("d", "Articles/a.md", "text\n");
      sourcePage("other", "Articles/b.md");
      writeSource("Articles/b.md", "text\n");
      const [double, count, ...others] = local();
      expect(others).toEqual([]);
      expect(double).toMatchObject({
        targets: [first, second],
        severity: "warning",
        proposed_action: "review",
        evidence: { source: "Articles/a.md" },
      });
      expect(count!.severity).toBe("info");
    });

    test("two pages of one source that is gone are one finding beside the missing source", () => {
      const one = sourcePage("a", "Articles/a.md", "text\n");
      const other = sourcePage("b", "./Articles/a.md", "text\n");
      const found = local().map(({ targets }) => targets);
      expect(found).toHaveLength(3);
      for (const targets of [[one], [other], [one, other]]) {
        expect(found).toContainEqual(targets);
      }
    });

    test("every finding of one sweep has its own identifier", () => {
      writeSource("Articles/a.md", "new\n");
      writeSource("Articles/b.md", "text\n");
      sourcePage("a", "Articles/a.md", "old\n");
      sourcePage("a2", "./Articles/a.md", "old\n");
      sourcePage("b", "Articles/b.md");
      sourcePage("c", "Articles/c.md");
      const ids = local().map(({ id }) => id);
      expect(ids).toHaveLength(5);
      expect(new Set(ids).size).toBe(ids.length);
    });

    test("a file over the limit of the ingest is not checked, whatever its page carries", () => {
      writeSource("Articles/large.md", "");
      truncateSync(join(vault, "Articles/large.md"), SOURCE_HASH_MAX_BYTES + 1);
      sourcePage("a", "Articles/large.md", "old\n");
      writeSource("Articles/large-2.md", "");
      truncateSync(join(vault, "Articles/large-2.md"), SOURCE_HASH_MAX_BYTES + 1);
      sourcePage("b", "Articles/large-2.md");
      expect(local()).toHaveLength(1);
      expect(counted(local())).toEqual({ without_digest: 0, not_checked: 2 });
      expect(local()[0]!.title).toContain("2 page(s) cannot be checked");
    });

    test.skipIf(CHMOD_CANNOT_DENY)("a file without the right to read is not checked", () => {
      writeSource("Articles/locked.md", "text\n");
      sourcePage("a", "Articles/locked.md", "old\n");
      chmodSync(join(vault, "Articles/locked.md"), 0o000);
      try {
        expect(local()).toHaveLength(1);
        expect(counted(local())).toEqual({ without_digest: 0, not_checked: 1 });
      } finally {
        chmodSync(join(vault, "Articles/locked.md"), 0o644);
      }
    });

    test("a page about a source that is private in whole or in part gets no digest from an ingest", () => {
      writeSource("Articles/whole.md", `${PRIVATE_FILE}text\n`);
      writeSource("Articles/part.md", "text\n<private>secret</private>\n");
      sourcePage("a", "Articles/whole.md");
      sourcePage("b", "Articles/part.md");
      expect(local()).toHaveLength(1);
      expect(counted(local())).toEqual({ without_digest: 0, not_checked: 2 });
    });

    test("a private source with a digest on its page is compared at local reach", () => {
      writeSource("Articles/a.md", `${PRIVATE_FILE}new\n`);
      const page = distillation("a", "Articles/a.md", `${PRIVATE_FILE}old\n`);
      expect(local().map(({ targets }) => targets)).toEqual([[page]]);
    });

    test("a page of another machine whose source is not here is missing its source", () => {
      const page = sourcePage("a", "Articles/never-here.md", "text\n");
      const found = local();
      expect(found.map(({ targets }) => targets)).toEqual([[page]]);
      expect(found[0]!.title).toContain("not on this machine");
    });

    test("a sweep changes no file", () => {
      writeSource("Articles/a.md", "new\n");
      sourcePage("a", "Articles/a.md", "old\n");
      sourcePage("b", "Articles/b.md");
      const before = digestVaultTree(env.parent);
      local();
      remote();
      expect(digestVaultTree(env.parent)).toEqual(before);
    });

    describe("below local reach", () => {
      test("a changed source is named without a digest and without a path in the title", () => {
        writeSource("Articles/a.md", "new\n");
        const page = sourcePage("a", "Articles/a.md", "old\n");
        const found = remote();
        expect(found).toMatchObject([
          { targets: [page], severity: "warning", evidence: { source: "Articles/a.md" } },
        ]);
        expect(JSON.stringify(found)).not.toMatch(/[0-9a-f]{64}/);
        expect(found[0]!.title).not.toContain("/");
      });

      test("nothing is said of a page whose source the caller may not read", () => {
        sourcePage("a", "Articles/a.md", "old\n");
        sourcePage("a2", "./Articles/a.md");
        distillation("a", "Articles/a.md", "old\n");
        for (const text of ["old\n", "new\n"]) {
          writeSource("Articles/a.md", text);
          expect(refusing("Articles/a.md")).toEqual([]);
        }
      });

      test("an absent source gets the answer of a hidden one", () => {
        sourcePage("a", "Articles/a.md", "old\n");
        sourcePage("b", "Articles/a.md");
        expect(remote()).toEqual([]);
        expect(refusing("Articles/none.md")).toEqual([]);
        expect(local()).not.toEqual([]);
      });

      test("nothing is said of a page whose source holds a private part", () => {
        sourcePage("a", "Articles/a.md", "text\n");
        sourcePage("a2", "./Articles/a.md");
        for (const secret of ["one", "another"]) {
          writeSource("Articles/a.md", `text\n<private>${secret}</private>\n`);
          expect(remote()).toEqual([]);
        }
      });

      test("a source that is no text may hide a private mark, so nothing is said of it", () => {
        writeSource("Articles/a.md", "");
        writeFileSync(join(vault, "Articles/a.md"), Buffer.from([0x61, 0xe9, 0x0a]));
        sourcePage("a", "Articles/a.md", "old\n");
        expect(remote()).toEqual([]);
        expect(local()).toHaveLength(1);
      });

      test("a page the caller may not read is not counted, and there is no second number", () => {
        for (const name of ["a", "b"]) writeSource(`Articles/${name}.md`, "text\n");
        sourcePage("a", "Articles/a.md");
        sourcePage("b", "Articles/b.md", undefined, { visibility: ["private"] });
        sourcePage("b2", "./Articles/b.md", undefined, { visibility: ["private"] });
        sourcePage("a2", "./Articles/a.md", undefined, { visibility: ["private"] });
        writeSource("Articles/large.md", "");
        truncateSync(join(vault, "Articles/large.md"), SOURCE_HASH_MAX_BYTES + 1);
        sourcePage("c", "Articles/large.md");
        expect(remote()).toHaveLength(1);
        expect(counted(remote())).toEqual({ without_digest: 1 });
        expect(remote()[0]!.title).not.toContain("cannot be checked");
        expect(counted(local())).toEqual({ without_digest: 4, not_checked: 1 });
      });
    });

    test("a reader with a predicate at local reach is told nothing of what it refuses", () => {
      writeSource("Articles/a.md", "new\n");
      writeSource("Articles/b.md", "new\n");
      const page = sourcePage("a", "Articles/a.md", "old\n");
      sourcePage("a2", "./Articles/a.md", "old\n");
      sourcePage("b", "Articles/b.md", "old\n");
      const refused = new Set(["Brain/sources/a2.md", "Articles/b.md"]);
      const found = scan((rel) => !refused.has(rel));
      expect(found.map(({ targets }) => targets)).toEqual([[page]]);
      expect(found[0]!.evidence).toHaveProperty("source_digest");
    });

    test("the findings of a derived page come first and are as before", () => {
      writeSource("Notes/a.md", "one\n");
      const stamp = formatSourceStampFrontmatter(computeSourceStamp(vault, ["Notes/a.md"]));
      writeSource("Notes/derived.md", `---\n${stamp}\n---\n\nDerived.\n`);
      writeSource("Notes/a.md", "two\n");
      const derived = local();
      expect(derived).toMatchObject([{ severity: "action", proposed_action: "recompile" }]);
      sourcePage("a", "Notes/a.md", "one\n");
      expect(local().slice(0, 1)).toEqual([...derived]);
      expect(local()).toHaveLength(2);
    });
  },
);

/** What a page can be about that is no file on a machine whose pages are in the store. */
const HELD_BY_THE_STORE: Readonly<Record<string, () => string>> = {
  "a report": () => writePage("Brain/reports/r.md", { kind: "brain-report" }),
  "a rule": () => {
    appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "fixture-agent",
      body: {
        authority: "human",
        preference: "pref-one-page",
        fields: { principle: "Keep one page", topic: "pages", status: "confirmed" },
      },
    });
    return "Brain/preferences/pref-one-page.md";
  },
};

test.each(Object.keys(HELD_BY_THE_STORE))("%s that the store holds is not missing", (name) => {
  env = makeStoreEnv("o2b-source-staleness-", { legacyTree: false });
  ({ vault } = env);
  sourcePage("a", HELD_BY_THE_STORE[name]!(), "text\n");
  expect(local()).toHaveLength(1);
  expect(counted(local())).toEqual({ without_digest: 0, not_checked: 1 });
});

test("a renamed source is missing under its old name", () => {
  env = makeStoreEnv("o2b-source-staleness-", { partitions: [], dualWrite: false });
  ({ vault } = env);
  writeSource("Articles/a.md", "text\n");
  const page = sourcePage("a", "Articles/a.md", "text\n");
  renameSync(join(vault, "Articles/a.md"), join(vault, "Articles/b.md"));
  expect(local().map(({ targets }) => targets)).toEqual([[page]]);
  expect(readFileSync(join(vault, page), "utf8")).toContain("source_path: Articles/a.md");
});

// A symlink needs a privilege Windows does not give by default.
test.skipIf(IS_WINDOWS)("a link of the vault to a file the caller may not read is hidden", () => {
  env = makeStoreEnv("o2b-source-staleness-", { partitions: [], dualWrite: false });
  ({ vault } = env);
  writeSource("Closed/a.md", "new\n");
  mkdirSync(join(vault, "Articles"), { recursive: true });
  symlinkSync(join(vault, "Closed/a.md"), join(vault, "Articles/link.md"));
  sourcePage("a", "Articles/link.md", "old\n");
  expect(below((rel) => !rel.startsWith("Closed/"))).toEqual([]);
  expect(local()).toHaveLength(1);
});

/** So many files at the limit of the ingest fill the bound. */
const FILES_OF_ONE_SWEEP = (256 * 1024 * 1024) / SOURCE_HASH_MAX_BYTES;
const nameOf = (index: number): string => `s${String(index).padStart(2, "0")}`;

/** A file as large as an ingest takes; a sparse one, so the disk holds little of it. */
function writeLarge(name: string, start = ""): string {
  const rel = `Articles/${name}.md`;
  writeSource(rel, start);
  truncateSync(join(vault, rel), SOURCE_HASH_MAX_BYTES);
  return rel;
}

describe("on a machine that keeps its pages in files", () => {
  beforeEach(() => {
    env = makeStoreEnv("o2b-source-staleness-", { partitions: [], dualWrite: false });
    ({ vault } = env);
  });

  test("without a rule of the caller the rule for a remote reader answers", () => {
    writeSource("Articles/a.md", "new\n");
    const page = sourcePage("a", "Articles/a.md", "old\n");
    sourcePage("b", "Articles/a.md", "old\n", { visibility: ["private"] });
    expect(below().map(({ targets }) => targets)).toEqual([[page]]);
  });

  describe("one sweep reads 256 MiB of sources", () => {
    test("the pages are checked in the order of their paths, the ones past the bound not", () => {
      for (let index = 0; index <= FILES_OF_ONE_SWEEP; index += 1) {
        sourcePage(nameOf(index), writeLarge(nameOf(index)), "old\n");
      }
      const found = local();
      expect(found.flatMap(({ targets }) => targets)).toEqual(
        Array.from(
          { length: FILES_OF_ONE_SWEEP },
          (_, index) => `Brain/sources/${nameOf(index)}.md`,
        ),
      );
      expect(counted(found)).toEqual({ without_digest: 0, not_checked: 1 });
    });

    test("a source several pages name is read once", () => {
      for (let index = 0; index <= FILES_OF_ONE_SWEEP / 2; index += 1) {
        const source = writeLarge(nameOf(index));
        distillation(nameOf(index), source, "old\n");
        sourcePage(nameOf(index), `./${source}`, "old\n");
      }
      expect(counted(local())).toBeUndefined();
    });

    test("the size of a private part moves no finding below local reach out of the bound", () => {
      writeSource("Articles/z.md", "new\n");
      const page = sourcePage("z", "Articles/z.md", "old\n");
      for (let index = 0; index < FILES_OF_ONE_SWEEP; index += 1) {
        const source = writeLarge(nameOf(index), "<private>secret</private>\n");
        sourcePage(nameOf(index), source, "old\n");
      }
      expect(below().map(({ targets }) => targets)).toEqual([[page]]);
      expect(counted(local())).toEqual({ without_digest: 0, not_checked: 1 });
    });
  });
});
