/**
 * What the payload gc may call unreferenced (change upkeep-data-guards):
 * the records of the brain store count, and a place that could not be read
 * means nothing is removed. Below local reach the doctor says so without
 * naming the place.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { PAYLOAD_GC_GRACE_MS, PayloadRegistry } from "../../../src/core/brain/payload-registry.ts";
import { importSessionRecall } from "../../../src/core/brain/session-recall.ts";
import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../../src/core/search/attestation-index-stamp.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { payloadPath, payloadsDir } from "../../../src/core/state/machine-state-paths.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import {
  buildPayloadInventory,
  collectPayloadGarbage,
} from "../../../src/core/upkeep/payload-inventory.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./store-only/fixtures.ts";

let env: StoreEnv;

beforeEach(() => {
  env = makeStoreEnv("o2b-payload-gc-refs-", { dualWrite: false, legacyTree: true });
});

afterEach(() => {
  env.cleanup();
  forgetMachineStateCache();
});

function switchMachine(): void {
  switchDevice(env.storeRoot);
  forgetMachineStateCache();
}

/** Store one payload, old enough for the gc; its digest. */
function storePayload(seed: string): string {
  const { payloads } = new PayloadRegistry({
    vault: env.vault,
    maxInlineChars: 10,
  }).externalizeOversized(seed.repeat(300));
  const sha = payloads[0]!.ref.replace(/^.*\/\//, "");
  age(sha);
  return sha;
}

function age(sha: string): void {
  const old = new Date(Date.now() - PAYLOAD_GC_GRACE_MS - 60_000);
  utimesSync(payloadPath(env.vault, sha), old, old);
}

const gc = (apply = true) =>
  collectPayloadGarbage(env.vault, { apply, configPath: env.configPath });
const kept = (sha: string): boolean => existsSync(payloadPath(env.vault, sha));

function append(partition: "shared" | "private", sha: string): void {
  appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
    partition,
    stream: "events",
    kind: "note",
    agent: "t",
    body: { text: `[payload: osb-payload://${sha} chars=900]` },
  });
}

function shardsOf(partition: "shared" | "private"): string[] {
  const root = join(env.storeRoot, partition);
  return (readdirSync(root, { recursive: true }) as string[])
    .filter((rel) => rel.endsWith(".jsonl"))
    .map((rel) => join(root, rel));
}

function doctor(opts: { withholdsPrivate?: true; reach?: "remote" } = {}) {
  const report = runDoctor(
    env.vault,
    {
      policy: testRulePolicy,
      configPath: env.configPath,
      env: process.env,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStamp,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      protectToOwner: restrictToOwner,
      ...opts,
    },
    env.configPath,
  );
  return [...report.errors, ...report.warnings].filter((i) => i.code.startsWith("payload-"));
}

describe("payload gc on a machine that keeps its memory in the store", () => {
  test("keeps a payload an imported session row names", () => {
    switchMachine();
    importSessionRecall(env.vault, {
      sessionId: "s",
      createdAt: "2026-12-01T10:00:00.000Z",
      turns: [
        {
          turnId: "t1",
          role: "user",
          timestamp: "2026-12-01T10:00:01.000Z",
          text: "QUJD".repeat(3000),
        },
      ],
    });
    const shas = readdirSync(payloadsDir(env.vault)).map((name) => name.replace(/\.txt$/, ""));
    expect(shas.length).toBeGreaterThan(0);
    shas.forEach(age);

    expect(doctor()).toEqual([]);
    expect(gc()).toMatchObject({ removed: [], unread: [] });
    expect(shas.every(kept)).toBe(true);
  });

  test("keeps one named in either partition and still removes one nothing names", () => {
    switchMachine();
    const shared = storePayload("QUJD");
    const hidden = storePayload("QkNE");
    const orphan = storePayload("Q0RF");
    append("shared", shared);
    append("private", hidden);

    const result = gc();
    expect(result.unread).toEqual([]);
    expect(result.orphans.map((o) => o.sha256)).toEqual([orphan]);
    expect([kept(shared), kept(hidden), kept(orphan)]).toEqual([true, true, false]);
  });

  test("a damaged or lost shard stops the removal and is named", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    append("private", sha);
    const [shard] = shardsOf("private");
    // This machine has read the shard before, so its loss is known.
    buildPayloadInventory(env.vault, env.configPath);
    writeFileSync(shard!, "{ not a record }\n{ nor this }\n");

    const result = gc();
    expect(result.removed).toEqual([]);
    expect(result.unread.some((gap) => gap.path.startsWith("store/private"))).toBe(true);
    expect(kept(sha)).toBe(true);
  });

  test("a partition whose identity file is gone stops the removal", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    append("private", sha);
    rmSync(join(env.storeRoot, "private", "store.json"));

    const result = gc();
    expect(result.removed).toEqual([]);
    expect(result.unread.length).toBeGreaterThan(0);
    expect(kept(sha)).toBe(true);
  });

  test("below local reach the finding keeps its code and names no place", () => {
    switchMachine();
    storePayload("QUJD");
    append("private", "a".repeat(64));
    writeFileSync(shardsOf("private")[0]!, "{ not a record }\n{ nor this }\n");

    const local = doctor();
    expect(local.map((i) => i.code)).toEqual(["payload-scan-incomplete"]);
    expect(local[0]!.message).toContain("store/private");
    for (const opts of [{ withholdsPrivate: true } as const, { reach: "remote" } as const]) {
      const remote = doctor(opts);
      expect(remote.map((i) => i.code)).toEqual(["payload-scan-incomplete"]);
      expect(remote[0]!.path).toBeUndefined();
      expect(remote[0]!.message).not.toContain("private");
      expect(remote[0]!.message).not.toContain("store");
      expect(remote[0]!.message).not.toMatch(/\d/);
    }
  });

  test("below local reach a missing payload only private records name is not reported", () => {
    switchMachine();
    const both = "b".repeat(64);
    append("shared", storePayload("QUJD"));
    append("private", "a".repeat(64));
    append("private", both);
    append("shared", both);

    expect(doctor().map((i) => i.code)).toEqual(["payload-missing", "payload-missing"]);
    for (const opts of [{ withholdsPrivate: true } as const, { reach: "remote" } as const]) {
      const remote = doctor(opts);
      expect(remote).toHaveLength(1);
      expect(remote[0]!.message).toContain(both);
      expect(remote[0]!.message).toContain("by 1 place(s)");
      expect(remote[0]!.message).not.toContain("private");
    }
  });
});

describe("payload gc with a place it cannot read", () => {
  test.skipIf(CHMOD_CANNOT_DENY)("an unreadable page or folder stops every removal", () => {
    const inPage = storePayload("QUJD");
    const inFolder = storePayload("QkNE");
    const page = join(env.vault, "Page.md");
    const folder = join(env.vault, "Closed");
    writeFileSync(page, `osb-payload://${inPage}\n`);
    mkdirSync(folder);
    writeFileSync(join(folder, "Inner.md"), `osb-payload://${inFolder}\n`);
    chmodSync(page, 0o000);
    chmodSync(folder, 0o000);
    try {
      for (const apply of [false, true]) {
        const result = gc(apply);
        expect(result.orphans).toEqual([]);
        expect(result.removed).toEqual([]);
        expect(result.unread.map((gap) => gap.path).toSorted()).toEqual(["Closed", "Page.md"]);
      }
      expect([kept(inPage), kept(inFolder)]).toEqual([true, true]);
      expect(doctor().map((i) => i.code)).toEqual(["payload-scan-incomplete"]);
      for (const issue of doctor({ reach: "remote" })) {
        expect(issue.message).not.toMatch(/Closed|Page/);
      }
    } finally {
      chmodSync(page, 0o600);
      chmodSync(folder, 0o700);
    }
    expect(gc()).toMatchObject({ orphans: [], unread: [] });
  });

  test.skipIf(process.platform === "win32")("a link to a folder outside stops the removal", () => {
    const sha = storePayload("QUJD");
    const outside = join(env.parent, "elsewhere");
    mkdirSync(outside);
    writeFileSync(join(outside, "Note.md"), `osb-payload://${sha}\n`);
    symlinkSync(outside, join(env.vault, "Linked"));

    expect(gc().unread.map((gap) => gap.path)).toEqual(["Linked"]);
    expect(kept(sha)).toBe(true);

    // A linked text file is read, and a link inside the vault is met anyway.
    rmSync(join(env.vault, "Linked"));
    symlinkSync(join(outside, "Note.md"), join(env.vault, "Linked.md"));
    symlinkSync(join(env.vault, "Brain"), join(env.vault, "Inside"));
    expect(gc()).toMatchObject({ orphans: [], unread: [] });
    expect(kept(sha)).toBe(true);
  });
});
