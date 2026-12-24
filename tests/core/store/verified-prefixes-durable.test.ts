/**
 * The memory of verified shard prefixes (`src/core/store/verified-prefixes.ts`)
 * outlives a release and a killed hook: it is kept under the envelope rules
 * version and the store format, not the release, so a new release with the
 * same rules trusts it and other rules do not; a file keyed on the release
 * (2.0.9, 2.0.10) is read as empty and replaced; and it is on disk as soon
 * as a hook's read pass ends, or a large check is done, so a hook killed
 * before it exits keeps it.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { appendRecords } from "../../../src/core/store/appender.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { readStoreId } from "../../../src/core/store/store-inspect.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import {
  flushVerifiedPrefixes,
  resetVerifiedPrefixesForTests,
  trustVerifiedPrefixes,
  verifiedPrefixStats,
} from "../../../src/core/store/verified-prefixes.ts";
import {
  VERIFIED_PREFIXES_EAGER_LINES,
  VERIFIED_PREFIXES_VERIFIER,
} from "../../../src/core/store-engine/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

// The cases spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = resolve(HERE, "fixtures", "verified-prefixes-hook.ts");
const BUILD = resolve(HERE, "fixtures", "verified-prefixes-build.ts");

let env: StoreEnv | null = null;
afterEach(() => {
  resetVerifiedPrefixesForTests();
  env?.cleanup();
  env = null;
});

function append(e: StoreEnv, from: number, count: number, device = "dev-a"): void {
  appendRecords(
    openStore({ root: e.storeRoot, device }),
    Array.from({ length: count }, (_, i) => ({
      partition: "shared" as const,
      stream: "log" as const,
      kind: "log-event",
      agent: "t",
      body: {
        timestamp: "2026-11-20T09:00:00Z",
        event_type: "note",
        body: { text: `event ${from + i}` },
      },
    })),
  );
}

function memoryFiles(e: StoreEnv): string[] {
  const storeId = readStoreId(partitionDir(e.storeRoot, "shared"))!;
  const dir = deviceStateDirFor(storeId);
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.startsWith("verified-prefixes-"))
        .map((name) => join(dir, name))
    : [];
}

/** A read in a fresh process that opts in, its memory written when it returns. */
function trustingRead(e: StoreEnv) {
  resetVerifiedPrefixesForTests();
  trustVerifiedPrefixes();
  const read = readStreamRecords(e.storeRoot, "shared", { stream: "log" });
  const stats = verifiedPrefixStats();
  flushVerifiedPrefixes();
  resetVerifiedPrefixesForTests();
  return { read, stats };
}

interface HookRun {
  readonly version: string;
  readonly records: number;
  readonly trustedLines: number;
  readonly verifiedLines: number;
}

/** One hook process, standing for the build `build` describes. */
async function hook(
  e: StoreEnv,
  mode: "report" | "kill",
  build: { productVersion?: string; rulesVersion?: number } = {},
): Promise<{ exit: number | null; signal: string | null; run: HookRun | null; stderr: string }> {
  const childEnv: Record<string, string | undefined> = { ...process.env };
  delete childEnv["O2B_FIXTURE_PRODUCT_VERSION"];
  delete childEnv["O2B_FIXTURE_RULES_VERSION"];
  if (build.productVersion !== undefined) {
    childEnv["O2B_FIXTURE_PRODUCT_VERSION"] = build.productVersion;
  }
  if (build.rulesVersion !== undefined) {
    childEnv["O2B_FIXTURE_RULES_VERSION"] = String(build.rulesVersion);
  }
  const proc = Bun.spawn([process.execPath, "--preload", BUILD, HOOK, e.storeRoot, mode], {
    stdout: "pipe",
    stderr: "pipe",
    env: childEnv,
  });
  const exit = await proc.exited;
  const stdout = (await new Response(proc.stdout).text()).trim();
  const stderr = await new Response(proc.stderr).text();
  return {
    exit,
    signal: proc.signalCode === null ? null : String(proc.signalCode),
    run: stdout === "" ? null : (JSON.parse(stdout) as HookRun),
    stderr,
  };
}

async function reported(
  e: StoreEnv,
  build: { productVersion?: string; rulesVersion?: number } = {},
): Promise<HookRun> {
  const out = await hook(e, "report", build);
  expect({ exit: out.exit, stderr: out.stderr }).toEqual({ exit: 0, stderr: "" });
  return out.run!;
}

describe("verified prefixes across builds", () => {
  test("a release with the same envelope rules trusts what the previous release verified", async () => {
    env = makeStoreEnv("o2b-verified-release-", { legacyTree: false });
    append(env, 0, 12);
    const before = await reported(env, { productVersion: "9.0.0" });
    expect(before).toMatchObject({ version: "9.0.0", records: 12, verifiedLines: 12 });
    const after = await reported(env, { productVersion: "9.0.1" });
    expect(after).toMatchObject({
      version: "9.0.1",
      records: 12,
      trustedLines: 12,
      verifiedLines: 0,
    });
  });

  test("a build with other envelope rules checks every line again", async () => {
    env = makeStoreEnv("o2b-verified-rules-", { legacyTree: false });
    append(env, 0, 9);
    expect(await reported(env, { productVersion: "9.0.0" })).toMatchObject({ verifiedLines: 9 });
    const other = await reported(env, { productVersion: "9.0.0", rulesVersion: 2 });
    expect(other).toMatchObject({ records: 9, trustedLines: 0, verifiedLines: 9 });
    // ... and keeps its own memory, which a build of the first rules does not trust.
    expect(await reported(env, { productVersion: "9.0.0", rulesVersion: 2 })).toMatchObject({
      trustedLines: 9,
      verifiedLines: 0,
    });
    expect(await reported(env, { productVersion: "9.0.0" })).toMatchObject({
      trustedLines: 0,
      verifiedLines: 9,
    });
  });

  test("a memory a release-keyed build wrote (2.0.9, 2.0.10) is not trusted, and is replaced", () => {
    env = makeStoreEnv("o2b-verified-old-key-", { legacyTree: false });
    append(env, 0, 7);
    trustingRead(env);
    const [file] = memoryFiles(env);
    // The same entries, under the key 2.0.10 wrote: `<release>/<format>`.
    for (const old of ["2.0.10/1", "2.0.9/1"]) {
      const memory = JSON.parse(readFileSync(file!, "utf8")) as Record<string, unknown>;
      writeFileSync(file!, JSON.stringify({ ...memory, verifier: old }));
      const after = trustingRead(env);
      expect(after.stats).toMatchObject({ trustedLines: 0, verifiedLines: 7, remembered: 1 });
      expect(after.read.records).toHaveLength(7);
      const rewritten = JSON.parse(readFileSync(file!, "utf8")) as { verifier: string };
      expect(rewritten.verifier).toBe(VERIFIED_PREFIXES_VERIFIER);
      expect(trustingRead(env).stats).toMatchObject({ trustedLines: 7, verifiedLines: 0 });
    }
  });
});

describe("verified prefixes written before the process exits", () => {
  test("a hook killed right after its read pass keeps what the pass verified", async () => {
    env = makeStoreEnv("o2b-verified-killed-", { legacyTree: false });
    append(env, 0, 15);
    const killed = await hook(env, "kill");
    expect(killed.run).toBeNull();
    if (process.platform !== "win32") expect(killed.signal).toBe("SIGKILL");
    expect(memoryFiles(env)).toHaveLength(1);
    expect(await reported(env)).toMatchObject({ records: 15, trustedLines: 15, verifiedLines: 0 });
  });

  test("reads that checked many lines, across shards, write the memory at once; a few lines wait", () => {
    env = makeStoreEnv("o2b-verified-eager-", { legacyTree: false });
    append(env, 0, 3);
    trustVerifiedPrefixes();
    readStreamRecords(env.storeRoot, "shared", { stream: "log" });
    expect(memoryFiles(env)).toEqual([]);
    resetVerifiedPrefixesForTests();
    // A second shard, smaller than the bound by itself: the two together reach it.
    append(env, 3, VERIFIED_PREFIXES_EAGER_LINES - 3, "dev-b");
    trustVerifiedPrefixes();
    readStreamRecords(env.storeRoot, "shared", { stream: "log" });
    expect(verifiedPrefixStats()).toMatchObject({ verifiedLines: VERIFIED_PREFIXES_EAGER_LINES });
    const files = memoryFiles(env);
    expect(files).toHaveLength(1);
    const memory = JSON.parse(readFileSync(files[0]!, "utf8")) as { shards: object };
    expect(Object.keys(memory.shards)).toHaveLength(2);
    resetVerifiedPrefixesForTests();
    trustVerifiedPrefixes();
    readStreamRecords(env.storeRoot, "shared", { stream: "log" });
    expect(verifiedPrefixStats()).toMatchObject({
      trustedLines: VERIFIED_PREFIXES_EAGER_LINES,
      verifiedLines: 0,
    });
  });
});
