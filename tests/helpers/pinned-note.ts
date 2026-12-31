/**
 * What the tests of the pinned note share (change lighter-faster-context,
 * D14): a repository to pin a note in, and the note of an earlier version,
 * the shared one that belongs to no project. No code of this version writes
 * that one, so a test puts it there as 2.7.1 wrote it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  clearOriginChannel,
  ORIGIN_CHANNEL,
  setOriginChannel,
} from "../../src/core/origin-channel.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import type { Authority } from "../../src/core/store/constants.ts";
import { readPartition } from "../../src/core/store/state-digest.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import {
  partitionDir,
  type StorePartition,
  type StoreRecord,
} from "../../src/core/store-engine/index.ts";

/** A repository at `dir`, with `origin` at `url` when one is given. */
export function repository(dir: string, url?: string): string {
  mkdirSync(join(dir, ".git", "worktrees"), { recursive: true });
  const remote = url === undefined ? "" : `[remote "origin"]\n\turl = "${url}"\n`;
  writeFileSync(join(dir, ".git", "config"), `[core]\n\tbare = false\n${remote}`);
  return dir;
}

/** A linked worktree of the repository `main` at `dir`. */
export function worktreeOf(main: string, dir: string, name: string): string {
  const gitdir = join(main, ".git", "worktrees", name);
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(gitdir, "commondir"), "../..\n");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".git"), `gitdir: ${gitdir}\n`);
  return dir;
}

/** The shared note as an earlier version writes it on a machine on the store. */
export function writeSharedNote(
  root: string,
  content: string,
  options: {
    readonly partition?: StorePartition;
    readonly authority?: Authority;
    readonly device?: string;
    readonly now?: () => number;
  } = {},
): void {
  appendRecord(
    openStore({ root, device: options.device ?? "dev-a" }),
    {
      partition: options.partition ?? "shared",
      stream: "events",
      kind: "pinned-set",
      agent: "agent-1",
      body: { authority: options.authority ?? "agent", content },
    },
    options.now === undefined ? {} : { now: options.now },
  );
}

/** Run `write` as the owner's own command: what a process started as `o2b` writes. */
export function asOwner<T>(write: () => T): T {
  setOriginChannel(ORIGIN_CHANNEL.cli);
  try {
    return write();
  } finally {
    clearOriginChannel();
  }
}

/** A setting as a machine on the store keeps it. */
export function storeSetting(root: string, key: string, value: unknown, device = "dev-a"): void {
  appendRecord(openStore({ root, device }), {
    partition: "shared",
    stream: "settings",
    kind: "setting-set",
    agent: "operator",
    body: { authority: "human", key, value },
  });
}

/** Every record of `kind` a partition holds. */
export function recordsOfKind(
  root: string,
  partition: StorePartition,
  ...kinds: ReadonlyArray<string>
): StoreRecord[] {
  return readPartition(partitionDir(root, partition))
    .flatMap((shard) => shard.all)
    .filter((record) => kinds.includes(record.kind));
}
