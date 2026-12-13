/**
 * `scripts/test-timings.ts` and its wrappers: independent run files per CI
 * run and the staged map every timing consumer reads.
 *
 * Every scenario goes through the real fold and stage operations over
 * temporary checkouts whose git index decides what is tracked. Expected
 * bytes are written out by hand, not produced by the serializer under test.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  foldRun,
  stageTimings,
  stageToFile,
  type TimingInput,
} from "../../scripts/test-timings.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = resolve(import.meta.dir, "../..");
const mkTemp = tempDirs();
const MAX = Number.MAX_SAFE_INTEGER;

function write(root: string, path: string, text: string): void {
  const full = join(root, ...path.split("/"));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

function git(root: string, ...args: string[]): void {
  const run = spawnSync("git", ["-c", "core.autocrlf=false", ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: CLI_SPAWN_BUDGET_MS,
  });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
}

/** A checkout whose index tracks `tracked`, with the given extra files written but untracked. */
function checkout(tracked: ReadonlyArray<string>, files: Record<string, string> = {}): string {
  const root = mkTemp("o2b-timings-");
  git(root, "init", "-q");
  for (const path of tracked) write(root, path, "");
  if (tracked.length > 0) git(root, "add", "--", ...tracked);
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  return root;
}

const map = (files: Record<string, unknown>, eol = "\n"): string =>
  `${JSON.stringify({ version: 1, files }, null, 2).replaceAll("\n", eol)}${eol}`;
const shard = (input: string, files: Record<string, unknown>, eol = "\n"): TimingInput => ({
  input,
  text: map(files, eol),
});
const read = (root: string, path: string): string =>
  readFileSync(join(root, ...path.split("/")), "utf8");
const runFiles = (root: string, platform: string): string[] => {
  const dir = join(root, ".github", "test-timings", platform);
  return existsSync(dir) ? readdirSync(dir).toSorted() : [];
};

describe("fold", () => {
  test("a first sample becomes one canonical run file from shards in any order", () => {
    const root = checkout(["tests/z.test.ts"], {
      ".github/linux-test-timings.json": map({ "tests/z.test.ts": 9 }),
    });
    const shards = [
      shard(
        "linux-timings-2/t.json",
        { "tests\\a b\\c d.test.ts": 7, "tests/étude.test.ts": 1 },
        "\r\n",
      ),
      shard("linux-timings-1/t.json", { "tests/z.test.ts": 3, "tests/B.test.ts": 0 }),
    ];
    const expected =
      '{\n  "version": 1,\n  "files": {\n    "tests/B.test.ts": 0,\n    "tests/a b/c d.test.ts": 7,\n' +
      '    "tests/z.test.ts": 3,\n    "tests/étude.test.ts": 1\n  }\n}\n';
    for (const order of [shards, shards.toReversed()]) {
      const target = checkout([]);
      const result = foldRun({ root: target, platform: "linux", runId: "42", shards: order });
      expect(result).toEqual({ path: ".github/test-timings/linux/42.json", written: true });
      expect(read(target, result.path)).toBe(expected);
      expect(readdirSync(join(target, ".github", "test-timings")).toSorted()).toEqual(["linux"]);
    }
    foldRun({ root, platform: "linux", runId: "42", shards });
    expect(read(root, ".github/linux-test-timings.json")).toBe(map({ "tests/z.test.ts": 9 }));
  });

  test("an identical retry from a checkout that no longer tracks a measured test is untouched", () => {
    const shards = [
      shard("linux-timings-1/t.json", { "tests/a.test.ts": 10 }),
      shard("linux-timings-2/t.json", { "tests/gone.test.ts": 20 }),
    ];
    const before = checkout(["tests/a.test.ts", "tests/gone.test.ts", "tests/other.test.ts"]);
    const after = checkout(["tests/a.test.ts", "tests/other.test.ts"]);
    const first = foldRun({ root: before, platform: "windows", runId: "5", shards });
    const second = foldRun({ root: after, platform: "windows", runId: "5", shards });
    const expected =
      '{\n  "version": 1,\n  "files": {\n    "tests/a.test.ts": 10,\n    "tests/gone.test.ts": 20\n  }\n}\n';
    expect(read(before, first.path)).toBe(expected);
    expect(read(after, second.path)).toBe(expected);

    const full = join(before, ...first.path.split("/"));
    const stamp = statSync(full);
    const retry = foldRun({ root: before, platform: "windows", runId: "5", shards });
    expect(retry.written).toBe(false);
    expect(statSync(full).mtimeMs).toBe(stamp.mtimeMs);
    expect(statSync(full).ino).toBe(stamp.ino);
    expect(runFiles(before, "windows")).toEqual(["5.json"]);
  });

  test("a conflicting retry fails, names the run file and keeps the first", () => {
    const root = checkout([]);
    foldRun({
      root,
      platform: "linux",
      runId: "8",
      shards: [shard("a", { "tests/a.test.ts": 1 })],
    });
    const first = read(root, ".github/test-timings/linux/8.json");
    expect(() =>
      foldRun({
        root,
        platform: "linux",
        runId: "8",
        shards: [shard("a", { "tests/a.test.ts": 2 })],
      }),
    ).toThrow(".github/test-timings/linux/8.json");
    expect(read(root, ".github/test-timings/linux/8.json")).toBe(first);
    expect(runFiles(root, "linux")).toEqual(["8.json"]);
    expect(readdirSync(join(root, ".github", "test-timings")).toSorted()).toEqual(["linux"]);
  });

  test("independent folds of one platform write disjoint paths", () => {
    const left = checkout([]);
    const right = checkout([]);
    const a = foldRun({
      root: left,
      platform: "linux",
      runId: "100",
      shards: [shard("s", { "tests/a.test.ts": 4 })],
    });
    const b = foldRun({
      root: right,
      platform: "linux",
      runId: "101",
      shards: [shard("s", { "tests/a.test.ts": 6 })],
    });
    expect(a.path).not.toBe(b.path);
  });

  test.each([
    ["a platform outside the two", { platform: "macos" }, "platform"],
    ["a platform in another case", { platform: "Linux" }, "platform"],
    ["a zero ID", { runId: "0" }, "run"],
    ["an ID with a leading zero", { runId: "0123" }, "run"],
    ["a negative ID", { runId: "-1" }, "run"],
    ["a fractional ID", { runId: "1.5" }, "run"],
    ["an empty ID", { runId: "" }, "run"],
  ])("rejects %s before writing", (_name, override, input) => {
    const root = checkout([]);
    expect(() =>
      foldRun({
        root,
        platform: "linux",
        runId: "7",
        shards: [shard("s", { "tests/a.test.ts": 1 })],
        ...override,
      }),
    ).toThrow(`${input}:`);
    expect(existsSync(join(root, ".github"))).toBe(false);
  });

  test.each([
    ["a version other than 1", '{"version":2,"files":{}}\n', "is not version 1"],
    ["no version", '{"files":{"tests/a.test.ts":1}}\n', "is not version 1"],
    ["a version as text", '{"version":"1","files":{}}\n', "is not version 1"],
    ["a files array", '{"version":1,"files":[]}\n', "has no files map"],
    ["no files map", '{"version":1}\n', "has no files map"],
    ["text that is no JSON", "{version: 1}\n", "is not JSON"],
    ["an absolute path", map({ "/tests/a.test.ts": 1 }), "absolute path"],
    ["a drive path", map({ "C:\\tests\\a.test.ts": 1 }), "absolute path"],
    ["an empty component", map({ "tests//a.test.ts": 1 }), "empty component"],
    ["a dot segment", map({ "tests/./a.test.ts": 1 }), "dot component"],
    ["a parent segment", map({ "tests/../a.test.ts": 1 }), "dot component"],
    ["a key outside tests/", map({ "src/a.test.ts": 1 }), "not under tests/"],
    ["a key without the test suffix", map({ "tests/a.ts": 1 }), ".test.ts"],
    ["a negative duration", map({ "tests/a.test.ts": -1 }), "nonnegative safe integer"],
    ["a fractional duration", map({ "tests/a.test.ts": 1.5 }), "nonnegative safe integer"],
    ["a duration as text", map({ "tests/a.test.ts": "5" }), "nonnegative safe integer"],
    ["a duration past the safe range", map({ "tests/a.test.ts": MAX + 1 }), "safe integer"],
    ["an infinite duration", '{"version":1,"files":{"tests/a.test.ts":1e400}}\n', "safe integer"],
    [
      "two spellings of one path",
      '{"version":1,"files":{"tests/x/a.test.ts":1,"tests\\\\x\\\\a.test.ts":2}}\n',
      "tests/x/a.test.ts appears twice",
    ],
  ])("rejects a shard with %s, naming it and publishing nothing", (_name, text, detail) => {
    const root = checkout([]);
    const shards = [
      shard("linux-timings-1/good.json", { "tests/b.test.ts": 3 }),
      { input: "linux-timings-2/bad.json", text },
    ];
    let message = "";
    try {
      foldRun({ root, platform: "linux", runId: "3", shards });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("linux-timings-2/bad.json");
    expect(message).toContain(detail);
    expect(existsSync(join(root, ".github"))).toBe(false);
  });

  test("two shards that name one path in different spellings fail on that path", () => {
    const root = checkout([]);
    expect(() =>
      foldRun({
        root,
        platform: "windows",
        runId: "3",
        shards: [
          shard("windows-timings-1/t.json", { "tests/x/a.test.ts": 1 }),
          shard("windows-timings-2/t.json", { "tests\\x\\a.test.ts": 1 }),
        ],
      }),
    ).toThrow("tests/x/a.test.ts was also measured by windows-timings-1/t.json");
    expect(existsSync(join(root, ".github"))).toBe(false);
  });

  test.each([
    ["no shards", [] as TimingInput[]],
    ["shards that measured nothing", [shard("a", {}), shard("b", {})]],
  ])("an empty fold of %s is an error", (_name, shards) => {
    const root = checkout([]);
    expect(() => foldRun({ root, platform: "linux", runId: "4", shards })).toThrow("shards:");
    expect(existsSync(join(root, ".github"))).toBe(false);
  });
});

describe("stage", () => {
  const base = (files: Record<string, unknown>, eol = "\n") => map(files, eol);

  test("replays runs in numeric order whatever order they were created in", () => {
    const tracked = ["tests/a.test.ts"];
    for (const order of [
      ["2", "10"],
      ["10", "2"],
    ]) {
      const root = checkout(tracked, {
        ".github/linux-test-timings.json": base({ "tests/a.test.ts": 10 }),
        ".github/windows-test-timings.json": base({ "tests/a.test.ts": 10 }),
      });
      const samples: Record<string, number> = { "2": 15, "10": 30 };
      for (const id of order)
        write(
          root,
          `.github/test-timings/linux/${id}.json`,
          map({ "tests/a.test.ts": samples[id] }),
        );
      write(root, ".github/test-timings/windows/2.json", map({ "tests/a.test.ts": 1000 }));
      expect(stageTimings(root, "linux")).toBe(
        '{\n  "version": 1,\n  "files": {\n    "tests/a.test.ts": 22\n  }\n}\n',
      );
      expect(stageTimings(root, "windows")).toBe(
        '{\n  "version": 1,\n  "files": {\n    "tests/a.test.ts": 505\n  }\n}\n',
      );
    }
  });

  test("keeps unmeasured weights and takes a first sample as is", () => {
    const root = checkout(["tests/kept.test.ts", "tests/new.test.ts", "tests/both.test.ts"], {
      ".github/linux-test-timings.json": base(
        { "tests/kept.test.ts": 40, "tests/both.test.ts": 9 },
        "\r\n",
      ),
      ".github/test-timings/linux/7.json": map(
        { "tests/new.test.ts": 12, "tests/both.test.ts": 4 },
        "\r\n",
      ),
    });
    expect(stageTimings(root, "linux")).toBe(
      '{\n  "version": 1,\n  "files": {\n    "tests/both.test.ts": 7,\n    "tests/kept.test.ts": 40,\n' +
        '    "tests/new.test.ts": 12\n  }\n}\n',
    );
  });

  test("keeps only exact tracked spellings after replay", () => {
    const root = checkout(["tests/a.test.ts", "tests/b.test.ts", "tests/sans poids.test.ts"], {
      ".github/windows-test-timings.json": base({ "tests\\a.test.ts": 5, "tests/B.test.ts": 6 }),
      ".github/test-timings/windows/1.json": map({ "tests/deleted.test.ts": 8 }),
    });
    expect(stageTimings(root, "windows")).toBe(
      '{\n  "version": 1,\n  "files": {\n    "tests/a.test.ts": 5\n  }\n}\n',
    );
  });

  test("with no run directory the starting map restricted to tracked tests is staged", () => {
    const root = checkout(["tests/a.test.ts"], {
      ".github/linux-test-timings.json": base({ "tests/a.test.ts": 3, "tests/old.test.ts": 4 }),
    });
    expect(stageTimings(root, "linux")).toBe(
      '{\n  "version": 1,\n  "files": {\n    "tests/a.test.ts": 3\n  }\n}\n',
    );
  });

  test("orders IDs past the safe integer range by their exact value", () => {
    const low = "9007199254740992";
    const high = "9007199254740993";
    expect(Number(low)).toBe(Number(high));
    const root = checkout(["tests/a.test.ts"], {
      ".github/linux-test-timings.json": base({}),
      [`.github/test-timings/linux/${high}.json`]: map({ "tests/a.test.ts": 100 }),
      [`.github/test-timings/linux/${low}.json`]: map({ "tests/a.test.ts": 0 }),
    });
    // low first: 0, then (0 + 100 + 1) / 2 = 50; the reverse would give 50 then 25.
    expect(stageTimings(root, "linux")).toContain('"tests/a.test.ts": 50\n');
  });

  test("a mean near the safe integer limit is exact", () => {
    const root = checkout(["tests/a.test.ts", "tests/b.test.ts"], {
      ".github/linux-test-timings.json": base({ "tests/a.test.ts": MAX, "tests/b.test.ts": MAX }),
      ".github/test-timings/linux/1.json": map({
        "tests/a.test.ts": MAX - 1,
        "tests/b.test.ts": MAX - 2,
      }),
    });
    expect(stageTimings(root, "linux")).toBe(
      `{\n  "version": 1,\n  "files": {\n    "tests/a.test.ts": ${MAX},\n    "tests/b.test.ts": ${MAX - 1}\n  }\n}\n`,
    );
  });

  test("a fold from a partial run changes only the tests it measured", () => {
    const root = checkout(["tests/a.test.ts", "tests/b.test.ts"], {
      ".github/linux-test-timings.json": base({ "tests/a.test.ts": 10, "tests/b.test.ts": 20 }),
    });
    foldRun({
      root,
      platform: "linux",
      runId: "9",
      shards: [shard("s", { "tests/b.test.ts": 40 })],
    });
    expect(stageTimings(root, "linux")).toBe(
      '{\n  "version": 1,\n  "files": {\n    "tests/a.test.ts": 10,\n    "tests/b.test.ts": 30\n  }\n}\n',
    );
  });

  const valid = {
    ".github/linux-test-timings.json": map({ "tests/a.test.ts": 1 }),
    ".github/test-timings/linux/3.json": map({ "tests/a.test.ts": 5 }),
  };
  const invalid: Array<[string, (root: string) => void, string]> = [
    [
      "an absent base",
      (root) => rmFile(root, ".github/linux-test-timings.json"),
      ".github/linux-test-timings.json",
    ],
    [
      "a malformed base",
      (root) => write(root, ".github/linux-test-timings.json", map({ "src/a.test.ts": 1 })),
      ".github/linux-test-timings.json",
    ],
    [
      "a run with a negative duration",
      (root) => write(root, ".github/test-timings/linux/4.json", map({ "tests/a.test.ts": -1 })),
      ".github/test-timings/linux/4.json",
    ],
    [
      "a malformed run",
      (root) => write(root, ".github/test-timings/linux/4.json", "{"),
      ".github/test-timings/linux/4.json",
    ],
    [
      "a run name with a leading zero",
      (root) => write(root, ".github/test-timings/linux/0123.json", map({})),
      ".github/test-timings/linux/0123.json",
    ],
    [
      "a stray file that is no JSON run",
      (root) => write(root, ".github/test-timings/linux/notes.txt", "notes\n"),
      ".github/test-timings/linux/notes.txt",
    ],
    [
      "a subdirectory",
      (root) => mkdirSync(join(root, ".github", "test-timings", "linux", "5.json")),
      ".github/test-timings/linux/5.json",
    ],
    [
      "a link",
      (root) => {
        const target = join(root, "elsewhere");
        mkdirSync(target);
        symlinkSync(
          target,
          join(root, ".github", "test-timings", "linux", "6.json"),
          process.platform === "win32" ? "junction" : undefined,
        );
      },
      ".github/test-timings/linux/6.json",
    ],
    [
      "a run directory that is a file",
      (root) => {
        rmFile(root, ".github/test-timings/linux/3.json");
        rmDir(root, ".github/test-timings/linux");
        write(root, ".github/test-timings/linux", "file\n");
      },
      ".github/test-timings/linux",
    ],
  ];

  test.each(invalid)(
    "%s fails, names the input and keeps the prior output",
    (_name, spoil, input) => {
      const root = checkout(["tests/a.test.ts"], valid);
      const out = join(root, "out", "linux-timings.json");
      stageToFile(root, "linux", out);
      const prior = readFileSync(out, "utf8");
      expect(prior).toContain('"tests/a.test.ts": 3');
      spoil(root);
      expect(() => stageToFile(root, "linux", out)).toThrow(`${input}:`);
      expect(readFileSync(out, "utf8")).toBe(prior);
      expect(readdirSync(join(root, "out"))).toEqual(["linux-timings.json"]);
    },
  );

  test("an invalid platform is named", () => {
    expect(() => stageTimings(checkout([]), "darwin")).toThrow("platform:");
  });

  test("a directory that is no git checkout fails on the inventory", () => {
    const root = mkTemp("o2b-timings-bare-");
    write(root, ".github/linux-test-timings.json", map({}));
    expect(() => stageTimings(root, "linux")).toThrow("git ls-files:");
  });
});

function rmFile(root: string, path: string): void {
  rmSync(join(root, ...path.split("/")));
}

function rmDir(root: string, path: string): void {
  rmdirSync(join(root, ...path.split("/")));
}

describe.skipIf(process.platform === "win32")("the fold wrappers", () => {
  const SCRIPTS = ["test-timings.sh", "linux-timings.sh", "windows-timings.sh"];

  /** A checkout holding the wrappers and the fold, a stub `gh` answering by `download`. */
  function wrapperRepo(download: string): {
    root: string;
    run: (...args: string[]) => ReturnType<typeof spawnSync>;
  } {
    const root = checkout(["tests/a.test.ts"], {
      ".github/linux-test-timings.json": map({ "tests/a.test.ts": 1 }),
      ".github/windows-test-timings.json": map({ "tests/a.test.ts": 2 }),
    });
    for (const name of SCRIPTS) {
      write(
        root,
        `.github/scripts/${name}`,
        readFileSync(join(ROOT, ".github", "scripts", name), "utf8"),
      );
      chmodSync(join(root, ".github", "scripts", name), 0o755);
    }
    write(
      root,
      "scripts/test-timings.ts",
      readFileSync(join(ROOT, "scripts", "test-timings.ts"), "utf8"),
    );
    const bin = join(root, "bin");
    write(
      root,
      "bin/gh",
      `#!/usr/bin/env bash
echo "$*" >> "${root}/gh.log"
case "$1 $2" in
  "run list")
    case "$*" in *"--event schedule"*) echo 850; echo 800 ;; *) echo 900 ;; esac ;;
  "run view")
    case "$3" in 850) echo 0 ;; *) echo 1 ;; esac ;;
  "run download")
    dir=""; while [ "$#" -gt 0 ]; do [ "$1" = "--dir" ] && dir="$2"; shift; done
${download} ;;
esac
`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    const run = (...args: string[]) =>
      spawnSync("bash", args, {
        cwd: root,
        encoding: "utf8",
        timeout: CLI_SPAWN_BUDGET_MS,
        env: {
          PATH: `${bin}:${dirname(process.execPath)}:${process.env["PATH"] ?? ""}`,
          TMPDIR: root,
          HOME: root,
        },
      });
    return { root, run };
  }

  const TWO_SHARDS = `    mkdir -p "$dir/p-timings-1" "$dir/p-timings-2"
    printf '{"version":1,"files":{"tests\\\\\\\\a.test.ts":30}}\\r\\n' > "$dir/p-timings-1/t.json"
    printf '{"version":1,"files":{"tests/gone.test.ts":8}}\\n' > "$dir/p-timings-2/t.json"`;

  test("by default the latest scheduled run with a green complete gate is folded", () => {
    const { root, run } = wrapperRepo(TWO_SHARDS);
    const result = run(".github/scripts/linux-timings.sh");
    expect(result.status).toBe(0);
    expect(String(result.stdout)).toContain(".github/test-timings/linux/800.json");
    const log = readFileSync(join(root, "gh.log"), "utf8");
    expect(log).toContain("--event schedule");
    expect(log).toContain("run download 800 --pattern linux-timings-*");
    expect(read(root, ".github/test-timings/linux/800.json")).toBe(
      '{\n  "version": 1,\n  "files": {\n    "tests/a.test.ts": 30,\n    "tests/gone.test.ts": 8\n  }\n}\n',
    );
    expect(read(root, ".github/linux-test-timings.json")).toBe(map({ "tests/a.test.ts": 1 }));
  });

  test("an explicit run is folded without a search, under the platform's pattern", () => {
    const { root, run } = wrapperRepo(TWO_SHARDS);
    const result = run(".github/scripts/windows-timings.sh", "1234");
    expect(result.status).toBe(0);
    const log = readFileSync(join(root, "gh.log"), "utf8");
    expect(log).not.toContain("run list");
    expect(log).toContain("run download 1234 --pattern windows-timings-*");
    expect(runFiles(root, "windows")).toEqual(["1234.json"]);
    expect(runFiles(root, "linux")).toEqual([]);
    expect(read(root, ".github/windows-test-timings.json")).toBe(map({ "tests/a.test.ts": 2 }));
  });

  test("a failed download publishes nothing", () => {
    const { root, run } = wrapperRepo("    exit 1");
    const result = run(".github/scripts/linux-timings.sh", "77");
    expect(result.status).not.toBe(0);
    expect(String(result.stderr)).toContain("77");
    expect(existsSync(join(root, ".github", "test-timings"))).toBe(false);
  });

  test("a run with no timing artifacts publishes nothing", () => {
    const { root, run } = wrapperRepo('    mkdir -p "$dir"');
    const result = run(".github/scripts/linux-timings.sh", "77");
    expect(result.status).not.toBe(0);
    expect(String(result.stderr)).toContain("no shard measurements");
    expect(existsSync(join(root, ".github", "test-timings"))).toBe(false);
  });

  test.each([
    ["an unknown platform", ["macos"]],
    ["a run ID with a leading zero", ["linux", "0123"]],
    ["a run ID that is no number", ["linux", "latest"]],
  ])("%s is a usage error before any download", (_name, args) => {
    const { root, run } = wrapperRepo(TWO_SHARDS);
    const result = run(".github/scripts/test-timings.sh", ...args);
    expect(result.status).toBe(2);
    expect(existsSync(join(root, "gh.log"))).toBe(false);
    expect(existsSync(join(root, ".github", "test-timings"))).toBe(false);
  });
});
