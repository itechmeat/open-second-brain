/**
 * `brain_status` below local reach: every count, total, verdict and problem
 * line is taken over the records the caller may read, so a private record
 * leaves the whole answer as it is in a vault without that record.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { utimesSync } from "node:fs";
import { join } from "node:path";

import {
  notePage,
  type Pages,
  type PrivateEntryPair,
  preferencePage,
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

const DAY_MS = 86_400_000;
const recent = `${new Date(Date.now() - DAY_MS).toISOString().slice(0, 19)}Z`;
const recentDay = recent.slice(0, 10);
const reserved = true;

interface Case {
  readonly title: string;
  readonly shared: Pages;
  readonly reserved: Pages;
}

const CASES: ReadonlyArray<Case> = [
  {
    title: "a private preference the doctor warns about",
    shared: {},
    reserved: { "Brain/preferences/pref-hidden.md": preferencePage("pref-hidden", { reserved }) },
  },
  {
    title: "a private preference that does not parse",
    shared: {},
    reserved: {
      "Brain/preferences/pref-hidden.md":
        "---\nkind: brain-preference\nid: pref-hidden\nvisibility: [private]\n---\n",
    },
  },
  {
    title: "a private retired rule",
    shared: {},
    reserved: {
      "Brain/retired/ret-hidden.md": preferencePage("ret-hidden", { reserved }),
    },
  },
  {
    title: "an old private signal",
    shared: {},
    reserved: {
      "Brain/inbox/sig-2026-01-01-hidden.md": signalPage("sig-2026-01-01-hidden", {
        reserved,
        createdAt: "2026-01-01T00:00:00Z",
      }),
    },
  },
  {
    title: "recent private signals the next dream pass would make a rule of",
    shared: {},
    reserved: Object.fromEntries(
      [0, 1, 2, 3].map((n) => [
        `Brain/inbox/sig-${recentDay}-hidden-${n}.md`,
        signalPage(`sig-${recentDay}-hidden-${n}`, {
          reserved,
          createdAt: recent,
          topic: "hidden-topic",
          principle: "Prefer quiet rooms.",
        }),
      ]),
    ),
  },
  {
    title: "a private file that claims the id of a readable preference",
    shared: { "Brain/preferences/pref-aa.md": preferencePage("pref-aa") },
    reserved: { "Brain/preferences/pref-hidden.md": preferencePage("pref-aa", { reserved }) },
  },
  {
    title: "a private preference that contradicts nothing but is stale",
    shared: { "Brain/preferences/pref-aa.md": preferencePage("pref-aa") },
    reserved: {
      "Brain/preferences/pref-hidden.md": preferencePage("pref-hidden", {
        reserved,
        createdAt: "2025-01-01T00:00:00Z",
      }),
    },
  },
  {
    title: "a private page that fills the brain folder",
    shared: { "Brain/_brain.yaml": "schema_version: 1\n\nstorage:\n  cap_bytes: 1000000\n" },
    reserved: { "Brain/sources/hidden.md": notePage("x".repeat(2_000_000), { reserved }) },
  },
];

describe("brain_status counts only what the caller may read", () => {
  for (const { title, shared, reserved: hidden } of CASES) {
    test(title, async () => {
      pair = privateEntryPair(shared, hidden);
      const { withEntry, withoutEntry } = await remoteAnswers(pair, "brain_status");
      expect(withEntry).toBe(withoutEntry);
      // The same two vaults do differ for the operator.
      expect(await toolAnswer(pair.withEntry, "brain_status", {}, true)).not.toBe(
        await toolAnswer(pair.withoutEntry, "brain_status", {}, true),
      );
    });
  }

  test("an old day file counts as stale by the events it holds", async () => {
    const day = (date: string, id: string): string =>
      `---\nkind: brain-log\ndate: ${date}\ntags: [brain, brain/log]\n---\n\n` +
      `## 10:00:00Z - tombstone\n- preference: [[${id}]]\n- reason: done\n`;
    pair = privateEntryPair(
      { "Brain/log/2025-01-01.md": day("2025-01-01", "pref-shared") },
      {
        "Brain/preferences/pref-hidden.md": preferencePage("pref-hidden", { reserved }),
        "Brain/log/2025-01-02.md": day("2025-01-02", "pref-hidden"),
      },
    );
    const old = new Date("2025-01-03T00:00:00Z");
    const stale = async (vault: PrivateEntryPair["withEntry"], local: boolean): Promise<number> => {
      const answer = JSON.parse(await toolAnswer(vault, "brain_status", {}, local));
      return answer.staleTotal;
    };
    const before = await stale(pair.withoutEntry, false);
    utimesSync(join(pair.withEntry.vault, "Brain/log/2025-01-01.md"), old, old);
    utimesSync(join(pair.withoutEntry.vault, "Brain/log/2025-01-01.md"), old, old);
    utimesSync(join(pair.withEntry.vault, "Brain/log/2025-01-02.md"), old, old);
    expect(await stale(pair.withoutEntry, false)).toBe(before + 1);
    expect(await stale(pair.withEntry, false)).toBe(before + 1);
    expect(await stale(pair.withEntry, true)).toBeGreaterThan(await stale(pair.withoutEntry, true));
  });

  test("a readable record is still counted", async () => {
    pair = privateEntryPair(
      { "Brain/preferences/pref-aa.md": preferencePage("pref-aa") },
      { "Brain/preferences/pref-hidden.md": preferencePage("pref-hidden", { reserved }) },
    );
    const remote = JSON.parse(await toolAnswer(pair.withEntry, "brain_status"));
    const local = JSON.parse(await toolAnswer(pair.withEntry, "brain_status", {}, true));
    // The fixture's own shared preference and the readable one.
    expect(remote.counts.preferences).toBe(2);
    expect(local.counts.preferences).toBe(3);
    expect(remote.problems.map((p: { code: string }) => p.code)).toContain("doctor-warnings");
  });
});
