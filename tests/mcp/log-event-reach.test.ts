/**
 * Readers that turn the log into events or counts, below local reach: an
 * event about a record the caller may not read is not logged for it, by
 * whatever key the event names the record.
 */

import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import {
  PRIVATE_LINE,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";
import { reachServer } from "../helpers/reach-log-fixture.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const DAY_MS = 24 * 60 * 60 * 1000;
const today = (): string => new Date().toISOString().slice(0, 10);
const tomorrow = (): string => new Date(Date.now() + DAY_MS).toISOString().slice(0, 10);

/** Both vaults log a note; the first also records a decision, reserved afterwards. */
async function decisionPair(): Promise<PrivateEntryPair> {
  const built = privateEntryPair({}, {});
  pair = built;
  const call = (fixture: PrivateEntryPair["withEntry"], tool: string, args: object) =>
    reachServer(fixture, TRANSPORT_REACH.local).callTool(tool, args as Record<string, unknown>);
  for (const fixture of [built.withEntry, built.withoutEntry]) {
    await call(fixture, "brain_note", { text: "A shared milestone." });
  }
  await call(built.withEntry, "brain_decision", {
    action: "record",
    title: "Reserved choice",
    chosen: "One",
    assumption: "Two",
    review_date: "2026-06-01",
    premortem: "Three",
  });
  for (const rel of [
    "Brain/decisions/decision-reserved-choice.md",
    "Brain/obligations/review-decision-reserved-choice.md",
  ]) {
    const path = join(built.withEntry.vault, rel);
    writeFileSync(path, readFileSync(path, "utf8").replace("---\n", `---\n${PRIVATE_LINE}\n`));
  }
  // The log keeps whole seconds, and a window that ends now leaves the
  // current one out: let it pass, so both vaults show what they logged.
  await Bun.sleep(1_001);
  return built;
}

test("an event about a private decision moves no event list and no count", async () => {
  const built = await decisionPair();
  const readers: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ["brain_analytics", { view: "timeline", until: tomorrow() }],
    ["brain_analytics", { view: "timeline", until: tomorrow(), kind: "decision-record" }],
    ["brain_brief", { view: "monthly" }],
    ["brain_brief", { view: "daily", date: today() }],
    ["brain_brief", { view: "weekly", week_end: tomorrow() }],
    ["brain_brief", { view: "today" }],
  ];
  for (const [tool, args] of readers) {
    const remote = await remoteAnswers(built, tool, args);
    expect(remote.withEntry, `${tool} ${JSON.stringify(args)}`).toBe(remote.withoutEntry);
  }
  expect(
    await toolAnswer(
      built.withEntry,
      "brain_analytics",
      { view: "timeline", until: tomorrow() },
      true,
    ),
  ).toContain("decision-record");
});

test("the lineage of a private preference is refused as that of an absent one", async () => {
  const built = await decisionPair();
  const lineage = (fixture: PrivateEntryPair["withEntry"], local = false): Promise<string> =>
    toolAnswer(fixture, "brain_idea_lineage", { id: "pref-shared" }, local).catch(String);
  const path = join(built.withEntry.vault, "Brain/preferences/pref-shared.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("---\n", `---\n${PRIVATE_LINE}\n`));
  expect(await lineage(built.withEntry)).toContain("no belief lineage for pref-shared");
  expect(await lineage(built.withoutEntry)).toContain("belief_transition");
  expect(await lineage(built.withEntry, true)).toContain("belief_transition");
});
