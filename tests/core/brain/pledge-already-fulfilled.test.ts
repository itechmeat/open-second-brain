/**
 * A second fulfilment of a pledge throws the typed `PledgeAlreadyFulfilledError`
 * (task-board design D5.1): a `PledgeError` with the message the untyped
 * refusal carried, so every caller that matched the old error still does,
 * and the board can answer `already-done` without reading the message.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  addPledge,
  fulfillPledge,
  PledgeAlreadyFulfilledError,
  PledgeError,
} from "../../../src/core/commitments/pledges.ts";

const NOW = new Date("2026-06-19T12:00:00Z");
const SOURCE_REL = "notes/call.md";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-pledge-fulfilled-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(vault, "notes"), { recursive: true });
  writeFileSync(join(vault, SOURCE_REL), "I will send the draft by Thursday.\n", "utf8");
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

test("a second fulfilPledge throws PledgeAlreadyFulfilledError, a PledgeError with the same message", () => {
  const added = addPledge(vault, {
    title: "Send the draft",
    due: "2026-06-25",
    source: SOURCE_REL,
    evidence: ["I will send the draft by Thursday"],
    agent: "a",
    now: NOW,
  });
  fulfillPledge(vault, { slug: added.slug, date: "2026-06-20", now: NOW });
  const before = readFileSync(added.path);
  let caught: unknown = null;
  try {
    fulfillPledge(vault, { slug: added.slug, date: "2026-06-21", now: NOW });
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(PledgeAlreadyFulfilledError);
  expect(caught).toBeInstanceOf(PledgeError);
  expect((caught as Error).message).toBe(`pledge already fulfilled: ${added.slug} (on 2026-06-20)`);
  expect(readFileSync(added.path).equals(before)).toBe(true);
});
