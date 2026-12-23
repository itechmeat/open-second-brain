/**
 * Test isolation fails closed (`src/core/store/test-isolation.ts`): a
 * store write from a test runner that did not load the suite's preload is
 * refused before anything is written, with a message that names the
 * cause; the same write under the preload lands.
 *
 * The end-to-end proof runs a real test file of the suite from another
 * directory (where no `bunfig.toml` loads the preload) against a store
 * that stands in for a developer's real one, and checks that nothing
 * reached it.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import {
  TEST_PRELOAD_ENV,
  UnisolatedTestWriteError,
} from "../../../src/core/store/test-isolation.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";

const REPO = join(import.meta.dir, "..", "..", "..");
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).toReversed()) fn();
});

function store(): TestStore {
  const s = makeTestStore("o2b-test-isolation-");
  cleanups.push(() => s.cleanup());
  return s;
}

function note(root: string): () => void {
  return () =>
    appendRecord(openStore({ root, device: "test-device" }), {
      partition: "shared",
      stream: "log",
      kind: "log-event",
      agent: "t",
      body: { timestamp: "2026-12-01T00:00:00Z", event_type: "note", body: { text: "x" } },
    });
}

/** Every record file under the store's `shared` partition. */
function recordFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".jsonl")) out.push(path);
    }
  };
  walk(partitionDir(root, "shared"));
  return out;
}

test("under the preload a store write lands", () => {
  const s = store();
  expect(process.env[TEST_PRELOAD_ENV]).toBe("1");
  expect(note(s.root)).not.toThrow();
  expect(recordFiles(s.root).length).toBe(1);
});

test("a test runner without the preload's mark writes nothing and says why", () => {
  const s = store();
  const saved = process.env[TEST_PRELOAD_ENV];
  delete process.env[TEST_PRELOAD_ENV];
  try {
    expect(note(s.root)).toThrow(UnisolatedTestWriteError);
    expect(note(s.root)).toThrow(/runs without the suite's preload \(tests\/setup\.ts\)/);
  } finally {
    process.env[TEST_PRELOAD_ENV] = saved;
  }
  expect(recordFiles(s.root)).toEqual([]);
});

test("a suite test file run from another directory stops before it writes the store it finds", () => {
  const s = store();
  const parent = mkdtempSync(join(tmpdir(), "o2b-test-isolation-run-"));
  cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
  // A probe test that writes the configured store, as a leaked test did.
  const probe = join(parent, "probe.test.ts");
  writeFileSync(
    probe,
    [
      'import { test } from "bun:test";',
      `import { appendRecord } from ${JSON.stringify(join(REPO, "src/core/store/appender.ts"))};`,
      `import { openStore } from ${JSON.stringify(join(REPO, "src/core/store/store-open.ts"))};`,
      'test("writes", () => {',
      "  appendRecord(openStore({ root: process.env.OPEN_SECOND_BRAIN_STORE_ROOT!, device: 'probe' }), {",
      '    partition: "shared", stream: "log", kind: "log-event", agent: "t",',
      '    body: { timestamp: "2026-12-01T00:00:00Z", event_type: "note", body: { text: "leak" } },',
      "  });",
      "});",
    ].join("\n"),
  );
  const cwd = join(parent, "elsewhere");
  mkdirSync(cwd);
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env[TEST_PRELOAD_ENV];
  env["OPEN_SECOND_BRAIN_STORE_ROOT"] = s.root;
  const run = Bun.spawnSync([process.execPath, "test", probe], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  const said = `${run.stdout.toString()}${run.stderr.toString()}`;
  expect(run.exitCode).not.toBe(0);
  expect(said).toContain("runs without the suite's preload");
  expect(recordFiles(s.root)).toEqual([]);
}, 90_000);

/** A probe file under `parent` that writes the store named by the environment, as a test or a script. */
function probeFile(parent: string, name: string, asTest: boolean): string {
  const path = join(parent, name);
  const write = [
    `appendRecord(openStore({ root: process.env.OPEN_SECOND_BRAIN_STORE_ROOT!, device: 'probe' }), {`,
    '  partition: "shared", stream: "log", kind: "log-event", agent: "t",',
    '  body: { timestamp: "2026-12-01T00:00:00Z", event_type: "note", body: { text: "probe" } },',
    "});",
  ];
  writeFileSync(
    path,
    [
      ...(asTest ? ['import { test } from "bun:test";'] : []),
      `import { appendRecord } from ${JSON.stringify(join(REPO, "src/core/store/appender.ts"))};`,
      `import { openStore } from ${JSON.stringify(join(REPO, "src/core/store/store-open.ts"))};`,
      ...(asTest ? ['test("writes", () => {', ...write, "});"] : write),
    ].join("\n"),
  );
  return path;
}

/** The environment of a run outside the suite: no preload mark, no test mode of this run. */
function outsideEnv(root: string): Record<string, string> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env[TEST_PRELOAD_ENV];
  delete env["NODE_ENV"];
  env["OPEN_SECOND_BRAIN_STORE_ROOT"] = root;
  return env;
}

test("a directory of test files run from another directory stops before it writes", () => {
  const s = store();
  const parent = mkdtempSync(join(tmpdir(), "o2b-test-isolation-dir-"));
  cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
  const dir = join(parent, "suite");
  mkdirSync(dir);
  probeFile(dir, "a.test.ts", true);
  probeFile(dir, "b.test.ts", true);
  const cwd = join(parent, "elsewhere");
  mkdirSync(cwd);
  const run = Bun.spawnSync([process.execPath, "test", dir], {
    cwd,
    env: outsideEnv(s.root),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  expect(run.exitCode).not.toBe(0);
  expect(`${run.stdout.toString()}${run.stderr.toString()}`).toContain(
    "runs without the suite's preload",
  );
  expect(recordFiles(s.root)).toEqual([]);
}, 90_000);

test("a user's own script whose name ends in .test.ts, run as a script, writes", () => {
  const s = store();
  const parent = mkdtempSync(join(tmpdir(), "o2b-test-isolation-script-"));
  cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
  const script = probeFile(parent, "check.test.ts", false);
  const run = Bun.spawnSync([process.execPath, "run", script], {
    cwd: parent,
    env: outsideEnv(s.root),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  expect(`${run.stdout.toString()}${run.stderr.toString()}`).not.toContain(
    "runs without the suite's preload",
  );
  expect(run.exitCode).toBe(0);
  expect(recordFiles(s.root).length).toBe(1);
}, 90_000);
