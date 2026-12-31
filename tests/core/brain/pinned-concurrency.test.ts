/**
 * The pinned note of a project under concurrent writers.
 *
 * Every pinned operation reads the text and writes the whole new one, so
 * without a lock two agents of a project appending at once lose one append. These tests spawn real
 * `bun` children, the same discipline as
 * `tests/core/brain/ingest/concurrent-shared-writes.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readPinnedContext } from "../../../src/core/delivery/pinned-project.ts";
import { repository } from "../../helpers/pinned-note.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const WRITERS = 4;
const PER_WRITER = 15;
const SPAWN_TIMEOUT_MS = 60_000;
/** Children spin until a shared instant so their writes really overlap. */
const BARRIER_LEAD_MS = 1_500;

let root: string;
let project: string;
let store: TestStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-pinned-race-"));
  project = repository(join(root, "alpha"));
  store = makeTestStore();
});

afterEach(() => {
  store.cleanup();
  rmSync(root, { recursive: true, force: true });
});

function srcModule(rel: string): string {
  return join(import.meta.dir, "../../../src", rel);
}

async function runWriters(lines: readonly string[]): Promise<void> {
  const script = join(root, "pinned-writer.ts");
  writeFileSync(
    script,
    [
      "const [workspaceDir, tag, count, startAt] = process.argv.slice(2);",
      "const caller = { vault: null, workspaceDir };",
      "while (Date.now() < Number(startAt)) Bun.sleepSync(1);",
      ...lines,
    ].join("\n"),
    "utf8",
  );
  const startAt = String(Date.now() + BARRIER_LEAD_MS);
  const procs = Array.from({ length: WRITERS }, (_, index) =>
    Bun.spawn([process.execPath, script, project, `w${index}`, String(PER_WRITER), startAt], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env },
    }),
  );
  const failures: string[] = [];
  await Promise.all(
    procs.map(async (proc) => {
      const err = await new Response(proc.stderr).text();
      const code = await proc.exited;
      if (code !== 0) failures.push(`exit ${code}: ${err.trim()}`);
    }),
  );
  expect(failures).toEqual([]);
}

function expectedTokens(): string[] {
  const out: string[] = [];
  for (let w = 0; w < WRITERS; w++) {
    for (let i = 0; i < PER_WRITER; i++) out.push(`note-w${w}-${i}`);
  }
  return out;
}

describe("pinned context concurrent writers", () => {
  test(
    "every append from concurrent processes lands",
    async () => {
      await runWriters([
        `import { appendPinnedContext } from ${JSON.stringify(srcModule("core/delivery/pinned-project.ts"))};`,
        "for (let i = 0; i < Number(count); i++) appendPinnedContext(caller, `note-${tag}-${i}`);",
      ]);

      const content = readPinnedContext({ vault: null, workspaceDir: project }).content;
      const missing = expectedTokens().filter((token) => !content.includes(token));
      expect(missing).toEqual([]);
    },
    SPAWN_TIMEOUT_MS,
  );

  test(
    "every batch append from concurrent processes lands",
    async () => {
      await runWriters([
        `import { applyPinnedOperations } from ${JSON.stringify(srcModule("core/delivery/pinned-project.ts"))};`,
        "for (let i = 0; i < Number(count); i++) {",
        "  applyPinnedOperations(caller, [{ op: 'append', content: `note-${tag}-${i}` }]);",
        "}",
      ]);

      const content = readPinnedContext({ vault: null, workspaceDir: project }).content;
      const missing = expectedTokens().filter((token) => !content.includes(token));
      expect(missing).toEqual([]);
    },
    SPAWN_TIMEOUT_MS,
  );
});
