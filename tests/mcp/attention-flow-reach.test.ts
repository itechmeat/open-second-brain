/**
 * Below local reach an attention flow and the re-ingest summary answer as
 * if the private pages were absent: whole answers are compared.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { emitIngestDedupReport } from "../../src/core/audit/dedup-telemetry.ts";
import {
  notePage,
  type Pages,
  preferencePage,
  PRIVATE_LINE,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";

const flowPage = (id: string, reserved = false): string =>
  [
    "---",
    "kind: brain-attention-flow",
    `id: ${id}`,
    `title: Flow ${id}`,
    ...(reserved ? [PRIVATE_LINE] : []),
    "actions: [open_proposals, active_procedures, standing_query]",
    "standing_queries: [writing]",
    "status: active",
    "---",
    "",
    "Body.",
    "",
  ].join("\n");

const proposalPage = (slug: string, reserved = false): string =>
  [
    "---",
    "kind: brain-skill-proposal",
    `id: prop-${slug}`,
    `slug: ${slug}`,
    ...(reserved ? [PRIVATE_LINE] : []),
    "status: pending",
    "pattern_kind: repeated",
    "---",
    "",
    "Body.",
    "",
  ].join("\n");

const scoped = (text: string): string => text.replace("tags: []", "tags: []\nscope: writing");

/** The procedure index over the pages `names`. */
const procedures = (...names: string[]): Pages => ({
  "Brain/procedural-memory/index.json": JSON.stringify({
    entries: names.map((name) => ({
      id: name,
      kind: "procedure",
      title: `Procedure ${name}`,
      sourcePath: `Notes/${name}.md`,
    })),
  }),
});

const FLOW = "Brain/attention/flows";
const PENDING = "Brain/skill-proposals/pending";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair;

beforeEach(() => {
  pair = privateEntryPair(
    {
      [`${FLOW}/standing.md`]: flowPage("standing"),
      [`${PENDING}/open-one.md`]: proposalPage("open-one"),
      "Brain/preferences/pref-open.md": scoped(preferencePage("pref-open")),
      "Notes/open.md": notePage("Open."),
      ...procedures("open"),
    },
    {
      [`${FLOW}/reserved.md`]: flowPage("reserved", true),
      [`${PENDING}/hidden-one.md`]: proposalPage("hidden-one", true),
      "Brain/preferences/pref-hidden.md": scoped(preferencePage("pref-hidden", { reserved: true })),
      "Notes/hidden.md": notePage("Hidden.", { reserved: true }),
      ...procedures("open", "hidden"),
    },
  );
  const run = (vault: string, createdAt: string, sources: Record<string, number>): void => {
    const made = emitIngestDedupReport(vault, {
      surface: "scan_inline",
      sources: Object.entries(sources).map(([ref, exactDeduped]) => ({ ref, exactDeduped })),
      createdAt,
    });
    expect(made).not.toBeNull();
  };
  const at = "2026-06-01T00:00:00.000Z";
  run(pair.withEntry.vault, at, { "Notes/open.md": 2, "Notes/hidden.md": 5 });
  run(pair.withEntry.vault, "2026-06-02T00:00:00.000Z", { "Notes/hidden.md": 7 });
  run(pair.withoutEntry.vault, at, { "Notes/open.md": 2 });
});

afterEach(() => {
  pair.remove();
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const CALLS: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ["the flow list", "brain_analytics", { view: "attention_flows", operation: "list" }],
  [
    "an evaluated flow",
    "brain_analytics",
    { view: "attention_flows", operation: "evaluate", flow_id: "standing" },
  ],
  [
    "a rendered flow",
    "brain_analytics",
    { view: "attention_flows", operation: "render", flow_id: "standing" },
  ],
  ["the proposal list", "brain_skill_proposals", { operation: "list" }],
];

for (const [name, tool, args] of CALLS) {
  test(`${name} is the same with and without the private pages`, async () => {
    const answers = await remoteAnswers(pair, tool, args);
    expect(answers.withoutEntry).not.toContain("isError");
    expect(answers.withEntry).toBe(answers.withoutEntry);
  });

  test(`${name} still names them at local reach`, async () => {
    expect(await toolAnswer(pair.withEntry, tool, args, true)).toMatch(/hidden|reserved/);
  });
}

describe("the re-ingest summary", () => {
  const ask = async (fixture: PrivateEntryPair["withEntry"], local = false) =>
    JSON.parse(await toolAnswer(fixture, "brain_analytics", { view: "dedup" }, local)) as Record<
      string,
      unknown
    >;

  test("counts the readable notes alone and says that it is not exact", async () => {
    const { totals_exact: exact, ...withEntry } = await ask(pair.withEntry);
    const { totals_exact: complete, ...withoutEntry } = await ask(pair.withoutEntry);
    expect(withEntry).toEqual(withoutEntry);
    expect([exact, complete]).toEqual([false, true]);
    expect(JSON.stringify(await ask(pair.withEntry, true))).toContain("Notes/hidden.md");
  });

  test("a run over private notes alone leaves no mark", async () => {
    emitIngestDedupReport(pair.withoutEntry.vault, {
      surface: "scan_inline",
      sources: [{ ref: "Notes/open.md", exactDeduped: 1 }],
      createdAt: "2026-06-04T00:00:00.000Z",
    });
    emitIngestDedupReport(pair.withEntry.vault, {
      surface: "scan_inline",
      sources: [{ ref: "Notes/open.md", exactDeduped: 1 }],
      createdAt: "2026-06-04T00:00:00.000Z",
    });
    const args = { view: "dedup", since: "2026-06-02T00:00:00.000Z" };
    const remote = await remoteAnswers(pair, "brain_analytics", args);
    expect(remote.withEntry).toBe(remote.withoutEntry);
    expect(remote.withEntry).toContain('"totals_exact":true');
  });

  test("a source whose note is gone is withheld, one that names no note is counted", async () => {
    emitIngestDedupReport(pair.withoutEntry.vault, {
      surface: "scan_inline",
      sources: [
        { ref: "Notes/gone.md", exactDeduped: 3 },
        { ref: "session-7f3a", exactDeduped: 4 },
      ],
      createdAt: "2026-06-03T00:00:00.000Z",
    });
    const remote = await ask(pair.withoutEntry);
    expect(remote).toMatchObject({
      total_records: 2,
      total_exact_deduped: 6,
      totals_exact: false,
    });
    expect(JSON.stringify(remote)).toContain("session-7f3a");
    expect(JSON.stringify(remote)).not.toContain("Notes/gone.md");
    expect(JSON.stringify(await ask(pair.withoutEntry, true))).toContain("Notes/gone.md");
  });
});

test("a private flow is unknown to a remote caller", async () => {
  const ask = (fixture: PrivateEntryPair["withEntry"]): Promise<string> =>
    toolAnswer(fixture, "brain_analytics", {
      view: "attention_flows",
      operation: "evaluate",
      flow_id: "reserved",
    }).catch((error: Error) => error.message);
  const answer = await ask(pair.withoutEntry);
  expect(answer).toContain("not found");
  expect(await ask(pair.withEntry)).toBe(answer);
});
