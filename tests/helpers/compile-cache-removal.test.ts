/**
 * The end of a run with a compile cache something still writes to: the run
 * passes, and everything else a run leaves behind still fails it.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "./cli-timeout.ts";
import { removeCompileCache } from "./compile-cache-removal.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "./platform.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REPO_ROOT = join(import.meta.dir, "../..");
const RUNTIME = "v1.5.0-x86_64-0123456789-1000";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "o2b-compile-cache-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A cache folder with one entry, whose folder of the runtime refuses every removal. */
function heldCache(entry = "0123456789abcdef"): { root: string; release: () => void } {
  const root = join(dir, "cache");
  const folder = join(root, RUNTIME);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, entry), "x");
  chmodSync(folder, 0o500);
  return { root, release: () => chmodSync(folder, 0o700) };
}

describe.skipIf(IS_WINDOWS || CHMOD_CANNOT_DENY)("a compile cache that refuses its removal", () => {
  test("is removed as soon as it can be", async () => {
    const { root, release } = heldCache();
    const removal = removeCompileCache(root);
    // The first attempt was made and failed before the call returned.
    expect(existsSync(root)).toBe(true);
    release();
    expect(await removal).toBe(true);
    expect(existsSync(root)).toBe(false);
  });

  test("is left behind when its time is over, whole entries and unfinished ones", async () => {
    for (const entry of [
      "0123456789abcdef",
      "8e9c99c2",
      "8e9c99c2.Ab12Cd",
      ".0123456789abcdef-A.fedcba9876543210",
    ]) {
      const { root, release } = heldCache(entry);
      try {
        // oxlint-disable-next-line no-await-in-loop -- each uses the one folder
        expect(await removeCompileCache(root, 60)).toBe(false);
      } finally {
        release();
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  test("fails at once when the folder holds anything else", async () => {
    const { root, release } = heldCache("notes.md");
    try {
      const refusal = await removeCompileCache(root).catch((error: unknown) => error);
      expect(refusal).toMatchObject({ code: "EACCES" });
    } finally {
      release();
    }
    rmSync(root, { recursive: true, force: true });

    const beside = heldCache();
    writeFileSync(join(beside.root, "store.jsonl"), "{}");
    try {
      const refusal = await removeCompileCache(beside.root).catch((error: unknown) => error);
      expect(refusal).toMatchObject({ code: "EACCES" });
    } finally {
      beside.release();
    }
  });
});

describe("a removal that returns without an error and leaves the folder", () => {
  const leavesIt = (): void => {};

  test("is no removal: a cache is left behind and reported", async () => {
    const root = join(dir, "cache");
    mkdirSync(join(root, RUNTIME), { recursive: true });
    expect(await removeCompileCache(root, 60, leavesIt)).toBe(false);
  });

  test("is repeated until the folder is gone", async () => {
    const root = join(dir, "cache");
    mkdirSync(join(root, RUNTIME), { recursive: true });
    let attempts = 0;
    const removed = await removeCompileCache(root, 2_000, (folder, options) => {
      attempts += 1;
      if (attempts === 3) rmSync(folder, options);
    });
    expect({ removed, attempts, exists: existsSync(root) }).toEqual({
      removed: true,
      attempts: 3,
      exists: false,
    });
  });

  test("fails at once when the folder holds anything else", async () => {
    const root = join(dir, "cache");
    mkdirSync(root);
    writeFileSync(join(root, "store.jsonl"), "{}");
    const refusal = await removeCompileCache(root, 2_000, leavesIt).catch(
      (error: unknown) => error,
    );
    expect(refusal).toMatchObject({ message: `the removal left the folder ${root}` });
  });
});

describe("a run of the suite", () => {
  /** Run one test body under the common preload, with a temporary folder of its own. */
  async function runProbe(body: string): Promise<{ exit: number; output: string }> {
    const probe = join(dir, "probe.test.ts");
    writeFileSync(
      probe,
      `import { test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("probe", async () => {
${body}
});
`,
    );
    const { NODE_COMPILE_CACHE: _ofThisRun, ...env } = process.env;
    const child = Bun.spawn([process.execPath, "test", "--timeout", "30000", probe], {
      cwd: REPO_ROOT,
      env: { ...env, TMPDIR: dir, TMP: dir, TEMP: dir },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exit] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { exit, output: stdout + stderr };
  }

  test("passes while a detached process writes into the compile cache during the removal", async () => {
    // For a second there is always a folder made since the last look: a removal
    // that lists the cache, empties it and removes it mostly finds a new one. One
    // attempt may win, which ends the writer.
    const writer = join(dir, "writer.ts");
    const [ready, done] = [join(dir, "ready"), join(dir, "done")];
    writeFileSync(
      writer,
      `import { mkdirSync, rmdirSync, writeFileSync } from "node:fs";
const [folder, ready, done] = process.argv.slice(2);
const until = Date.now() + 1000;
for (let count = 1; Date.now() < until; count += 1) {
  try {
    mkdirSync(folder + "-" + count);
  } catch {
    break;
  }
  try {
    rmdirSync(folder + "-" + (count - 1));
  } catch {}
  if (count === 20) writeFileSync(ready, "");
}
writeFileSync(done, "");
`,
    );
    const { exit, output } = await runProbe(`
  const folder = join(process.env["NODE_COMPILE_CACHE"], "${RUNTIME}");
  const child = Bun.spawn([process.execPath, ${JSON.stringify(writer)}, folder, ${JSON.stringify(ready)}, ${JSON.stringify(done)}], {
    stdio: ["ignore", "ignore", "ignore"], detached: true,
  });
  child.unref();
  while (!existsSync(${JSON.stringify(ready)})) await Bun.sleep(5);`);
    while (!existsSync(done)) await Bun.sleep(20);
    expect(output).not.toContain("ENOTEMPTY");
    expect(output).toContain("1 pass");
    expect(exit).toBe(0);
    expect(readdirSync(dir).filter((name) => name.includes("node-compile-cache"))).toEqual([]);
  });

  test("still fails for a temporary folder its test left behind", async () => {
    const { exit, output } = await runProbe(`  mkdtempSync(join(tmpdir(), "o2b-left-behind-"));`);
    // Windows reports a leftover and does not fail the run (tests/setup.ts).
    if (IS_WINDOWS) expect(exit).toBe(0);
    else expect(exit).not.toBe(0);
    expect(output).toContain("1 temp entries outlived the test that made them: o2b-left-behind-");
  });
});
