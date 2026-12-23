/**
 * What a whole pass of the doctor leaves behind (nothing), and two doctor
 * checks of the store migration (task 2.12): this machine's device-local
 * state (a damaged saved clock of this device), another device's
 * entries in this machine's device-local state directory (it was synced),
 * and a migration this machine has not run yet. Each reports its case,
 * stays silent otherwise, and writes nothing.
 */
import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import type { DoctorCheckContext, DoctorFindings } from "../../../src/core/brain/doctor/check.ts";
import {
  deviceStateCheck,
  STORE_CLOCK_DAMAGED_CODE,
  STORE_CLOCK_UNREADABLE_CODE,
  STORE_DEVICE_STATE_FOREIGN_CODE,
} from "../../../src/core/brain/doctor/device-state-check.ts";
import {
  MIGRATION_AVAILABLE_CODE,
  migrationCheck,
} from "../../../src/core/brain/doctor/migration-check.ts";
import { resetVaultIdentityPins } from "../../../src/core/brain/vault-identity.ts";
import { bindVaultToStore } from "../../../src/core/vault-adapter/vault-binding.ts";
import { DEVICE_ID_ENV } from "../../../src/core/paths/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_DUAL_WRITE_ENV, STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { DEVICE_SWITCHED_KIND } from "../../../src/core/store/switch-facts.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { defaultStoreRoot } from "../../../src/core/store/store-paths.ts";
import { ensureStore } from "../store/fixtures/temp-store.ts";
import { treeSnapshot } from "../../helpers/vault-digest.ts";
import { runHygieneScan } from "../../../src/core/upkeep/hygiene/scan.ts";
import { HYGIENE_DETECTOR_IDS } from "../../../src/core/paths/index.ts";
import { switchDevice } from "./store-only/fixtures.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { hygieneScanPort } from "../../helpers/upkeep-ports.ts";

const ENV_KEYS = [
  STORE_DUAL_WRITE_ENV,
  STORE_ROOT_ENV,
  DEVICE_ID_ENV,
  "HOME",
  "XDG_STATE_HOME",
  "XDG_DATA_HOME",
  "LOCALAPPDATA",
] as const;
const NOW = Date.UTC(2026, 10, 6, 12, 0, 0);

let parent: string;
let vault: string;
let storeRoot: string;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
  parent = mkdtempSync(join(tmpdir(), "o2b-doctor-store-migration-"));
  vault = join(parent, "vault");
  storeRoot = join(parent, "store");
  for (const d of ["preferences", "retired", "inbox", "processed", "log"]) {
    mkdirSync(join(vault, "Brain", d), { recursive: true });
  }
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
  process.env["HOME"] = join(parent, "home");
  process.env["XDG_STATE_HOME"] = join(parent, "state");
  process.env["XDG_DATA_HOME"] = join(parent, "data");
  process.env["LOCALAPPDATA"] = join(parent, "state");
  process.env[STORE_ROOT_ENV] = storeRoot;
  process.env[DEVICE_ID_ENV] = "dev-a";
  delete process.env[STORE_DUAL_WRITE_ENV];
  resetVaultIdentityPins();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetVaultIdentityPins();
  rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function doctor(): ReturnType<typeof runDoctor> {
  return runDoctor(
    vault,
    {
      searchOperations,
      policy: testRulePolicy,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      configPath: defaultConfigPath(),
      env: process.env,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      now: new Date(NOW),
    },
    defaultConfigPath(),
  );
}

function findings(code: string) {
  const result = doctor();
  return [...result.warnings, ...(result.uncertain ?? [])].filter((issue) => issue.code === code);
}

/**
 * Open the store as `device` with THIS process's device-local state. For
 * any device but `dev-a` that is exactly what a synced-by-mistake state
 * directory looks like: another machine's clock and locks beside ours.
 */
function asDevice(device: string): StoreHandle {
  ensureStore(storeRoot);
  return openStore({ root: storeRoot, device });
}

function append(
  store: StoreHandle,
  input: {
    stream: "events" | "settings" | "ledgers";
    kind: string;
    ledger?: string;
    body?: Record<string, unknown>;
  },
): void {
  appendRecord(store, {
    partition: "shared",
    stream: input.stream,
    ...(input.ledger !== undefined ? { ledger: input.ledger } : {}),
    kind: input.kind,
    agent: "test",
    body: input.body ?? { n: 1 },
  });
}

describe("the saved clock of this device", () => {
  function clockOf(store: StoreHandle): string {
    return join(store.deviceStateDir, "clock", `${store.device}.json`);
  }
  const errors = (code: string) => doctor().errors.filter((issue) => issue.code === code);

  test("a damaged one is an error that names the file and the command, and changes nothing", () => {
    const own = asDevice("dev-a");
    append(own, { stream: "events", kind: "note" });
    expect(errors(STORE_CLOCK_DAMAGED_CODE)).toEqual([]);
    writeFileSync(clockOf(own), "half a clo");
    const found = errors(STORE_CLOCK_DAMAGED_CODE);
    expect(found).toHaveLength(1);
    expect(found[0]!.path).toBe(clockOf(own));
    expect(found[0]!.message).toContain("o2b store clock restore");
    expect(readFileSync(clockOf(own), "utf8")).toBe("half a clo");
  });

  test("one that cannot be read is an error of its own", () => {
    const own = asDevice("dev-a");
    append(own, { stream: "events", kind: "note" });
    rmSync(clockOf(own));
    mkdirSync(clockOf(own));
    const found = errors(STORE_CLOCK_UNREADABLE_CODE);
    expect(found.map((issue) => issue.path)).toEqual([clockOf(own)]);
    expect(errors(STORE_CLOCK_DAMAGED_CODE)).toEqual([]);
  });

  test("a missing one, and another device's damaged one, are not reported", () => {
    const own = asDevice("dev-a");
    append(own, { stream: "events", kind: "note" });
    append(asDevice("dev-b"), { stream: "events", kind: "note" });
    rmSync(clockOf(own));
    writeFileSync(clockOf(asDevice("dev-b")), "half a clo");
    expect(errors(STORE_CLOCK_DAMAGED_CODE)).toEqual([]);
    expect(errors(STORE_CLOCK_UNREADABLE_CODE)).toEqual([]);
  });
});

describe("another device's entries in the device-local state", () => {
  test("reports every foreign device id, from clocks and shard locks, and says never to sync it", () => {
    append(asDevice("dev-a"), { stream: "events", kind: "note" });
    append(asDevice("dev-b"), { stream: "events", kind: "note" });
    append(asDevice("dev-c"), { stream: "ledgers", ledger: "audit", kind: "ledger-row" });
    const found = findings(STORE_DEVICE_STATE_FOREIGN_CODE);
    expect(found).toHaveLength(1);
    const message = found[0]!.message;
    expect(message).toContain("dev-b");
    expect(message).toContain("dev-c");
    // This device is named as the owner, never as a foreign entry.
    expect(message).toContain("(device dev-a)");
    expect(message).not.toContain("dev-a (");
    expect(message).not.toContain("clock/dev-a");
    expect(message).toContain("never be synced");
    expect(found[0]!.path).toBe(asDevice("dev-a").deviceStateDir);
  });

  test("silent when the state holds only this device's entries and store-wide ones", () => {
    const own = asDevice("dev-a");
    append(own, { stream: "events", kind: "note" });
    append(own, { stream: "ledgers", ledger: "audit", kind: "ledger-row" });
    mkdirSync(join(own.deviceStateDir, "index", "vault-key"), { recursive: true });
    mkdirSync(join(own.deviceStateDir, "tmp"), { recursive: true });
    expect(findings(STORE_DEVICE_STATE_FOREIGN_CODE)).toEqual([]);
  });

  test("silent when no store exists", () => {
    expect(findings(STORE_DEVICE_STATE_FOREIGN_CODE)).toEqual([]);
  });

  test("silent when this machine has no device id, since nothing tells its entries apart", () => {
    append(asDevice("dev-b"), { stream: "events", kind: "note" });
    process.env[DEVICE_ID_ENV] = "";
    expect(findings(STORE_DEVICE_STATE_FOREIGN_CODE)).toEqual([]);
  });
});

describe("an available migration", () => {
  // Something to move: one signal in the legacy inbox.
  beforeEach(() => {
    writeFileSync(join(vault, "Brain", "inbox", "2026-11-06-a.md"), "---\nid: sig-a\n---\n");
  });

  test("dual writes on and no store yet: names o2b store init, then the dry run", () => {
    process.env[STORE_DUAL_WRITE_ENV] = "1";
    const found = findings(MIGRATION_AVAILABLE_CODE);
    expect(found).toHaveLength(1);
    const message = found[0]!.message;
    expect(message).toContain("`o2b store init`");
    expect(message).toContain("`o2b brain migrate-store --dry-run`");
    expect(message.indexOf("o2b store init")).toBeLessThan(message.indexOf("migrate-store"));
    expect(found[0]!.path).toBe(join(vault, "Brain"));
  });

  test("a store without this device's switch: names only the dry run", () => {
    append(asDevice("dev-b"), { stream: "settings", kind: DEVICE_SWITCHED_KIND });
    const found = findings(MIGRATION_AVAILABLE_CODE);
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("`o2b brain migrate-store --dry-run`");
    expect(found[0]!.message).not.toContain("o2b store init");
  });

  test("a store at the default root, with no root configured, shows it", () => {
    delete process.env[STORE_ROOT_ENV];
    ensureStore(defaultStoreRoot());
    const found = findings(MIGRATION_AVAILABLE_CODE);
    expect(found).toHaveLength(1);
    expect(found[0]!.message).not.toContain("o2b store init");
  });

  test("reported on a legacy install that never opted into the store, as advice only", () => {
    const found = findings(MIGRATION_AVAILABLE_CODE);
    expect(found).toHaveLength(1);
    const result = doctor();
    expect(result.warnings.map((w) => w.code)).not.toContain(MIGRATION_AVAILABLE_CODE);
    expect(result.uncertain?.map((u) => u.code)).toContain(MIGRATION_AVAILABLE_CODE);
    delete process.env[STORE_ROOT_ENV];
    expect(findings(MIGRATION_AVAILABLE_CODE)).toHaveLength(1);
  });

  test("silent on a freshly bootstrapped tree, which holds nothing to move", () => {
    rmSync(join(vault, "Brain", "inbox", "2026-11-06-a.md"));
    mkdirSync(join(vault, "Brain", "bases"), { recursive: true });
    writeFileSync(join(vault, "Brain", "bases", "daily.base"), "views: []\n");
    writeFileSync(join(vault, "Brain", "_BRAIN.md"), "# Brain\n");
    expect(findings(MIGRATION_AVAILABLE_CODE)).toEqual([]);
  });

  test("silent once this device recorded its switch", () => {
    // The record the migration writes: human authority, naming the device.
    append(asDevice("dev-a"), {
      stream: "settings",
      kind: DEVICE_SWITCHED_KIND,
      body: { authority: "human", vault_id: null, device: "dev-a" },
    });
    // The migration binds the vault it switched with.
    bindVaultToStore(vault, { store: asDevice("dev-a") });
    expect(findings(MIGRATION_AVAILABLE_CODE)).toEqual([]);
  });

  test("a vault configured after the switch, never imported, is offered its import", () => {
    append(asDevice("dev-a"), {
      stream: "settings",
      kind: DEVICE_SWITCHED_KIND,
      body: { authority: "human", vault_id: null, device: "dev-a" },
    });
    const found = findings(MIGRATION_AVAILABLE_CODE);
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("o2b brain migrate-store`");
  });
});

describe("both checks are read-only", () => {
  // The two checks run on their own here: other doctor checks resolve the
  // search index path, which records the store root in the device-local
  // state, and that write is theirs.
  test("reporting both findings writes nothing in the store, the state or the vault", () => {
    writeFileSync(join(vault, "Brain", "inbox", "2026-11-06-a.md"), "---\nid: sig-a\n---\n");
    append(asDevice("dev-a"), { stream: "events", kind: "note" });
    append(asDevice("dev-b"), { stream: "events", kind: "note" });
    const before = [storeRoot, join(parent, "state"), vault].map((root) => treeSnapshot(root));
    const ctx: DoctorCheckContext = {
      searchOperations,
      policy: testRulePolicy,
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      vault,
      now: new Date(NOW),
      config: undefined,
      dbPath: undefined,
      configPath: defaultConfigPath(),
      env: process.env,
      knownBasenames: new Set(),
      idIndex: new Map(),
      preferences: [],
      logs: [],
    };
    const out: DoctorFindings = { issues: [], uncertain: [] };
    deviceStateCheck.run(ctx, out);
    migrationCheck.run(ctx, out);
    expect(out.issues.map((issue) => issue.code)).toEqual([STORE_DEVICE_STATE_FOREIGN_CODE]);
    expect(out.uncertain.map((entry) => entry.code)).toEqual([MIGRATION_AVAILABLE_CODE]);
    expect([storeRoot, join(parent, "state"), vault].map((root) => treeSnapshot(root))).toEqual(
      before,
    );
  });
});

describe("a whole pass", () => {
  const snapshotOf = (root: string, mtime: boolean): string[] =>
    existsSync(root) ? treeSnapshot(root, { mtime }) : [];

  /** Content most checks have something to say about, a dead link and a duplicate among it. */
  function fill(): void {
    for (const slug of ["a", "b"]) {
      writeFileSync(
        join(vault, "Brain", "preferences", `pref-${slug}.md`),
        [
          "---",
          "kind: brain-preference",
          `id: pref-${slug}`,
          "tags: [brain, brain/preference]",
          "topic: same-topic",
          "_status: confirmed",
          "principle: collect metrics before optimizing the code",
          "created_at: 2026-01-01T00:00:00Z",
          "unconfirmed_until: 2026-01-15T00:00:00Z",
          '_evidenced_by: ["[[sig-never-existed]]"]',
          "---",
          "",
        ].join("\n"),
      );
    }
    writeFileSync(join(vault, "Note.md"), "# Note\n\nSee [[pref-a]] and [[nowhere]].\n");
  }

  const machines: ReadonlyArray<readonly [string, () => void]> = [
    ["a vault with no store", () => {}],
    [
      "a vault beside a store with the shard of a peer",
      () => {
        for (const device of ["dev-a", "dev-b"]) {
          append(asDevice(device), { stream: "events", kind: "note" });
        }
      },
    ],
    [
      "a switched machine",
      () => {
        ensureStore(storeRoot);
        switchDevice(storeRoot);
      },
    ],
  ];
  for (const [name, arrange] of machines) {
    test(`the doctor and a hygiene scan change no byte of ${name}`, () => {
      fill();
      arrange();
      // The vault and the store, a touch included. In the device-local state
      // a pass may note where the index belongs and that the machine is
      // switched, and the scan, a reader like any other, the shards it saw.
      const content = () => [vault, storeRoot].flatMap((root) => snapshotOf(root, true));
      const state = () => snapshotOf(join(parent, "state"), false);
      const newNotes = (before: ReadonlyArray<string>, allowed: RegExp) =>
        state()
          .filter((line) => !before.includes(line))
          .map((line) => line.split(" ")[0]!)
          .filter((rel) => !allowed.test(rel));
      const before = content();

      const beforePass = state();
      const result = doctor();
      expect(result.warnings.length + result.errors.length).toBeGreaterThan(0);
      expect(newNotes(beforePass, /\/(index|index\/store-root|store-only\.json)$/)).toEqual([]);
      expect(content()).toEqual(before);

      const beforeScan = state();
      const report = runHygieneScan(vault, {
        operations: hygieneScanPort,
        detectors: HYGIENE_DETECTOR_IDS,
        now: new Date(NOW),
        configPath: defaultConfigPath(),
      });
      expect(report.errors).toEqual([]);
      expect(newNotes(beforeScan, /\/seen-shards-[0-9a-f]+\.json$/)).toEqual([]);
      expect(content()).toEqual(before);
    });
  }

  test("a pass over the vault its caller names leaves the vault of the environment alone", () => {
    fill();
    ensureStore(storeRoot);
    const other = join(parent, "other");
    mkdirSync(join(other, "vault", "Brain", "preferences"), { recursive: true });
    writeFileSync(join(other, "vault", "Brain", "_brain.yaml"), "schema_version: 1\n");
    writeFileSync(join(other, "vault", "Brain", "preferences", "pref-foreign.md"), "broken\n");
    const configs = [join(parent, "config.yaml"), join(other, "config.yaml")];
    writeFileSync(configs[0]!, `vault: ${vault}\nstore_root: ${storeRoot}\n`);
    writeFileSync(
      configs[1]!,
      `vault: ${join(other, "vault")}\nstore_root: ${join(other, "store")}\n`,
    );
    ensureStore(join(other, "store"));
    delete process.env[STORE_ROOT_ENV];
    const saved = process.env["OPEN_SECOND_BRAIN_CONFIG"];
    const pass = (environment: string) => {
      process.env["OPEN_SECOND_BRAIN_CONFIG"] = environment;
      return runDoctor(
        vault,
        {
          searchOperations,
          policy: testRulePolicy,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStamp,
          host: diagnosticHost,
          configPath: configs[0]!,
          env: process.env,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          now: new Date(NOW),
        },
        configs[0]!,
      );
    };
    try {
      const own = pass(configs[0]!);
      const before = treeSnapshot(other, { mtime: true });
      const foreign = pass(configs[1]!);
      expect(foreign).toEqual(own);
      expect(JSON.stringify(foreign)).not.toContain("foreign");
      expect(treeSnapshot(other, { mtime: true })).toEqual(before);
    } finally {
      if (saved === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
      else process.env["OPEN_SECOND_BRAIN_CONFIG"] = saved;
    }
  });
});
