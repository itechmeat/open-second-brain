/**
 * Lane entries that are readable themselves and name a page reserved
 * afterwards: a pledge that quotes it or is promised to it, a tension
 * between two notes, an open question, a captured commitment and a
 * generation report. Below local reach each answers without it, and local
 * reach keeps it.
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { basename, join } from "node:path";

import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { appendLogEvent } from "../../src/core/brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/brain/types.ts";
import {
  notePage,
  personPage,
  preferencePage,
  PRIVATE_LINE,
  type PrivateEntryPair,
  privateEntryPair,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import type { ReachLogFixture } from "../helpers/reach-log-fixture.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

type Args = Record<string, unknown>;

/** The answer or the refusal, whichever the tool gave. */
const answerOf = (f: ReachLogFixture, tool: string, args: Args, local = false): Promise<string> =>
  toolAnswer(f, tool, args, local).catch((error: Error) => `refused: ${error.message}`);

/** Reserve a page that was readable when the entries naming it were written. */
function reserve(f: ReachLogFixture, rel: string): void {
  const path = join(f.vault, rel);
  const text = readFileSync(path, "utf8");
  const reserved = text.startsWith("---\n")
    ? text.replace("---\n", `---\n${PRIVATE_LINE}\n`)
    : `---\n${PRIVATE_LINE}\n---\n${text}`;
  writeFileSync(path, reserved);
}

const pledge = (title: string, source: string, evidence: string, to: ReadonlyArray<string>) =>
  [
    "---",
    "kind: brain-pledge",
    `title: ${title}`,
    "due: 2099-01-01",
    "created_at: 2026-06-02T12:30:00Z",
    `source: ${source}`,
    `evidence: [${JSON.stringify(evidence)}]`,
    `promised_to: [${to.join(", ")}]`,
    "agent: tester",
    "---",
    "",
    title,
    "",
  ].join("\n");

const DAY_MS = 24 * 60 * 60 * 1000;
const yesterday = (): string => new Date(Date.now() - DAY_MS).toISOString();

describe("a pledge and the pages it names", () => {
  const QUOTE = "The closed quote about the merger";
  const quoting = {
    "Brain/pledges/send-recap.md": pledge("Send recap", "Notes/closed.md", QUOTE, []),
  };
  const calls: ReadonlyArray<Args> = [
    { operation: "list" },
    { operation: "show", slug: "send-recap" },
    { operation: "fulfill", slug: "send-recap" },
    { operation: "remove", slug: "send-recap" },
  ];

  test.each(calls)("%o: one that quotes a page reserved since is absent", async (args) => {
    pair = privateEntryPair({}, { "Notes/closed.md": notePage(QUOTE), ...quoting });
    const path = join(pair.withEntry.vault, "Brain/pledges/send-recap.md");
    const before = readFileSync(path, "utf8");
    expect(await answerOf(pair.withEntry, "brain_pledge", args, true)).toContain("send-recap");
    writeFileSync(path, before);
    reserve(pair.withEntry, "Notes/closed.md");
    expect(await answerOf(pair.withEntry, "brain_pledge", args)).toBe(
      await answerOf(pair.withoutEntry, "brain_pledge", args),
    );
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  test.each([
    ["Notes/closed", "Notes/closed.md"],
    ['"[[Notes/closed.md]]"', "Notes/closed.md"],
    ['"[[closed]]"', "closed.md"],
  ])("a source spelled %s names the page %s", async (source, rel) => {
    const spelled = { "Brain/pledges/send-recap.md": pledge("Send recap", source, QUOTE, []) };
    pair = privateEntryPair({}, { [rel]: notePage(QUOTE), ...spelled });
    const args = { operation: "list" };
    expect(await answerOf(pair.withEntry, "brain_pledge", args)).toContain("send-recap");
    reserve(pair.withEntry, rel);
    expect(await answerOf(pair.withEntry, "brain_pledge", args)).not.toContain("send-recap");
  });

  test("the today view leaves it out too", async () => {
    pair = privateEntryPair({}, { "Notes/closed.md": notePage(QUOTE), ...quoting });
    const args = { view: "today" };
    expect(await answerOf(pair.withEntry, "brain_brief", args)).toContain("Send recap");
    reserve(pair.withEntry, "Notes/closed.md");
    expect(await answerOf(pair.withEntry, "brain_brief", args)).not.toContain("Send recap");
    expect(await answerOf(pair.withEntry, "brain_brief", args, true)).toContain("Send recap");
  });

  test("one whose source is gone stays", async () => {
    pair = privateEntryPair({}, quoting);
    expect(await answerOf(pair.withEntry, "brain_pledge", { operation: "list" })).toContain(
      "send-recap",
    );
  });

  test("a reserved entity is not named as the counterparty", async () => {
    pair = privateEntryPair(
      {},
      {
        "Notes/open.md": notePage("An open quote"),
        "Brain/entities/people/ent-closed.md": personPage("ent-closed", "Closed Person", {
          reserved: true,
        }),
        "Brain/entities/people/ent-open.md": personPage("ent-open", "Open Person"),
        "Brain/pledges/send-recap.md": pledge("Send recap", "Notes/open.md", "An open quote", [
          "ent-closed",
          "ent-open",
        ]),
      },
    );
    for (const args of calls.slice(0, 2)) {
      const remote = await answerOf(pair.withEntry, "brain_pledge", args);
      expect(remote).toContain("ent-open");
      expect(remote).not.toContain("ent-closed");
      expect(await answerOf(pair.withEntry, "brain_pledge", args, true)).toContain("ent-closed");
    }
  });
});

describe("a tension and the notes it quotes", () => {
  const withId = (id: string | null, body: string): string =>
    id === null ? `${body}\n` : `---\nid: ${id}\n---\n${body}\n`;

  test.each([
    ["by path", null],
    ["by the id it declares", "note-closed"],
  ])("a note named %s and reserved since takes the tension with it", async (_how, id) => {
    pair = privateEntryPair(
      {},
      {
        "Notes/closed.md": withId(id, "Always indent source files with tabs."),
        "Notes/open.md": "Never indent source files with tabs.\n",
      },
    );
    const f = pair.withEntry;
    appendFileSync(join(f.vault, "Brain/_brain.yaml"), "\nnotes:\n  read_paths:\n    - Notes\n");
    const detected = JSON.parse(await answerOf(f, "brain_tension", { action: "detect" }, true)) as {
      tensions: ReadonlyArray<{ slug: string }>;
    };
    const slug = detected.tensions[0]!.slug;
    const topic = "indent source files with tabs";
    expect(await answerOf(f, "brain_tension", { action: "list" })).toContain(slug);
    expect(await answerOf(f, "brain_design_note", { topic })).toContain(slug);

    reserve(f, "Notes/closed.md");
    expect(await answerOf(f, "brain_tension", { action: "list" })).not.toContain(slug);
    expect(await answerOf(f, "brain_design_note", { topic })).not.toContain(slug);
    for (const action of ["show", "confirm", "dismiss", "resolve"]) {
      expect(await answerOf(f, "brain_tension", { action, slug })).toContain(`no tension: ${slug}`);
    }
    expect(await answerOf(f, "brain_tension", { action: "show", slug }, true)).toContain("tabs");
  });
});

describe("a tension named by the ids its notes declare", () => {
  const declaring = (id: string, body: string): string => `---\nid: ${id}\n---\n${body}\n`;
  const detected = async (id: string): Promise<{ f: ReachLogFixture; slug: string }> => {
    pair = privateEntryPair(
      {},
      {
        "Notes/closed.md": declaring(id, "Always indent source files with tabs."),
        "Notes/open.md": declaring("note-open", "Never indent source files with tabs."),
      },
    );
    const f = pair.withEntry;
    appendFileSync(join(f.vault, "Brain/_brain.yaml"), "\nnotes:\n  read_paths:\n    - Notes\n");
    const found = JSON.parse(await answerOf(f, "brain_tension", { action: "detect" }, true)) as {
      tensions: ReadonlyArray<{ slug: string }>;
    };
    return { f, slug: found.tensions[0]!.slug };
  };
  const list = (f: ReachLogFixture): Promise<string> =>
    answerOf(f, "brain_tension", { action: "list" });

  test("an id that ends like a file name is looked up too", async () => {
    const { f, slug } = await detected("closed-note.md");
    expect(await list(f)).toContain(slug);
    reserve(f, "Notes/closed.md");
    expect(await list(f)).not.toContain(slug);
  });

  test("a note that left the configured folders keeps its id", async () => {
    const { f, slug } = await detected("note-closed");
    reserve(f, "Notes/closed.md");
    mkdirSync(join(f.vault, "Aside"));
    renameSync(join(f.vault, "Notes/closed.md"), join(f.vault, "Aside/closed.md"));
    expect(await list(f)).not.toContain(slug);
    expect(await answerOf(f, "brain_tension", { action: "list" }, true)).toContain(slug);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an id nothing declares waits for a folder no one can list",
    async () => {
      const { f, slug } = await detected("note-closed");
      rmSync(join(f.vault, "Notes/closed.md"));
      const shut = join(f.vault, "Shut");
      mkdirSync(shut);
      expect(await list(f)).toContain(slug);
      chmodSync(shut, 0);
      try {
        expect(await list(f)).not.toContain(slug);
      } finally {
        chmodSync(shut, 0o700);
      }
    },
  );

  test("a withheld note whose id was read hides no other tension", async () => {
    const { f, slug } = await detected("note-closed");
    rmSync(join(f.vault, "Notes/closed.md"));
    const aside =
      "---\nid: note-aside\nvisibility: [private]\nabout: >\n  Folded text.\n---\nText.\n";
    writeFileSync(join(f.vault, "Notes/aside.md"), aside);
    expect(await list(f)).toContain(slug);
  });

  test.skipIf(CHMOD_CANNOT_DENY).each(["note-closed", "closed-note.md"])(
    "the id %s nothing declares waits for a note no one can read",
    async (id) => {
      const { f, slug } = await detected(id);
      expect(await list(f)).toContain(slug);
      rmSync(join(f.vault, "Notes/closed.md"));
      expect(await list(f)).toContain(slug);
      writeFileSync(join(f.vault, "Notes/shut.md"), "Text.\n");
      chmodSync(join(f.vault, "Notes/shut.md"), 0);
      expect(await list(f)).not.toContain(slug);
      expect(await answerOf(f, "brain_tension", { action: "list" }, true)).toContain(slug);
    },
  );
});

test("an open question about a preference reserved since is no idea", async () => {
  pair = privateEntryPair(
    {},
    { "Brain/preferences/pref-closed.md": preferencePage("pref-closed") },
  );
  const f = pair.withEntry;
  appendLogEvent(
    f.vault,
    {
      timestamp: yesterday(),
      eventType: BRAIN_LOG_EVENT_KIND.reconcile,
      body: { topic: "closed", domain: "coding" },
    } as Parameters<typeof appendLogEvent>[1],
    { deviceId: "" },
  );
  const args = { cap: 50 };
  expect(await answerOf(f, "brain_idea_discovery", args)).toContain("closed");
  reserve(f, "Brain/preferences/pref-closed.md");
  expect(await answerOf(f, "brain_idea_discovery", args)).not.toContain("closed");
  expect(await answerOf(f, "brain_idea_discovery", args, true)).toContain("closed");
});

describe("a recorded source spelled as an id or a link", () => {
  const SPELLED = [
    ["a bare id", "pref-closed", "Brain/preferences/pref-closed.md"],
    ["a link with a label", "[[pref-closed|the rule]]", "Brain/preferences/pref-closed.md"],
    ["a path without its extension", "Notes/closed", "Notes/closed.md"],
    ["a link to a note", "[[Notes/closed]]", "Notes/closed.md"],
    [
      "a path that holds a character a reference ends at",
      "Notes/C# closed.md",
      "Notes/C# closed.md",
    ],
    ["the id a retired rule had", "pref-closed", "Brain/retired/ret-closed.md"],
    [
      "the page a retired rule had",
      "Brain/preferences/pref-closed.md",
      "Brain/retired/ret-closed.md",
    ],
    [
      "a link with a label and a reason",
      "[[pref-closed|the rule]] (repeated)",
      "Brain/retired/ret-closed.md",
    ],
    [
      "a heading of the page a retired rule had",
      "Brain/preferences/pref-closed.md#Raw",
      "Brain/retired/ret-closed.md",
    ],
  ] as const;
  const pageAt = (rel: string): string =>
    rel.startsWith("Notes/")
      ? notePage("Text.")
      : preferencePage(rel.includes("ret-") ? "ret-closed" : "pref-closed");

  test.each(SPELLED)("%s: no report and no commitment names it", async (_how, id, rel) => {
    pair = privateEntryPair({}, { [rel]: pageAt(rel) });
    const f = pair.withEntry;
    const calls = [
      ["generation_report", "brain_generation_reports", { action: "list" }],
      ["pre_compact_extract", "brain_foresight", {}],
    ] as const;
    for (const [kind, tool, args] of calls) {
      for (const [source, text] of [
        [id, "Close the merger"],
        ["Notes/gone.md", "Ship the parser"],
      ] as const) {
        appendContinuityRecord(f.vault, {
          kind,
          createdAt: yesterday(),
          sourceRefs: [{ id: source }],
          payload: {
            extract_type: "commitment",
            text,
            handoff: { kind: "context_pack", ref: text },
            agent: "tester",
          },
        });
      }
      expect(await answerOf(f, tool, args)).toContain("Close the merger");
    }
    reserve(f, rel);
    for (const [, tool, args] of calls) {
      const remote = await answerOf(f, tool, args);
      expect(remote).toContain("Ship the parser");
      expect(remote).not.toContain("Close the merger");
      expect(await answerOf(f, tool, args, true)).toContain("Close the merger");
    }
  });
});

test("a source outside the vault reserves nothing, a path of the vault is judged as its page", async () => {
  pair = privateEntryPair(
    {},
    {
      "Notes/open.md": notePage("Text."),
      "Notes/closed.md": notePage("Text."),
      "Brain/retired/ret-closed.md": preferencePage("ret-closed"),
    },
  );
  const f = pair.withEntry;
  const alias = join(f.base, "other-name");
  symlinkSync(f.vault, alias, "junction");
  const notes = join(f.base, "notes-elsewhere");
  mkdirSync(notes);
  writeFileSync(join(notes, "open.md"), notePage("Text."));
  writeFileSync(join(notes, "closed.md"), notePage("Text.", { reserved: true }));
  symlinkSync(notes, join(f.vault, "Linked"), "junction");
  mkdirSync(join(f.vault, "Brain/preferences"), { recursive: true });
  symlinkSync(join(f.vault, "Brain/preferences"), join(f.vault, "Rules"), "junction");
  symlinkSync(join(f.vault, "Notes"), join(f.base, "notes-alias"), "junction");
  const retired = "Brain/preferences/pref-closed.md";
  const shown = {
    repository: join(f.base, "repo/a.ts"),
    climbing: "../repo/a.ts",
    drive: "Q:\\repo\\a.ts",
    folder: "Notes",
    vault: f.vault,
    absolute: join(f.vault, "Notes/open.md"),
    aliased: join(alias, "Notes/open.md"),
    gone: join(alias, "Notes/gone.md"),
    dotted: "./Notes/open.md",
    "dotted-gone": "Notes/../Notes/gone.md",
    "dotted-link": "[[./Notes/open.md]]",
    "linked-folder": "Linked/open.md",
    "linked-folder-aliased": join(alias, "Linked/open.md"),
    "linked-folder-place": join(notes, "closed.md"),
  };
  const withheld = {
    absolute: join(f.vault, "Notes/closed.md"),
    aliased: join(alias, "Notes/closed.md"),
    climbing: `../${basename(f.vault)}/Notes/closed.md`,
    link: `[[${join(f.vault, "Notes/closed.md")}]]`,
    retired: join(f.vault, retired),
    "retired-aliased": join(alias, retired),
    dotted: "./Notes/closed.md",
    "dotted-inside": "Notes/./../Notes/closed",
    "dotted-link": `[[../${basename(f.vault)}/Notes/closed.md]]`,
    "retired-dotted": `./${retired}`,
    "retired-dotted-inside": `Notes/../${retired}`,
    "retired-dotted-link": `[[Notes/../${retired}|the rule]]`,
    "retired-linked": "Rules/pref-closed.md",
    "retired-linked-aliased": join(alias, "Rules/pref-closed.md"),
    "folder-aliased": join(f.base, "notes-alias/closed.md"),
    "linked-folder": "Linked/closed.md",
    "linked-folder-absolute": join(f.vault, "Linked/closed.md"),
    "linked-folder-aliased": join(alias, "Linked/closed.md"),
  };
  for (const [prefix, sources] of Object.entries({ shown, withheld })) {
    for (const [name, id] of Object.entries(sources)) {
      appendContinuityRecord(f.vault, {
        kind: "generation_report",
        createdAt: yesterday(),
        sourceRefs: [{ id }],
        payload: {
          handoff: { kind: "context_pack", ref: `${prefix}-${name}.` },
          agent: "tester",
        },
      });
    }
  }
  reserve(f, "Notes/closed.md");
  reserve(f, "Brain/retired/ret-closed.md");
  const remote = await answerOf(f, "brain_generation_reports", { action: "list" });
  const listed = [...remote.matchAll(/(?:shown|withheld)-[a-z-]+(?=\.)/gu)].map(([ref]) => ref);
  expect(listed.toSorted()).toEqual(
    Object.keys(shown)
      .map((name) => `shown-${name}`)
      .toSorted(),
  );
});

test("a commitment captured from a page reserved since is not foreseen", async () => {
  pair = privateEntryPair({}, { "Notes/closed.md": notePage("Text.") });
  const f = pair.withEntry;
  for (const [path, text] of [
    ["Notes/closed.md", "Close the merger"],
    ["Notes/gone.md", "Ship the parser"],
  ] as const) {
    appendContinuityRecord(f.vault, {
      kind: "pre_compact_extract",
      createdAt: yesterday(),
      sourceRefs: [{ id: path }],
      payload: { extract_type: "commitment", text },
    });
  }
  expect(await answerOf(f, "brain_foresight", {})).toContain("Close the merger");
  reserve(f, "Notes/closed.md");
  const remote = await answerOf(f, "brain_foresight", {});
  expect(remote).toContain("Ship the parser");
  expect(remote).not.toContain("Close the merger");
  expect(await answerOf(f, "brain_foresight", {}, true)).toContain("Close the merger");
});

describe("a generation report", () => {
  const report = (f: ReachLogFixture, ref: string, extra: Args = {}): void => {
    appendContinuityRecord(f.vault, {
      kind: "generation_report",
      createdAt: "2026-06-02T12:30:00Z",
      sourceRefs: [{ id: ref }, { id: "page", path: `Notes/${ref}.md` }],
      payload: { handoff: { kind: "write_session", ref }, agent: "tester" },
      ...extra,
    });
  };

  test.each(["list", "summary"])("%s leaves out what names a reserved page", async (action) => {
    pair = privateEntryPair(
      { "Notes/open.md": notePage("Text.") },
      { "Notes/closed.md": notePage("Text.", { reserved: true }) },
    );
    for (const f of [pair.withEntry, pair.withoutEntry]) report(f, "open");
    report(pair.withEntry, "closed");
    report(pair.withEntry, "flagged", { private: true });
    const remote = await answerOf(pair.withEntry, "brain_generation_reports", { action });
    expect(remote).toBe(await answerOf(pair.withoutEntry, "brain_generation_reports", { action }));
    expect(remote).toContain("Notes/open.md");
    const local = await answerOf(pair.withEntry, "brain_generation_reports", { action }, true);
    expect(local).toContain("Notes/closed.md");
    expect(local).toContain("Notes/flagged.md");
  });
});
