/**
 * The doctor findings that carry a total or a list of sources, below local
 * reach: broken references with a private source beside a readable one, the
 * archivable inbox count, and the count of session records that name no
 * session.
 */

import { afterEach, describe, expect, test } from "bun:test";

import {
  type Pages,
  type PrivateEntryPair,
  personPage,
  preferencePage,
  PRIVATE_LINE,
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

const reserved = true;
const OLD = "2026-01-01T00:00:00Z";
const turn = (id: string, isPrivate: boolean): string =>
  `${JSON.stringify({
    id,
    kind: "session_turn",
    createdAt: OLD,
    sourceRefs: [],
    private: isPrivate,
    payload: { text: id },
  })}\n`;

interface Case {
  readonly title: string;
  readonly shared: Pages;
  readonly reserved: Pages;
  /** What the local answer over the vault with the entry has to hold. */
  readonly localNames: ReadonlyArray<string>;
  /** What the remote answer keeps saying about the readable records. */
  readonly remoteNames: ReadonlyArray<string>;
}

const CASES: ReadonlyArray<Case> = [
  {
    title: "a dead reference a private record makes as well",
    shared: {
      "Brain/preferences/pref-aa.md": preferencePage("pref-aa", { body: "See [[pref-gone]]." }),
      "Brain/preferences/pref-ab.md": preferencePage("pref-ab", { body: "See [[pref-lost]]." }),
    },
    reserved: {
      "Brain/preferences/pref-a0.md": preferencePage("pref-a0", {
        reserved,
        body: "See [[pref-lost]] and [[pref-gone]].",
      }),
    },
    localNames: ["[[pref-gone]] is referenced by 2 source(s)", "pref-a0"],
    remoteNames: [
      "[[pref-gone]] is referenced by 1 source(s)",
      "[[pref-lost]] is referenced by 1 source(s)",
    ],
  },
  {
    title: "an old private signal in the inbox",
    shared: {
      "Brain/inbox/sig-2026-01-01-a.md": signalPage("sig-2026-01-01-a", { createdAt: OLD }),
    },
    reserved: {
      "Brain/inbox/sig-2026-01-01-b.md": signalPage("sig-2026-01-01-b", {
        reserved,
        createdAt: OLD,
      }),
    },
    localNames: ["holds 2 signal(s); 2 of them"],
    remoteNames: ["holds 1 signal(s); 1 of them"],
  },
  {
    title: "a private archived signal under the name of a readable one",
    shared: {
      "Brain/inbox/sig-2026-01-01-a.md": signalPage("sig-2026-01-01-a", { createdAt: OLD }),
      "Brain/inbox/sig-2026-01-01-b.md": signalPage("sig-2026-01-01-b", { createdAt: OLD }),
    },
    reserved: {
      "Brain/inbox/archived/sig-2026-01-01-b.md": signalPage("sig-2026-01-01-b", {
        reserved,
        createdAt: OLD,
      }),
    },
    localNames: ["holds 2 signal(s); 1 of them"],
    remoteNames: ["holds 2 signal(s); 2 of them"],
  },
  {
    title: "a session record that names a private page",
    shared: { "Brain/log/continuity/2026-01.device-a.jsonl": turn("open", false) },
    reserved: {
      "Notes/hidden.md": `---\n${PRIVATE_LINE}\n---\n\nText.\n`,
      "Brain/log/continuity/2026-01.device-b.jsonl": turn("See [[Notes/hidden]].", false),
    },
    localNames: ["2 session_turn continuity record(s) name no session"],
    remoteNames: ["1 session_turn continuity record(s) name no session"],
  },
  {
    title: "private session records that name no session",
    shared: { "Brain/log/continuity/2026-01.device-a.jsonl": turn("open", false) },
    reserved: { "Brain/log/continuity/2026-01.device-b.jsonl": turn("hidden", true) },
    localNames: ["2 session_turn continuity record(s) name no session"],
    remoteNames: ["1 session_turn continuity record(s) name no session"],
  },
];

test("a registry of private records alone says nothing of the nickname map", async () => {
  const entity = personPage("closed", "Ada Closed", { reserved });
  pair = privateEntryPair(
    { "Brain/entities/person-nicknames.json": "{" },
    { "Brain/entities/people/closed.md": entity },
  );
  const remote = await remoteAnswers(pair, "brain_doctor");
  expect(remote.withEntry).toBe(remote.withoutEntry);
  expect(await toolAnswer(pair.withEntry, "brain_doctor", {}, true)).toContain(
    "person-nicknames-unreadable",
  );
});

describe("brain_doctor takes its totals over what the caller may read", () => {
  for (const { title, shared, reserved: hidden, localNames, remoteNames } of CASES) {
    test(title, async () => {
      pair = privateEntryPair(shared, hidden);
      for (const args of [{}, { repair: true }]) {
        const { withEntry, withoutEntry } = await remoteAnswers(pair, "brain_doctor", args);
        expect(withEntry).toBe(withoutEntry);
      }
      const remote = await toolAnswer(pair.withEntry, "brain_doctor");
      for (const name of remoteNames) expect(remote).toContain(name);
      const local = await toolAnswer(pair.withEntry, "brain_doctor", {}, true);
      for (const name of localNames) expect(local).toContain(name);
    });
  }
});
