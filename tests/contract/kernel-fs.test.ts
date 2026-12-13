/**
 * The five promises of the file door `core/fs`, numbered as on its
 * contract page `docs/modules/core/fs.md`. Every import of product code
 * goes through the door; every file the tests touch lies in a temporary
 * directory.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  IGNORE_WARNING_NO_LINE,
  IgnoreScope,
  RACY_WINDOW_MS,
  buildRepositoryBaseScope,
  extendWithDirectoryIgnore,
  formatIgnoreWarning,
  identityOfStats,
  isNestedRepositoryBoundary,
  parseIgnorePatterns,
  pathIdentity,
  sameDevIno,
  sameIdentity,
  stampKey,
  stampOfStats,
  stampVouches,
  statSettled,
  timesSettled,
} from "../../src/core/fs/index.ts";
import type { FileIdentity, FileStamp } from "../../src/core/fs/index.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const NS_PER_MS = 1_000_000n;
/** The first integer a number cannot hold exactly, as a bigint. */
const PRECISION_EDGE = 2n ** 53n;
/** Two inodes that differ only beyond the precision of a number. */
const ADJACENT_INODES = [PRECISION_EDGE + 4n, PRECISION_EDGE + 5n] as const;
const GENERATOR_SEED = 0x5eed_2026;
const GENERATED_CASES = 512;
const GITIGNORE = ".gitignore";

type Pair = { readonly a: FileIdentity; readonly b: FileIdentity };
type Comparator = (a: FileIdentity, b: FileIdentity) => boolean;

/** Mulberry32: a fixed-seed generator, so every run sees the same cases. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** A positive bigint drawn from a wide range, often above the precision edge. */
function positiveBigint(next: () => number): bigint {
  const high = BigInt(Math.floor(next() * 2 ** 21));
  const low = BigInt(Math.floor(next() * 2 ** 32));
  return (high << 32n) + low + 1n;
}

/** Pairs of identities: equal pairs, one field varied, both varied, and adjacent inodes past 2^53. */
function generatedPairs(): Pair[] {
  const next = seeded(GENERATOR_SEED);
  const pairs: Pair[] = [];
  for (let index = 0; index < GENERATED_CASES; index++) {
    const a = { dev: positiveBigint(next), ino: positiveBigint(next) };
    switch (index % 5) {
      case 0:
        pairs.push({ a, b: { dev: a.dev, ino: a.ino } });
        break;
      case 1:
        pairs.push({ a, b: { dev: positiveBigint(next), ino: a.ino } });
        break;
      case 2:
        pairs.push({ a, b: { dev: a.dev, ino: positiveBigint(next) } });
        break;
      case 3:
        pairs.push({ a, b: { dev: positiveBigint(next), ino: positiveBigint(next) } });
        break;
      default: {
        const offset = BigInt(Math.floor(next() * 2 ** 20)) * 2n;
        pairs.push({
          a: { dev: a.dev, ino: ADJACENT_INODES[0] + offset },
          b: { dev: a.dev, ino: ADJACENT_INODES[1] + offset },
        });
      }
    }
  }
  return pairs;
}

const oracle: Comparator = (a, b) => a.dev === b.dev && a.ino === b.ino;

/** The first pair on which `comparator` disagrees with the oracle, in either order. */
function disagreement(comparator: Comparator, pairs: ReadonlyArray<Pair>): Pair | undefined {
  return pairs.find(
    ({ a, b }) => comparator(a, b) !== oracle(a, b) || comparator(b, a) !== oracle(a, b),
  );
}

const isEqualPair = ({ a, b }: Pair): boolean => a.dev === b.dev && a.ino === b.ino;
const isAdjacentPair = ({ a, b }: Pair): boolean =>
  a.dev === b.dev && a.ino !== b.ino && a.ino > PRECISION_EDGE && Number(a.ino) === Number(b.ino);

/** The defective comparator: both fields converted to numbers before comparison. */
const lossy: Comparator = (a, b) =>
  Number(a.dev) === Number(b.dev) && Number(a.ino) === Number(b.ino);

/** A file and a stamp of it taken once its times have settled. */
function settledStamp(): { stamp: FileStamp; file: string } {
  const file = join(mkTemp("o2b-kernel-fs-stamp-"), "marker.json");
  writeFileSync(file, "{}");
  const stat = statSync(file, { bigint: true });
  const latestMs = Number((stat.mtimeNs > stat.ctimeNs ? stat.mtimeNs : stat.ctimeNs) / NS_PER_MS);
  return { stamp: stampOfStats(stat, latestMs + RACY_WINDOW_MS), file };
}

/** A repository with a local exclude file, a root ignore file and a nested one. */
function repository(): string {
  const repo = mkTemp("o2b-kernel-fs-repo-");
  mkdirSync(join(repo, ".git", "info"), { recursive: true });
  writeFileSync(join(repo, ".git", "info", "exclude"), "secret.txt\n*.tmp\n");
  writeFileSync(join(repo, GITIGNORE), "!secret.txt\n*.log\n");
  mkdirSync(join(repo, "sub"));
  writeFileSync(join(repo, "sub", GITIGNORE), "!keep.log\n");
  return repo;
}

describe("promise 1: identity is exact and unknown never proves equality", () => {
  test("the same file has one identity; a missing path has none", () => {
    const dir = mkTemp("o2b-kernel-fs-identity-");
    const file = join(dir, "note.md");
    writeFileSync(file, "body");
    const identity = pathIdentity(file);
    expect(identity).not.toBeNull();
    expect(sameIdentity(identity, pathIdentity(file))).toBe(true);
    expect(pathIdentity(join(dir, "absent.md"))).toBeNull();
    expect(sameIdentity(pathIdentity(join(dir, "absent.md")), identity)).toBe(false);
  });

  test("an inode of zero yields no identity, and two unknowns are never the same", () => {
    expect(identityOfStats({ dev: 7n, ino: 0n })).toBeNull();
    expect(sameIdentity(null, null)).toBe(false);
    expect(sameDevIno({ dev: 7n, ino: 0n }, { dev: 7n, ino: 0n })).toBe(true);
  });

  test("a changed device or an inode beyond number precision breaks equality", () => {
    const [low, high] = ADJACENT_INODES;
    expect(Number(low)).toBe(Number(high));
    const known = identityOfStats({ dev: 3n, ino: low });
    expect(sameIdentity(known, identityOfStats({ dev: 4n, ino: low }))).toBe(false);
    expect(sameIdentity(known, identityOfStats({ dev: 3n, ino: high }))).toBe(false);
    expect(sameIdentity(known, identityOfStats({ dev: 3n, ino: low }))).toBe(true);
  });

  test("generated pairs: both comparisons are symmetric and exact", () => {
    const pairs = generatedPairs();
    expect(pairs.filter(isEqualPair).length).toBeGreaterThan(0);
    expect(pairs.filter(isAdjacentPair).length).toBeGreaterThan(0);
    expect(disagreement(sameIdentity, pairs)).toBeUndefined();
    expect(disagreement(sameDevIno, pairs)).toBeUndefined();
  });

  test("the oracle rejects a comparator that converts to numbers first", () => {
    const found = disagreement(lossy, generatedPairs());
    expect(found).toBeDefined();
    expect(isAdjacentPair(found!)).toBe(true);
  });
});

describe("promise 2: a stamp vouches only for unchanged, settled metadata", () => {
  test("a settled observation of the unchanged file vouches for it", () => {
    const { stamp, file } = settledStamp();
    expect(stampVouches(stamp, statSync(file, { bigint: true }))).toBe(true);
  });

  test("each of device, inode, size, modification and change time breaks the stamp alone", () => {
    const { stamp, file } = settledStamp();
    const now = statSync(file, { bigint: true });
    const variants: ReadonlyArray<FileStamp> = [
      { ...stamp, dev: stamp.dev + 1n },
      { ...stamp, ino: stamp.ino + 1n },
      { ...stamp, size: stamp.size + 1n },
      { ...stamp, mtimeNs: stamp.mtimeNs - 1n },
      { ...stamp, ctimeNs: stamp.ctimeNs - 1n },
    ];
    for (const variant of variants) expect(stampVouches(variant, now)).toBe(false);
  });

  test("an observation inside the racy window does not vouch, even with every field equal", () => {
    const { stamp, file } = settledStamp();
    const racy = { ...stamp, readAtMs: stamp.readAtMs - 1 };
    expect(stampVouches(racy, statSync(file, { bigint: true }))).toBe(false);
  });

  test("the window ends exactly at the later timestamp plus the racy window", () => {
    const laterMs = 5_000;
    const times = { mtimeNs: BigInt(laterMs) * NS_PER_MS, ctimeNs: 1_000n * NS_PER_MS };
    expect(statSettled(times, laterMs + RACY_WINDOW_MS)).toBe(true);
    expect(statSettled(times, laterMs + RACY_WINDOW_MS - 1)).toBe(false);
    const changedLater = { mtimeNs: times.ctimeNs, ctimeNs: times.mtimeNs };
    expect(statSettled(changedLater, laterMs + RACY_WINDOW_MS - 1)).toBe(false);
    expect(timesSettled(1_000, laterMs, laterMs + RACY_WINDOW_MS)).toBe(true);
    expect(timesSettled(1_000, laterMs, laterMs + RACY_WINDOW_MS - 1)).toBe(false);
  });

  test("settled keys repeat, racy keys differ", () => {
    const { stamp, file } = settledStamp();
    const stat = statSync(file, { bigint: true });
    expect(stampKey(stat, stamp.readAtMs)).toBe(stampKey(stat, stamp.readAtMs));
    expect(stampKey(stat, stamp.readAtMs - 1)).not.toBe(stampKey(stat, stamp.readAtMs - 1));
  });
});

describe("promise 3: scope extension is local and the last matching rule wins", () => {
  const root = parseIgnorePatterns(["*.log", "build/"], "", GITIGNORE);
  const child = parseIgnorePatterns(["!keep.log"], "sub", `sub/${GITIGNORE}`);
  const parent = IgnoreScope.empty().extend(root.layer);
  const extended = parent.extend(child.layer);

  test("a child rule re-includes a name only below its base", () => {
    expect(extended.isIgnored("sub/keep.log", false)).toBe(false);
    expect(extended.isIgnored("sub/deep/keep.log", false)).toBe(false);
    expect(extended.isIgnored("keep.log", false)).toBe(true);
    expect(extended.isIgnored("other/keep.log", false)).toBe(true);
  });

  test("the parent scope is unchanged by the extension", () => {
    expect(parent.isIgnored("sub/keep.log", false)).toBe(true);
  });

  test("a directory-only rule leaves a file of that name visible", () => {
    expect(parent.isIgnored("build", true)).toBe(true);
    expect(parent.isIgnored("build", false)).toBe(false);
  });
});

describe("promise 4: discovery observes repository order and boundaries", () => {
  test("the root ignore file overrides the local exclude file", () => {
    const base = buildRepositoryBaseScope(repository(), "");
    expect(base.warnings).toEqual([]);
    expect(base.scope.isIgnored("secret.txt", false)).toBe(false);
    expect(base.scope.isIgnored("scratch.tmp", false)).toBe(true);
  });

  test("a nested ignore file can override the root", () => {
    const repo = repository();
    const base = buildRepositoryBaseScope(repo, "");
    const nested = extendWithDirectoryIgnore(base.scope, join(repo, "sub"), "sub");
    expect(nested.warnings).toEqual([]);
    expect(nested.scope.isIgnored("sub/keep.log", false)).toBe(false);
    expect(base.scope.isIgnored("sub/keep.log", false)).toBe(true);
    expect(nested.scope.isIgnored("sub/other.log", false)).toBe(true);
  });

  test("a repository marker, file or directory, is a boundary; an ordinary directory is not", () => {
    const parent = mkTemp("o2b-kernel-fs-boundary-");
    const ordinary = join(parent, "ordinary");
    const linked = join(parent, "linked");
    const nested = join(parent, "nested");
    for (const dir of [ordinary, linked, nested]) mkdirSync(dir);
    writeFileSync(join(linked, ".git"), "gitdir: ../elsewhere\n");
    mkdirSync(join(nested, ".git"));
    expect(isNestedRepositoryBoundary(ordinary)).toBe(false);
    expect(isNestedRepositoryBoundary(linked)).toBe(true);
    expect(isNestedRepositoryBoundary(nested)).toBe(true);
  });
});

describe("promise 5: broken patterns and unreadable layers remain visible", () => {
  test("a malformed bracket reports its source and line while a good rule still works", () => {
    const source = `src/${GITIGNORE}`;
    const parsed = parseIgnorePatterns(["*.log", "[abc"], "src", source);
    expect(parsed.warnings).toHaveLength(1);
    const [warning] = parsed.warnings;
    expect(warning!.source).toBe(source);
    expect(warning!.line).toBe(2);
    expect(warning!.pattern).toBe("[abc");
    expect(formatIgnoreWarning(warning!)).toContain(`${source}:2`);
    expect(IgnoreScope.empty().extend(parsed.layer).isIgnored("src/a.log", false)).toBe(true);
  });

  test("a directory in place of an ignore file gives the no-line warning", () => {
    const dir = mkTemp("o2b-kernel-fs-layer-");
    mkdirSync(join(dir, GITIGNORE));
    const result = extendWithDirectoryIgnore(IgnoreScope.empty(), dir, "here");
    expect(result.warnings).toHaveLength(1);
    const [warning] = result.warnings;
    expect(warning!.line).toBe(IGNORE_WARNING_NO_LINE);
    expect(warning!.source).toBe(`here/${GITIGNORE}`);
    expect(formatIgnoreWarning(warning!)).toBe(`${warning!.source}: ${warning!.reason}`);
  });

  test("an absent ignore file is silent and leaves the scope as it was", () => {
    const scope = IgnoreScope.empty();
    const result = extendWithDirectoryIgnore(scope, mkTemp("o2b-kernel-fs-absent-"), "");
    expect(result.warnings).toEqual([]);
    expect(result.scope).toBe(scope);
  });
});
