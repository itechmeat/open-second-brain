import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The command line and the transport hand the destructive note and source
 * operations their effects: the snapshot gate that takes the recovery
 * point before anything is removed, and the trace of the Brain pages that
 * derive from a note. On a switched machine each entry must hand over the
 * real ones: a confirmed run names a recovery point the snapshot listing
 * holds, a cascade plan names the page that derives from the note, and a
 * note-write revert restores the earlier bytes behind its recovery point.
 */
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { recordNoteWrite, storeBeforeImage } from "../../src/core/brain/notes/write-record.ts";
import { brainDirs } from "../../src/core/brain/paths.ts";
import {
  sealKnowledgePack,
  selectKnowledgePack,
} from "../../src/core/brain/portability/knowledge-pack.ts";
import { writeOkfBundle } from "../../src/core/brain/portability/okf.ts";
import { writePreference } from "../../src/core/rules/preference.ts";
import { listSnapshots } from "../../src/core/snapshots/snapshot.ts";
import { removeLegacy } from "../core/store-migration/fixtures/outcome.ts";
import { runMigration } from "../core/store-migration/fixtures/migrate.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import {
  makeMigrationBench,
  type MigrationBench,
} from "../core/store-migration/fixtures/migration-env.ts";
import { testPortabilityPolicy } from "../helpers/portability-policy.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 4);

const NOTE = "notes/leaked.md";
const DERIVED = "Brain/sources/leaked.md";

let bench: MigrationBench | null = null;
let packParent: string | null = null;
afterEach(() => {
  bench?.cleanup();
  bench = null;
  if (packParent !== null) rmSync(packParent, { recursive: true, force: true });
  packParent = null;
});

const SIGNAL = "Brain/inbox/sig-leaked.md";

/**
 * A switched vault holding a note and a source page derived from it; with
 * `signal` also a signal, and the old files are not removed yet.
 */
function switchedVault(signal = false): MigrationBench {
  const made = makeMigrationBench("o2b-destructive-effects-");
  bench = made;
  const { vault } = made;
  mkdirSync(join(vault, "notes"), { recursive: true });
  writeFileSync(join(vault, NOTE), "# Leaked\n\nA note the owner wants gone.\n");
  mkdirSync(join(vault, "Brain", "sources"), { recursive: true });
  writeFileSync(
    join(vault, DERIVED),
    `---\nkind: brain-source\nsource_path: ${NOTE}\nsource: ["[[leaked]]"]\n---\n\nSummary of the leaked note.\n`,
  );
  if (signal) {
    mkdirSync(join(vault, "Brain", "inbox"), { recursive: true });
    writeFileSync(
      join(vault, SIGNAL),
      "---\nkind: brain-signal\nid: sig-leaked\ntopic: t\nsignal: positive\nagent: tester\nprinciple: p\n" +
        `created_at: 2026-05-01T00:00:00Z\nsource: ["[[${NOTE}]]"]\n---\n\nText.\n`,
    );
  }
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  if (signal) return made;
  expect(removeLegacy(vault, { force: true }).removed).toBe(true);
  expect(existsSync(join(vault, "Brain"))).toBe(false);
  return made;
}

function server(made: MigrationBench): MCPServer {
  return new MCPServer({ vault: made.vault, configPath: made.env["OPEN_SECOND_BRAIN_CONFIG"]! });
}

/** The run ids the snapshot listing of `vault` holds. */
function listedRunIds(vault: string): string[] {
  return listSnapshots(vault).snapshots.map((row) => row.run_id);
}

test("o2b brain forget-source --confirm takes a recovery point the listing holds", async () => {
  bench = switchedVault();
  const res = await runCli(
    ["brain", "forget-source", NOTE, "--vault", bench.vault, "--confirm", "--json"],
    { env: bench.env },
  );
  expect(res.returncode).toBe(0);
  const out = JSON.parse(res.stdout) as { snapshot_run_id: string | null };
  expect(out.snapshot_run_id).not.toBeNull();
  expect(listedRunIds(bench.vault)).toContain(out.snapshot_run_id!);
});

test("brain_delete_by_source with confirm takes a recovery point the listing holds", async () => {
  bench = switchedVault();
  const done = await server(bench).callTool("brain_delete_by_source", {
    source_file: NOTE,
    confirm: true,
  });
  const out = done["structuredContent"] as { snapshot_run_id: string | null };
  expect(out.snapshot_run_id).not.toBeNull();
  expect(listedRunIds(bench.vault)).toContain(out.snapshot_run_id!);
});

test("o2b brain note-lifecycle delete takes a recovery point and traces the derived page", async () => {
  bench = switchedVault();
  const plan = await runCli(
    [
      "brain",
      "note-lifecycle",
      "delete",
      NOTE,
      "--vault",
      bench.vault,
      "--delete-linked",
      "--json",
    ],
    { env: bench.env },
  );
  expect(plan.returncode).toBe(0);
  const planned = JSON.parse(plan.stdout) as { cascade: { deletion_set: string[] } | null };
  expect(planned.cascade?.deletion_set).toContain(DERIVED);

  const res = await runCli(
    [
      "brain",
      "note-lifecycle",
      "delete",
      NOTE,
      "--vault",
      bench.vault,
      "--apply",
      "--confirm",
      "--json",
    ],
    { env: bench.env },
  );
  expect(res.returncode).toBe(0);
  const body = JSON.parse(res.stdout) as { snapshot: { run_id: string } | null };
  expect(body.snapshot).not.toBeNull();
  expect(listedRunIds(bench.vault)).toContain(body.snapshot!.run_id);
});

test("brain_note_lifecycle delete takes a recovery point and traces the derived page", async () => {
  bench = switchedVault();
  const mcp = server(bench);
  const plan = await mcp.callTool("brain_note_lifecycle", {
    action: "delete",
    path: NOTE,
    delete_linked: true,
  });
  const planned = plan["structuredContent"] as { cascade: { deletion_set: string[] } | null };
  expect(planned.cascade?.deletion_set).toContain(DERIVED);

  const done = await mcp.callTool("brain_note_lifecycle", {
    action: "delete",
    path: NOTE,
    apply: true,
    confirm: true,
  });
  const body = done["structuredContent"] as { snapshot: { run_id: string } | null };
  expect(body.snapshot).not.toBeNull();
  expect(listedRunIds(bench.vault)).toContain(body.snapshot!.run_id);
});

test("a delete with its derived pages removes the record the brain store holds", async () => {
  bench = switchedVault();
  const removal = ["brain", "note-lifecycle", "delete", NOTE, "--vault", bench.vault];
  const res = await runCli([...removal, "--delete-linked", "--apply", "--confirm", "--json"], {
    env: bench.env,
  });
  expect(res.stderr).not.toContain("error");
  expect(res.returncode).toBe(0);
  const done = JSON.parse(res.stdout) as { cascade: { deletion_set: string[] } | null };
  expect(done.cascade?.deletion_set).toContain(DERIVED);
  expect(existsSync(join(bench.vault, NOTE))).toBe(false);

  const left = await runCli(["brain", "forget-source", NOTE, "--vault", bench.vault, "--json"], {
    env: bench.env,
  });
  expect(left.stdout).not.toContain(DERIVED);
});

test("a file link under the name of a held page keeps no record of it", async () => {
  bench = switchedVault(true);
  packParent = mkdtempSync(join(tmpdir(), "o2b-outside-"));
  writeFileSync(join(packParent, "x.md"), "outside\n");
  rmSync(join(bench.vault, SIGNAL));
  symlinkSync(join(packParent, "x.md"), join(bench.vault, SIGNAL));
  const removal = ["brain", "note-lifecycle", "delete", NOTE, "--vault", bench.vault];
  const res = await runCli([...removal, "--delete-linked", "--apply", "--confirm", "--json"], {
    env: bench.env,
  });
  expect(res.returncode).toBe(0);
  const done = JSON.parse(res.stdout) as { cascade: { deletion_set: string[] } | null };
  expect(done.cascade?.deletion_set).toContain(SIGNAL);
  const left = await runCli(["brain", "forget-source", NOTE, "--vault", bench.vault, "--json"], {
    env: bench.env,
  });
  expect((JSON.parse(left.stdout) as { matched: number }).matched).toBe(0);
  expect(readFileSync(join(packParent, "x.md"), "utf8")).toBe("outside\n");
});

/** A sealed pack of one rule and one note, built on an unswitched vault under `parent`. */
function teamPack(parent: string): string {
  const src = mkdtempSync(join(parent, "src-"));
  mkdirSync(brainDirs(src).preferences, { recursive: true });
  mkdirSync(brainDirs(src).log, { recursive: true });
  mkdirSync(join(src, "Notes"), { recursive: true });
  writeFileSync(join(src, "Notes", "team-note.md"), "---\ntitle: Team note\n---\nA note.\n");
  writePreference(
    src,
    {
      slug: "team-rule",
      topic: "team",
      principle: "Principle for team-rule",
      created_at: "2026-11-01T00:00:00Z",
      unconfirmed_until: "2026-11-08T00:00:00Z",
      status: "confirmed",
      confirmed_at: "2026-11-02T00:00:00Z",
      evidenced_by: [],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  const selected = selectKnowledgePack(src, ["topic:team", "Notes/team-note.md"], {
    policy: testPortabilityPolicy,
  });
  const packDir = join(parent, "pack");
  const sealed = sealKnowledgePack({
    name: "team-rules",
    version: "1.0.0",
    selection: selected.selection,
    okfManifest: selected.okfManifest,
    pageFiles: selected.pageFiles,
    preferences: selected.preferences,
    now: new Date("2026-11-01T00:00:00Z"),
  });
  writeOkfBundle(packDir, { manifest: selected.okfManifest, files: sealed.files });
  rmSync(src, { recursive: true, force: true });
  return packDir;
}

test("o2b brain knowledge-pack uninstall --confirm takes a recovery point the listing holds", async () => {
  // The pack is built before the machine switches, as on the machine that exported it.
  packParent = mkdtempSync(join(tmpdir(), "o2b-destructive-effects-pack-"));
  const packDir = teamPack(packParent);
  bench = switchedVault();
  const install = await runCli(
    ["brain", "knowledge-pack", "install", packDir, "--vault", bench.vault],
    { env: bench.env },
  );
  expect(install.returncode).toBe(0);
  const res = await runCli(
    [
      "brain",
      "knowledge-pack",
      "uninstall",
      "team-rules",
      "--vault",
      bench.vault,
      "--confirm",
      "--json",
    ],
    { env: bench.env },
  );
  expect(res.returncode).toBe(0);
  const out = JSON.parse(res.stdout) as { snapshotRunId: string | null; deleted: string[] };
  expect(out.deleted.length).toBeGreaterThan(0);
  expect(out.snapshotRunId).not.toBeNull();
  expect(listedRunIds(bench.vault)).toContain(out.snapshotRunId!);
});

const REVERT_TARGET = "notes/rewrite-me.md";

/** Record one note write the way the write seams do, before-image first. */
function seedNoteWrite(
  vault: string,
  opts: { readonly bytes: string; readonly agent: string; readonly at: string },
): void {
  const abs = join(vault, REVERT_TARGET);
  const before = existsSync(abs) ? readFileSync(abs, "utf8") : null;
  mkdirSync(dirname(abs), { recursive: true });
  if (before !== null) storeBeforeImage(vault, before);
  writeFileSync(abs, opts.bytes);
  recordNoteWrite(vault, {
    platformDirsEnv: processDirsEnv(),
    op: before === null ? "create" : "update",
    target: REVERT_TARGET,
    before: before === null ? null : { bytes: before },
    after: { bytes: opts.bytes },
    timestamp: opts.at,
    agent: opts.agent,
  });
}

test("o2b brain writes revert --apply on a migrated vault restores the bytes behind a listed recovery point", async () => {
  bench = makeMigrationBench("o2b-destructive-effects-revert-");
  const { vault } = bench;
  // The machine switches first. The legacy tree stays in place: the
  // revert reads its before-images from `Brain/.state/write-images/`
  // on disk, and the migration imports those images into the store, so
  // removing the legacy tree (or seeding before the migration) would
  // refuse every target as image-missing before the gate runs.
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  seedNoteWrite(vault, { bytes: "v0", agent: "seed", at: "2026-03-04T01:00:00Z" });
  seedNoteWrite(vault, { bytes: "v1", agent: "claude", at: "2026-03-04T02:00:00Z" });
  seedNoteWrite(vault, { bytes: "v2", agent: "claude", at: "2026-03-04T03:00:00Z" });

  const plan = await runCli(
    ["brain", "writes", "revert", "--agent", "claude", "--vault", vault, "--json"],
    { env: bench.env },
  );
  expect(plan.returncode).toBe(0);
  const digest = (JSON.parse(plan.stdout) as { digest: string }).digest;

  const res = await runCli(
    [
      "brain",
      "writes",
      "revert",
      "--agent",
      "claude",
      "--vault",
      vault,
      "--apply",
      digest,
      "--json",
    ],
    { env: bench.env },
  );
  expect(res.returncode).toBe(0);
  const body = JSON.parse(res.stdout) as {
    snapshot: { run_id: string } | null;
    applied: ReadonlyArray<{ action: string; target: string }>;
  };
  expect(body.snapshot).not.toBeNull();
  expect(listedRunIds(vault)).toContain(body.snapshot!.run_id);
  expect(body.applied).toHaveLength(1);
  expect(body.applied[0]).toMatchObject({ action: "restore", target: REVERT_TARGET });
  expect(readFileSync(join(vault, REVERT_TARGET), "utf8")).toBe("v0");
});
