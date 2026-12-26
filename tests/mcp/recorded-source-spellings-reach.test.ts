/**
 * Every lane entry that carries a recorded source is judged by the same
 * answer: a generation report, a captured commitment, a pledge, a run of the
 * ingest that dropped repeats, and a tension. Below local reach an entry whose
 * source names a reserved page is absent, however the source spells it, and so
 * is one whose source has the form of a page and names none that is there. One
 * whose source names a readable page or has no such form stays, except that a
 * tension names two notes: a subject that is neither a page nor an id a note
 * declares takes it with it. Local reach shows them all.
 */

import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { emitIngestDedupReport } from "../../src/core/audit/dedup-telemetry.ts";
import { notePage, preferencePage, toolAnswer } from "../helpers/private-entry-pair.ts";
import { buildReachLogFixture, type ReachLogFixture } from "../helpers/reach-log-fixture.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// A brain with many notes is built before the cases; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
const bases: string[] = [];

afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const LOG_PAGE = "Brain/log/2026-06-01.md";

/** A vault with an open and a reserved note, a rule retired and reserved since, and a log page. */
function vaultOfSources(): ReachLogFixture {
  const base = mkdtempSync(join(tmpdir(), "o2b-source-spellings-"));
  bases.push(base);
  const f = buildReachLogFixture(base, false);
  const pages = {
    "Notes/open.md": notePage("Text."),
    "Notes/closed.md": notePage("Text.", { reserved: true }),
    "Notes/100%.md": notePage("Text."),
    "Notes/closed (3).md": notePage("Text."),
    "Notes/paper (1).md": notePage("Text.", { reserved: true }),
    "Notes/paper (2.md": notePage("Text.", { reserved: true }),
    "Notes/part#1.md": notePage("Text.", { reserved: true }),
    "Notes/the 'big' plan.md": notePage("Text.", { reserved: true }),
    "Notes/list [1].md": notePage("Text.", { reserved: true }),
    "Brain/inbox/processed/sig-2026-06-01-closed.md": notePage("Text.", { reserved: true }),
    "Brain/inbox/processed/sig-2026-06-01-open.md": notePage("Text."),
    "Brain/retired/ret-closed.md": preferencePage("ret-closed", { reserved: true }),
    "Brain/retired/ret-open.md": preferencePage("ret-open"),
    "Brain/preferences/pref-both.md": preferencePage("pref-both"),
    "Brain/retired/ret-both.md": preferencePage("ret-both", { reserved: true }),
    [LOG_PAGE]: "Text.\n",
  };
  for (const [rel, text] of Object.entries(pages)) {
    mkdirSync(join(f.vault, rel, ".."), { recursive: true });
    writeFileSync(join(f.vault, rel), text);
  }
  writeFileSync(join(base, "file.zip"), "");
  return f;
}

/** A count of its own for each source, since the answer masks the paths it names. */
const counts = new Map<string, number>();
const countOf = (name: string): number => {
  if (!counts.has(name)) counts.set(name, 1000 + counts.size);
  return counts.get(name)!;
};

/** An entry of one lane: how it is written with a source, and the call that lists it. */
interface Lane {
  readonly write: (f: ReachLogFixture, name: string, source: string) => void;
  readonly tool: string;
  readonly args: Record<string, unknown>;
  /** What the answer holds for an entry it lists. */
  readonly listed: (name: string) => string;
}

const yesterday = (): string => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

function lanePage(f: ReachLogFixture, rel: string, fields: ReadonlyArray<string>): void {
  const path = join(f.vault, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, ["---", ...fields, "---", "", "Text.", ""].join("\n"));
}

const LANES: Readonly<Record<string, Lane>> = {
  "a generation report": {
    write: (f, name, source) =>
      void appendContinuityRecord(f.vault, {
        kind: "generation_report",
        createdAt: yesterday(),
        sourceRefs: [{ id: source }],
        payload: { handoff: { kind: "context_pack", ref: `<${name}>` }, agent: "tester" },
      }),
    tool: "brain_generation_reports",
    args: { action: "list", limit: 200 },
    listed: (name) => `<${name}>`,
  },
  "a captured commitment": {
    write: (f, name, source) =>
      void appendContinuityRecord(f.vault, {
        kind: "pre_compact_extract",
        createdAt: yesterday(),
        sourceRefs: [{ id: source }],
        payload: { extract_type: "commitment", text: `<${name}>` },
      }),
    tool: "brain_foresight",
    args: {},
    listed: (name) => `<${name}>`,
  },
  "a pledge": {
    write: (f, name, source) =>
      lanePage(f, `Brain/pledges/${name}.md`, [
        "kind: brain-pledge",
        `title: "<${name}>"`,
        "due: 2099-01-01",
        "created_at: 2026-06-02T12:30:00Z",
        `source: ${JSON.stringify(source)}`,
        'evidence: ["Text."]',
        "promised_to: []",
        "agent: tester",
      ]),
    tool: "brain_pledge",
    args: { operation: "list" },
    listed: (name) => `<${name}>`,
  },
  "a run that dropped repeats": {
    write: (f, name, source) =>
      void emitIngestDedupReport(f.vault, {
        surface: "scan_inline",
        sources: [{ ref: source, exactDeduped: countOf(name) }],
      }),
    tool: "brain_analytics",
    args: { view: "dedup" },
    listed: (name) => `"exact_deduped":${countOf(name)}`,
  },
  "a tension": {
    write: (f, name, source) =>
      lanePage(f, `Brain/tensions/tension-${name}.md`, [
        "type: tension",
        `id: tension-${name}`,
        "_status: open",
        `subject_a: ${JSON.stringify(source)}`,
        "subject_b: Notes/open.md",
        'subject: "text"',
        "stance_a: positive",
        "stance_b: negative",
        "detected_count: 1",
        "created_at: 2026-06-02T12:30:00Z",
        "detected_at: 2026-06-02T12:30:00Z",
      ]),
    tool: "brain_tension",
    args: { action: "list" },
    listed: (name) => `"tension-${name}"`,
  },
};

const CLOSED = "Notes/closed.md";
const RETIRED = "Brain/preferences/pref-closed.md";

const WITHHELD = (vault: string): Readonly<Record<string, string>> => ({
  page: CLOSED,
  absolute: join(vault, CLOSED),
  range: `${CLOSED}:10-20`,
  line: `${CLOSED}:3`,
  "range-no-extension": "Notes/closed:3",
  "range-link": `[[${CLOSED}:10-20]]`,
  "range-link-label": "[[Notes/closed:3|the note]]",
  "range-absolute": `${join(vault, CLOSED)}:10-20`,
  "range-dotted": `./${CLOSED}:3`,
  "range-letters": `${CLOSED}:L55-L72`,
  "range-letters-link": `[[${CLOSED}:L55]]`,
  "range-column": `${CLOSED}:3:5`,
  slash: `${CLOSED}/`,
  below: `${CLOSED}/part`,
  embedded: "![[Notes/closed]]",
  markdown: `[the note](${CLOSED})`,
  "markdown-image": `![the note](<${CLOSED}> "Title")`,
  "markdown-escaped": "[the note](./Notes%2Fclosed.md#part)",
  "markdown-title": `[the note](${CLOSED} 'Title')`,
  "markdown-parentheses": "[the note](Notes/paper (1).md)",
  "markdown-parentheses-end": "[the note](Notes/paper (1))",
  "markdown-angle": "[the note](<Notes/paper (1).md>)",
  "markdown-parentheses-open": "[the note](Notes/paper (2.md)",
  "markdown-parentheses-after": "[the note](Notes/paper (1).md) (new)",
  "markdown-title-parenthesis": `[the note](${CLOSED} "a) b")`,
  "markdown-title-quotes": `[the note](Notes/the 'big' plan.md "Title")`,
  "markdown-title-last": "[the note](Notes/the 'big' plan.md (Title))",
  "markdown-label": `[the [note]](${CLOSED})`,
  "markdown-label-image": `[![the note](a.png)](${CLOSED})`,
  "markdown-second": `[one](Notes/open.md) and [two](${CLOSED})`,
  "link-before-markdown": `[[${CLOSED}:3]] see [one](Notes/open.md)`,
  "embedded-before-markdown": "![[Notes/closed]] see [one](Notes/open.md)",
  "link-second": "[[Notes/open]] and [[Notes/closed]]",
  "markdown-escaped-hash": "[the note](Notes/part%231.md)",
  backslash: "Notes\\closed.md",
  retired: RETIRED,
  "retired-beside-its-page": "Brain/preferences/pref-both.md",
  "retired-id": "pref-closed",
  "retired-file": "pref-closed.md",
  "retired-link": "[[pref-closed]]",
  "retired-embedded": "![[pref-closed]]",
  "retired-range": `${RETIRED}:3-4`,
  "retired-range-link": `[[${RETIRED}:3]]`,
  "retired-range-absolute": `${join(vault, RETIRED)}:3`,
  "retired-backslash": "Brain\\preferences\\pref-closed.md",
  "signal-moved": "Brain/inbox/sig-2026-06-01-closed.md",
  "signal-id": "sig-2026-06-01-closed",
  "signal-file": "sig-2026-06-01-closed.md",
  "signal-link": "[[Brain/inbox/sig-2026-06-01-closed.md:3]]",
  log: LOG_PAGE,
  "log-range": `${LOG_PAGE}:3`,
  "log-range-link": `[[${LOG_PAGE}:3-4]]`,
  "log-range-absolute": `${join(vault, LOG_PAGE)}:3`,
});

/** Withheld too: each has the form of a page, and the page is not there. */
const GONE: Readonly<Record<string, string>> = {
  gone: "Notes/gone.md:3",
  "gone-file": "Notes/plan.canvas",
  "gone-rule": "pref-gone",
  "signal-gone": "Brain/inbox/sig-2026-06-01-gone.md",
  "gone-second": "[[Notes/open]] and [two](Notes/gone.md)",
  "gone-bracket": "[[Notes/gone [1].md]]",
};

const SHOWN = (vault: string): Readonly<Record<string, string>> => ({
  page: "Notes/open.md",
  range: "Notes/open.md:10-20",
  "range-link": "[[Notes/open.md:3]]",
  "range-absolute": `${join(vault, "Notes/open.md")}:3`,
  slash: "Notes/open.md/",
  embedded: "![[Notes/open]]",
  markdown: "[the note](Notes/open.md)",
  "markdown-title": "[the note](Notes/open.md 'Title')",
  "markdown-title-parentheses": "[the note](Notes/open.md (Title))",
  "markdown-several": '[one](Notes/open.md "Title") and [[Notes/open]] (new)',
  "markdown-other-copy": "[the note](Notes/closed (3).md)",
  "markdown-broken": "[the note](Notes/100%.md)",
  backslash: "Notes\\open.md",
  retired: "Brain/preferences/pref-open.md",
  "retired-file": "pref-open.md",
  "retired-range": "[[pref-open:3]]",
  "signal-moved": "Brain/inbox/sig-2026-06-01-open.md",
  "below-outside": join(vault, "../file.zip/main.ts"),
  repository: join(vault, "../repo/src/main.ts:120-145"),
  address: "https://example.com/a/b.md:3",
  session: "session-2026-06-01:12",
  "address-link": "see [the page](https://example.com/a.md) of Notes",
  "file-link": "[the code](/srv/repo/a.ts) and (b.md)",
  long: "s".repeat(300),
  "long-outside": join(vault, "..", "s".repeat(300)),
});

/** The shown sources that name no page, which a subject of a tension has to. */
const PAGELESS = new Set(
  [
    "below-outside",
    "repository",
    "address",
    "address-link",
    "file-link",
    "session",
    "long",
    "long-outside",
  ].map((name) => `s-${name}`),
);

/** A list the tools give holds 20 items at most, so the sources go in parts. */
const PART = 15;

describe.each(Object.entries(LANES))("%s", (lane, { write, tool, args, listed }) => {
  test("is judged by the page its source names, in every spelling", async () => {
    const names = Object.keys({ ...WITHHELD(""), ...GONE }).map((name) => `w-${name}`);
    names.push(...Object.keys(SHOWN("")).map((name) => `s-${name}`));
    const seen = { remote: [] as string[], local: [] as string[] };
    for (let from = 0; from < names.length; from += PART) {
      const f = vaultOfSources();
      const part = names.slice(from, from + PART);
      for (const name of part) {
        const sources = name.startsWith("w-") ? { ...WITHHELD(f.vault), ...GONE } : SHOWN(f.vault);
        write(f, name, sources[name.slice(2)]!);
      }
      const remote = await toolAnswer(f, tool, args);
      const local = await toolAnswer(f, tool, args, true);
      seen.remote.push(...part.filter((name) => remote.includes(listed(name))));
      seen.local.push(...part.filter((name) => local.includes(listed(name))));
    }
    expect(seen.remote).toEqual(
      names.filter(
        (name) => name.startsWith("s-") && !(lane === "a tension" && PAGELESS.has(name)),
      ),
    );
    expect(seen.local).toEqual(names);
  });
});

test("a pledge whose source names a page with a bracket in its name is judged by it", async () => {
  const f = vaultOfSources();
  const { write, tool, args, listed } = LANES["a pledge"]!;
  write(f, "bracket", "[[Notes/list [1].md]]");
  expect(await toolAnswer(f, tool, args)).not.toContain(listed("bracket"));
  expect(await toolAnswer(f, tool, args, true)).toContain(listed("bracket"));
});

test("a log page is withheld by its real place when the log folder is a link", async () => {
  const f = vaultOfSources();
  renameSync(join(f.vault, "Brain/log"), join(f.vault, "Notes/log"));
  symlinkSync(join(f.vault, "Notes/log"), join(f.vault, "Brain/log"), "junction");
  // A second link to the folder does not hide that its pages are the log.
  symlinkSync(join(f.vault, "Notes/log"), join(f.vault, "Brain/archive"), "junction");
  symlinkSync(join(f.vault, "Notes/log"), join(f.base, "log-alias"), "junction");
  writeFileSync(join(f.vault, "Notes/log-notes.md"), notePage("Text."));
  const { write, tool, args, listed } = LANES["a generation report"]!;
  const sources = {
    log: LOG_PAGE,
    place: "Notes/log/2026-06-01.md",
    "place-link": "[[Notes/log/2026-06-01]]",
    alias: join(f.base, "log-alias/2026-06-01.md"),
    archive: "Brain/archive/2026-06-01.md",
    beside: "Notes/log-notes.md",
  };
  for (const [name, source] of Object.entries(sources)) write(f, name, source);
  const remote = await toolAnswer(f, tool, args);
  const local = await toolAnswer(f, tool, args, true);
  const names = Object.keys(sources);
  expect(names.filter((name) => remote.includes(listed(name)))).toEqual(["beside"]);
  expect(names.filter((name) => local.includes(listed(name)))).toEqual(names);
});

describe("the looks at the disk", () => {
  /** How often each look was made while `run` ran. */
  async function looksOf(run: () => Promise<unknown>): Promise<Record<string, number>> {
    const names = ["realpathSync", "readFileSync", "openSync", "readdirSync", "lstatSync"] as const;
    const { native } = fs.realpathSync;
    const spies = names.map((name) => spyOn(fs, name));
    // The spy stands where the function was, so it has to carry its `native`.
    let asked = 0;
    fs.realpathSync.native = ((path: string) => {
      asked += 1;
      return native(path);
    }) as typeof native;
    try {
      await run();
      const counts = names.map((name, i) => [name, spies[i]!.mock.calls.length]);
      return { ...Object.fromEntries(counts), native: asked };
    } finally {
      for (const spy of spies) spy.mockRestore();
      fs.realpathSync.native = native;
    }
  }
  const { write, tool, args } = LANES["a generation report"]!;
  const measured = async (count: number, source: (i: number) => string) => {
    const f = vaultOfSources();
    for (let i = 0; i < count; i += 1) write(f, `r${i}`, source(i));
    await toolAnswer(f, tool, { ...args, limit: 1 });
    return looksOf(() => toolAnswer(f, tool, { ...args, limit: 1 }));
  };

  test("the same sources cost the same, however many reports name them", async () => {
    const SOURCES = ["Notes/open.md", "[[Notes/open]]", "pref-open", "session-1", "Notes/gone.md"];
    const source = (i: number): string => SOURCES[i % SOURCES.length]!;
    const few = await measured(10, source);
    expect(await measured(60, source)).toEqual(few);
  });

  test("the state of the store and the folders is worked out once for all sources", async () => {
    const few = await measured(10, (i) => `session-${i}`);
    const many = await measured(60, (i) => `session-${i}`);
    for (const look of ["realpathSync", "openSync", "readdirSync"]) {
      expect([look, many[look]]).toEqual([look, few[look]]);
    }
    // What is left is the look for the page each new source may stand for.
    for (const look of ["readFileSync", "lstatSync"]) {
      expect(many[look]! - few[look]!).toBeLessThanOrEqual(50 * 6);
    }
    // Where a name leads is asked of the disk only for one that is there.
    expect(many["native"]).toBe(few["native"]!);
  });
});
