/**
 * The schema views below local reach: what they count, and whether a
 * declared type is in use, is taken over the pages and the log entries the
 * caller may read.
 */

import { afterEach, expect, test } from "bun:test";

import {
  type Pages,
  preferencePage,
  PRIVATE_LINE,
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

test("a private page moves no usage count and no verdict of the schema views", async () => {
  const typed = (id: string, reserved: boolean): string =>
    preferencePage(id, { reserved }).replace("tags: []", "tags: []\nschema_type: habit");
  const shared: Pages = { "Notes/open.md": "---\nschema_type: habit\n---\n\nOpen.\n" };
  pair = privateEntryPair(shared, {
    "Brain/preferences/pref-closed.md": typed("pref-closed", true),
    "Notes/closed.md": `---\n${PRIVATE_LINE}\nschema_type: habit\n---\n\nClosed.\n`,
  });
  for (const args of [
    { view: "stats" },
    { view: "lint" },
    { view: "orphans" },
    { view: "explain_type", token: "habit" },
  ]) {
    const remote = await remoteAnswers(pair, "schema_inspect", args);
    expect(remote.withEntry, JSON.stringify(args)).toBe(remote.withoutEntry);
  }
  const explain = { view: "explain_type", token: "habit" };
  expect(await toolAnswer(pair.withEntry, "schema_inspect", explain, true)).not.toBe(
    await toolAnswer(pair.withoutEntry, "schema_inspect", explain, true),
  );
});

/** One day page with an event about a private rule beside a shared one. */
const DAY = "Brain/log/2026-05-02.md";
const FIELD_VISIT = "field-visit";
const TOMBSTONE = "tombstone";
const event = (at: string, id: string): string =>
  `## ${at}Z - ${TOMBSTONE}\n- preference: [[${id}]]\n- reason: done\n`;

test("an event of a declared kind counts by what its block names", async () => {
  const head = "---\nkind: brain-log\ndate: 2026-05-02\ntags: [brain, brain/log]\n---\n\n";
  const declared = `schema_version: 1\n\nschema:\n  log_event_kinds: [${FIELD_VISIT}]\n`;
  const visit = (at: string, id: string): string => event(at, id).replace(TOMBSTONE, FIELD_VISIT);
  pair = privateEntryPair(
    { "Brain/_brain.yaml": declared, [DAY]: head + visit("10:00:00", "pref-shared") },
    {
      "Brain/preferences/pref-closed.md": preferencePage("pref-closed", { reserved: true }),
      [DAY]: `${head}${visit("10:00:00", "pref-shared")}\n${visit("11:00:00", "pref-closed")}`,
    },
  );
  const explain = { view: "explain_type", token: FIELD_VISIT };
  for (const args of [{ view: "stats" }, { view: "lint" }, { view: "orphans" }, explain]) {
    const remote = await remoteAnswers(pair, "schema_inspect", args);
    expect(remote.withEntry, JSON.stringify(args)).toBe(remote.withoutEntry);
    expect(remote.withEntry).not.toContain("unused-declaration");
  }
  expect(await toolAnswer(pair.withEntry, "schema_inspect", explain)).toContain(
    '"log_event_kinds":1',
  );
  expect(await toolAnswer(pair.withEntry, "schema_inspect", explain, true)).toContain(
    '"log_event_kinds":2',
  );
});

test("an event spelled by hand counts by its own block", async () => {
  const head = "---\nkind: brain-log\ndate: 2026-05-02\ntags: [brain, brain/log]\n---\n\n";
  const declared = `schema_version: 1\n\nschema:\n  log_event_kinds: [${FIELD_VISIT}]\n`;
  // A space before the colon, a bare id, and a tab in the next heading.
  const shared = `## 10:00:00Z - ${FIELD_VISIT}\n- preference : pref-shared\n`;
  const closed = `##\t11:00:00Z - ${FIELD_VISIT}\n- preference : pref-closed\n`;
  pair = privateEntryPair(
    { "Brain/_brain.yaml": declared, [DAY]: head + shared },
    {
      "Brain/preferences/pref-closed.md": preferencePage("pref-closed", { reserved: true }),
      [DAY]: head + shared + closed,
    },
  );
  const explain = { view: "explain_type", token: FIELD_VISIT };
  const remote = await remoteAnswers(pair, "schema_inspect", explain);
  expect(remote.withEntry).toBe(remote.withoutEntry);
  expect(remote.withEntry).toContain('"log_event_kinds":1');
  expect(await toolAnswer(pair.withEntry, "schema_inspect", explain, true)).toContain(
    '"log_event_kinds":2',
  );
});

test("a log event about a private rule moves no count of its kind", async () => {
  const head = "---\nkind: brain-log\ndate: 2026-05-02\ntags: [brain, brain/log]\n---\n\n";
  pair = privateEntryPair(
    { [DAY]: head + event("10:00:00", "pref-shared") },
    {
      "Brain/preferences/pref-closed.md": preferencePage("pref-closed", { reserved: true }),
      [DAY]: `${head}${event("10:00:00", "pref-shared")}\n${event("11:00:00", "pref-closed")}`,
    },
  );
  for (const args of [{ view: "stats" }, { view: "explain_type", token: TOMBSTONE }]) {
    const remote = await remoteAnswers(pair, "schema_inspect", args);
    expect(remote.withEntry, JSON.stringify(args)).toBe(remote.withoutEntry);
  }
  const explain = { view: "explain_type", token: TOMBSTONE };
  expect(await toolAnswer(pair.withEntry, "schema_inspect", explain, true)).toContain(
    '"log_event_kinds":2',
  );
  expect(await toolAnswer(pair.withoutEntry, "schema_inspect", explain)).toContain(
    '"log_event_kinds":1',
  );
});
