#!/usr/bin/env bun
/**
 * Build what one released version of Open Second Brain leaves on a machine
 * when its store migration is stopped at each step, as one tree archive at
 * `tests/fixtures/stopped-migrations/<version>.txt`: one folder for each
 * stop, each holding the vault, the store and the device state.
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
 *   bun run scripts/stopped-migration-fixture.ts <version> <release folder>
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
  BASE64_SUFFIX,
  BEFORE_ITS_JOURNAL_ROW,
  plantVault,
  ROOT_PLACEHOLDER,
  STOPPED_DEVICE,
  stoppedEnvironment,
  stoppedMigrationsFile,
} from "../tests/core/store-migration/fixtures/stopped-release.ts";
import { encodeFiles } from "../tests/helpers/tree-archive.ts";

const FORMAT_PAGE = "FORMAT.md";
const GATE_FILE = "migration-gate.json";

/** The entries of the release this builder calls. */
interface Release {
  initStore(options: { root: string }): unknown;
  runMigration(vault: string, options: Record<string, unknown>): { readonly ok: boolean };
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

async function build(version: string, release: string): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "o2b-stopped-migration-")));
  const files = new Map<string, Buffer>();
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
    const vault = plantVault(root);
    const from = (path: string): Promise<unknown> => import(join(release, "src/core", path));
    const { initStore } = (await from("store/store-init.ts")) as Release;
    const { runMigration } = (await from("store-migration/migrate.ts")) as Release;
    initStore({ root: join(root, "store") });
    const result = runMigration(vault, {
      settleMs: 0,
      agent: STOPPED_DEVICE,
      hooks: {
        atStep: stop,
        afterItemAppended: (count: number) => {
          if (count === 2) stop(BEFORE_ITS_JOURNAL_ROW);
        },
      },
      importBatchItems: 4,
    });
    if (!result.ok) throw new Error("the migration of the release did not end well");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const target = stoppedMigrationsFile(version);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(
    target,
    encodeFiles(files, [
      `Generated by \`bun run scripts/stopped-migration-fixture.ts ${version} <release folder>\`; never edit by hand.`,
      `release: ${version}`,
      "left out: every FORMAT.md, the format page the release copied",
    ]),
  );
  process.stdout.write(`${target}: ${files.size} files\n`);
}

const [version, release] = process.argv.slice(2);
if (version === undefined || release === undefined) {
  process.stderr.write(
    "usage: bun run scripts/stopped-migration-fixture.ts <version> <release folder>\n",
  );
  process.exit(2);
}
await build(version, resolve(release));
