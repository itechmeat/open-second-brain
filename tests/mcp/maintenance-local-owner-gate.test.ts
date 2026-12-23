/**
 * The surfaces of maintenance and diagnosis at local reach with the owner
 * gate on. A fault this machine does not show is never repaired, so what
 * they count, compare and measure is the whole brain, the pages another
 * owner keeps included. The surfaces that answer with what a page says
 * follow the gate.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { brainConfigPath } from "../../src/core/brain/paths.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/brain/types.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { readResource } from "../../src/mcp/resources.ts";
import {
  notePage,
  type Pages,
  personPage,
  preferencePage,
  type PrivateEntryPair,
  privateEntryPair,
  signalPage,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";
import type { ReachLogFixture } from "../helpers/reach-log-fixture.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const DAY_MS = 24 * 60 * 60 * 1000;
const OLD = "2026-01-01T00:00:00Z";
/** A page another owner keeps. */
const foreign = (text: string): string => text.replace("---\n", "---\nowner: someone-else\n");

/** One vault with the owner gate on and `theirs` kept by another owner, one with none of it. */
function gated(shared: Pages, theirs: Pages): ReachLogFixture {
  pair = privateEntryPair(
    shared,
    Object.fromEntries(Object.entries(theirs).map(([rel, text]) => [rel, foreign(text)])),
  );
  for (const { vault } of [pair.withEntry, pair.withoutEntry]) {
    const path = brainConfigPath(vault);
    writeFileSync(
      path,
      `${readFileSync(path, "utf8")}\nintegrity:\n  owner_scope_delivery: fail\n`,
    );
  }
  return pair.withEntry;
}
const local = (tool: string, args: Record<string, unknown> = {}): Promise<string> =>
  toolAnswer(pair!.withEntry, tool, args, true);

const claim = (agent: string, entity: string, value: string, source: string): string =>
  `${JSON.stringify({
    v: 1,
    ts: new Date(Date.now() - DAY_MS).toISOString(),
    agent,
    entity,
    aspect: "date",
    value,
    valueKind: "text",
    source,
  })}\n`;

const SIGNALS = {
  mine: { "Brain/inbox/sig-2026-01-01-a.md": signalPage("sig-2026-01-01-a", { createdAt: OLD }) },
  theirs: { "Brain/inbox/sig-2026-01-01-b.md": signalPage("sig-2026-01-01-b", { createdAt: OLD }) },
};

describe("a surface of maintenance or diagnosis sees the whole brain", () => {
  test.each([
    ["brain_doctor", {}, "Brain/inbox/ holds 2 signal(s); 2 of them"],
    ["brain_status", {}, '"counts":{"preferences":1,"retired":0,"inbox":2},"staleTotal":2'],
    ["second_brain_status", {}, '"counts":{"inbox":2,'],
    ["brain_sources", {}, '"total_active":2'],
  ] as const)("%s counts what another owner keeps", async (tool, args, expected) => {
    gated(SIGNALS.mine, SIGNALS.theirs);
    expect(await local(tool, args)).toContain(expected);
  });

  test("the status resource counts it", async () => {
    const { vault, configPath } = gated(SIGNALS.mine, SIGNALS.theirs);
    const { text } = await readResource(
      { vault, configPath, policy: testRulePolicy, reach: TRANSPORT_REACH.local },
      "o2b://status",
    );
    expect(text).toMatch(/inbox[^\n]*2/i);
  });

  test("the doctor compares the records of every owner", async () => {
    gated(
      { "Brain/entities/people/ada-one.md": personPage("ada-one", "Ada Lovelace") },
      { "Brain/entities/people/ada-two.md": personPage("ada-two", "Ada Lovelace") },
    );
    const answer = await local("brain_doctor");
    expect(answer).toContain("ada-one");
    expect(answer).toContain("ada-two");
  });

  test.each([
    ["brain_doctor", {}],
    ["brain_brief", { view: "digest" }],
    ["brain_brief", { view: "operator" }],
  ] as const)("the footprint of %s %o measures every page", async (tool, args) => {
    gated(
      {},
      {
        "Brain/preferences/pref-large.md": preferencePage("pref-large", {
          body: "word ".repeat(220_000),
        }),
      },
    );
    expect(await local(tool, args)).toContain("token-footprint");
  });

  test("the hygiene scan compares the claims of every page", async () => {
    gated(
      {
        "Notes/a.md": notePage("May."),
        "Brain/truth/claims.device-a.jsonl": claim("agent-a", "launch", "may", "[[Notes/a]]"),
      },
      { "Notes/b.md": "---\n---\nJune.\n" },
    );
    appendFileSync(
      join(pair!.withEntry.vault, "Brain/truth/claims.device-a.jsonl"),
      claim("agent-b", "launch", "june", "[[Notes/b]]"),
    );
    expect(await local("brain_hygiene", { mode: "scan" })).toContain("june");
  });

  test("the stale scan counts evidence that names a page of another owner", async () => {
    const { vault } = gated(
      { "Brain/preferences/pref-mine.md": preferencePage("pref-mine") },
      { "Notes/theirs.md": "---\n---\nText.\n" },
    );
    expect(await local("brain_stale_scan")).toContain("pref-mine");
    appendLogEvent(vault, {
      timestamp: new Date().toISOString(),
      eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
      body: {
        preference: "[[pref-mine]]",
        artifact: "[[Notes/theirs]]",
        agent: "tester",
        result: "applied",
      },
    });
    expect(await local("brain_stale_scan")).not.toContain("pref-mine");
  });

  test("the schema report counts the pages of every owner", async () => {
    const typed = (id: string): string =>
      preferencePage(id).replace("tags: []", "tags: []\nschema_type: rare");
    gated({}, { "Brain/preferences/pref-typed.md": typed("pref-typed") });
    const args = { view: "stats" };
    const used = async (fixture: ReachLogFixture): Promise<string> =>
      /"used":\{[^}]*\}/.exec(await toolAnswer(fixture, "schema_inspect", args, true))![0];
    expect(await used(pair!.withEntry)).not.toBe(await used(pair!.withoutEntry));
  });
});

describe("a surface that answers with what a page says follows the gate", () => {
  const brainPage = (lines: ReadonlyArray<string>): string =>
    ["---", ...lines, "---", "", "Body.", ""].join("\n");
  const pages: Pages = {
    "Brain/entities/people/theirs.md": personPage("theirs", "Ada Theirs"),
    "Brain/attention/flows/theirs.md": brainPage([
      "kind: brain-attention-flow",
      "id: theirs",
      "title: Flow theirs",
      "actions: [open_proposals]",
      "status: active",
    ]),
    "Brain/skill-proposals/pending/theirs.md": brainPage([
      "kind: brain-skill-proposal",
      "id: prop-theirs",
      "slug: theirs",
      "status: pending",
      "pattern_kind: repeated",
    ]),
  };
  test.each([
    ["brain_entity", { view: "list" }],
    ["brain_analytics", { view: "attention_flows", operation: "list" }],
    ["brain_skill_proposals", { operation: "list" }],
  ] as const)("%s %o", async (tool, args) => {
    const { vault } = gated({}, pages);
    expect(await local(tool, args)).not.toContain("theirs");
    const path = brainConfigPath(vault);
    writeFileSync(path, readFileSync(path, "utf8").replace(": fail", ": off"));
    expect(await local(tool, args)).toContain("theirs");
  });

  const LINE = "Theirs is the launch in July.";
  const claims: Pages = {
    "Notes/a.md": notePage("May."),
    "Brain/truth/claims.device-a.jsonl": claim("agent-a", "launch", "may", "[[Notes/a]]"),
  };
  const theirClaim = (vault: string): void =>
    appendFileSync(
      join(vault, "Brain/truth/claims.device-a.jsonl"),
      claim("agent-b", "launch", "their-july", "[[Notes/theirs]]"),
    );
  const decision = brainPage([
    "kind: brain-decision",
    "id: decision-theirs",
    "title: Theirs",
    "created_at: 2026-06-01T00:00:00Z",
  ]);
  // One instant for the events and the day asked about, so a run across
  // midnight keeps them on one day.
  const NOW = Date.now() - 5_000;
  const today = (days = 0): string => new Date(NOW + days * DAY_MS).toISOString().slice(0, 10);

  test.each([
    ["brain_trigger", { operation: "scan" }, "agent_collision"],
    ["brain_analytics", { view: "timeline", until: today(1) }, "decision-record"],
    ["brain_brief", { view: "daily", date: today() }, "decision-record"],
    ["brain_brief", { view: "weekly", week_end: today(1) }, "decision-record"],
    ["brain_brief", { view: "today" }, "decision-record"],
    ["brain_diarize", { entity: "Ada Theirs" }, "document_set"],
    ["brain_idea_lineage", { id: "pref-theirs" }, "belief_transition"],
  ] as const)("%s %o", async (tool, args, mark) => {
    const { vault } = gated(claims, {
      "Notes/theirs.md": `---\n---\n${LINE}\n`,
      "Brain/decisions/decision-theirs.md": decision,
      "Brain/entities/people/theirs.md": personPage("theirs", "Ada Theirs"),
      "Brain/preferences/pref-theirs.md": preferencePage("pref-theirs", { principle: LINE }),
    });
    theirClaim(vault);
    const event = (eventType: string, body: Record<string, string | string[]>): unknown =>
      appendLogEvent(vault, {
        timestamp: new Date(NOW).toISOString(),
        eventType: eventType as never,
        body,
      });
    event("decision-record", { decision: "[[decision-theirs]]" });
    event(BRAIN_LOG_EVENT_KIND.dream, { run_id: "run", confirmed: ["[[pref-theirs|rule]]"] });
    const ask = (): Promise<string> => local(tool, args).catch(String);
    const withGate = await ask();
    const path = brainConfigPath(vault);
    writeFileSync(path, readFileSync(path, "utf8").replace(": fail", ": off"));
    const without = await ask();
    expect(withGate).not.toContain(mark);
    expect(without).toContain(mark);
  });

  test.each([
    ["brain_design_note", { topic: "launch date" }],
    ["brain_retrieval_plan", { question: "launch in july" }],
  ] as const)("%s %o answers as if the page were not there", async (tool, args) => {
    const { vault } = gated(claims, {
      "Notes/theirs.md": `---\n---\n${LINE}\n`,
      "Brain/preferences/pref-theirs.md": preferencePage("pref-theirs", {
        principle: LINE,
        body: "launch ".repeat(60),
      }),
    });
    theirClaim(vault);
    const withGate = await local(tool, args);
    expect(withGate).toBe(await toolAnswer(pair!.withoutEntry, tool, args, true));
    const path = brainConfigPath(vault);
    writeFileSync(path, readFileSync(path, "utf8").replace(": fail", ": off"));
    expect(await local(tool, args)).not.toBe(withGate);
  });
});
