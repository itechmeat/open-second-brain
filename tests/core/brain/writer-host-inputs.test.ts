import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The writers and readers that take the host's platform directories as a
 * required input refuse a caller that omits them by name, before anything
 * is written or answered, never resolving them against the running
 * process.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { appendApplyEvidence } from "../../../src/core/rules/apply-evidence.ts";
import { buildCaptureBoundary } from "../../../src/core/rules/capture-boundary.ts";
import { ingestSource } from "../../../src/core/sources/ingest/ingest.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { appendBrainNote } from "../../../src/core/brain/notes/note.ts";
import { createNote } from "../../../src/core/brain/notes/create-note.ts";
import { applyNoteRevert } from "../../../src/core/brain/notes/revert.ts";
import { exportBankBundle } from "../../../src/core/brain/portability/bundle.ts";
import { openPortability } from "../../../src/core/brain/portability/index.ts";
import { exportVaultGraph, importVaultGraph } from "../../../src/core/brain/portability/graph.ts";
import { restorePreferences } from "../../../src/core/brain/portability/preference-restore.ts";
import { writePreference } from "../../../src/core/rules/preference.ts";
import { writePreferenceTxn } from "../../../src/core/rules/preference-txn.ts";
import { writeSignal } from "../../../src/core/rules/signal.ts";
import { deleteBySource } from "../../../src/core/sources/source-cleanup.ts";
import { verifyTensions } from "../../../src/core/claims/tension-verdicts.ts";
import { detectTensionsInVault } from "../../../src/core/claims/tensions.ts";
import { applyWriteBatch } from "../../../src/core/brain/notes/write-batch.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { testPortabilityPolicy } from "../../helpers/portability-policy.ts";

const { importBankBundle, importOkfBundle, uninstallKnowledgePack } =
  await openPortability().groups("bankImport", "knowledgePack", "okf");
const { REPAIR_CONFIRM_PHRASE, runRepairLane } = await openLinkGraph().repairLane();

const mkTemp = tempDirs();

/** The refusal `requirePlatformDirsEnv` raises for the entry point `name`. */
function refusalOf(name: string): string {
  return `${name} requires the platform directories from host or entry code`;
}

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

/** Every file under `dir`, relative to it, with its content. */
function snapshotUnder(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const abs = join(entry.parentPath, entry.name);
        return [relative(dir, abs), readFileSync(abs, "utf8")];
      }),
  );
}

/** No options at all: the required platform directories are absent. */
const NONE = {} as never;

/** A note walk that finds nothing, for the operations that require one. */
const EMPTY_WALK = { roots: () => [], files: () => [] };

/** Seeds the preference the evidence names, so the call is valid but for the input. */
function seedPreference(vault: string): void {
  writePreference(vault, PREFERENCE, {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath: defaultConfigPath(),
  });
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
  {
    name: "appendBrainNote",
    write: (vault) => appendBrainNote({ vault, text: "a plain line", agent: "tester" } as never),
  },
  {
    name: "createNote",
    write: (vault) => createNote(vault, { path: "Notes/host-input.md", content: "x" } as never),
  },
  {
    name: "applyNoteRevert",
    write: (vault) =>
      applyNoteRevert(vault, { path: "Notes/host-input.md" } as never, "digest", {} as never, NONE),
  },
  {
    name: "importBankBundle",
    seed: seedPreference,
    write: (vault) =>
      importBankBundle(
        vault,
        exportBankBundle(vault, { policy: testPortabilityPolicy }),
        NONE,
        defaultConfigPath(),
      ),
  },
  {
    name: "importVaultGraph",
    seed: seedPreference,
    write: (vault) => importVaultGraph(vault, exportVaultGraph(vault), NONE),
  },
  {
    name: "importOkfBundle",
    write: (vault) => importOkfBundle(vault, { pages: [] } as never, NONE),
  },
  {
    name: "uninstallKnowledgePack",
    write: (vault) => uninstallKnowledgePack(vault, "team", {} as never, NONE),
  },
  { name: "restorePreferences", write: (vault) => restorePreferences(vault, [PREFERENCE], NONE) },
  {
    name: "ingestSource",
    write: (vault) =>
      ingestSource(
        vault,
        { sourcePath: "Articles/host-input.md", summary: "a summary", extraction: {} } as never,
        SNAPSHOT_GATE,
        { agent: "tester", now: new Date("2026-05-14T10:15:00Z") } as never,
      ),
  },
  {
    name: "deleteBySource",
    write: (vault) =>
      deleteBySource(vault, "Articles/host-input.md", {} as never, { confirm: true } as never),
  },
  {
    name: "runRepairLane",
    write: (vault) =>
      runRepairLane(vault, [], { apply: true, confirm: REPAIR_CONFIRM_PHRASE } as never),
  },
  {
    name: "detectTensionsInVault",
    write: (vault) =>
      detectTensionsInVault(vault, {
        noteWalk: EMPTY_WALK,
        resolveAgentName: () => "tester",
      } as never),
  },
];

describe("a writer without the platform directories refuses before writing", () => {
  for (const { name, seed, write } of WRITERS) {
    test(`${name} refuses by name and leaves the vault unchanged`, () => {
      const vault = mkTemp("o2b-writer-host-inputs-");
      bootstrapBrain(vault);
      seed?.(vault);
      const before = snapshotUnder(vault);
      expect(() => write(vault)).toThrow(refusalOf(name));
      expect(snapshotUnder(vault)).toEqual(before);
    });
  }
});

describe("a note writer checks the input before its vault guard, which may settle device state", () => {
  test("createNote refuses the missing input ahead of a missing vault", () => {
    expect(() =>
      createNote(null as never, { path: "Notes/host-input.md", content: "x" } as never),
    ).toThrow(refusalOf("createNote"));
  });

  test("applyNoteRevert refuses the missing input ahead of a missing vault", () => {
    expect(() =>
      applyNoteRevert(
        null as never,
        { path: "Notes/host-input.md" } as never,
        "digest",
        {} as never,
        NONE,
      ),
    ).toThrow(refusalOf("applyNoteRevert"));
  });
});

describe("a reader without the platform directories refuses rather than answering", () => {
  test("buildCaptureBoundary refuses by name instead of dropping the local exclusions", () => {
    const vault = mkTemp("o2b-reader-host-inputs-");
    bootstrapBrain(vault);
    expect(() => buildCaptureBoundary(vault, NONE, defaultConfigPath())).toThrow(
      refusalOf("buildCaptureBoundary"),
    );
  });

  test("verifyTensions refuses by name instead of leaving every subject unresolved", async () => {
    const vault = mkTemp("o2b-reader-host-inputs-");
    bootstrapBrain(vault);
    await expect(verifyTensions(vault, [], { noteWalk: EMPTY_WALK } as never)).rejects.toThrow(
      refusalOf("verifyTensions"),
    );
  });
});
