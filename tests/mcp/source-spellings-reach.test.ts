/**
 * The source an entry quotes, in every spelling a writer may have used.
 * Below local reach the page a spelling resolves to decides, and a page of
 * the brain that is gone takes the entry with it; a source that names no
 * page of the brain hides nothing, whatever it looks like.
 */

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

import { emitIngestDedupReport } from "../../src/core/audit/dedup-telemetry.ts";
import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { lanePlaceOf } from "../../src/core/store/lane-paths.ts";
import { LANE_ENTRY_KIND } from "../../src/core/store/lane-records.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { makeLaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import {
  notePage,
  preferencePage,
  PRIVATE_LINE,
  type PrivateEntryPair,
  privateEntryPair,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import type { ReachLogFixture } from "../helpers/reach-log-fixture.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;
afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

type Ref = { readonly id: string; readonly kind?: string; readonly type?: string };

/** One report per source; the marker of each source the caller is shown. */
async function shownOf(f: ReachLogFixture, refs: ReadonlyArray<Ref>, local = false) {
  const text = await toolAnswer(
    f,
    "brain_generation_reports",
    { action: "list", limit: 200 },
    local,
  );
  return refs.filter((_, n) => text.includes(`"case-${n}-"`)).map((ref) => ref.id);
}

function record(f: ReachLogFixture, refs: ReadonlyArray<Ref>): void {
  for (const [n, ref] of refs.entries()) {
    appendContinuityRecord(f.vault, {
      kind: "generation_report",
      createdAt: "2026-06-02T12:30:00Z",
      sourceRefs: [ref],
      payload: { handoff: { kind: "write_session", ref: `case-${n}-` }, agent: "tester" },
    });
  }
}

const decisionPage = (reserved: boolean): string =>
  ["---", "kind: brain-decision", ...(reserved ? [PRIVATE_LINE] : []), "---", "", "Text.", ""].join(
    "\n",
  );

const spellings = (note: string, title: string, decision: string): ReadonlyArray<Ref> =>
  [
    `Notes/${note}`,
    `Notes/${note}.md`,
    `Notes/${note}.md#Heading`,
    `Notes/${note}.md|alias`,
    `[[Notes/${note}]]`,
    `[[Notes/${note}.md#H|a]]`,
    note,
    `[[${note}]]`,
    `[[${note}.md]]`,
    `[[${note.toUpperCase()}]]`,
    `[[${title}]]`,
    `Notes/${title}.md`,
    decision,
    `[[${decision}]]`,
    `[[${decision}|the choice]] (repeated)`,
    `Brain/decisions/${decision}`,
  ].map((id) => ({ id }));

const PAGES = (note: string, title: string, decision: string, reserved: boolean) => ({
  [`Notes/${note}.md`]: notePage("Text.", { reserved }),
  [`Notes/C# ${title}.md`]: notePage("Text.", { reserved }),
  [`Notes/${title}.md`]: notePage("Text.", { reserved }),
  [`Brain/decisions/${decision}.md`]: decisionPage(reserved),
});

/** The spellings that name the page only from where its vault lies. */
const absolute = (f: ReachLogFixture, rel: string): ReadonlyArray<Ref> => [
  { id: join(f.vault, rel) },
  { id: `../${basename(f.vault)}/${rel}` },
  { id: `[[${join(f.vault, rel)}]]` },
  { id: `./${rel}` },
  { id: `[[Notes/../${rel}|a]]` },
];

const HIDDEN = [
  ...spellings("live-priv", "Top priv", "decision-priv-key"),
  { id: "Notes/C# Top priv.md" },
];
const OPEN = [
  ...spellings("live-pub", "Top pub", "decision-pub-key"),
  { id: "Notes/C# Top pub.md" },
];

describe("the page a source resolves to decides, whatever its spelling", () => {
  test("a private page hides the entry, a public one does not", async () => {
    pair = privateEntryPair(
      PAGES("live-pub", "Top pub", "decision-pub-key", false),
      PAGES("live-priv", "Top priv", "decision-priv-key", true),
    );
    const f = pair.withEntry;
    const open = [...OPEN, ...absolute(f, "Notes/live-pub.md")];
    const refs = [...HIDDEN, ...absolute(f, "Notes/live-priv.md"), ...open];
    record(f, refs);
    expect(await shownOf(f, refs)).toEqual(open.map((ref) => ref.id));
    expect(await shownOf(pair.withEntry, refs, true)).toEqual(refs.map((ref) => ref.id));
  });

  test("a deleted private page still hides it, but for a bare word and a path that is no link", async () => {
    pair = privateEntryPair({}, PAGES("live-priv", "Top priv", "decision-priv-key", true));
    record(pair.withEntry, HIDDEN);
    for (const rel of Object.keys(PAGES("live-priv", "Top priv", "decision-priv-key", true))) {
      rmSync(join(pair.withEntry.vault, rel));
    }
    expect(await shownOf(pair.withEntry, HIDDEN)).toEqual(["Notes/live-priv", "live-priv"]);
  });

  test("a name several notes have is shown when all of them are", async () => {
    pair = privateEntryPair(
      { "Notes/plan.md": notePage("Text.") },
      { "Archive/plan.md": notePage("Text.", { reserved: true }) },
    );
    const refs = [{ id: "[[plan]]" }];
    for (const f of [pair.withEntry, pair.withoutEntry]) record(f, refs);
    expect(await shownOf(pair.withEntry, refs)).toEqual([]);
    expect(await shownOf(pair.withoutEntry, refs)).toEqual(["[[plan]]"]);
  });

  test("so is one of them that lies at the root of the vault", async () => {
    pair = privateEntryPair(
      { "plan.md": notePage("Text.") },
      { "Archive/plan.md": notePage("Text.", { reserved: true }) },
    );
    const names = [
      "[[plan]]",
      "[[Plan#Part]]",
      "[[plan.md]]",
      "[it](plan.md)",
      "[it](./plan.md)",
      "plan",
    ];
    // The path of the open page is that page alone.
    const paths = ["plan.md", "[[Archive/../plan]]"];
    const refs = [...names, ...paths].map((id) => ({ id }));
    for (const f of [pair.withEntry, pair.withoutEntry]) record(f, refs);
    expect(await shownOf(pair.withEntry, refs)).toEqual(paths);
    expect(await shownOf(pair.withoutEntry, refs)).toEqual([...names, ...paths]);
    expect(await shownOf(pair.withEntry, refs, true)).toEqual([...names, ...paths]);
  });

  test("a deleted note is not judged by a rule that shares its file name", async () => {
    pair = privateEntryPair({ "Brain/preferences/pref-tabs.md": preferencePage("pref-tabs") }, {});
    const f = pair.withEntry;
    const moved = [
      "Brain/inbox/pref-tabs.md",
      "Brain/retired/ret-tabs.md",
      join(f.vault, "Brain/retired/ret-tabs.md"),
      "pref-tabs",
    ];
    const refs = ["Notes/pref-tabs.md", ...moved].map((id) => ({ id }));
    record(f, refs);
    expect(await shownOf(f, refs)).toEqual(moved);
  });
});

test("a source under a link into the brain folder is judged where the link leads", async () => {
  pair = privateEntryPair(
    { "Notes/open.md": notePage("Text."), "Brain/log/2026-06-01.md": "Text.\n" },
    {},
  );
  const f = pair.withEntry;
  symlinkSync(join(f.vault, "Brain/log"), join(f.vault, "Diary"), "junction");
  if (!IS_WINDOWS) {
    symlinkSync(join(f.vault, "Brain/log/2026-06-01.md"), join(f.vault, "Notes/day.md"));
  }
  const refs = ["Diary/2026-06-01.md", "Diary/2026-06-01", "Notes/day.md", "Notes/open.md"].map(
    (id) => ({ id }),
  );
  record(f, refs);
  expect(await shownOf(f, refs)).toEqual(["Notes/open.md"]);
});

test("a source that names no page of the brain hides nothing", async () => {
  pair = privateEntryPair({ "Notes/open.md": notePage("Text.") }, {});
  const refs: ReadonlyArray<Ref> = [
    { id: "chat.md", kind: "session" },
    { id: "session.txt", kind: "session_import" },
    { id: "meeting.md", type: "session" },
    { id: "1..4", type: "turn_range" },
    { id: "Notes/draft.md", kind: "write_session" },
    { id: "session/abc.jsonl" },
    { id: "7f3a-uuid" },
    { id: "call with Ann w/ v2.0" },
    { id: "a call with Ann" },
    { id: "src/cli/main.ts" },
    { id: "src/cli/main.ts:12" },
    { id: "[[src/cli/main.ts:120-145]]" },
    { id: "~/work/repo/a.py" },
    { id: "/work/repo/a.py" },
    { id: "/work/repo/README.md" },
    { id: "../repo/README.md" },
    { id: "[[github.com/a/b]]" },
    { id: "example.com/notes/call.md" },
    { id: "https://example.com/call.md" },
    { id: "Notes/tabs-applied" },
    { id: "Notes" },
    { id: "src-main" },
    { id: "decision-tree" },
    { id: "ent-1" },
  ];
  record(pair.withEntry, refs);
  expect(await shownOf(pair.withEntry, refs)).toEqual(refs.map((ref) => ref.id));
});

const LABELS = [
  "session",
  "session_turn",
  "turn_range",
  "session_import",
  "session_lifecycle",
  "continuity_record",
  "write_session",
  "context_pack",
  "dream_stage",
];

describe("a loose spelling of a page that is there", () => {
  const loose = (f: ReachLogFixture, folder: string, note: string, rule: string) => {
    const path = `${folder}/sub/${note}`;
    const vault = basename(f.vault);
    return [
      path.toLowerCase(),
      path.toUpperCase(),
      `sub/${note}`,
      `/${path}.md`,
      `/${path}`,
      `~/${vault}/${path}.md`,
      `/Users/ann/${vault}/${path}.md`,
      `C:\\Users\\ann\\${vault}\\${path.replaceAll("/", "\\")}.md`,
      `file://${join(f.vault, path)}.md`,
      `file:///home/ann/${vault}/${encodeURIComponent(path)}.md`,
      `obsidian://open?vault=${vault}&file=${encodeURIComponent(path)}`,
      `obsidian://open?path=${encodeURIComponent(join(f.vault, path))}.md`,
      `obsidian://${`vault/${vault}`}/${path}`,
      encodeURIComponent(path),
      `${encodeURIComponent(path)}.md`,
      `${path}^b1`,
      `"${path}"`,
      `'${path}.md'`,
      `\u201c${path}\u201d`,
      `<${path}>`,
      `\`${path}.md\``,
      `${path}.md (lines 3-5)`,
      `${path}.md: 10`,
      `${path}.md, line 10`,
      `${path} (lines 3-5)`,
      `${path}: 10`,
      `PREF-${rule.toUpperCase()}`,
      `brain/retired/ret-${rule}`,
      `brain/preferences/pref-${rule}.md`,
      `./${path.toLowerCase()}`,
      `${encodeURIComponent(path)}.md %ZZ`,
      `note:${path}.md`,
      `source: ${path}`,
      `obsidian://adv-uri?vault=${vault}&filepath=${encodeURIComponent(path)}.md`,
      `(${path})`,
      `[${path}]`,
      `*${path}*`,
      `${path},`,
      `${path}.`,
      `@${path}`,
      `\u200b${path}\u200b`,
    ];
  };

  test("is judged by that page, with and without a label", async () => {
    pair = privateEntryPair(
      {
        "Notes/sub/Open.md": notePage("Text."),
        "Brain/retired/ret-open.md": preferencePage("ret-open"),
      },
      {
        "Notes/sub/Closed.md": notePage("Text.", { reserved: true }),
        "Brain/retired/ret-closed.md": preferencePage("ret-closed", { reserved: true }),
      },
    );
    const f = pair.withEntry;
    const closed = loose(f, "Notes", "Closed", "closed");
    // One whose path has another case is a page that is gone, unless it is labelled.
    const open = loose(f, "Notes", "Open", "open");
    const refs = [...closed, ...open].flatMap((id) => [{ id }, { id, kind: "session" }]);
    record(f, refs);
    const shown = await shownOf(f, refs);
    expect(shown.filter((id) => closed.includes(id))).toEqual([]);
    expect(open.filter((id) => !shown.includes(id))).toEqual([]);
    expect(await shownOf(f, refs, true)).toEqual(refs.map((ref) => ref.id));
  });

  test("is judged by that page when its own name holds what a place or a heading starts with", async () => {
    const names = ["C# notes", "plan (v2)", "a: b 3", "index", "log"];
    const at = (folder: string, reserved: boolean) =>
      Object.fromEntries(
        names.map((name) => [`${folder}/${name}.md`, notePage("Text.", { reserved })]),
      );
    // No colon in a file name of Windows.
    const kept = names.filter((name) => !IS_WINDOWS || !name.includes(":"));
    const pages = (folder: string, reserved: boolean) =>
      Object.fromEntries(
        Object.entries(at(folder, reserved)).filter(([rel]) => !IS_WINDOWS || !rel.includes(":")),
      );
    pair = privateEntryPair(pages("Open", false), pages("Closed", true));
    const f = pair.withEntry;
    const of = (folder: string) =>
      kept.flatMap((name) => [`/${folder}/${name}.md`, `${folder.toLowerCase()}/${name}`]);
    const refs = [...of("Closed"), ...of("Open")].map((id) => ({ id, kind: "session" }));
    record(f, refs);
    expect(await shownOf(f, refs)).toEqual(of("Open"));
  });

  test("is no word with a number beside it, but one with a place", async () => {
    pair = privateEntryPair({}, { "Notes/call.md": notePage("Text.", { reserved: true }) });
    const f = pair.withEntry;
    const refs = ["call (2)", "call (lines 3-5)", "Notes/call (2)"].map((id) => ({ id }));
    record(f, refs);
    expect(await shownOf(f, refs)).toEqual(["call (2)"]);
  });

  test("names no page of the web and no note another path only ends like", async () => {
    pair = privateEntryPair({}, { "Notes/closed.md": notePage("Text.", { reserved: true }) });
    const f = pair.withEntry;
    const refs = [
      `https://example.com/${basename(f.vault)}/Notes/closed.md`,
      "https://example.com/?file=Notes/closed.md",
      "session:closed",
      "/work/repo/Notes/closed.md",
      "Other/closed",
      "a call about closed",
    ].map((id) => ({ id }));
    record(f, refs);
    expect(await shownOf(f, refs)).toEqual(refs.map((ref) => ref.id));
  });
});

describe("a source longer than a path can be", () => {
  /** Far above what a linear reading takes on a slow machine, far below the square of the length. */
  const BOUND_MS = 5_000;
  const KB = 1024;
  const vault = (): ReachLogFixture => {
    pair = privateEntryPair(
      { "Notes/open.md": notePage("Text.") },
      { "Notes/closed.md": notePage("Text.", { reserved: true }) },
    );
    return pair.withEntry;
  };
  const listed = async (f: ReachLogFixture, refs: ReadonlyArray<Ref>): Promise<string[]> => {
    record(f, refs);
    const started = performance.now();
    const shown = await shownOf(f, refs);
    expect(performance.now() - started).toBeLessThan(BOUND_MS);
    return shown;
  };

  test.each([16 * KB, 48 * KB, KB * KB])("of %d characters is withheld in time", async (size) => {
    const f = vault();
    const runs = [" ", "/", '"', `${basename(f.vault)}/`, "%2F", "[[a]]", "](", "(", ":1"];
    const refs = runs.map((run) => ({
      id: `Notes/closed${run.repeat(Math.ceil(size / run.length))}x`,
      kind: "session",
    }));
    expect(await listed(f, refs)).toEqual([]);
  });

  test("is shown when no part of it can name a page", async () => {
    const f = vault();
    const refs = ["word ".repeat(KB), `https://example.com/?q=${"a".repeat(5 * KB)}`].map((id) => ({
      id,
    }));
    const hidden = [
      `${" ".repeat(5 * KB)}closed`,
      `closed.md ${"word ".repeat(KB)}`,
      `pref-${"a".repeat(5 * KB)}`,
    ].map((id) => ({ id }));
    expect(await listed(f, [...refs, ...hidden])).toEqual(refs.map((ref) => ref.id));
  });

  test("bounds the reading, which is linear below that length", async () => {
    const f = vault();
    const refs = [" ", '"'].flatMap((run) =>
      Array.from({ length: 95 }, (_, n) => ({ id: `a${n}${run.repeat(4000)}x` })),
    );
    expect(await listed(f, refs)).toEqual(refs.map((ref) => ref.id));
  });
});

describe("a label that names no page excuses only a page that is not there", () => {
  const PAGES_ASKED = ["Notes/closed.md", "Notes/open.md", "Notes/none.md"];
  const vault = (): ReachLogFixture => {
    pair = privateEntryPair(
      { "Notes/open.md": notePage("Text.") },
      { "Notes/closed.md": notePage("Text.", { reserved: true }) },
    );
    return pair.withEntry;
  };

  test("as the kind of a source", async () => {
    const f = vault();
    const refs = LABELS.flatMap((kind) => PAGES_ASKED.map((id) => ({ id, kind })));
    record(f, refs);
    expect(await shownOf(f, refs)).toEqual(
      LABELS.flatMap(() => ["Notes/open.md", "Notes/none.md"]),
    );
    expect(await shownOf(f, refs, true)).toEqual(refs.map((ref) => ref.id));
  });

  test("as the handoff of a report, in the list and in the summary", async () => {
    const f = vault();
    const tool = "brain_generation_reports";
    const handoffs = ["write_session", "context_pack", "dream_stage"].flatMap((handoff_kind) =>
      PAGES_ASKED.map((ref) => ({ handoff_kind, ref })),
    );
    for (const handoff of handoffs) {
      const args = { action: "record", enable: true, agent: "tester", prompt: "p", ...handoff };
      await toolAnswer(f, tool, args, true);
    }
    for (const [local, pages] of [
      [false, 2],
      [true, 3],
    ] as const) {
      const list = await toolAnswer(f, tool, { action: "list", limit: 50 }, local);
      expect(list.includes("Notes/closed.md")).toBe(local);
      expect(list).toContain("Notes/none.md");
      const summary = await toolAnswer(f, tool, { action: "summary" }, local);
      expect(JSON.parse(summary).by_handoff_kind).toEqual({
        context_pack: pages,
        dream_stage: pages,
        write_session: pages,
      });
    }
  });
});

test("a commitment captured from a session with a file name is foreseen", async () => {
  pair = privateEntryPair({}, {});
  const f = pair.withEntry;
  for (const session of ["meeting.md", "7f3a-uuid"]) {
    await toolAnswer(
      f,
      "brain_pre_compact_extract",
      { session_id: session, turn_start: "1", turn_end: "2", text: `Commitment: ship ${session}` },
      true,
    );
  }
  const remote = await toolAnswer(f, "brain_foresight", {});
  expect(remote).toContain("ship meeting.md");
  expect(remote).toContain("ship 7f3a-uuid");
});

test("the re-ingest count reads a source by its surface", async () => {
  pair = privateEntryPair({}, {});
  const f = pair.withEntry;
  for (const surface of ["session_import", "scan_inline"] as const) {
    emitIngestDedupReport(f.vault, {
      surface,
      sources: [{ ref: `${surface}.md`, exactDeduped: 3 }],
      createdAt: "2026-06-03T00:00:00.000Z",
    });
  }
  const remote = await toolAnswer(f, "brain_analytics", { view: "dedup" });
  expect(remote).toContain("session_import.md");
  expect(remote).not.toContain("scan_inline.md");
});

const pledge = (source: string): string =>
  [
    "---",
    "kind: brain-pledge",
    "title: Send recap",
    "due: 2099-01-01",
    "created_at: 2026-06-02T12:30:00Z",
    `source: ${JSON.stringify(source)}`,
    'evidence: ["The quote"]',
    "promised_to: []",
    "agent: tester",
    "---",
    "",
    "Send recap",
    "",
  ].join("\n");

test("a pledge whose source is a link follows the page the link names", async () => {
  pair = privateEntryPair(
    {
      "Notes/live-pub.md": notePage("The quote"),
      "Brain/pledges/open-pledge.md": pledge("[[Notes/live-pub.md#H|a]]"),
    },
    {
      "Notes/live-priv.md": notePage("The quote", { reserved: true }),
      "Brain/pledges/closed-link.md": pledge("[[Notes/live-priv.md#H|a]]"),
      "Brain/pledges/closed-name.md": pledge("[[live-priv]]"),
      "Brain/pledges/closed-path.md": pledge("Notes/live-priv"),
    },
  );
  const list = { operation: "list" };
  const remote = await toolAnswer(pair.withEntry, "brain_pledge", list);
  expect(remote).toContain("open-pledge");
  expect(remote).toBe(await toolAnswer(pair.withoutEntry, "brain_pledge", list));
  expect(await toolAnswer(pair.withEntry, "brain_pledge", list, true)).toContain("closed-path");
});

describe("a tension between two public notes stays", () => {
  const note = (id: string, body: string): string => `---\nid: ${id}\n---\n${body}\n`;
  const detected = async (id: string): Promise<ReachLogFixture> => {
    pair = privateEntryPair(
      {
        "Notes/one.md": note(id, "Always indent source files with tabs."),
        "Notes/two.md": note("note-b", "Never indent source files with tabs."),
      },
      {},
    );
    const f = pair.withEntry;
    setRoots(f, "Notes");
    await toolAnswer(f, "brain_tension", { action: "detect" }, true);
    return f;
  };
  const config = (f: ReachLogFixture): string => join(f.vault, "Brain/_brain.yaml");
  function setRoots(f: ReachLogFixture, root: string): void {
    const text = readFileSync(config(f), "utf8").replace(/\nnotes:\n[\s\S]*$/, "");
    writeFileSync(config(f), `${text}\nnotes:\n  read_paths:\n    - ${root}\n`);
  }
  const count = async (f: ReachLogFixture): Promise<number> =>
    JSON.parse(await toolAnswer(f, "brain_tension", { action: "list" })).tensions.length;

  test.each(["note-a", "sig-nal-a", "plan/v1.2", "chat.txt", "closed-note.md"])(
    "declared as %s",
    async (id) => {
      const f = await detected(id);
      expect(await count(f)).toBe(1);
      writeFileSync(
        join(f.vault, "Notes/one.md"),
        `---\nid: ${id}\n${PRIVATE_LINE}\n---\nAlways indent source files with tabs.\n`,
      );
      expect(await count(f)).toBe(0);
      rmSync(join(f.vault, "Notes/one.md"));
      expect(await count(f)).toBe(0);
    },
  );

  test("when the note folders changed since, until a note is reserved", async () => {
    const f = await detected("note-a");
    mkdirSync(join(f.vault, "Other"), { recursive: true });
    setRoots(f, "Other");
    expect(await count(f)).toBe(1);
    renameSync(join(f.vault, "Notes/one.md"), join(f.vault, "Notes/three.md"));
    expect(await count(f)).toBe(1);
    writeFileSync(
      join(f.vault, "Notes/three.md"),
      `---\nid: note-a\n${PRIVATE_LINE}\n---\nAlways indent.\n`,
    );
    expect(await count(f)).toBe(0);
  });
});

test("a server with no vault withholds what quotes a note and shows the rest", async () => {
  const lane = makeLaneEnv("no-vault");
  try {
    const sources = {
      "by-note": "Notes/a.md",
      "by-link": "[[a]]",
      "by-path": join(lane.env.storeRoot, "Notes/a.md"),
      "by-call": "a call with Ann",
      "by-address": "https://example.com/a.md",
    };
    for (const [slug, source] of Object.entries(sources)) {
      // In `shared`, as a machine that has the vault leaves it.
      appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-b" }), {
        partition: "shared",
        stream: "events",
        kind: LANE_ENTRY_KIND,
        agent: "o2b",
        body: {
          authority: "human",
          ...lanePlaceOf(`pledges/${slug}.md`)!,
          fields: {
            kind: "brain-pledge",
            title: slug,
            due: "2099-01-01",
            created_at: "2026-06-02T12:30:00Z",
            source,
            evidence: ["The quote"],
            promised_to: [],
            agent: "tester",
          },
          text: "Text.\n",
        },
      });
    }
    const ask = async (tool: string, args: Record<string, unknown>, local = false) => {
      const server = new MCPServer(
        { vault: null, configPath: lane.env.configPath },
        local ? { reach: TRANSPORT_REACH.local } : {},
      );
      return JSON.stringify(await server.callTool(tool, args));
    };
    const local = await ask("brain_pledge", { operation: "list" }, true);
    const remote = await ask("brain_pledge", { operation: "list" });
    for (const slug of Object.keys(sources)) expect(local).toContain(slug);
    for (const slug of ["by-call", "by-address"]) expect(remote).toContain(slug);
    for (const slug of ["by-note", "by-link", "by-path"]) expect(remote).not.toContain(slug);
    // The other readers of a recorded source need a vault at every reach.
    for (const [tool, args] of [
      ["brain_foresight", {}],
      ["brain_generation_reports", { action: "list" }],
      ["brain_analytics", { view: "dedup" }],
    ] as const) {
      const refusal = await ask(tool, args).catch((error: Error) => error.message);
      expect(refusal).toContain("needs a vault");
    }
  } finally {
    lane.cleanup();
  }
});

test("the folders are looked up once for all sources of a request", async () => {
  const looks = async (of: "all" | "native", sources: number): Promise<number> => {
    pair = privateEntryPair({ "Notes/open.md": notePage("Text.") }, {});
    const ids = Array.from({ length: sources }, (_, n) => [`pref-gone-${n}`, `Notes/n${n}.md`]);
    record(
      pair.withEntry,
      ids.flat().map((id) => ({ id })),
    );
    const spy = of === "all" ? spyOn(fs, "realpathSync") : spyOn(realpathSync, "native");
    try {
      await toolAnswer(pair.withEntry, "brain_generation_reports", { action: "list" });
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
      pair.remove();
    }
  };
  for (const of of ["all", "native"] as const) {
    const few = await looks(of, 2);
    expect(few).toBeGreaterThan(0);
    expect(await looks(of, 30)).toBe(few);
  }
});
