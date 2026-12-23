#!/usr/bin/env bun
/**
 * Build what one released version of Open Second Brain leaves on a machine
 * when its store migration is stopped at each step, as one tree archive at
 * `tests/fixtures/stopped-migrations/<version>.txt`: one folder for each
 * stop, each holding the vault, the store and the device state. With
 * `--back` it does the same for the two ways on from a finished migration,
 * the rollback and the removal of the legacy tree, in
 * `<version>-back.txt`.
 *
 * A development tool for Linux, never run by a test. It takes
 * the folder of an unpacked and installed release (`git archive v<version>`
 * into an empty folder, then `bun install --frozen-lockfile` there) and
 * runs that release's own migration once on a small synthetic vault below
 * a temporary folder. At every step boundary the run calls its hook, and
 * the whole tree is copied there and then: the run is synchronous, so the
 * copy is what a kill at that instant leaves.
 *
 * Four things differ from the bytes on disk. The temporary folder reads
 * `@ROOT@`, a file that is not text is kept as base64 under its name plus
 * `.base64`, and the process id in the gate is one no system gives out, so
 * the holder of the gate is gone wherever the fixture is read. The files in
 * the snapshot belong to a made up user, which needs GNU tar. The format
 * pages the release copied into its store are left out.
 *
 * A fixture is never rebuilt to make a test pass.
 *
 * Usage:
 *   bun run scripts/stopped-migration-fixture.ts <version> <release folder> [--back]
 */

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import {
  ABSENT_PID,
  AFTER_THE_SWITCH_EVENTS,
  BASE64_SUFFIX,
  BEFORE_ITS_JOURNAL_ROW,
  plantVault,
  ROOT_PLACEHOLDER,
  STOPPED_DEVICE,
  stoppedEnvironment,
  stoppedMigrationsFile,
  STOPS_BACK,
} from "../tests/core/store-migration/fixtures/stopped-release.ts";
import { encodeFiles } from "../tests/helpers/tree-archive.ts";

const FORMAT_PAGE = "FORMAT.md";
const GATE_FILE = "migration-gate.json";

/** The entries of the release this builder calls. */
interface Release {
  initStore(options: { root: string }): unknown;
  runMigration(vault: string, options: Record<string, unknown>): { readonly ok: boolean };
  openStore(options: { root: string; device: string }): unknown;
  appendRecord(store: unknown, record: Record<string, unknown>): unknown;
  rollbackMigration(vault: string, store: unknown, options: Record<string, unknown>): unknown;
  removeLegacyTree(
    vault: string,
    store: unknown,
    options: Record<string, unknown>,
  ): { readonly removed: boolean };
}

function readAll(dir: string, prefix: string, into: Map<string, Buffer>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) readAll(join(dir, entry.name), rel, into);
    else if (entry.isFile()) into.set(rel, readFileSync(join(dir, entry.name)));
    else throw new Error(`${rel}: not a regular file`);
  }
}

/** Refuse a file that names the person who builds the fixture, inside a snapshot too. */
function assertUnnamed(rel: string, bytes: Buffer): void {
  const plain = rel.endsWith(".zst") ? Buffer.from(Bun.zstdDecompressSync(bytes)) : bytes;
  if (plain.includes(userInfo().username)) throw new Error(`${rel} holds the name of its builder`);
}

/** One file as the archive keeps it, or null for a file it leaves out. */
function kept(rel: string, bytes: Buffer, root: string): [string, Buffer] | null {
  if (basename(rel) === FORMAT_PAGE) return null;
  assertUnnamed(rel, Buffer.from(bytes.toString("latin1").replaceAll(root, ""), "latin1"));
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return [`${rel}${BASE64_SUFFIX}`, Buffer.from(bytes.toString("base64"))];
  }
  text = text.replaceAll(root, ROOT_PLACEHOLDER);
  if (basename(rel) === GATE_FILE) {
    text = `${JSON.stringify({ ...JSON.parse(text), pid: ABSENT_PID }, null, 2)}\n`;
  }
  return [rel, Buffer.from(text)];
}

/** Run `body` on a machine of its own; `stop` copies its whole tree under a name. */
async function onMachine(
  files: Map<string, Buffer>,
  body: (machine: {
    readonly root: string;
    readonly vault: string;
    readonly stop: (name: string) => void;
  }) => Promise<void>,
): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "o2b-stopped-migration-")));
  const stop = (name: string): void => {
    const found = new Map<string, Buffer>();
    readAll(root, name, found);
    for (const [rel, bytes] of found) {
      const entry = kept(rel, bytes, root);
      if (entry !== null) files.set(...entry);
    }
  };
  try {
    for (const key of Object.keys(process.env)) {
      if (/^(OPEN_SECOND_BRAIN_|O2B_|XDG_|VAULT_DIR$)/.test(key)) delete process.env[key];
    }
    Object.assign(process.env, stoppedEnvironment(root));
    // The snapshot is a tar archive, which would keep the owner's names.
    process.env["TAR_OPTIONS"] = "--owner=o2b:1000 --group=o2b:1000";
    await body({ root, vault: plantVault(root), stop });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The entries of the release at `release`, each from its own file. */
async function entriesOf(release: string): Promise<Release> {
  const files = [
    "store/store-init.ts",
    "store/store-open.ts",
    "store/appender.ts",
    "store-migration/migrate.ts",
    "store-migration/rollback.ts",
    "store-migration/removal.ts",
  ];
  const loaded = await Promise.all(files.map((path) => import(join(release, "src/core", path))));
  return Object.assign({}, ...loaded) as Release;
}

function migrate(of: Release, root: string, vault: string, hooks: Record<string, unknown>): void {
  of.initStore({ root: join(root, "store") });
  const options = { settleMs: 0, agent: STOPPED_DEVICE, hooks, importBatchItems: 4 };
  if (!of.runMigration(vault, options).ok) {
    throw new Error("the migration of the release did not end well");
  }
}

/** The stops of the migration itself. */
async function stopsForward(of: Release, files: Map<string, Buffer>): Promise<void> {
  await onMachine(files, async ({ root, vault, stop }) => {
    migrate(of, root, vault, {
      atStep: stop,
      afterItemAppended: (count: number) => {
        if (count === 2) stop(BEFORE_ITS_JOURNAL_ROW);
      },
    });
  });
}

/** The stops of a rollback and of a removal, each after a migration that ended. */
async function stopsBack(of: Release, files: Map<string, Buffer>): Promise<void> {
  const [writingBack, switchCleared, archived] = STOPS_BACK;
  await onMachine(files, async ({ root, vault, stop }) => {
    migrate(of, root, vault, {});
    const store = of.openStore({ root: join(root, "store"), device: STOPPED_DEVICE });
    for (const body of AFTER_THE_SWITCH_EVENTS) {
      of.appendRecord(store, {
        partition: "shared",
        stream: "log",
        kind: "log-event",
        agent: "agent-a",
        body,
      });
    }
    of.rollbackMigration(vault, store, {
      agent: STOPPED_DEVICE,
      hooks: {
        afterReplayed: (count: number) => {
          if (count === 1) stop(writingBack);
        },
        afterSwitchCleared: () => stop(switchCleared),
      },
    });
  });
  await onMachine(files, async ({ root, vault, stop }) => {
    migrate(of, root, vault, {});
    const store = of.openStore({ root: join(root, "store"), device: STOPPED_DEVICE });
    let seen = false;
    const removed = of.removeLegacyTree(vault, store, {
      agent: STOPPED_DEVICE,
      archiveImportHooks: {
        afterItemVisited: () => {
          if (!seen) stop(archived);
          seen = true;
        },
      },
    });
    if (!removed.removed || !seen) throw new Error("the removal of the release did not end well");
  });
}

async function build(version: string, release: string, back: boolean): Promise<void> {
  const files = new Map<string, Buffer>();
  const of = await entriesOf(release);
  await (back ? stopsBack : stopsForward)(of, files);
  const name = back ? `${version}-back` : version;
  const target = stoppedMigrationsFile(name);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(
    target,
    encodeFiles(files, [
      `Generated by \`bun run scripts/stopped-migration-fixture.ts ${version} <release folder>${back ? " --back" : ""}\`; never edit by hand.`,
      `release: ${version}`,
      "left out: every FORMAT.md, the format page the release copied",
    ]),
  );
  process.stdout.write(`${target}: ${files.size} files\n`);
}

const [version, release, back] = process.argv.slice(2);
if (version === undefined || release === undefined || (back !== undefined && back !== "--back")) {
  process.stderr.write(
    "usage: bun run scripts/stopped-migration-fixture.ts <version> <release folder> [--back]\n",
  );
  process.exit(2);
}
await build(version, resolve(release), back !== undefined);
