/**
 * Every writer of caller text refuses a call without the marker grammar by
 * name, before anything is read, fetched or written: with the grammar gone
 * the neutralizing could not run, and a planted marker would land live.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeCaptureNote } from "../../../../src/core/sources/capture/capture-note.ts";
import {
  handleCaptureUpdate,
  runTelegramCapture,
} from "../../../../src/core/sources/capture/telegram-capture.ts";
import { distillSource } from "../../../../src/core/sources/distill/distill-source.ts";
import { testMarkerGrammar } from "../../../helpers/rule-policy.ts";

let vault: string;
let fetched: number;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-marker-grammar-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  fetched = 0;
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

const NOW = new Date("2026-06-04T10:00:00Z");
const UPDATE = { update_id: 1, message: { chat: { id: 7 }, text: "buy milk" } };
const shared = {
  allowlist: new Set(["7"]),
  agent: "a",
  now: () => NOW,
  readMarkdownNeutralizeMode: () => "enforce" as const,
};

const WRITERS: ReadonlyArray<readonly [string, (grammar: object) => unknown]> = [
  [
    "writeCaptureNote",
    (grammar) =>
      writeCaptureNote(vault, {
        ...shared,
        body: "buy milk",
        provenance: { source: "cli", sender: "a", capturedAt: "2026-06-04T10:00:00Z" },
        ...grammar,
      } as never),
  ],
  [
    "distillSource",
    (grammar) =>
      distillSource(vault, { sourcePath: "source.md", claims: [{ text: "The sky is blue." }] }, {
        ...shared,
        now: NOW,
        ...grammar,
      } as never),
  ],
  [
    "handleCaptureUpdate",
    (grammar) => handleCaptureUpdate(vault, UPDATE, { ...shared, ...grammar } as never),
  ],
  [
    "runTelegramCapture",
    (grammar) =>
      runTelegramCapture(vault, {
        ...shared,
        maxCycles: 1,
        transport: {
          getUpdates: async () => {
            fetched += 1;
            return [UPDATE];
          },
          sendMessage: async () => {},
        },
        ...grammar,
      } as never),
  ],
];

const { isInlineMarker, isMarkerFenceInfo } = testMarkerGrammar.markerGrammar;
const MISSING: ReadonlyArray<readonly [string, object, string]> = [
  ["no grammar", {}, "markerGrammar"],
  ["a null grammar", { markerGrammar: null }, "markerGrammar"],
  [
    "a grammar without the fence reader",
    { markerGrammar: { isInlineMarker } },
    "markerGrammar.isMarkerFenceInfo",
  ],
  [
    "a grammar without the inline reader",
    { markerGrammar: { isMarkerFenceInfo } },
    "markerGrammar.isInlineMarker",
  ],
];

for (const [name, write] of WRITERS) {
  describe(`${name} takes the marker grammar from the caller`, () => {
    for (const [label, grammar, member] of MISSING) {
      test(`${label} is refused by name and nothing is written`, async () => {
        let raised: unknown = null;
        try {
          await write(grammar);
        } catch (err) {
          raised = err;
        }
        expect(raised).toBeInstanceOf(TypeError);
        expect((raised as Error).message).toBe(`${name} requires ${member} from the caller`);
        expect(readdirSync(join(vault, "Brain"))).toEqual([]);
        expect(fetched).toBe(0);
      });
    }

    test("the grammar of the notes door is accepted and the write lands", async () => {
      await write(testMarkerGrammar);
      expect(readdirSync(join(vault, "Brain"))).not.toEqual([]);
    });
  });
}
