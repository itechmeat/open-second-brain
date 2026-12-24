/**
 * Three readers of private records whose answers move without naming one:
 * the anchoring of a stated claim, the counts of approved lessons, and the
 * age a log event gives a preference in the stale scan.
 */

import { afterEach, expect, test } from "bun:test";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import {
  notePage,
  personPage,
  preferencePage,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const reserved = true;

test("a stated claim is not anchored by a private entity", async () => {
  pair = privateEntryPair(
    { "Brain/entities/people/open.md": personPage("open", "Alan Open") },
    {
      "Brain/entities/people/closed.md": personPage("closed", "Ada Closed", { reserved }).replace(
        "status:",
        "aliases: [Countess]\nstatus:",
      ),
    },
  );
  const args = {
    operation: "state",
    claims: [
      { subject: "Alan Open", relation: "extends", object: "Alan Open" },
      { subject: "Ada Closed", relation: "extends", object: "Alan Open" },
    ],
    text: "Countess extends the work of Alan Open.",
    source: "[[Notes/meeting]]",
  };
  const remote = await remoteAnswers(pair, "brain_truth", args);
  expect(remote.withEntry).toBe(remote.withoutEntry);
  expect(remote.withEntry).toContain('"ungrounded":[{"subject":"Ada Closed"');
  expect(await toolAnswer(pair.withEntry, "brain_truth", args, true)).toContain('"ungrounded":[]');
});

test("the approved lessons are counted without a private one", async () => {
  pair = privateEntryPair(
    { "Brain/preferences/pref-open.md": preferencePage("pref-open") },
    { "Brain/preferences/pref-closed.md": preferencePage("pref-closed", { reserved }) },
  );
  const lessons = await openRules().groups("digests");
  const approve = (vault: string, prefId: string): void =>
    lessons.recordLessonApproval(vault, {
      prefId,
      decision: "approved",
      decidedAt: "2026-06-01T00:00:00Z",
      decidedBy: "yes-flag",
      approvedContentHash: "0".repeat(64),
      targets: ["CLAUDE.md"],
      blockId: "lessons",
      lastPromotedAt: null,
    });
  approve(pair.withEntry.vault, "pref-open");
  approve(pair.withoutEntry.vault, "pref-open");
  approve(pair.withEntry.vault, "pref-closed");
  const remote = await remoteAnswers(pair, "second_brain_status");
  expect(remote.withEntry).toBe(remote.withoutEntry);
  expect(remote.withEntry).toContain('"approved":1');
  expect(await toolAnswer(pair.withEntry, "second_brain_status", {}, true)).toContain(
    '"approved":2',
  );
});

test("an event that names a private note does not refresh a rule in the stale scan", async () => {
  pair = privateEntryPair(
    { "Brain/preferences/pref-open.md": preferencePage("pref-open") },
    { "Notes/closed.md": notePage("Text.", { reserved }) },
  );
  appendLogEvent(pair.withEntry.vault, {
    timestamp: new Date().toISOString(),
    eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
    body: {
      preference: "[[pref-open]]",
      artifact: "[[Notes/closed]]",
      agent: "tester",
      result: "applied",
    },
  });
  const remote = await remoteAnswers(pair, "brain_stale_scan");
  expect(remote.withEntry).toBe(remote.withoutEntry);
  expect(remote.withEntry).toContain("pref-open");
  expect(await toolAnswer(pair.withEntry, "brain_stale_scan", {}, true)).not.toContain("pref-open");
});
