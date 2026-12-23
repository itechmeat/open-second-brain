/**
 * The payload findings of the doctor below local reach. A ref to a payload
 * can sit in a private page, in a private row of the continuity ledger or
 * in a payload only those name, and the finding about it names a place,
 * counts the places and fills a capped list, so the refs are bounded to the
 * ones the caller may see before any of that.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync } from "node:fs";
import { join } from "node:path";

import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";

import {
  notePage,
  type Pages,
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

const LEDGER = "Brain/log/continuity/2026-05-01.device.jsonl";
const digest = (text: string): string => createHash("sha256").update(text).digest("hex");
const ref = (text: string): string => `osb-payload://${digest(text)}`;
const stored = (text: string): string => `Brain/.payloads/${digest(text)}.txt`;
const turn = (text: string, reserved: boolean): string =>
  `${JSON.stringify({ kind: "session_turn", ...(reserved ? { private: true } : {}), payload: { text } })}\n`;

interface Case {
  readonly title: string;
  readonly shared: Pages;
  readonly reserved: Pages;
  /** What the local answer over the vault with the entry has to hold. */
  readonly localNames: ReadonlyArray<string>;
}

const numbered = (count: number, build: (index: number) => [string, string]): Pages =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => build(index)));

const CASES: ReadonlyArray<Case> = [
  {
    title: "a missing payload a private page names as well",
    shared: { "Notes/open.md": notePage(ref("one")) },
    // In a folder of its own, so the walk may meet it on either side.
    reserved: {
      "Aside/hidden.md": notePage(ref("one"), { reserved: true }),
      "Zone/hidden.md": notePage(ref("one"), { reserved: true }),
    },
    localNames: ["is referenced by 3 place(s)"],
  },
  {
    title: "private refs that would fill the capped list",
    shared: numbered(20, (i) => [`Notes/open-${i}.md`, notePage(ref(`open-${i}`))]),
    reserved: numbered(30, (i) => [
      `Notes/hidden-${i}.md`,
      notePage(ref(`hidden-${i}`), { reserved: true }),
    ]),
    localNames: ["(and 30 more missing payloads)"],
  },
  {
    title: "a private ledger row that names a missing payload",
    shared: { "Notes/open.md": notePage(ref("one")) },
    reserved: { [LEDGER]: turn(ref("one"), true) },
    localNames: ["is referenced by 2 place(s)"],
  },
  {
    title: "a missing payload named inside the payload of a private page",
    shared: { "Notes/open.md": notePage(ref("one")) },
    reserved: {
      "Notes/hidden.md": notePage(ref(`outer ${ref("one")}`), { reserved: true }),
      [stored(`outer ${ref("one")}`)]: `outer ${ref("one")}`,
    },
    localNames: ["is referenced by 2 place(s)"],
  },
  {
    title: "a stored payload nothing names",
    shared: {},
    reserved: { [stored("reserved text")]: "reserved text" },
    localNames: ["payload-orphan", digest("reserved text")],
  },
];

describe("brain_doctor reports payloads over the refs the caller may see", () => {
  for (const { title, shared, reserved, localNames } of CASES) {
    test(title, async () => {
      pair = privateEntryPair(shared, reserved);
      for (const args of [{}, { repair: true }]) {
        const { withEntry, withoutEntry } = await remoteAnswers(pair, "brain_doctor", args);
        expect(withEntry).toBe(withoutEntry);
      }
      const local = await toolAnswer(pair.withEntry, "brain_doctor", {}, true);
      for (const name of localNames) expect(local).toContain(name);
    });
  }

  test("what a remote caller may see is still reported", async () => {
    const { shared, reserved } = CASES[0]!;
    pair = privateEntryPair({ ...shared, "Notes/other.md": notePage(ref("two")) }, reserved);
    const remote = await toolAnswer(pair.withEntry, "brain_doctor");
    expect(remote).toContain(`payload ${ref("one")} is referenced by 1 place(s)`);
    expect(remote).toContain(`payload ${ref("two")} is referenced by 1 place(s)`);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a note no one can read is told of whether or not a payload is stored",
    async () => {
      pair = privateEntryPair(
        { "Notes/shut.md": notePage("Text.") },
        { [stored("reserved text")]: "reserved text" },
      );
      for (const { vault } of [pair.withEntry, pair.withoutEntry]) {
        chmodSync(join(vault, "Notes/shut.md"), 0);
      }
      const remote = await remoteAnswers(pair, "brain_doctor");
      expect(remote.withEntry).toBe(remote.withoutEntry);
    },
  );

  test("a payload a ledger row names as well is reported under the page", async () => {
    pair = privateEntryPair(
      { [LEDGER]: turn(ref("one"), false), "Notes/open.md": notePage(ref("one")) },
      {},
    );
    expect(await toolAnswer(pair.withEntry, "brain_doctor")).toContain("(first: Notes/open.md)");
  });
});
