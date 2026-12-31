/**
 * The recorded reports of the store migration commands and their shard and
 * tree digests: on the released-store fixtures and on a legacy vault,
 * for dry run, migrate, the automatic transition, rollback and removal.
 * The clock is fixed for each run, so run ids and snapshot names repeat;
 * temporary paths, path separators, record ids and snapshot sizes are
 * normalized, so the comparison names the first field that differs.
 * Nothing here writes a tracked file.
 */
import { afterAll, describe, expect, setSystemTime, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { dirname, join, relative, sep } from "node:path";

import { decodeTree } from "../helpers/tree-archive.ts";
import { RELEASED_VERSIONS } from "./released-stores.ts";
import {
  makeLegacyVault,
  UNMAPPED_LEGACY_ENTRIES,
} from "../core/store-migration/fixtures/legacy-vault.ts";
import { planMigrationDryRun } from "../../src/core/store-migration/dry-run.ts";
import { migrateStore } from "../../src/core/store-migration/outcome.ts";
import { removeLegacy } from "../../src/core/store-migration/removal-outcome.ts";
import { rollback } from "../../src/core/store-migration/rollback-outcome.ts";
import { runAutoTransition } from "../../src/core/store-migration/auto-transition.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { resetFreezeMarkerCache } from "../../src/core/store/freeze-gate.ts";
import { resetVaultIdentityPins } from "../../src/core/brain/vault-identity.ts";
import { forgetMachineStateCache } from "../../src/core/state/machine-state.ts";
import { deviceTokenStorePath } from "../../src/core/brain/secrets/device-token-path.ts";
import {
  MIGRATION_HOST,
  UNDO_OPERATIONS,
  SEARCH_READS,
} from "../helpers/store-migration-operations.ts";
import { migrationSite } from "../helpers/store-migration-site.ts";

const REPO = join(import.meta.dir, "..", "..");
const ENV_KEYS = [
  "OPEN_SECOND_BRAIN_STORE_ROOT",
  "O2B_DEVICE_ID",
  "HOME",
  "USERPROFILE",
  "XDG_STATE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "LOCALAPPDATA",
  "APPDATA",
  "OPEN_SECOND_BRAIN_CONFIG",
  "OPEN_SECOND_BRAIN_DREAM_AUTO",
  "OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR",
  "OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION",
  "OPEN_SECOND_BRAIN_AUTO_LEGACY_REMOVAL",
  "OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO",
  "OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S",
  "OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND",
  "O2B_REPAIRS_OFF",
] as const;
const FIXED_NOW = new Date("2026-12-18T12:00:00.000Z");
const REMOVAL_NOW = new Date("2026-12-18T13:00:00.000Z");

const ULID = /[0-9A-HJKMNP-TV-Z]{26}/g;
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;
const HEX64 = /^[0-9a-f]{64}$/;
const HEX_RUN = /[0-9a-f]{32,64}/g;
let rootForNormalize = "";

function envAround(scratch: string, vault: string, device = "dev-a") {
  const storeRoot = join(scratch, "store");
  const config = join(scratch, "config", "open-second-brain", "config.yaml");
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(
    config,
    `vault: ${JSON.stringify(vault)}\nagent_name: "agent-a"\ndevice_id: "${device}"\n`,
  );
  const env: Record<string, string> = {
    OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
    O2B_DEVICE_ID: device,
    HOME: join(scratch, "home"),
    USERPROFILE: join(scratch, "home"),
    XDG_CONFIG_HOME: join(scratch, "config"),
    XDG_STATE_HOME: join(scratch, "state"),
    XDG_DATA_HOME: join(scratch, "data"),
    XDG_CACHE_HOME: join(scratch, "cache"),
    LOCALAPPDATA: join(scratch, "localappdata"),
    APPDATA: join(scratch, "appdata"),
    OPEN_SECOND_BRAIN_CONFIG: config,
    OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
    OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR: join(scratch, "dedup-cache"),
    OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "",
    OPEN_SECOND_BRAIN_AUTO_LEGACY_REMOVAL: "",
    OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO: "false",
    OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S: "0",
    OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND: "none",
    O2B_REPAIRS_OFF: "none",
  };
  return { storeRoot, config, env };
}

function withEnv<T>(
  scratch: string,
  vault: string,
  body: (e: { storeRoot: string; config: string }) => T,
): T {
  const saved = new Map<string, string | undefined>();
  for (const k of ENV_KEYS) saved.set(k, process.env[k]);
  const e = envAround(scratch, vault);
  Object.assign(process.env, e.env);
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
  forgetMachineStateCache();
  try {
    return body({ storeRoot: e.storeRoot, config: e.config });
  } finally {
    for (const k of ENV_KEYS) {
      const v = saved.get(k);
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetFreezeMarkerCache();
    resetVaultIdentityPins();
    forgetMachineStateCache();
  }
}

function filesMap(root: string, prefix: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (d: string): void => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true }).toSorted((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile())
        out.set(prefix + relative(root, p).split(sep).join("/"), readFileSync(p));
    }
  };
  walk(root);
  return out;
}

function shaMap(m: Map<string, Buffer>): string {
  const h = createHash("sha256");
  for (const [p, bytes] of [...m.entries()].toSorted((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  )) {
    h.update(p);
    h.update("\0");
    h.update(bytes);
    h.update("\n");
  }
  return h.digest("hex");
}

function storeIdOf(storeRoot: string): string {
  try {
    return JSON.parse(readFileSync(join(storeRoot, "shared", "store.json"), "utf8")).store_id;
  } catch {
    return "none";
  }
}

function normalizeShardValue(v: unknown): unknown {
  if (typeof v === "string") {
    if (HEX64.test(v)) return "<hex>";
    if (/^[0-9A-HJKMNP-TV-Z]{26}$/.test(v)) return "<id>";
    return v.replace(ISO, "<time>").replace(ULID, "<id>").replace(HEX_RUN, "<hex>");
  }
  if (Array.isArray(v)) return v.map(normalizeShardValue);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [
        k,
        k === "size_bytes" ? "<size>" : normalizeShardValue(x),
      ]),
    );
  }
  return v;
}

function shardDigest(storeRoot: string): string {
  const files = filesMap(storeRoot, "store/");
  const out = new Map<string, Buffer>();
  for (const [p, b] of files) {
    if (p.endsWith(".jsonl")) {
      const lines = b
        .toString("utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.stringify(normalizeShardValue(JSON.parse(line)));
          } catch {
            return line;
          }
        });
      out.set(p, Buffer.from(`${lines.join("\n")}\n`));
    } else if (p.endsWith(".json")) {
      try {
        out.set(
          p,
          Buffer.from(JSON.stringify(normalizeShardValue(JSON.parse(b.toString("utf8"))))),
        );
      } catch {
        out.set(p, b);
      }
    } else {
      out.set(p, b);
    }
  }
  return shaMap(out);
}

function treeDigest(vault: string): string {
  const files = filesMap(vault, "");
  const out = new Map<string, Buffer>();
  for (const [p, b] of files) {
    if (p.includes("/.snapshots/") || p.startsWith(".snapshots/")) continue;
    if (/\.(jsonl|json|md|yaml|yml|txt)$/.test(p)) {
      const s = b
        .toString("utf8")
        .replaceAll(vault, "<vault>")
        .replaceAll(rootForNormalize, "<vault>")
        .replace(/size_bytes(?:"\s*:\s*"|:\s*)\d+/g, "size_bytes:<size>")
        .replace(ISO, "<time>")
        .replace(ULID, "<id>")
        .replace(HEX_RUN, "<hex>");
      out.set(p, Buffer.from(s));
    } else {
      out.set(p, b);
    }
  }
  return shaMap(out);
}

function normValue(v: unknown, root: string): unknown {
  if (typeof v === "string") {
    // Run ids and snapshot names come from the fixed clock and stay as written;
    // a Windows path reads with the separators of the recorded one.
    return v
      .split(root)
      .join("<root>")
      .replaceAll("\\", "/")
      .replace(ISO, "<time>")
      .replace(ULID, "<id>");
  }
  if (Array.isArray(v)) return v.map((x) => normValue(x, root));
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [
        k,
        // The archive holds the times of its files.
        k === "snapshot_sha256" && /^[0-9a-f]{64}$/.test(String(x)) ? "<hash>" : normValue(x, root),
      ]),
    );
  }
  return v;
}

function snapshot(vault: string, storeRoot: string): unknown {
  return {
    shards: storeIdOf(storeRoot),
    shardDigest: shardDigest(storeRoot),
    treeDigest: treeDigest(vault),
  };
}

function drySummary(plan: ReturnType<typeof planMigrationDryRun>, root: string): unknown {
  return normValue(
    {
      dry_run: plan.dry_run,
      ok: plan.ok,
      unreadable_folders: plan.unreadable_folders,
      devices: plan.devices,
      totals: plan.totals,
      surfaces: plan.surfaces
        .filter((x) => x.present || x.items > 0 || x.unparseable > 0 || x.files > 0)
        .map((x) => ({
          id: x.id,
          source: x.source,
          path: x.path,
          destination: x.destination,
          present: x.present,
          files: x.files,
          bytes: x.bytes,
          items: x.items,
          partitions: x.partitions,
          unparseable: x.unparseable,
        })),
      surface_count: plan.surfaces.length,
      unparseable: plan.unparseable,
      unmapped: plan.unmapped,
      sync_copies: plan.sync_copies,
      search_index_estimate: plan.search_index_estimate,
    },
    root,
  );
}

function writeLegacyPage(vault: string, rel: string, id: string): void {
  const p = join(vault, ...rel.split("/"));
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `---\nid: ${id}\ntopic: ${id}\nprinciple: Principle of ${id}\n---\nRaw.\n`);
}

function runFixture(version: string): unknown {
  setSystemTime(FIXED_NOW);
  const scratch = mkdtempSync(join(tmpdir(), `o2b-contract-${version}-`));
  rootForNormalize = scratch;
  const vault = join(scratch, "vault");
  mkdirSync(vault);
  try {
    decodeTree(
      readFileSync(join(REPO, "tests", "fixtures", "released-stores", `${version}.txt`), "utf8"),
      vault,
    );
    renameSync(join(vault, ".open-second-brain-store"), join(scratch, "store"));
    writeLegacyPage(vault, "Brain/inbox/2026-11-05-legacy.md", "sig-legacy");
    return withEnv(scratch, vault, ({ storeRoot: sk, config }) => {
      const res: Record<string, unknown> = {};
      const snap = (title: string): void => {
        res[title] = normValue(snapshot(vault, sk), scratch);
      };
      const dry = planMigrationDryRun(vault, {
        preferenceText: MIGRATION_HOST.preferenceText,
        search: SEARCH_READS,
      });
      res["dryRunReport"] = drySummary(dry, scratch);
      snap("afterDryRun");
      const mig = migrateStore(vault, {
        host: MIGRATION_HOST,
        at: migrationSite(config),
        settleMs: 0,
        agent: "t",
      });
      res["migrateReport"] = normValue(mig, scratch);
      snap("afterMigrate");
      writeLegacyPage(vault, "Brain/inbox/2026-11-09-late.md", "sig-late");
      const tr = runAutoTransition({
        at: migrationSite(),
        preferenceText: MIGRATION_HOST.preferenceText,
        store: openStore({ root: sk, device: "dev-a" }),
        vault,
        agent: "t",
        vaultId: null,
        trigger: "dream",
        now: () => FIXED_NOW.getTime(),
      });
      res["transitionReport"] = normValue(tr, scratch);
      snap("afterTransition");
      try {
        const rb = rollback(vault, {
          at: migrationSite(config),
          agent: "t",
          ...UNDO_OPERATIONS,
        });
        res["rollbackReport"] = normValue({ ok: true, ...rb }, scratch);
      } catch (e) {
        res["rollbackReport"] = normValue(
          { ok: false, name: (e as Error).name, message: (e as Error).message },
          scratch,
        );
      }
      snap("afterRollback");
      const rem = removeLegacy(vault, {
        ...UNDO_OPERATIONS,
        at: migrationSite(config),
        agent: "t",
        now: REMOVAL_NOW,
      });
      res["removalReport"] = normValue(rem, scratch);
      snap("afterRemoval");
      return res;
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
}

function runLegacy(): unknown {
  setSystemTime(FIXED_NOW);
  const fx = makeLegacyVault("o2b-contract-legacy-");
  rootForNormalize = fx.parent;
  try {
    for (const rel of UNMAPPED_LEGACY_ENTRIES) {
      rmSync(join(fx.vault, ...rel.split("/")), { force: true });
    }
    const tokenPath = join(fx.vault, ".open-second-brain", "secrets", "mcp-tokens.json");
    writeFileSync(tokenPath, '{"version":1,"tokens":{"mcp_token_one":{"agent":"agent-a"}}}\n');
    return withEnv(fx.parent, fx.vault, ({ storeRoot: sk, config }) => {
      initStore({ root: sk });
      const res: Record<string, unknown> = {};
      const snap = (title: string): void => {
        res[title] = normValue(snapshot(fx.vault, sk), fx.parent);
      };
      const dry = planMigrationDryRun(fx.vault, {
        preferenceText: MIGRATION_HOST.preferenceText,
        search: SEARCH_READS,
      });
      res["dryRunReport"] = drySummary(dry, fx.parent);
      snap("afterDryRun");
      const mig = migrateStore(fx.vault, {
        host: MIGRATION_HOST,
        at: migrationSite(config),
        settleMs: 0,
        agent: "t",
      });
      res["migrateReport"] = normValue(mig, fx.parent);
      snap("afterMigrate");
      writeLegacyPage(fx.vault, "Brain/inbox/2026-11-09-late.md", "sig-late-legacy");
      const tr = runAutoTransition({
        at: migrationSite(),
        preferenceText: MIGRATION_HOST.preferenceText,
        store: openStore({ root: sk, device: "dev-a" }),
        vault: fx.vault,
        agent: "t",
        vaultId: null,
        trigger: "dream",
        now: () => FIXED_NOW.getTime(),
      });
      res["transitionReport"] = normValue(tr, fx.parent);
      snap("afterTransition");
      writeFileSync(
        deviceTokenStorePath(config),
        '{"version":1,"tokens":{"mcp_token_two":{"agent":"agent-a"}}}\n',
      );
      const rb = rollback(fx.vault, {
        at: migrationSite(config),
        agent: "t",
        ...UNDO_OPERATIONS,
      });
      res["rollbackReport"] = normValue({ ok: true, ...rb }, fx.parent);
      snap("afterRollback");
      const mig2 = migrateStore(fx.vault, {
        host: MIGRATION_HOST,
        at: migrationSite(config),
        settleMs: 0,
        agent: "t",
      });
      res["reMigrateReport"] = normValue(mig2, fx.parent);
      snap("afterReMigrate");
      const rem = removeLegacy(fx.vault, {
        ...UNDO_OPERATIONS,
        at: migrationSite(config),
        agent: "t",
        now: REMOVAL_NOW,
        force: true,
      });
      res["removalReport"] = normValue(rem, fx.parent);
      snap("afterRemoval");
      return res;
    });
  } finally {
    setSystemTime();
    fx.cleanup();
  }
}

/** The normalized reports and digests of every fixture and the legacy vault. */
function captureReports(): Record<string, unknown> {
  const all: Record<string, unknown> = {};
  try {
    for (const version of RELEASED_VERSIONS) all[version] = runFixture(version);
    all["legacy"] = runLegacy();
  } finally {
    setSystemTime();
  }
  return all;
}

const EXPECTED_REPORTS: Record<string, unknown> = {
  "2.0.1": {
    dryRunReport: {
      dry_run: true,
      ok: true,
      unreadable_folders: [],
      devices: {
        roster_window_days: 30,
        cohort: [],
        roster: [],
        unsharded_files: 0,
      },
      totals: {
        items: 1,
        unparseable: 0,
        unmapped: 0,
      },
      surfaces: [
        {
          id: "signals",
          source: "lane",
          path: "Brain/inbox",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "signal",
            partition: "by-item",
          },
          present: true,
          files: 1,
          bytes: 81,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
      ],
      surface_count: 84,
      unparseable: [],
      unmapped: [],
      sync_copies: {
        surfaces: [],
        kept: [],
        temps_ignored: 0,
        temps: [],
        in_folders: [],
        store_records_imported: 0,
        searchable_documents_imported: 0,
      },
      search_index_estimate: {
        store_records: 1,
        documents: 1,
        bytes: 2178,
        seconds: 0,
      },
    },
    afterDryRun: {
      shards: "<id>",
      shardDigest: "8204837c108d9f09dd4be60a96a5aedc105bd3e5e7743bb9f24826b9c5ef286c",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    migrateReport: {
      mode: "transition",
      ok: true,
      device: "dev-a",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
      pending_evidence: [],
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: "<time>",
      settings: {
        written: [],
        unchanged: [],
        commands: [],
        defaults: [],
        device: [],
        unknown: [],
      },
      device_config: {
        path: "<root>/config/open-second-brain/config.yaml",
        written: [],
        kept: [],
      },
      permissions_conflict: false,
      bound: true,
      unseen_shards: [],
    },
    afterMigrate: {
      shards: "<id>",
      shardDigest: "86b504babca3b656238322af9542c3cef3da24af60069cbe4f876af6fb6bd54c",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    transitionReport: {
      status: "imported",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
    },
    afterTransition: {
      shards: "<id>",
      shardDigest: "dfd3015b14ddbd097bbdbc94213a55b4f32f7dfd266e38a18b3548211ff46bad",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    rollbackReport: {
      ok: false,
      name: "RollbackRefusedError",
      message: "this machine holds no migration backup to roll back to",
    },
    afterRollback: {
      shards: "<id>",
      shardDigest: "dfd3015b14ddbd097bbdbc94213a55b4f32f7dfd266e38a18b3548211ff46bad",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    removalReport: {
      removed: true,
      archive: "<root>/state/open-second-brain/stores/<id>/legacy-archive/2026-12-18T13-00-00-000Z",
      moved: ["Brain"],
      skipped: [],
      skipped_sizes: [],
      skipped_bytes: 0,
      forced: false,
      stopped: [],
      tree_already_left: false,
      imported: 0,
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: "<time>",
    },
    afterRemoval: {
      shards: "<id>",
      shardDigest: "6b9f5bb3c10de4b44899a3f73149cc2e1c3483d29d95decd221c2dbf1ddf1d87",
      treeDigest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    },
  },
  "2.2.0": {
    dryRunReport: {
      dry_run: true,
      ok: true,
      unreadable_folders: [],
      devices: {
        roster_window_days: 30,
        cohort: [],
        roster: [],
        unsharded_files: 0,
      },
      totals: {
        items: 1,
        unparseable: 0,
        unmapped: 0,
      },
      surfaces: [
        {
          id: "signals",
          source: "lane",
          path: "Brain/inbox",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "signal",
            partition: "by-item",
          },
          present: true,
          files: 1,
          bytes: 81,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
      ],
      surface_count: 84,
      unparseable: [],
      unmapped: [],
      sync_copies: {
        surfaces: [],
        kept: [],
        temps_ignored: 0,
        temps: [],
        in_folders: [],
        store_records_imported: 0,
        searchable_documents_imported: 0,
      },
      search_index_estimate: {
        store_records: 1,
        documents: 1,
        bytes: 2178,
        seconds: 0,
      },
    },
    afterDryRun: {
      shards: "<id>",
      shardDigest: "8d4322562fcd50bca39bdc7f5df52b92e69ae753478eb7e7e707727c25590e41",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    migrateReport: {
      mode: "transition",
      ok: true,
      device: "dev-a",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
      pending_evidence: [],
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: "<time>",
      settings: {
        written: [],
        unchanged: [],
        commands: [],
        defaults: [],
        device: [],
        unknown: [],
      },
      device_config: {
        path: "<root>/config/open-second-brain/config.yaml",
        written: [],
        kept: [],
      },
      permissions_conflict: false,
      bound: true,
      unseen_shards: [],
    },
    afterMigrate: {
      shards: "<id>",
      shardDigest: "c3ffded540e6f48b7971f106843ca6eea8826a43a85900f6e297ab123542517b",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    transitionReport: {
      status: "imported",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
    },
    afterTransition: {
      shards: "<id>",
      shardDigest: "44cff17f7c747e454d036b6f828773485d18ceb597f9ae824e679f14980955ca",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    rollbackReport: {
      ok: false,
      name: "RollbackRefusedError",
      message: "this machine holds no migration backup to roll back to",
    },
    afterRollback: {
      shards: "<id>",
      shardDigest: "44cff17f7c747e454d036b6f828773485d18ceb597f9ae824e679f14980955ca",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    removalReport: {
      removed: true,
      archive: "<root>/state/open-second-brain/stores/<id>/legacy-archive/2026-12-18T13-00-00-000Z",
      moved: ["Brain"],
      skipped: [],
      skipped_sizes: [],
      skipped_bytes: 0,
      forced: false,
      stopped: [],
      tree_already_left: false,
      imported: 0,
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: "<time>",
    },
    afterRemoval: {
      shards: "<id>",
      shardDigest: "29dd05c70e290260a6025067dcad482eb770bfa9fe24af8e8b5f6583fce8ad1d",
      treeDigest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    },
  },
  "2.6.1": {
    dryRunReport: {
      dry_run: true,
      ok: true,
      unreadable_folders: [],
      devices: {
        roster_window_days: 30,
        cohort: [],
        roster: [],
        unsharded_files: 0,
      },
      totals: {
        items: 1,
        unparseable: 0,
        unmapped: 0,
      },
      surfaces: [
        {
          id: "signals",
          source: "lane",
          path: "Brain/inbox",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "signal",
            partition: "by-item",
          },
          present: true,
          files: 1,
          bytes: 81,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
      ],
      surface_count: 84,
      unparseable: [],
      unmapped: [],
      sync_copies: {
        surfaces: [],
        kept: [],
        temps_ignored: 0,
        temps: [],
        in_folders: [],
        store_records_imported: 0,
        searchable_documents_imported: 0,
      },
      search_index_estimate: {
        store_records: 1,
        documents: 1,
        bytes: 2178,
        seconds: 0,
      },
    },
    afterDryRun: {
      shards: "<id>",
      shardDigest: "dd279921392a29cd7f7a3d132a4f1b2a1d7a9c62a79b7aa3dfb4e4af752e7e35",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    migrateReport: {
      mode: "transition",
      ok: true,
      device: "dev-a",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
      pending_evidence: [],
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: "<time>",
      settings: {
        written: [],
        unchanged: [],
        commands: [],
        defaults: [],
        device: [],
        unknown: [],
      },
      device_config: {
        path: "<root>/config/open-second-brain/config.yaml",
        written: [],
        kept: [],
      },
      permissions_conflict: false,
      bound: true,
      unseen_shards: [],
    },
    afterMigrate: {
      shards: "<id>",
      shardDigest: "5ddca4e3d3a9fd6a01e505f52dec9249bf30be30d459a394f67df9d45fb8b6f1",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    transitionReport: {
      status: "imported",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
    },
    afterTransition: {
      shards: "<id>",
      shardDigest: "c2728cbe3df5ba200f784cd409d0a894638a17c6d3b759593fe23245f3b8361b",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    rollbackReport: {
      ok: false,
      name: "RollbackRefusedError",
      message: "this machine holds no migration backup to roll back to",
    },
    afterRollback: {
      shards: "<id>",
      shardDigest: "c2728cbe3df5ba200f784cd409d0a894638a17c6d3b759593fe23245f3b8361b",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    removalReport: {
      removed: true,
      archive: "<root>/state/open-second-brain/stores/<id>/legacy-archive/2026-12-18T13-00-00-000Z",
      moved: ["Brain"],
      skipped: [],
      skipped_sizes: [],
      skipped_bytes: 0,
      forced: false,
      stopped: [],
      tree_already_left: false,
      imported: 0,
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: "<time>",
    },
    afterRemoval: {
      shards: "<id>",
      shardDigest: "7a7400e1845aa249384659fc12ffa46b5370fe576af4f1bb5af2402935a4e0e6",
      treeDigest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    },
  },
  "2.6.4": {
    dryRunReport: {
      dry_run: true,
      ok: true,
      unreadable_folders: [],
      devices: {
        roster_window_days: 30,
        cohort: [],
        roster: [],
        unsharded_files: 0,
      },
      totals: {
        items: 1,
        unparseable: 0,
        unmapped: 0,
      },
      surfaces: [
        {
          id: "signals",
          source: "lane",
          path: "Brain/inbox",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "signal",
            partition: "by-item",
          },
          present: true,
          files: 1,
          bytes: 81,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
      ],
      surface_count: 84,
      unparseable: [],
      unmapped: [],
      sync_copies: {
        surfaces: [],
        kept: [],
        temps_ignored: 0,
        temps: [],
        in_folders: [],
        store_records_imported: 0,
        searchable_documents_imported: 0,
      },
      search_index_estimate: {
        store_records: 1,
        documents: 1,
        bytes: 2178,
        seconds: 0,
      },
    },
    afterDryRun: {
      shards: "<id>",
      shardDigest: "5b95f66e7ba7cb052110e262c569b8bb548a2128efa6d56f9f1ed8e3bbdd754f",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    migrateReport: {
      mode: "transition",
      ok: true,
      device: "dev-a",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
      pending_evidence: [],
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: "<time>",
      settings: {
        written: [],
        unchanged: [],
        commands: [],
        defaults: [],
        device: [],
        unknown: [],
      },
      device_config: {
        path: "<root>/config/open-second-brain/config.yaml",
        written: [],
        kept: [],
      },
      permissions_conflict: false,
      bound: true,
      unseen_shards: [],
    },
    afterMigrate: {
      shards: "<id>",
      shardDigest: "ba6aa46798924a2da7f1cfbb130272daf6c21d9fc5e68e57897a25563589ebfe",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    transitionReport: {
      status: "imported",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
    },
    afterTransition: {
      shards: "<id>",
      shardDigest: "fdee24841f99b4918b4e25986fa3f95a5860096c9053b6fc626a6d1ae7fc91a6",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    rollbackReport: {
      ok: false,
      name: "RollbackRefusedError",
      message: "this machine holds no migration backup to roll back to",
    },
    afterRollback: {
      shards: "<id>",
      shardDigest: "fdee24841f99b4918b4e25986fa3f95a5860096c9053b6fc626a6d1ae7fc91a6",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    removalReport: {
      removed: true,
      archive: "<root>/state/open-second-brain/stores/<id>/legacy-archive/2026-12-18T13-00-00-000Z",
      moved: ["Brain"],
      skipped: [],
      skipped_sizes: [],
      skipped_bytes: 0,
      forced: false,
      stopped: [],
      tree_already_left: false,
      imported: 0,
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: "<time>",
    },
    afterRemoval: {
      shards: "<id>",
      shardDigest: "027d93f10f3926cead44d0feae5cbd30e3dae2f45ba0623a02d66942a7aa6674",
      treeDigest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    },
  },
  // Its records are younger than the fixed clock, and later evidence is not
  // counted: `as_of` is null where the older fixtures name a time.
  "2.7.0": {
    dryRunReport: {
      dry_run: true,
      ok: true,
      unreadable_folders: [],
      devices: {
        roster_window_days: 30,
        cohort: [],
        roster: [],
        unsharded_files: 0,
      },
      totals: {
        items: 1,
        unparseable: 0,
        unmapped: 0,
      },
      surfaces: [
        {
          id: "signals",
          source: "lane",
          path: "Brain/inbox",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "signal",
            partition: "by-item",
          },
          present: true,
          files: 1,
          bytes: 81,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
      ],
      surface_count: 84,
      unparseable: [],
      unmapped: [],
      sync_copies: {
        surfaces: [],
        kept: [],
        temps_ignored: 0,
        temps: [],
        in_folders: [],
        store_records_imported: 0,
        searchable_documents_imported: 0,
      },
      search_index_estimate: {
        store_records: 1,
        documents: 1,
        bytes: 2178,
        seconds: 0,
      },
    },
    afterDryRun: {
      shards: "<id>",
      shardDigest: "a6d25cfd25c543a1abd97fbc4cfe70ffeb9cb2ebeba402498cebe209546f217b",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    migrateReport: {
      mode: "transition",
      ok: true,
      device: "dev-a",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
      pending_evidence: [],
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: null,
      settings: {
        written: [],
        unchanged: [],
        commands: [],
        defaults: [],
        device: [],
        unknown: [],
      },
      device_config: {
        path: "<root>/config/open-second-brain/config.yaml",
        written: [],
        kept: [],
      },
      permissions_conflict: false,
      bound: true,
      unseen_shards: [],
    },
    afterMigrate: {
      shards: "<id>",
      shardDigest: "4a76c54c066f138104cc92a8c256d0196967288fd5de5e638c8bc0aa89336a69",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    transitionReport: {
      status: "imported",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
    },
    afterTransition: {
      shards: "<id>",
      shardDigest: "24a65f1a2aeed50bedbeac21d9e4c5a2a7802236fc0223df280f053deef068aa",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    rollbackReport: {
      ok: false,
      name: "RollbackRefusedError",
      message: "this machine holds no migration backup to roll back to",
    },
    afterRollback: {
      shards: "<id>",
      shardDigest: "24a65f1a2aeed50bedbeac21d9e4c5a2a7802236fc0223df280f053deef068aa",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    removalReport: {
      removed: true,
      archive: "<root>/state/open-second-brain/stores/<id>/legacy-archive/2026-12-18T13-00-00-000Z",
      moved: ["Brain"],
      skipped: [],
      skipped_sizes: [],
      skipped_bytes: 0,
      forced: false,
      stopped: [],
      tree_already_left: false,
      imported: 0,
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: null,
    },
    afterRemoval: {
      shards: "<id>",
      shardDigest: "63f0eb94ba647731f3e3add80e64a779f919eef9eb3414a6dba9cf3eedad1f36",
      treeDigest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    },
  },
  "2.7.1": {
    dryRunReport: {
      dry_run: true,
      ok: true,
      unreadable_folders: [],
      devices: {
        roster_window_days: 30,
        cohort: [],
        roster: [],
        unsharded_files: 0,
      },
      totals: {
        items: 1,
        unparseable: 0,
        unmapped: 0,
      },
      surfaces: [
        {
          id: "signals",
          source: "lane",
          path: "Brain/inbox",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "signal",
            partition: "by-item",
          },
          present: true,
          files: 1,
          bytes: 81,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
      ],
      surface_count: 84,
      unparseable: [],
      unmapped: [],
      sync_copies: {
        surfaces: [],
        kept: [],
        temps_ignored: 0,
        temps: [],
        in_folders: [],
        store_records_imported: 0,
        searchable_documents_imported: 0,
      },
      search_index_estimate: {
        store_records: 1,
        documents: 1,
        bytes: 2178,
        seconds: 0,
      },
    },
    afterDryRun: {
      shards: "<id>",
      shardDigest: "084bc993f2ed23a9543e4c61814d0580f3a78294c3a43783b6dc915457f394f4",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    migrateReport: {
      mode: "transition",
      ok: true,
      device: "dev-a",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
      pending_evidence: [],
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: null,
      settings: {
        written: [],
        unchanged: [],
        commands: [],
        defaults: [],
        device: [],
        unknown: [],
      },
      device_config: {
        path: "<root>/config/open-second-brain/config.yaml",
        written: [],
        kept: [],
      },
      permissions_conflict: false,
      bound: true,
      unseen_shards: [],
    },
    afterMigrate: {
      shards: "<id>",
      shardDigest: "2dbf5c1305919f94717fda591a4ac8b4d07d0e432dafed2d4230182980d58fb0",
      treeDigest: "3ca36fa5f06a71b1691460733d920e00b9e2b38aabfe3606839d27ffb497198e",
    },
    transitionReport: {
      status: "imported",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 0,
      held_back: 0,
      legacy_devices: [],
    },
    afterTransition: {
      shards: "<id>",
      shardDigest: "2d9791f21e9b5d755a8a8dce54b22017e75707d23a69543a1a72a8640f345943",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    rollbackReport: {
      ok: false,
      name: "RollbackRefusedError",
      message: "this machine holds no migration backup to roll back to",
    },
    afterRollback: {
      shards: "<id>",
      shardDigest: "2d9791f21e9b5d755a8a8dce54b22017e75707d23a69543a1a72a8640f345943",
      treeDigest: "b758aace3a7b2ef9acbc51f43edb03a16cbd660c1ed4aac25a4d035b877ec2e9",
    },
    removalReport: {
      removed: true,
      archive: "<root>/state/open-second-brain/stores/<id>/legacy-archive/2026-12-18T13-00-00-000Z",
      moved: ["Brain"],
      skipped: [],
      skipped_sizes: [],
      skipped_bytes: 0,
      forced: false,
      stopped: [],
      tree_already_left: false,
      imported: 0,
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [],
      silence_threshold_days: 30,
      as_of: null,
    },
    afterRemoval: {
      shards: "<id>",
      shardDigest: "4978f4a7e6e8fe90a88f3af45c7f4f4143a32248f9cf6987c2cafe123cfacfd3",
      treeDigest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    },
  },
  legacy: {
    dryRunReport: {
      dry_run: true,
      ok: true,
      unreadable_folders: [],
      devices: {
        roster_window_days: 30,
        cohort: [
          {
            device: "dev-a",
            files: 5,
            items: 6,
            last_seen: "<time>",
            in_roster: true,
          },
          {
            device: "dev-b",
            files: 3,
            items: 4,
            last_seen: "<time>",
            in_roster: true,
          },
          {
            device: "dev-c",
            files: 1,
            items: 1,
            last_seen: "<time>",
            in_roster: false,
          },
        ],
        roster: ["dev-a", "dev-b"],
        unsharded_files: 1,
      },
      totals: {
        items: 28,
        unparseable: 1,
        unmapped: 0,
      },
      surfaces: [
        {
          id: "search_index",
          source: "state-surface",
          path: ".open-second-brain/brain.sqlite",
          destination: {
            to: "device-local",
          },
          present: true,
          files: 1,
          bytes: 16,
          items: 1,
          partitions: null,
          unparseable: 0,
        },
        {
          id: "secret_custody",
          source: "state-surface",
          path: ".open-second-brain/secrets",
          destination: {
            to: "backup",
          },
          present: true,
          files: 2,
          bytes: 73,
          items: 2,
          partitions: null,
          unparseable: 0,
        },
        {
          id: "hook_audit",
          source: "state-surface",
          path: ".open-second-brain/hook-audit",
          destination: {
            to: "stream",
            stream: "ledgers",
            ledger: "reliability-audit",
            kind: "ledger-row",
            partition: "private-when-held",
          },
          present: true,
          files: 1,
          bytes: 90,
          items: 1,
          partitions: {
            shared: 0,
            private: 0,
            "private-when-held": 1,
          },
          unparseable: 0,
        },
        {
          id: "brain_log",
          source: "state-surface",
          path: "Brain/log",
          destination: {
            to: "stream",
            stream: "log",
            ledger: null,
            kind: "log-event",
            partition: "by-item",
          },
          present: true,
          files: 3,
          bytes: 791,
          items: 5,
          partitions: {
            shared: 4,
            private: 1,
            "private-when-held": 0,
          },
          unparseable: 1,
        },
        {
          id: "continuity_ledger",
          source: "state-surface",
          path: "Brain/log/continuity",
          destination: {
            to: "stream",
            stream: "ledgers",
            ledger: "continuity",
            kind: "ledger-row",
            partition: "shared",
          },
          present: true,
          files: 2,
          bytes: 106,
          items: 2,
          partitions: {
            shared: 2,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "pref_audit",
          source: "state-surface",
          path: "Brain/log/pref-audit",
          destination: {
            to: "stream",
            stream: "ledgers",
            ledger: "preference-audit",
            kind: "ledger-row",
            partition: "private-when-held",
          },
          present: true,
          files: 1,
          bytes: 58,
          items: 1,
          partitions: {
            shared: 0,
            private: 1,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "exact_state",
          source: "state-surface",
          path: "Brain/state",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "lane-entry",
            partition: "by-item",
          },
          present: true,
          files: 1,
          bytes: 33,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "metrics",
          source: "state-surface",
          path: "Brain/metrics",
          destination: {
            to: "stream",
            stream: "ledgers",
            ledger: "metrics",
            kind: "ledger-row",
            partition: "shared",
          },
          present: true,
          files: 1,
          bytes: 40,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "signals",
          source: "lane",
          path: "Brain/inbox",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "signal",
            partition: "by-item",
          },
          present: true,
          files: 3,
          bytes: 153,
          items: 3,
          partitions: {
            shared: 3,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "preferences",
          source: "lane",
          path: "Brain/preferences",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "preference-set",
            partition: "by-item",
          },
          present: true,
          files: 3,
          bytes: 196,
          items: 3,
          partitions: {
            shared: 2,
            private: 1,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "preference_edit_history",
          source: "lane",
          path: "Brain/preferences",
          destination: {
            to: "stream",
            stream: "ledgers",
            ledger: "edit-history",
            kind: "ledger-row",
            partition: "shared",
          },
          present: true,
          files: 1,
          bytes: 60,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "pinned_context",
          source: "lane",
          path: "Brain/pinned.md",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "pinned-set",
            partition: "by-item",
          },
          present: true,
          files: 1,
          bytes: 34,
          items: 1,
          partitions: {
            shared: 0,
            private: 1,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "idempotency_ledger",
          source: "lane",
          path: "Brain/logs/idempotency",
          destination: {
            to: "stream",
            stream: "ledgers",
            ledger: "idempotency",
            kind: "ledger-row",
            partition: "shared",
          },
          present: true,
          files: 1,
          bytes: 52,
          items: 1,
          partitions: {
            shared: 1,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "log_day_pages",
          source: "lane",
          path: "Brain/log",
          destination: {
            to: "drop",
          },
          present: true,
          files: 1,
          bytes: 13,
          items: 1,
          partitions: null,
          unparseable: 0,
        },
        {
          id: "standing_rules",
          source: "lane",
          path: "Brain/standing-rules.md",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "lane-entry",
            partition: "by-item",
          },
          present: true,
          files: 2,
          bytes: 71,
          items: 2,
          partitions: {
            shared: 2,
            private: 0,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
        {
          id: "record_lanes",
          source: "lane",
          path: "Brain",
          destination: {
            to: "stream",
            stream: "events",
            ledger: null,
            kind: "lane-entry",
            partition: "by-item",
          },
          present: true,
          files: 2,
          bytes: 65,
          items: 2,
          partitions: {
            shared: 1,
            private: 1,
            "private-when-held": 0,
          },
          unparseable: 0,
        },
      ],
      surface_count: 84,
      unparseable: [
        {
          surface: "brain_log",
          path: "Brain/log/2026-11-01.dev-b.jsonl",
          line: 2,
          reason: "not JSON",
        },
      ],
      unmapped: [],
      sync_copies: {
        surfaces: [],
        kept: [],
        temps_ignored: 0,
        temps: [],
        in_folders: [],
        store_records_imported: 0,
        searchable_documents_imported: 0,
      },
      search_index_estimate: {
        store_records: 24,
        documents: 17,
        bytes: 39833,
        seconds: 0,
      },
    },
    afterDryRun: {
      shards: "<id>",
      shardDigest: "a243c98973b055b40ea1fbffbd42f1992282ffa12419b6b3d93498db9738565d",
      treeDigest: "1b8c74d4e1f92eb66459e8845ec9e44198346d9d0b6a2eae5a323e4eb62397f0",
    },
    migrateReport: {
      mode: "migration",
      ok: true,
      run_id: "migrate-20261218T120000000Z",
      device: "dev-a",
      store_root: "<root>/store",
      imported: 26,
      passes: 2,
      unparseable: 1,
      unparseable_archive:
        "<root>/state/open-second-brain/stores/<id>/migration/backup/unparseable.jsonl",
      backup: {
        dir: "<root>/state/open-second-brain/stores/<id>/migration/backup",
        snapshot: "store-migration-2026-12-18-120000",
        snapshot_sha256: "<hash>",
        files: [
          {
            path: ".open-second-brain/secrets/keyfile",
            sha256: "0364152ae8c7da79c1ee2d96e53bebe5dfbff303e7ee51621fe6fef2505da94a",
            bytes: 12,
          },
          {
            path: ".open-second-brain/secrets/mcp-tokens.json",
            sha256: "6a2296f20f94579656bd9ea51dc32710a1a75ba0c5f8a2ac643597245f6d0ca5",
            bytes: 61,
          },
          {
            path: "Brain/vault-id.json",
            sha256: "389df72b6bbd4c4fe6934ec22a52af368a2cd61137544d8cd3dd089d22b8004a",
            bytes: 120,
          },
        ],
        vault: {
          vault_id: "4c684b9fa30832577883abe6278a6ea5",
          path: "<root>/vault",
        },
      },
      cohort: ["dev-a", "dev-b", "dev-c"],
      gaps: [],
      role: "first",
      device_local: [
        ".open-second-brain/secrets/keyfile",
        ".open-second-brain/secrets/mcp-tokens.json",
        "Brain/.snapshots/store-migration-2026-12-18-120000.manifest.json",
        "Brain/.snapshots/store-migration-2026-12-18-120000.tar.zst",
        "Brain/vault-id.json",
      ],
      vault_files: [],
      vault_files_kept: [],
      skipped_partitions: [],
      sync_copies: {
        surfaces: [],
        kept: [],
        temps_ignored: 0,
        temps: [],
        in_folders: [],
        kept_gone: [],
      },
      sync_copies_archive: null,
      migration_done: "<id>",
      device_switched: "<id>",
      view_writer: "dev-a",
      settings: {
        written: [],
        unchanged: [],
        commands: [],
        defaults: [],
        device: [],
        unknown: [],
      },
      device_config: {
        path: "<root>/config/open-second-brain/config.yaml",
        written: [],
        kept: [],
      },
      device_tokens: {
        status: "copied",
        path: "<root>/config/open-second-brain/mcp-tokens.json",
      },
    },
    afterMigrate: {
      shards: "<id>",
      shardDigest: "5be45b6f10728b417b4dd9128c9cb8cf3f748cbb4ce4f294d46282360e87ec9f",
      treeDigest: "fc3c685ac484954f6e71a5960db60fa456812d33a69aac7cf789cb5897120667",
    },
    transitionReport: {
      status: "imported",
      imported: 1,
      passes: 2,
      converged: true,
      unparseable: 1,
      held_back: 0,
      legacy_devices: ["dev-b", "dev-c"],
    },
    afterTransition: {
      shards: "<id>",
      shardDigest: "2cf9c75e2e117889076fefab0de4e6f0c75e021dd8255ddb3cb81c71a53b719b",
      treeDigest: "30132d97fe132993df4389e73f54ade02ad5006ca5c9bfaf7fa7fbfc00f9d020",
    },
    rollbackReport: {
      ok: true,
      device: "dev-a",
      restored_files: 14,
      restored_backups: 3,
      replayed: ["<id>", "<id>", "<id>"],
      no_legacy_form: {
        "migration-cohort": 1,
        "migration-done": 1,
        "device-switched": 1,
        "view-writer-claim": 1,
        "dream-owner-claim": 1,
      },
      only_in_store: [],
      ledger_rows_kept: {},
      project_notes_kept: 0,
      refused: [],
      unswitched: "<id>",
      device_tokens_aside: null,
      legacy_tree_kept:
        "<root>/state/open-second-brain/stores/<id>/migration/rollback-kept/2026-12-18T12-00-00-000Z",
    },
    afterRollback: {
      shards: "<id>",
      shardDigest: "85e421a5715cb2ab9738b8cb7baaab351a4771921c4fba9f23e40687a57f0d1f",
      treeDigest: "1c6123eecc504e76eda0750e99adfd4d0bacb5386d8cf55fc5c7c955acb82408",
    },
    reMigrateReport: {
      mode: "migration",
      ok: true,
      run_id: "migrate-20261218T120000000Z",
      device: "dev-a",
      store_root: "<root>/store",
      imported: 2,
      passes: 2,
      unparseable: 1,
      unparseable_archive:
        "<root>/state/open-second-brain/stores/<id>/migration/backup/unparseable.jsonl",
      backup: {
        dir: "<root>/state/open-second-brain/stores/<id>/migration/backup",
        snapshot: "store-migration-2026-12-18-120000-2",
        snapshot_sha256: "<hash>",
        files: [
          {
            path: ".open-second-brain/secrets/keyfile",
            sha256: "0364152ae8c7da79c1ee2d96e53bebe5dfbff303e7ee51621fe6fef2505da94a",
            bytes: 12,
          },
          {
            path: ".open-second-brain/secrets/mcp-tokens.json",
            sha256: "343d55e643eb01fbd9792e686cc0f8c96e09fc1274bea19f2cf7753f0110213b",
            bytes: 61,
          },
          {
            path: "Brain/vault-id.json",
            sha256: "389df72b6bbd4c4fe6934ec22a52af368a2cd61137544d8cd3dd089d22b8004a",
            bytes: 120,
          },
        ],
        vault: {
          vault_id: "4c684b9fa30832577883abe6278a6ea5",
          path: "<root>/vault",
        },
      },
      cohort: ["dev-a", "dev-b", "dev-c"],
      gaps: [],
      role: "first",
      device_local: [
        ".open-second-brain/secrets/keyfile",
        ".open-second-brain/secrets/mcp-tokens.json",
        "Brain/.snapshots/store-migration-2026-12-18-120000-2.manifest.json",
        "Brain/.snapshots/store-migration-2026-12-18-120000-2.tar.zst",
        "Brain/.snapshots/store-migration-2026-12-18-120000.manifest.json",
        "Brain/.snapshots/store-migration-2026-12-18-120000.tar.zst",
        "Brain/vault-id.json",
      ],
      vault_files: [],
      vault_files_kept: [],
      skipped_partitions: [],
      sync_copies: {
        surfaces: [],
        kept: [],
        temps_ignored: 0,
        temps: [],
        in_folders: [],
        kept_gone: [],
      },
      sync_copies_archive: null,
      migration_done: "<id>",
      device_switched: "<id>",
      view_writer: "dev-a",
      settings: {
        written: [],
        unchanged: [],
        commands: [],
        defaults: [],
        device: [],
        unknown: [],
      },
      device_config: {
        path: "<root>/config/open-second-brain/config.yaml",
        written: [],
        kept: [],
      },
      device_tokens: {
        status: "copied",
        path: "<root>/config/open-second-brain/mcp-tokens.json",
      },
    },
    afterReMigrate: {
      shards: "<id>",
      shardDigest: "00c2d7fdf357a048d2ecb56fbaeaca15c71d3b73937337c6516958e32169871f",
      treeDigest: "6e21558cee081ae020d19c6109fe4801c62a62e70fbd7fd3eea950997a52dcb3",
    },
    removalReport: {
      removed: true,
      archive: "<root>/state/open-second-brain/stores/<id>/legacy-archive/2026-12-18T13-00-00-000Z",
      moved: [".open-second-brain", "Brain"],
      skipped: [
        ".open-second-brain/brain.sqlite",
        "Brain/log/2026-11-01.dev-a.md",
        "Brain/log/2026-12-18.dev-a.md",
      ],
      skipped_sizes: [
        {
          path: "Brain/log/2026-12-18.dev-a.md",
          bytes: 426,
        },
        {
          path: ".open-second-brain/brain.sqlite",
          bytes: 16,
        },
        {
          path: "Brain/log/2026-11-01.dev-a.md",
          bytes: 13,
        },
      ],
      skipped_bytes: 455,
      forced: true,
      stopped: [],
      tree_already_left: false,
      imported: 0,
      switched: ["dev-a"],
      retired: [],
      retired_by_silence: [
        {
          device: "dev-b",
          last_evidence: "<time>",
        },
        {
          device: "dev-c",
          last_evidence: "<time>",
        },
      ],
      silence_threshold_days: 30,
      as_of: "<time>",
    },
    afterRemoval: {
      shards: "<id>",
      shardDigest: "fb4ab05891f0cfb6ad7728216e206781fa7d772b62fc100607e9ecfa86b35533",
      treeDigest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    },
  },
};

afterAll(() => {
  setSystemTime();
});

/** The capture runs once and both tests read it, whichever runs first. */
let captured: Record<string, unknown> | null = null;
function capturedReports(): Record<string, unknown> {
  captured ??= captureReports();
  return captured;
}

/** How long the one capture of every fixture may take. */
const CAPTURE_TIMEOUT_MS = 120_000;

describe("the store migration reports and digests", () => {
  test(
    "the released-store fixtures and the legacy vault keep their recorded reports and digests",
    () => {
      expect(capturedReports()).toEqual(EXPECTED_REPORTS);
    },
    CAPTURE_TIMEOUT_MS,
  );

  test(
    "a rollback on the legacy vault hands the changed device token map back into the vault tree",
    () => {
      const legacy = capturedReports()["legacy"] as Record<string, Record<string, unknown>>;
      expect(legacy["rollbackReport"]?.["device_tokens_aside"]).toBeNull();
      expect(legacy["afterRollback"]?.["treeDigest"]).not.toBe(
        legacy["afterTransition"]?.["treeDigest"],
      );
      expect(legacy["afterRollback"]?.["treeDigest"]).not.toBe(
        legacy["afterMigrate"]?.["treeDigest"],
      );
    },
    CAPTURE_TIMEOUT_MS,
  );
});
