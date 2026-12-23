/**
 * The storage capacity finding is a figure over the whole vault, so below
 * local reach it is not taken. That has to hold for every pass that marks
 * its caller as withheld from private data, the repair preview included,
 * which names no reach of its own.
 */

import { afterEach, expect, test } from "bun:test";

import {
  notePage,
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

const CAP_BYTES = 1_000_000;

test("a repair preview does not say that a private page fills the brain folder", async () => {
  pair = privateEntryPair(
    { "Brain/_brain.yaml": `schema_version: 1\n\nstorage:\n  cap_bytes: ${CAP_BYTES}\n` },
    { "Brain/sources/hidden.md": notePage("x".repeat(CAP_BYTES * 2), { reserved: true }) },
  );
  for (const args of [{}, { repair: true }]) {
    const { withEntry, withoutEntry } = await remoteAnswers(pair, "brain_doctor", args);
    expect(withEntry).toBe(withoutEntry);
    expect(await toolAnswer(pair.withEntry, "brain_doctor", args, true)).toContain(
      "storage-capacity-critical",
    );
  }
});
