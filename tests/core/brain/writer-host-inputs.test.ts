/**
 * The writers whose locks live in the device-local state directory take
 * the host's platform directories as a required input. A caller that omits
 * them is refused by name before anything is written, never resolved
 * against the running process.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { appendApplyEvidence } from "../../../src/core/brain/apply-evidence.ts";
import { bootstrapBrain } from "../../../src/core/brain/init.ts";
import { writePreference } from "../../../src/core/brain/preference.ts";
import { writePreferenceTxn } from "../../../src/core/brain/preference-txn.ts";
import { writeSignal } from "../../../src/core/brain/signal.ts";
import { applyWriteBatch } from "../../../src/core/brain/write-batch.ts";
import { processDirsEnv } from "../../../src/core/platform-dirs.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const REFUSAL = /requires the platform directories from host or entry code/;

const PREFERENCE = {
  slug: "host-input-rule",
  topic: "host-input-rule",
  principle: "keep host inputs explicit",
  created_at: "2026-05-01T00:00:00Z",
  unconfirmed_until: "2026-05-30T00:00:00Z",
  status: "confirmed",
  confirmed_at: "2026-05-02T00:00:00Z",
  evidenced_by: [],
  confidence: "high",
} as const;

const SIGNAL = {
  topic: "host-input-signal",
  signal: "positive",
  agent: "tester",
  principle: "keep host inputs explicit",
  created_at: "2026-05-14T10:15:00Z",
  date: "2026-05-14",
  slug: "host-input-signal",
} as const;

/** Every file under `dir`, relative to it. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .toSorted();
}

/** No options at all: the required platform directories are absent. */
const NONE = {} as never;

/** Seeds the preference the evidence names, so the call is valid but for the input. */
function seedPreference(vault: string): void {
  writePreference(vault, PREFERENCE, { platformDirsEnv: processDirsEnv() });
}

/** A writer, what it needs in the vault first, and its call without the directories. */
interface Writer {
  readonly name: string;
  readonly seed?: (vault: string) => void;
  readonly write: (vault: string) => unknown;
}

const WRITERS: ReadonlyArray<Writer> = [
  {
    name: "appendApplyEvidence",
    seed: seedPreference,
    write: (vault) =>
      appendApplyEvidence(
        vault,
        {
          pref_id: `pref-${PREFERENCE.slug}`,
          artifact: "[[src/main.ts]]",
          result: "applied",
          agent: "tester",
          idempotency_key: "host-input-key",
        },
        NONE,
      ),
  },
  { name: "writeSignal", write: (vault) => writeSignal(vault, SIGNAL, NONE) },
  { name: "writePreference", write: (vault) => writePreference(vault, PREFERENCE, NONE) },
  {
    name: "writePreferenceTxn",
    write: (vault) => writePreferenceTxn(vault, PREFERENCE, [], NONE),
  },
  {
    name: "applyWriteBatch",
    write: (vault) =>
      applyWriteBatch(
        vault,
        [{ kind: "append_log_line", input: { text: "a plain line", agent: "tester" } }],
        NONE,
      ),
  },
];

describe("a writer without the platform directories refuses before writing", () => {
  for (const { name, seed, write } of WRITERS) {
    test(`${name} refuses by name and leaves the vault unchanged`, () => {
      const vault = mkTemp("o2b-writer-host-inputs-");
      bootstrapBrain(vault);
      seed?.(vault);
      const before = filesUnder(vault);
      expect(() => write(vault)).toThrow(REFUSAL);
      expect(filesUnder(vault)).toEqual(before);
    });
  }
});
