/**
 * Two answers that measure a computed set rather than list it: the
 * operator brief runs a preview of the nightly pass, the retrieval plan
 * measures a context pack. Below local reach both are taken over the
 * pages the caller may read.
 */

import { afterEach, expect, test } from "bun:test";

import {
  type Pages,
  preferencePage,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  signalPage,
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

/** Enough agreeing signals of one topic for the pass to draft a preference. */
function signals(topic: string, reserved: boolean): Pages {
  const day = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const pages: Record<string, string> = {};
  for (const n of [1, 2, 3, 4]) {
    const id = `sig-${day}-${topic}-${n}`;
    pages[`Brain/inbox/${id}.md`] = signalPage(id, {
      topic,
      reserved,
      createdAt: `${day}T0${n}:00:00Z`,
      principle: `Rule of ${topic}.`,
    });
  }
  return pages;
}

const OPERATOR = { view: "operator", include_dream: true };

test("the operator brief previews the pass over the signals the caller may read", async () => {
  pair = privateEntryPair(signals("shared-topic", false), signals("reserved-topic", true));
  const remote = await remoteAnswers(pair, "brain_brief", OPERATOR);
  expect(remote.withoutEntry).toContain("pref-shared-topic");
  expect(remote.withEntry).toBe(remote.withoutEntry);
  expect(await toolAnswer(pair.withEntry, "brain_brief", OPERATOR, true)).toContain(
    "pref-reserved-topic",
  );
});

test("the retrieval plan measures a pack of the pages the caller may read", async () => {
  const page = (id: string, reserved: boolean): string =>
    preferencePage(id, { reserved, principle: `Deploy rule ${id}.`, body: "deploy ".repeat(60) });
  pair = privateEntryPair(
    { "Brain/preferences/pref-open.md": page("pref-open", false) },
    { "Brain/preferences/pref-closed.md": page("pref-closed", true) },
  );
  const args = { question: "deploy rule" };
  const remote = await remoteAnswers(pair, "brain_retrieval_plan", args);
  expect(remote.withEntry).toBe(remote.withoutEntry);
  // The pack of the readable pages holds something to measure.
  expect(remote.withEntry).toMatch(/"item_count":[1-9]/);
  expect(await toolAnswer(pair.withEntry, "brain_retrieval_plan", args, true)).not.toBe(
    await toolAnswer(pair.withoutEntry, "brain_retrieval_plan", args, true),
  );
});
