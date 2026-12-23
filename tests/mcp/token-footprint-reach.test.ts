/**
 * The token-footprint action below local reach: it appears, and states a
 * size, over the pages the caller may read only.
 */

import { afterEach, expect, test } from "bun:test";

import {
  type Pages,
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

const ACTION = "token-footprint:vault";
const READERS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["brain_doctor", {}],
  ["brain_brief", { view: "digest" }],
  ["brain_brief", { view: "operator" }],
];

/** A preference page whose body alone crosses the warning threshold. */
const large = (id: string, reserved: boolean): string =>
  preferencePage(id, { reserved, body: "word ".repeat(220_000) });

test("a private page neither raises the action nor adds to its size", async () => {
  const shares: ReadonlyArray<Pages> = [
    {},
    { "Brain/preferences/pref-large.md": large("pref-large", false) },
  ];
  for (const shared of shares) {
    pair = privateEntryPair(shared, {
      "Brain/preferences/pref-hidden.md": large("pref-hidden", true),
    });
    for (const [tool, args] of READERS) {
      const label = `${tool} ${JSON.stringify(args)}`;
      const remote = await remoteAnswers(pair, tool, args);
      expect(remote.withEntry, label).toBe(remote.withoutEntry);
      // The readable large page raises the action, so the answers compared
      // are answers that measure something.
      if (shared !== shares[0]) expect(remote.withEntry, label).toContain("token-footprint");
    }
    pair.remove();
    pair = null;
  }
}, 20_000);

test("the operator's own doctor counts it", async () => {
  pair = privateEntryPair({}, { "Brain/preferences/pref-hidden.md": large("pref-hidden", true) });
  expect(await toolAnswer(pair.withEntry, "brain_doctor", {}, true)).toContain(ACTION);
  expect(await toolAnswer(pair.withoutEntry, "brain_doctor", {}, true)).not.toContain(ACTION);
});
