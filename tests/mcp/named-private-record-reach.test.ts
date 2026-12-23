/**
 * A caller below local reach that names a private record, or reads a page
 * that names one: a skill proposal by its slug, a page to draft a skill
 * from, a relation of a readable entity, and the evidence of a recurrence.
 * Each answers as if the record did not exist, and nothing is written.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  applyRecurrenceEvidence,
  getRecurrenceEntry,
} from "../../src/core/commitments/recurrence.ts";
import {
  notePage,
  type Pages,
  personPage,
  preferencePage,
  PRIVATE_LINE,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";
import type { ReachLogFixture } from "../helpers/reach-log-fixture.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const reserved = true;
/** The answer or the refusal, whichever the tool gave. */
const answerOf = (
  fixture: ReachLogFixture,
  tool: string,
  args: Record<string, unknown>,
  local = false,
): Promise<string> =>
  toolAnswer(fixture, tool, args, local).catch((error: Error) => `refused: ${error.message}`);

const PROPOSALS = "Brain/skill-proposals";
const proposal = (slug: string, isReserved: boolean, extra: ReadonlyArray<string> = []): string =>
  [
    "---",
    "kind: brain-skill-proposal",
    `id: prop-${slug}`,
    `slug: ${slug}`,
    ...(isReserved ? [PRIVATE_LINE] : []),
    "status: pending",
    "pattern_kind: repeated",
    "evidence_count: 4",
    ...extra,
    "---",
    "",
    "## Suggested body",
    "",
    "Steps.",
    "",
  ].join("\n");

describe("a private skill proposal named by its slug", () => {
  const PENDING = `${PROPOSALS}/pending/prop-closed.md`;
  const calls: ReadonlyArray<Record<string, unknown>> = [
    { operation: "evidence", slug: "closed" },
    { operation: "accept", slug: "closed" },
    { operation: "reject", slug: "closed", note: "No." },
  ];

  test.each(calls)("%o is refused as an unknown one", async (args) => {
    pair = privateEntryPair({}, { [PENDING]: proposal("closed", true) });
    const { vault } = pair.withEntry;
    const before = readFileSync(join(vault, PENDING), "utf8");
    const remote = await answerOf(pair.withEntry, "brain_skill_proposals", args);
    expect(remote).toBe(await answerOf(pair.withoutEntry, "brain_skill_proposals", args));
    expect(remote).toContain("not found");
    expect(readFileSync(join(vault, PENDING), "utf8")).toBe(before);
    for (const written of [
      `${PROPOSALS}/accepted/prop-closed.md`,
      `${PROPOSALS}/rejected/prop-closed.md`,
      "Brain/procedures/closed.md",
    ]) {
      expect(existsSync(join(vault, written))).toBe(false);
    }
    expect(await answerOf(pair.withEntry, "brain_skill_proposals", args, true)).not.toContain(
      "refused",
    );
  });

  test("a readable one is still accepted from another machine", async () => {
    pair = privateEntryPair({ [`${PROPOSALS}/pending/prop-open.md`]: proposal("open", false) }, {});
    const args = { operation: "accept", slug: "open" };
    expect(await answerOf(pair.withEntry, "brain_skill_proposals", args)).not.toContain("refused");
    expect(existsSync(join(pair.withEntry.vault, `${PROPOSALS}/accepted/prop-open.md`))).toBe(true);
  });

  test("a private scored rewrite is neither named nor told apart", async () => {
    const rewrite = proposal("rewrite-tidy", true).replace(
      "pattern_kind: repeated",
      "pattern_kind: scored_rewrite\nrewrites_skill: tidy",
    );
    pair = privateEntryPair({}, { [`${PROPOSALS}/pending/prop-rewrite-tidy.md`]: rewrite });
    for (const [tool, args] of [
      ["brain_skill_rewrite_status", { skill_name: "tidy" }],
      ["brain_skill_proposals", { operation: "accept", slug: "rewrite-tidy" }],
    ] as const) {
      const local = await answerOf(pair.withEntry, tool, args, true);
      expect(local).toContain("rewrite-tidy");
      expect(await answerOf(pair.withEntry, tool, args)).toBe(
        await answerOf(pair.withoutEntry, tool, args),
      );
    }
  });
});

test("a skill is not drafted from a private page", async () => {
  pair = privateEntryPair({}, { "Notes/closed.md": notePage("Steps.", { reserved }) });
  const args = {
    operation: "page_draft",
    page: "Notes/closed.md",
    draft: { name: "steps", description: "Take steps.", triggers: ["steps"], body: "Do it." },
  };
  const remote = await answerOf(pair.withEntry, "brain_skill_proposals", args);
  expect(remote).toBe(await answerOf(pair.withoutEntry, "brain_skill_proposals", args));
  expect(remote).toContain("no such vault page");
  expect(existsSync(join(pair.withEntry.vault, `${PROPOSALS}/pending`))).toBe(false);
});

test("a skill draft that meets a private proposal of its name is refused alike", async () => {
  const draft = { name: "steps", description: "Take steps.", triggers: ["steps"], body: "Do it." };
  const args = { operation: "page_draft", page: "Notes/open.md", draft };
  pair = privateEntryPair({ "Notes/open.md": notePage("Steps.") }, {});
  const { vault } = pair.withEntry;
  await answerOf(pair.withEntry, "brain_skill_proposals", args);
  const [name] = readdirSync(join(vault, `${PROPOSALS}/pending`));
  const path = join(vault, `${PROPOSALS}/pending`, name!);
  const text = readFileSync(path, "utf8").replace("---\n", `---\n${PRIVATE_LINE}\n`);
  writeFileSync(path, text);
  const remote = await answerOf(pair.withEntry, "brain_skill_proposals", args);
  expect(remote).toContain("refused: this entry cannot be written at this reach");
  expect(remote).not.toContain("prop-");
  expect(readFileSync(path, "utf8")).toBe(text);
  expect(await answerOf(pair.withEntry, "brain_skill_proposals", args, true)).toContain("prop-");
});

test("a relation of a readable entity to a private record is left out", async () => {
  const related = (page: string, ...targets: ReadonlyArray<string>): string =>
    page.replace("status:", `related: [${targets.map((t) => `"[[${t}]]"`).join(", ")}]\nstatus:`);
  const people = "Brain/entities/people";
  const secrets: Pages = {
    [`${people}/closed.md`]: personPage("closed", "Ada Closed", { reserved }),
    [`${people}/waiting.md`]: personPage("waiting", "Clara Waiting", { reserved }).replace(
      "status: active",
      "status: quarantine",
    ),
    "Brain/preferences/pref-closed.md": preferencePage("pref-closed", { reserved }),
  };
  pair = privateEntryPair(
    {
      [`${people}/open.md`]: related(
        personPage("open", "Alan Open"),
        "closed",
        "waiting",
        "pref-closed",
        "other",
        "pref-shared",
      ),
      [`${people}/other.md`]: personPage("other", "Berta Other"),
    },
    secrets,
  );
  for (const args of [{ view: "get", query: "Alan Open" }, { view: "list" }]) {
    const remote = await answerOf(pair.withEntry, "brain_entity", args);
    expect(remote).not.toContain("closed");
    expect(remote).not.toContain('"target":"waiting"');
    expect(remote).toContain('{"relation":"related","target":"other"}');
    expect(remote).toContain("pref-shared");
    const local = await answerOf(pair.withEntry, "brain_entity", args, true);
    expect(local).toContain('"target":"closed"');
    expect(local).toContain('"target":"pref-closed"');
  }
});

describe("the evidence of a recurrence", () => {
  const learn = (vault: string, contentHash: string, sourceId: string): void => {
    for (let i = 0; i < 3; i++) {
      applyRecurrenceEvidence(vault, {
        contentHash,
        scope: "writing",
        sourceId,
        action: "learn",
        at: `2026-06-0${i + 1}T00:00:00.000Z`,
      });
    }
  };
  const flow = ["---", "kind: brain-attention-flow", "id: loops", "actions: [high_recurrence]"]
    .concat("status: active", "---", "", "Body.", "")
    .join("\n");

  test("names no private source and no hash only it carries", async () => {
    pair = privateEntryPair(
      { "Notes/open.md": notePage("Open."), "Brain/attention/flows/loops.md": flow },
      { "Notes/closed.md": notePage("Closed.", { reserved }) },
    );
    for (const { vault } of [pair.withEntry, pair.withoutEntry]) {
      learn(vault, "hash-open", "[[Notes/open]]");
    }
    learn(pair.withEntry.vault, "hash-open", "[[Notes/closed]]");
    learn(pair.withEntry.vault, "hash-closed", "[[Notes/closed]]");
    const calls: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ["brain_recurrence", { operation: "list" }],
      ["brain_recurrence", { operation: "show", content_hash: "hash-open" }],
      ["brain_analytics", { view: "attention_flows", operation: "evaluate", flow_id: "loops" }],
    ];
    for (const [tool, args] of calls) {
      const remote = await remoteAnswers(pair, tool, args);
      expect(remote.withEntry).toBe(remote.withoutEntry);
      expect(remote.withEntry).toContain("hash-open");
      expect(await answerOf(pair.withEntry, tool, args, true)).not.toBe(remote.withEntry);
    }
    const show = { operation: "show", content_hash: "hash-closed" };
    const unknown = await answerOf(pair.withEntry, "brain_recurrence", show);
    expect(unknown).toContain("unknown content hash");
    expect(unknown).toBe(await answerOf(pair.withoutEntry, "brain_recurrence", show));
  });

  test("the answer to a remote write is built the same way", async () => {
    pair = privateEntryPair(
      { "Notes/open.md": notePage("Open.") },
      { "Notes/closed.md": notePage("Closed.", { reserved }) },
    );
    learn(pair.withEntry.vault, "hash-open", "[[Notes/closed]]");
    const args = {
      operation: "learn",
      content_hash: "hash-open",
      scope: "writing",
      source_id: "[[Notes/open]]",
    };
    const remote = await remoteAnswers(pair, "brain_recurrence", args);
    expect(remote.withEntry).toBe(remote.withoutEntry);
    expect(getRecurrenceEntry(pair.withEntry.vault, "hash-open")?.supportCount).toBe(4);
  });
});
