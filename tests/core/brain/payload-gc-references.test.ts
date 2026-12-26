/**
 * What the payload gc may call unreferenced (change upkeep-data-guards):
 * the records of the brain store count, and a place that could not be read
 * means nothing is removed. Below local reach the doctor says so without
 * naming the place.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { PAYLOAD_GC_GRACE_MS, PayloadRegistry } from "../../../src/core/brain/payload-registry.ts";
import { importSessionRecall } from "../../../src/core/brain/session-recall.ts";
import { openDoctor } from "../../../src/core/brain/doctor/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { payloadPath, payloadsDir } from "../../../src/core/state/machine-state-paths.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { forEachPartitionRecord } from "../../../src/core/store/state-digest.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import {
  buildPayloadInventory,
  collectPayloadGarbage,
  scanPayloadReferences,
} from "../../../src/core/upkeep/payload-inventory.ts";
import {
  bindingFilesSetAside,
  bindVaultToStore,
  vaultBindingPath,
} from "../../../src/core/vault-adapter/vault-binding.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./store-only/fixtures.ts";
import { payloadPort } from "../../helpers/upkeep-ports.ts";
import { treeSnapshot } from "../../helpers/vault-digest.ts";

const { applyRepair, runDoctor } = await openDoctor().groups("pass", "repair");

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
    declared: undefined,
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
  collectPayloadGarbage(env.vault, { operations: payloadPort, apply, configPath: env.configPath });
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

/** Leave the last record of every shard of the partition half written. */
function breakShards(partition: "shared" | "private"): void {
  for (const path of shardsOf(partition)) appendFileSync(path, '{"half":');
}

function doctor(opts: { withholdsPrivate?: true; reach?: "remote" } = {}) {
  const report = runDoctor(
    env.vault,
    {
      policy: testRulePolicy,
      configPath: env.configPath,
      env: process.env,
      platformDirsEnv: processDirsEnv(),
      searchOperations,
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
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

  test("a damaged shard, or one that is gone, stops the removal and is named", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    append("private", sha);
    const [shard] = shardsOf("private");
    // This machine has read the shard before, so its loss is known.
    forEachPartitionRecord(join(env.storeRoot, "private"), {}, {});
    writeFileSync(shard!, "{ not a record }\n{ nor this }\n");
    const stopped = (): void => {
      const result = gc();
      expect(result.removed).toEqual([]);
      expect(result.unread.some((gap) => gap.path.startsWith("store/private"))).toBe(true);
      expect(kept(sha)).toBe(true);
    };
    stopped();
    rmSync(shard!);
    stopped();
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

  test("below local reach a damaged private shard is not told of, a shared one without its place", () => {
    switchMachine();
    append("private", "a".repeat(64));
    append("shared", storePayload("QUJD"));
    writeFileSync(shardsOf("private")[0]!, "{ not a record }\n{ nor this }\n");

    const local = doctor();
    expect(local.map((i) => i.code)).toEqual(["payload-scan-incomplete"]);
    expect(local[0]!.message).toContain("store/private");
    const incomplete = (opts: Parameters<typeof doctor>[0]) =>
      doctor(opts).filter((i) => i.code === "payload-scan-incomplete");
    expect(incomplete({ withholdsPrivate: true })).toEqual([]);
    expect(incomplete({ reach: "remote" })).toEqual([]);

    writeFileSync(shardsOf("shared")[0]!, "{ not a record }\n{ nor this }\n");
    for (const opts of [{ withholdsPrivate: true } as const, { reach: "remote" } as const]) {
      const remote = incomplete(opts);
      expect(remote).toHaveLength(1);
      expect(remote[0]!.path).toBeUndefined();
      expect(remote[0]!.message).not.toContain("private");
      expect(remote[0]!.message).not.toContain("store");
      expect(remote[0]!.message).not.toMatch(/\d/);
    }
  });

  test.skipIf(process.platform === "win32")(
    "reports a missing payload named only by the store when no payload file is stored",
    () => {
      switchMachine();
      const missing = "d".repeat(64);
      append("shared", missing);
      symlinkSync(join(env.parent, "gone"), join(env.vault, "Away"));

      const inventory = buildPayloadInventory(env.vault, env.configPath, payloadPort);

      expect(inventory.stored).toEqual([]);
      expect(inventory.missing.map((entry) => entry.sha256)).toEqual([missing]);
      expect(inventory.unread.map((gap) => gap.path)).toEqual(["Away"]);
    },
  );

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

/** Store a payload whose own text names `inner`; its digest. */
function storeNaming(inner: string): string {
  const { payloads } = new PayloadRegistry({
    vault: env.vault,
    maxInlineChars: 10,
    maxTextChars: 100,
    declared: undefined,
  }).externalizeOversized(`osb-payload://${inner} `.repeat(30));
  const sha = payloads[0]!.ref.replace(/^.*\/\//, "");
  age(sha);
  return sha;
}

test("below local reach a gap in the private partition changes no finding", () => {
  switchMachine();
  storePayload("QUJD");
  append("shared", "a".repeat(64));
  append("private", "b".repeat(64));
  const remote = (): unknown => [doctor({ reach: "remote" }), doctor({ withholdsPrivate: true })];
  const before = remote();
  expect(doctor().map((i) => i.code)).toContain("payload-orphan");
  expect(JSON.stringify(before)).not.toContain("payload-orphan");

  breakShards("private");

  expect(doctor().map((i) => i.code)).toContain("payload-scan-incomplete");
  expect(remote()).toEqual(before);

  // One in the shared partition is told of, without a path.
  breakShards("shared");
  const told = doctor({ reach: "remote" }).filter((i) => i.code === "payload-scan-incomplete");
  expect(told).toHaveLength(1);
  expect(told[0]!.message).not.toContain("store/");
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "below local reach an unreadable payload only private records name changes no finding",
  () => {
    switchMachine();
    const sha = storePayload("QUJD");
    append("private", sha);
    const remote = (): unknown => [doctor({ reach: "remote" }), doctor({ withholdsPrivate: true })];
    const before = remote();
    chmodSync(payloadPath(env.vault, sha), 0);

    expect(doctor().map((i) => i.code)).toContain("payload-scan-incomplete");
    expect(remote()).toEqual(before);

    append("shared", sha);
    expect(doctor({ reach: "remote" }).map((i) => i.code)).toContain("payload-scan-incomplete");
  },
);

test.skipIf(process.platform === "win32")(
  "below local reach a gap in a vault page is told of behind any number of private ones",
  () => {
    switchMachine();
    storePayload("QUJD");
    const incomplete = () =>
      doctor({ reach: "remote" }).filter((i) => i.code === "payload-scan-incomplete");
    for (let i = 0; i < 120; i++) {
      symlinkSync(join(env.parent, "gone"), join(env.storeRoot, "private", `away-${i}`));
    }
    expect(doctor().map((i) => i.code)).toContain("payload-scan-incomplete");
    expect(incomplete()).toEqual([]);

    symlinkSync(join(env.parent, "gone"), join(env.vault, "Away.md"));
    // The private gaps fill the list, so the page is only counted in its last row.
    const { unread } = buildPayloadInventory(env.vault, env.configPath, payloadPort);
    expect(unread.at(-1)!.path).toBe("...");
    expect(incomplete()).toHaveLength(1);
  },
);

test("with no payload stored the doctor and the gc read no store and report no gap", () => {
  switchMachine();
  append("shared", "d".repeat(64));
  breakShards("shared");

  expect(buildPayloadInventory(env.vault, env.configPath, payloadPort).unread).not.toEqual([]);
  expect(doctor()).toEqual([]);
  expect(gc()).toMatchObject({ orphans: [], removed: [], unread: [], vaultsRead: [] });
});

test("on a machine that keeps its memory in the store, the vault the environment names keeps a payload", () => {
  switchMachine();
  const sha = storePayload("QUJD");
  const other = join(env.parent, "other");
  mkdirSync(other);
  writeFileSync(join(other, "Page.md"), `osb-payload://${sha}\n`);
  const before = treeSnapshot(other);

  process.env["VAULT_DIR"] = other;
  expect(gc()).toMatchObject({ orphans: [], removed: [] });
  expect(kept(sha)).toBe(true);
  expect(treeSnapshot(other)).toEqual(before);

  delete process.env["VAULT_DIR"];
  expect(gc().removed).toHaveLength(1);
});

test("below local reach a payload named only through a machine-local file is not reported", () => {
  switchMachine();
  const missing = "c".repeat(64);
  const outer = storeNaming(missing);
  // Beside the payloads in the state folder this machine keeps for itself.
  writeFileSync(
    join(dirname(payloadsDir(env.vault)), "extra.jsonl"),
    `{"text":"osb-payload://${outer}"}\n`,
  );

  expect(doctor().map((i) => i.code)).toEqual(["payload-missing"]);
  expect(doctor({ reach: "remote" })).toEqual([]);
  // The same payload named by a page may be reported.
  writeFileSync(join(env.vault, "Page.md"), `osb-payload://${outer}\n`);
  expect(doctor({ reach: "remote" }).map((i) => i.code)).toEqual(["payload-missing"]);
});

describe("payload gc with a place it cannot read", () => {
  test.skipIf(process.platform === "win32")("a link that leads nowhere counts, any name", () => {
    storePayload("QUJD");
    for (const name of ["Away", "Notes.v2", "Page.md"]) {
      symlinkSync(join(env.parent, "gone"), join(env.vault, name));
    }
    const paths = gc()
      .unread.map((gap) => gap.path)
      .toSorted();
    expect(paths).toEqual(["Away", "Notes.v2", "Page.md"]);
  });

  test.skipIf(process.platform === "win32")(
    "a link is read when the walk passes its target",
    () => {
      const plain = storePayload("QUJD");
      const hidden = storePayload("QkNE");
      writeFileSync(join(env.vault, "plain"), `osb-payload://${plain}\n`);
      symlinkSync(join(env.vault, "plain"), join(env.vault, "Plain.md"));
      mkdirSync(join(env.vault, "node_modules", "pkg"), { recursive: true });
      writeFileSync(join(env.vault, "node_modules", "pkg", "Note.md"), `osb-payload://${hidden}\n`);
      symlinkSync(join(env.vault, "node_modules", "pkg"), join(env.vault, "Package"));

      expect(gc()).toMatchObject({ orphans: [], unread: [] });
      expect([kept(plain), kept(hidden)]).toEqual([true, true]);
    },
  );

  test.skipIf(process.platform === "win32")("places beyond the list are counted in one row", () => {
    storePayload("QUJD");
    for (let i = 0; i < 103; i++) {
      symlinkSync(join(env.parent, "gone"), join(env.vault, `Away${i}`));
    }
    const { unread } = gc();
    expect(unread).toHaveLength(101);
    expect(unread.at(-1)).toMatchObject({ path: "...", ignorable: false });
    expect(unread.at(-1)!.reason).toStartWith("3 more");
  });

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

  test.skipIf(process.platform === "win32")("a folder outside is read through its link", () => {
    const named = storePayload("QUJD");
    const deeper = storePayload("QkNE");
    const orphan = storePayload("Q0RF");
    const outside = join(env.parent, "elsewhere");
    const further = join(env.parent, "further");
    mkdirSync(join(outside, "Sub"), { recursive: true });
    mkdirSync(further);
    // The ref lies across the first piece the reader takes from the file.
    const lead = "x".repeat(1024 * 1024 - 40);
    writeFileSync(join(outside, "Sub", "Note.md"), `${lead}osb-payload://${named}\n`);
    writeFileSync(join(further, "Note.md"), `osb-payload://${deeper}\n`);
    symlinkSync(outside, join(env.vault, "Linked"));
    // Twice the same folder, a loop to its parent, and one into the vault.
    symlinkSync(outside, join(env.vault, "Again"));
    symlinkSync(env.parent, join(outside, "Sub", "Up"));
    symlinkSync(env.vault, join(further, "Vault"));
    symlinkSync(further, join(outside, "Further"));

    const inventory = buildPayloadInventory(env.vault, env.configPath, payloadPort);
    expect(inventory.unread).toEqual([]);
    const count = (sha: string) => inventory.stored.find((p) => p.sha256 === sha)?.referrers;
    expect([count(named), count(deeper), count(orphan)]).toEqual([1, 1, 0]);

    expect(gc().orphans.map((o) => o.sha256)).toEqual([orphan]);
    expect([kept(named), kept(deeper), kept(orphan)]).toEqual([true, true, false]);

    // A linked text file is read, and a link inside the vault is met anyway.
    rmSync(join(env.vault, "Linked"));
    rmSync(join(env.vault, "Again"));
    symlinkSync(join(outside, "Sub", "Note.md"), join(env.vault, "Linked.md"));
    symlinkSync(join(further, "Note.md"), join(env.vault, "Further.md"));
    symlinkSync(join(env.vault, "Brain"), join(env.vault, "Inside"));
    expect(gc()).toMatchObject({ orphans: [], unread: [] });
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a closed part of a linked folder stops the removal", () => {
    const sha = storePayload("QUJD");
    const closed = join(env.parent, "elsewhere", "Closed");
    mkdirSync(closed, { recursive: true });
    writeFileSync(join(closed, "Note.md"), `osb-payload://${sha}\n`);
    symlinkSync(join(env.parent, "elsewhere"), join(env.vault, "Linked"));
    chmodSync(closed, 0o000);
    try {
      expect(gc().unread.map((gap) => gap.path)).toEqual(["Linked/Closed"]);
      expect(kept(sha)).toBe(true);
    } finally {
      chmodSync(closed, 0o700);
    }
    expect(gc()).toMatchObject({ orphans: [], unread: [] });
  });

  test.skipIf(process.platform === "win32")("a place the operator vouches for is left out", () => {
    const named = storePayload("QUJD");
    const orphan = storePayload("QkNE");
    writeFileSync(join(env.vault, "Page.md"), `osb-payload://${named}\n`);
    symlinkSync(join(env.parent, "gone"), join(env.vault, "Away"));
    const run = (ignoreUnread: string[]) =>
      collectPayloadGarbage(env.vault, {
        operations: payloadPort,
        apply: true,
        configPath: env.configPath,
        ignoreUnread,
      });

    expect(run(["", " "]).unread.map((gap) => gap.path)).toEqual(["Away"]);
    expect(run(["Awa"]).unread.map((gap) => gap.path)).toEqual(["Away"]);
    // Naming a page that can be read does not discount it.
    expect(run(["Away/", "Page.md"]).orphans.map((o) => o.sha256)).toEqual([orphan]);
    expect([kept(named), kept(orphan)]).toEqual([true, false]);
  });

  test("a part of the store cannot be vouched for", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    append("private", sha);
    writeFileSync(shardsOf("private")[0]!, "{ not a record }\n{ nor this }\n");
    const result = collectPayloadGarbage(env.vault, {
      operations: payloadPort,
      apply: true,
      configPath: env.configPath,
      ignoreUnread: ["store", "store/private"],
    });
    expect(result.unread.every((gap) => !gap.ignorable)).toBe(true);
    expect(result.unread.length).toBeGreaterThan(0);
    expect(kept(sha)).toBe(true);
  });
});

describe("payload gc with several vaults on one store", () => {
  const vaultAt = (name: string): string => {
    const vault = join(env.parent, name);
    mkdirSync(join(vault, "Brain"), { recursive: true });
    return vault;
  };
  const bind = (vault: string): void => {
    expect(bindVaultToStore(vault, { configPath: env.configPath })).not.toBeNull();
  };
  const gcOf = (vault: string) =>
    collectPayloadGarbage(vault, {
      operations: payloadPort,
      apply: true,
      configPath: env.configPath,
    });

  test("a payload only a third bound vault names stays", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    const orphan = storePayload("QkNE");
    const [second, third] = [vaultAt("second"), vaultAt("third")];
    // The third was bound before the second took its place.
    for (const vault of [env.vault, third, second]) bind(vault);
    writeFileSync(join(third, "Note.md"), `osb-payload://${sha}\n`);

    const result = gcOf(second);
    expect(result.unread).toEqual([]);
    expect(result.orphans.map((o) => o.sha256)).toEqual([orphan]);
    expect(kept(sha)).toBe(true);
  });

  test("the vaults whose pages were read are named, one that is away is not", () => {
    switchMachine();
    storePayload("QUJD");
    const [second, third] = [vaultAt("second"), vaultAt("third")];
    for (const vault of [env.vault, third, second]) bind(vault);
    const place = realpathSync(third);
    const read = (apply: boolean, ignoreUnread: string[] = []) =>
      collectPayloadGarbage(second, {
        operations: payloadPort,
        apply,
        configPath: env.configPath,
        ignoreUnread,
      });
    const all = [second, env.vault, third].map((vault) => realpathSync(vault)).toSorted();
    const named = (result: ReturnType<typeof read>) =>
      result.vaultsRead.map((vault) => realpathSync(vault)).toSorted();
    expect(named(read(false))).toEqual(all);
    expect(named(read(true))).toEqual(all);
    // Nothing is stored any more, so another payload is needed for a second look.
    storePayload("QkNE");
    renameSync(third, join(env.parent, "moved-away"));
    expect(named(read(false, [place]))).toEqual(all.filter((vault) => vault !== place));
  });

  test("a bound vault that is away, or replaced by an empty folder, stops the removal", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    const [second, third] = [vaultAt("second"), vaultAt("third")];
    writeFileSync(join(third, "Note.md"), `osb-payload://${sha}\n`);
    for (const vault of [third, second]) bind(vault);
    const place = realpathSync(third);
    renameSync(third, join(env.parent, "moved-away"));

    expect(gcOf(second).unread.map((gap) => gap.path)).toEqual([place]);
    mkdirSync(third);
    expect(gcOf(second).unread.map((gap) => gap.path)).toEqual([place]);
    expect(kept(sha)).toBe(true);
  });

  test("a folder that took the place of a bound vault is read even when it is vouched for", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    const [second, third] = [vaultAt("second"), vaultAt("third")];
    for (const vault of [third, second]) bind(vault);
    const place = realpathSync(third);
    renameSync(third, join(env.parent, "moved-away"));
    mkdirSync(third);
    writeFileSync(join(third, "Note.md"), `osb-payload://${sha}\n`);

    const result = collectPayloadGarbage(second, {
      operations: payloadPort,
      apply: true,
      configPath: env.configPath,
      ignoreUnread: [place],
    });
    expect(result).toMatchObject({ orphans: [], unread: [] });
    expect(kept(sha)).toBe(true);
    // Read, but it is not the vault that was bound.
    expect(result.vaultsRead).not.toContain(place);
  });

  test("a bound vault whose disk got another number at a restart is read as before", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    const orphan = storePayload("QkNE");
    const [second, third] = [vaultAt("second"), vaultAt("third")];
    for (const vault of [third, second]) bind(vault);
    writeFileSync(join(third, "Note.md"), `osb-payload://${sha}\n`);
    const file = JSON.parse(readFileSync(vaultBindingPath(), "utf8")) as object;
    const restarted = JSON.stringify(file, (key, value: unknown) => (key === "dev" ? "1" : value));
    writeFileSync(vaultBindingPath(), restarted);
    const result = gcOf(second);
    expect(result.unread).toEqual([]);
    expect(result.orphans.map((o) => o.sha256)).toEqual([orphan]);
    expect(result.vaultsRead.map((vault) => realpathSync(vault))).toContain(realpathSync(third));
    expect(kept(sha)).toBe(true);
  });

  // A folder of a file system of its own, where the machine has one to write to.
  const otherDisk = "/dev/shm";
  test.skipIf(!existsSync(otherDisk) || statSync(otherDisk).dev === statSync(tmpdir()).dev)(
    "the same number on another disk is another folder",
    () => {
      switchMachine();
      const sha = storePayload("QUJD");
      const [second, third] = [vaultAt("second"), mkdtempSync(join(otherDisk, "o2b-gc-refs-"))];
      try {
        for (const vault of [third, second]) bind(vault);
        const file = JSON.parse(readFileSync(vaultBindingPath(), "utf8")) as object;
        const moved = JSON.stringify(file, (key, value: unknown) => (key === "dev" ? "1" : value));
        writeFileSync(vaultBindingPath(), moved);
        const gap = gcOf(second).unread.find(({ path }) => path === third);
        expect(gap?.reason).toContain("bind it again, and the vault in use after it");
        expect(kept(sha)).toBe(true);
      } finally {
        rmSync(third, { recursive: true, force: true });
      }
    },
  );

  test.skipIf(process.platform === "win32")(
    "a bound vault counts as read when another one's path now leads to it",
    () => {
      switchMachine();
      storePayload("QUJD");
      const [second, third] = [vaultAt("second"), vaultAt("third")];
      for (const vault of [third, second]) bind(vault);
      const place = realpathSync(second);
      rmSync(third, { recursive: true });
      symlinkSync(second, third);
      const result = gc(false);
      expect(result.vaultsRead.map((vault) => realpathSync(vault))).toContain(place);
    },
  );

  test.skipIf(process.platform === "win32")("a vault named through a link is read once", () => {
    switchMachine();
    storePayload("QUJD");
    bind(env.vault);
    const alias = join(env.parent, "alias");
    symlinkSync(env.vault, alias);
    expect(gcOf(alias).vaultsRead).toHaveLength(1);
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a vault that cannot be listed is not named as read", () => {
    switchMachine();
    storePayload("QUJD");
    const [second, third] = [vaultAt("second"), vaultAt("third")];
    for (const vault of [third, second]) bind(vault);
    const place = realpathSync(third);
    chmodSync(third, 0o000);
    try {
      const result = gcOf(second);
      expect(result.unread.map((gap) => gap.path)).toContain(place);
      expect(result.vaultsRead.map((vault) => realpathSync(vault))).not.toContain(place);
    } finally {
      chmodSync(third, 0o700);
    }
  });

  test("a damaged list set aside by a new bind stops the removal until it is gone", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    bind(env.vault);
    writeFileSync(vaultBindingPath(), "{ torn");
    bind(env.vault);
    expect(gc().unread.map((gap) => gap.path)).toEqual(["vault bindings"]);
    expect(kept(sha)).toBe(true);

    for (const name of bindingFilesSetAside()) rmSync(join(dirname(vaultBindingPath()), name));
    expect(gc().orphans.map((o) => o.sha256)).toEqual([sha]);
  });

  test("a list of bound vaults that cannot be read stops the removal", () => {
    switchMachine();
    const sha = storePayload("QUJD");
    bind(env.vault);
    const whole = readFileSync(vaultBindingPath(), "utf8");
    const { bindings } = JSON.parse(whole) as { bindings: unknown[] };
    for (const text of ["{ torn", JSON.stringify({ bindings: [...bindings, { vault: 1 }] })]) {
      writeFileSync(vaultBindingPath(), text);
      const result = gc();
      expect(result.unread.map((gap) => gap.path)).toEqual(["vault bindings"]);
      expect(kept(sha)).toBe(true);
    }
  });
});

test("the gc under another config lists and removes the payloads of that config's store", () => {
  switchMachine();
  const sha = storePayload("QUJD");
  append("shared", sha);
  // Another brain on the same machine, whose store names nothing. Each
  // config names its own store, so the environment must not name one.
  delete process.env[STORE_ROOT_ENV];
  const base = readFileSync(env.configPath, "utf8");
  writeFileSync(env.configPath, `${base}store_root: ${env.storeRoot}\n`);
  const other = join(env.parent, "other-config.yaml");
  const otherStore = join(env.parent, "other-store");
  writeFileSync(other, `${base}store_root: ${otherStore}\n`);
  initStore({ root: otherStore, partitions: ["shared", "private"] });
  switchDevice(otherStore);
  forgetMachineStateCache();
  expect(kept(sha)).toBe(true);

  const result = collectPayloadGarbage(env.vault, {
    operations: payloadPort,
    apply: true,
    configPath: other,
  });
  expect(result.orphans).toEqual([]);
  expect(kept(sha)).toBe(true);
});

describe("the doctor asks for the upkeep operations of its checks", () => {
  for (const member of ["memoryFromStore", "outsideReferences", "resolveVault"] as const) {
    for (const [entry, call] of [
      ["runDoctor", (opts: never) => runDoctor(env.vault, opts, env.configPath)],
      ["applyRepair", (opts: never) => applyRepair(env.vault, opts)],
    ] as const) {
      test(`${entry} without ${member} is refused by name before any check`, () => {
        const { [member]: _gone, ...policy } = testRulePolicy;
        const before = treeSnapshot(env.parent);
        expect(() => call({ policy } as never)).toThrow(
          new MissingOperationError(
            `${entry} requires the policy operation ${member} from the caller`,
          ),
        );
        expect(treeSnapshot(env.parent)).toEqual(before);
      });
    }
  }
});

test("a scan for references without a member it reads is refused by name", () => {
  for (const member of ["resolveVault", "outsideReferences"]) {
    const operations = { ...payloadPort, [member]: undefined } as never;
    const scan = () => scanPayloadReferences(env.vault, env.configPath, operations);
    expect(scan).toThrow(MissingOperationError);
    expect(scan).toThrow(member);
  }
});
