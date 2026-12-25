import { test, expect, beforeEach, afterEach, spyOn } from "bun:test";
import * as fs from "node:fs";
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { walkVault, type UnreadPath } from "../../../src/core/search/walker.ts";
import {
  createTempVault,
  writeMd,
  writeSymlink,
  makeConfig,
} from "../../helpers/search-fixtures.ts";
import { denyReads } from "../../helpers/deny-reads.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { walkScope } from "../../helpers/search-ports.ts";

let vault: string;
let cleanup: () => void;

beforeEach(() => {
  const v = createTempVault("walker");
  vault = v.vault;
  cleanup = v.cleanup;
});

afterEach(() => {
  cleanup();
});

function collect(cfg: ReturnType<typeof makeConfig>): string[] {
  const out: string[] = [];
  for (const f of walkVault(cfg, walkScope)) out.push(f.relPath);
  return out.toSorted();
}

test("returns *.md files relative to vault, POSIX paths", () => {
  writeMd(vault, "a.md", "# a");
  writeMd(vault, "b/c.md", "# c");
  writeMd(vault, "b/d/e.md", "# e");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  expect(collect(cfg)).toEqual(["a.md", "b/c.md", "b/d/e.md"]);
});

test("skips non-md files", () => {
  writeMd(vault, "keep.md", "x");
  writeMd(vault, "drop.txt", "x");
  writeMd(vault, "Notes/README", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  expect(collect(cfg)).toEqual(["keep.md"]);
});

test("skips ignored bare directory names anywhere in tree", () => {
  writeMd(vault, "keep.md", "x");
  writeMd(vault, ".git/dropped.md", "x");
  writeMd(vault, "node_modules/lib/index.md", "x");
  writeMd(vault, "deep/.git/also-dropped.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  expect(collect(cfg)).toEqual(["keep.md"]);
});

test("skips ignored relative-path directories but keeps sibling subtrees", () => {
  writeMd(vault, "keep.md", "x");
  // `Brain/.snapshots` is a path-style rule in the default set.
  writeMd(vault, "Brain/.snapshots/2026-05-19.md", "x");
  // `Brain/active.md` is a sibling under the same parent — must NOT
  // be eaten by the snapshots rule.
  writeMd(vault, "Brain/active.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  expect(collect(cfg)).toEqual(["Brain/active.md", "keep.md"]);
});

test("v0.10.9 default: full .obsidian directory is excluded", () => {
  writeMd(vault, "keep.md", "x");
  writeMd(vault, ".obsidian/cache/cached.md", "x");
  writeMd(vault, ".obsidian/plugins/foo/note.md", "x");
  writeMd(vault, ".obsidian/app.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  expect(collect(cfg)).toEqual(["keep.md"]);
});

test("ignores symlinks pointing outside vault", () => {
  const outside = mkdtempSync(join(tmpdir(), "o2b-walker-out-"));
  writeFileSync(join(outside, "leak.md"), "secret");
  mkdirSync(join(vault, "inside"), { recursive: true });

  // Symlink file → outside file
  writeSymlink(vault, "evil.md", join(outside, "leak.md"));
  // Symlink dir → outside dir
  writeSymlink(vault, "linked-dir", outside);

  writeMd(vault, "real.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  const found = collect(cfg);
  expect(found).toContain("real.md");
  expect(found).not.toContain("evil.md");
  expect(found.find((p) => p.startsWith("linked-dir/"))).toBeUndefined();
  rmSync(outside, { recursive: true, force: true });
});

test("hidden non-ignored dirs are still walked", () => {
  writeMd(vault, ".hiddendir/note.md", "x");
  writeMd(vault, "normal.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite"), ignorePaths: [".git"] });
  expect(collect(cfg)).toEqual([".hiddendir/note.md", "normal.md"]);
});

test("empty directories produce zero files", () => {
  mkdirSync(join(vault, "empty"), { recursive: true });
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  expect(collect(cfg)).toEqual([]);
});

test("yields the NFC identity for an NFD filename on disk (cross-device stability)", () => {
  // Write a file whose name is decomposed (NFD: "e" + combining acute),
  // the form macOS stores. The walker must report the precomposed NFC
  // identity so the stored index key matches a Linux/Android peer that
  // produced the same note - otherwise change detection re-indexes it on
  // every device and phantom duplicates appear.
  // Derive the two forms programmatically so the on-disk name is
  // genuinely decomposed regardless of how this source file is itself
  // normalised by the editor.
  const nfcName = "café.md".normalize("NFC");
  const nfdName = nfcName.normalize("NFD");
  expect(nfdName).not.toBe(nfcName); // fixture sanity: forms differ on the wire
  writeMd(vault, nfdName, "# cafe");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  const relPaths = collect(cfg);
  expect(relPaths).toContain(nfcName);
});

// ----- vault.include_paths ---------------------------------------------------

test("absent include_paths yields exactly the files the walker yielded before the key existed", () => {
  // Recorded against v1.45.1 over this fixture tree: the search walker is
  // the surface that decides what gets indexed, so its output is where
  // "byte-identical when the key is absent" has to hold.
  writeMd(vault, "Brain/preferences/pref-a.md", "x");
  writeMd(vault, "Brain/.snapshots/2026-01-01.md", "x");
  writeMd(vault, "Brain/state/live.md", "x");
  writeMd(vault, "Notes/idea.md", "x");
  writeMd(vault, "Notes/deep/nested.md", "x");
  writeMd(vault, "Notes-archive/old.md", "x");
  writeMd(vault, "Journal/2026/entry.md", "x");
  writeMd(vault, "top.md", "x");
  writeMd(vault, ".obsidian/plugin.md", "x");
  writeMd(vault, "node_modules/pkg/readme.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  expect(collect(cfg)).toEqual([
    "Brain/preferences/pref-a.md",
    "Journal/2026/entry.md",
    "Notes-archive/old.md",
    "Notes/deep/nested.md",
    "Notes/idea.md",
    "top.md",
  ]);
});

test("a declared allowlist yields only the named roots, minus the exclusions", () => {
  writeMd(vault, "Brain/preferences/pref-a.md", "x");
  writeMd(vault, "Brain/.snapshots/2026-01-01.md", "x");
  writeMd(vault, "Notes/idea.md", "x");
  writeMd(vault, "Notes-archive/old.md", "x");
  writeMd(vault, "top.md", "x");
  const cfg = makeConfig({
    vault,
    dbPath: join(vault, "x.sqlite"),
    includePaths: ["Brain"],
  });
  // `Brain/.snapshots` stays excluded: the allowlist narrows, it never
  // re-includes something the exclusion set removed.
  expect(collect(cfg)).toEqual(["Brain/preferences/pref-a.md"]);
});

test("an allowlist root nested below an undeclared parent is still reached", () => {
  // The include side narrows FILES. A walker that refused to descend
  // `Notes` because no file directly under it is included would never
  // reach the declared root.
  writeMd(vault, "Notes/Daily/2026-05-19.md", "x");
  writeMd(vault, "Notes/idea.md", "x");
  const cfg = makeConfig({
    vault,
    dbPath: join(vault, "x.sqlite"),
    includePaths: ["Notes/Daily"],
  });
  expect(collect(cfg)).toEqual(["Notes/Daily/2026-05-19.md"]);
});

// ----- paths that could not be read ------------------------------------------

/** The files and the unread paths of one walk, the paths sorted. */
function collectBoth(cfg: ReturnType<typeof makeConfig>): { files: string[]; unread: string[] } {
  const unread: UnreadPath[] = [];
  const files: string[] = [];
  for (const f of walkVault(cfg, walkScope, (path) => unread.push(path))) files.push(f.relPath);
  return { files: files.toSorted(), unread: unread.map((u) => u.relPath).toSorted() };
}

test("a folder that cannot be read is reported once, with the reason", () => {
  writeMd(vault, "keep.md", "x");
  writeMd(vault, "Projects/a.md", "x");
  writeMd(vault, "Projects/deep/b.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  const restore = denyReads([join(vault, "Projects")]);
  try {
    const unread: UnreadPath[] = [];
    const files = [...walkVault(cfg, walkScope, (path) => unread.push(path))];
    expect(files.map((f) => f.relPath)).toEqual(["keep.md"]);
    expect(unread).toHaveLength(1);
    expect(unread[0]!.relPath).toBe("Projects");
    expect(unread[0]!.message).toStartWith("EACCES");
  } finally {
    restore();
  }
});

test.skipIf(CHMOD_CANNOT_DENY)("a folder without permission is reported by the real reads", () => {
  writeMd(vault, "keep.md", "x");
  writeMd(vault, "Projects/a.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  chmodSync(join(vault, "Projects"), 0o000);
  try {
    expect(collectBoth(cfg)).toEqual({ files: ["keep.md"], unread: ["Projects"] });
  } finally {
    chmodSync(join(vault, "Projects"), 0o755);
  }
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a folder that lists its names and lets none be examined reports each note and folder",
  () => {
    writeMd(vault, "Projects/a.md", "x");
    writeMd(vault, "Projects/picture.png", "x");
    writeMd(vault, "Projects/deep/b.md", "x");
    const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
    chmodSync(join(vault, "Projects"), 0o400);
    try {
      expect(collectBoth(cfg)).toEqual({ files: [], unread: ["Projects/a.md", "Projects/deep"] });
    } finally {
      chmodSync(join(vault, "Projects"), 0o755);
    }
  },
);

test.skipIf(IS_WINDOWS)("a link that leads nowhere or only to itself is gone", () => {
  writeSymlink(vault, "broken.md", join(vault, "absent.md"));
  writeSymlink(vault, "loop.md", join(vault, "loop.md"));
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  expect(collectBoth(cfg)).toEqual({ files: [], unread: [] });
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a link whose target cannot be examined may stand for a folder or a note",
  () => {
    writeMd(vault, "Hidden/note.md", "x");
    writeMd(vault, "Hidden/folder/a.md", "x");
    writeSymlink(vault, "folder", join(vault, "Hidden", "folder"));
    writeSymlink(vault, "note.md", join(vault, "Hidden", "note.md"));
    // Ignored as a folder, and no name of a note: it can hold nothing to index.
    writeSymlink(vault, "node_modules", join(vault, "Hidden", "folder"));
    const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
    chmodSync(join(vault, "Hidden"), 0o000);
    try {
      expect(collectBoth(cfg)).toEqual({ files: [], unread: ["Hidden", "folder", "note.md"] });
    } finally {
      chmodSync(join(vault, "Hidden"), 0o755);
    }
  },
);

test.skipIf(IS_WINDOWS)("a folder that cannot be listed is told under each path to it", () => {
  writeMd(vault, "z/note.md", "x");
  writeSymlink(vault, "a", join(vault, "z"));
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  const restore = denyReads([join(vault, "a"), join(vault, "z")]);
  try {
    expect(collectBoth(cfg)).toEqual({ files: [], unread: ["a", "z"] });
  } finally {
    restore();
  }
});

test("a root that goes away during the walk is told, so the rest does not look deleted", () => {
  writeMd(vault, "a.md", "x");
  writeMd(vault, "b/c.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  const unread: string[] = [];
  const walk = walkVault(cfg, walkScope, (u) => unread.push(u.relPath));
  expect(walk.next().value?.relPath).toBe("a.md");
  const restore = denyReads([vault], "ENOENT");
  try {
    expect([...walk]).toEqual([]);
    expect(unread).toEqual([""]);
  } finally {
    restore();
  }
});

test("an unreadable root is reported as the root", () => {
  writeMd(vault, "a.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  const restore = denyReads([vault]);
  try {
    expect(collectBoth(cfg)).toEqual({ files: [], unread: [""] });
  } finally {
    restore();
  }
});

test("a root that is gone in the middle of a run is unread, not empty", () => {
  writeMd(vault, "a.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  for (const code of ["ENOENT", "ENOTDIR"]) {
    const restore = denyReads([vault], code);
    try {
      expect(collectBoth(cfg)).toEqual({ files: [], unread: [""] });
    } finally {
      restore();
    }
  }
});

test("a root on another volume after the walk is unread, as when its disk went away", () => {
  writeMd(vault, "a.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  const statOf = fs.statSync;
  let looks = 0;
  const spy = spyOn(fs, "statSync").mockImplementation(((path: string, ...rest: []) => {
    const stat = statOf(path, ...rest);
    if (path === fs.realpathSync(vault) && ++looks > 1) stat.dev += 1;
    return stat;
  }) as typeof fs.statSync);
  try {
    expect(collectBoth(cfg)).toEqual({ files: ["a.md"], unread: [""] });
  } finally {
    spy.mockRestore();
  }
});

test("a path that no longer exists is gone, not unread", () => {
  writeMd(vault, "keep.md", "x");
  writeMd(vault, "Projects/a.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  for (const code of ["ENOENT", "ENOTDIR", "ELOOP"]) {
    const restore = denyReads([join(vault, "Projects")], code);
    try {
      expect(collectBoth(cfg)).toEqual({ files: ["keep.md"], unread: [] });
    } finally {
      restore();
    }
  }
});

test("a path the scope rules leave out is not reported", () => {
  writeMd(vault, "Notes/a.md", "x");
  writeMd(vault, "Other/b.md", "x");
  writeMd(vault, "node_modules/lib/c.md", "x");
  writeMd(vault, "Brain/state/live.md", "x");
  const denied = ["Other", "node_modules", "Brain/state"].map((rel) => join(vault, rel));
  const restore = denyReads(denied);
  try {
    const cfg = makeConfig({
      vault,
      dbPath: join(vault, "x.sqlite"),
      ignorePaths: ["node_modules", "Other"],
    });
    expect(collectBoth(cfg)).toEqual({ files: ["Notes/a.md"], unread: [] });
  } finally {
    restore();
  }
});

test("a walk without a callback yields what it yielded before", () => {
  writeMd(vault, "keep.md", "x");
  writeMd(vault, "Projects/a.md", "x");
  const cfg = makeConfig({ vault, dbPath: join(vault, "x.sqlite") });
  const restore = denyReads([join(vault, "Projects")]);
  try {
    expect(collect(cfg)).toEqual(["keep.md"]);
  } finally {
    restore();
  }
  expect(collect(cfg)).toEqual(["Projects/a.md", "keep.md"]);
});
