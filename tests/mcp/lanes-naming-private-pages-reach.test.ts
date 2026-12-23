/**
 * Lane entries that are readable themselves and name a page reserved
 * afterwards: a pledge that quotes it or is promised to it, a tension
 * between two notes, an open question, a captured commitment and a
 * generation report. Below local reach each answers without it, and local
 * reach keeps it. The same holds once the page is deleted or renamed: what
 * it said about its reservation is gone with it. A source that never names
 * a page reserves nothing.
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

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
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { seedPreference } from "../core/view/fixtures/seed.ts";
import { makeDreamReplayFixture } from "../helpers/dream-replay-fixtures.ts";
import { reachServer } from "../helpers/reach-log-fixture.ts";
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

/** What becomes of a reserved page: each takes the entries naming it with it. */
const FATES: ReadonlyArray<readonly [string, (f: ReachLogFixture, rel: string) => void]> = [
  ["reserved", () => {}],
  ["reserved and deleted", (f, rel) => rmSync(join(f.vault, rel))],
  [
    "reserved and renamed",
    (f, rel) => renameSync(join(f.vault, rel), join(f.vault, rel.replace(/\.md$/, "-moved.md"))),
  ],
];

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

  test("the today view leaves it out too", async () => {
    pair = privateEntryPair({}, { "Notes/closed.md": notePage(QUOTE), ...quoting });
    const args = { view: "today" };
    expect(await answerOf(pair.withEntry, "brain_brief", args)).toContain("Send recap");
    reserve(pair.withEntry, "Notes/closed.md");
    expect(await answerOf(pair.withEntry, "brain_brief", args)).not.toContain("Send recap");
    expect(await answerOf(pair.withEntry, "brain_brief", args, true)).toContain("Send recap");
  });

  test.each(FATES.slice(1))("one that quotes a page %s since is absent", async (_how, fate) => {
    pair = privateEntryPair({}, { "Notes/closed.md": notePage(QUOTE), ...quoting });
    reserve(pair.withEntry, "Notes/closed.md");
    fate(pair.withEntry, "Notes/closed.md");
    for (const args of calls) {
      expect(await answerOf(pair.withEntry, "brain_pledge", args)).toBe(
        await answerOf(pair.withoutEntry, "brain_pledge", args),
      );
    }
    const today = await answerOf(pair.withEntry, "brain_brief", { view: "today" });
    expect(today).not.toContain("Send recap");
    expect(await answerOf(pair.withEntry, "brain_pledge", calls[0]!, true)).toContain("send-recap");
  });

  test.each(["https://example.com/notes/call.md", "a call with Ann", "example.com/call.html"])(
    "one whose source is %s names no page and stays",
    async (source) => {
      const page = pledge("Send recap", JSON.stringify(source), QUOTE, []);
      pair = privateEntryPair({}, { "Brain/pledges/send-recap.md": page });
      const list = await answerOf(pair.withEntry, "brain_pledge", { operation: "list" });
      expect(list).toContain("send-recap");
    },
  );

  test("an entity reserved since is not named as the counterparty", async () => {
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

  test.each(
    FATES.flatMap(([how, fate]) => [
      ["by path", how, null, fate] as const,
      ["by the id it declares", how, "note-closed", fate] as const,
    ]),
  )("a note named %s and %s since takes the tension with it", async (_named, _how, id, fate) => {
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
    fate(f, "Notes/closed.md");
    expect(await answerOf(f, "brain_tension", { action: "list" })).not.toContain(slug);
    expect(await answerOf(f, "brain_design_note", { topic })).not.toContain(slug);
    for (const action of ["show", "confirm", "dismiss", "resolve"]) {
      expect(await answerOf(f, "brain_tension", { action, slug })).toContain(`no tension: ${slug}`);
    }
    expect(await answerOf(f, "brain_tension", { action: "show", slug }, true)).toContain("tabs");
  });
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

test.each(FATES)(
  "a commitment captured from a page %s since is not foreseen",
  async (_how, fate) => {
    pair = privateEntryPair({}, { "Notes/closed.md": notePage("Text.") });
    const f = pair.withEntry;
    for (const [path, text] of [
      ["Notes/closed.md", "Close the merger"],
      ["session-7f3a", "Ship the parser"],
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
    fate(f, "Notes/closed.md");
    const remote = await answerOf(f, "brain_foresight", {});
    expect(remote).toContain("Ship the parser");
    expect(remote).not.toContain("Close the merger");
    expect(await answerOf(f, "brain_foresight", {}, true)).toContain("Close the merger");
  },
);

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

  test("one that names a rule stays when the rule was retired and goes when it is deleted", async () => {
    const page = "Brain/preferences/pref-tabs.md";
    pair = privateEntryPair({}, { [page]: preferencePage("pref-tabs") });
    const f = pair.withEntry;
    for (const ref of [{ id: "pref-tabs" }, { id: "page", path: page }]) {
      appendContinuityRecord(f.vault, {
        kind: "generation_report",
        createdAt: "2026-06-02T12:30:00Z",
        sourceRefs: [ref],
        payload: { handoff: { kind: "write_session", ref: "s" }, agent: "tester" },
      });
    }
    const total = async (local = false): Promise<number> =>
      JSON.parse(await answerOf(f, "brain_generation_reports", { action: "list" }, local)).total;
    expect(await total()).toBe(2);
    mkdirSync(join(f.vault, "Brain/retired"), { recursive: true });
    renameSync(join(f.vault, page), join(f.vault, "Brain/retired/ret-tabs.md"));
    expect(await total()).toBe(2);
    reserve(f, "Brain/retired/ret-tabs.md");
    expect(await total()).toBe(0);
    rmSync(join(f.vault, "Brain/retired/ret-tabs.md"));
    expect(await total()).toBe(0);
    expect(await total(true)).toBe(2);
  });
});

test("on a machine that reads the store a rule is found by its record, not by a file", async () => {
  const fx = makeDreamReplayFixture();
  try {
    seedPreference(
      openStore({ root: fx.storeRoot, device: "dev-a" }),
      Date.parse("2026-05-01T00:00:00Z"),
      "pref-tabs",
      { slug: "tabs", topic: "tabs", principle: "Indent with tabs", status: "unconfirmed" },
    );
    for (const id of ["Brain/preferences/pref-tabs.md", "Brain/preferences/pref-gone.md"]) {
      appendContinuityRecord(fx.vault, {
        kind: "generation_report",
        createdAt: "2026-06-02T12:30:00Z",
        sourceRefs: [{ id }],
        payload: { handoff: { kind: "write_session", ref: "s" }, agent: "tester" },
      });
    }
    const list = async (reach?: typeof TRANSPORT_REACH.local): Promise<string> =>
      JSON.stringify(
        await reachServer(fx, reach).callTool("brain_generation_reports", { action: "list" }),
      );
    expect(await list()).toContain("pref-tabs.md");
    expect(await list()).not.toContain("pref-gone.md");
    expect(await list(TRANSPORT_REACH.local)).toContain("pref-gone.md");
  } finally {
    fx.cleanup();
  }
});
