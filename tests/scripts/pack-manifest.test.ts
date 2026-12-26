import { describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { spawnNpmSync } from "../../scripts/npm.ts";
import {
  comparePathLists,
  findForbiddenPaths,
  checkSizes,
  findLifecycleScripts,
  checkTarball,
  checkReleaseBinaries,
  OPTIONAL_PACKED_PATHS,
} from "../../scripts/pack-manifest.ts";
import { parseManifest } from "../../scripts/package-files.ts";

const FORBIDDEN = [
  ".apb/",
  ".ai-notes/",
  ".claude/",
  ".env",
  "*.local.*",
  "node_modules/",
  "tests/",
  "openspec/",
  "docs/brainstorm/",
  "docs/plans/",
  "**/__pycache__/**",
  "*.pyc",
];

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const makeTemp = tempDirs();
const REPO = resolve(import.meta.dir, "..", "..");
describe("package manifest checks", () => {
  test("committed manifest matches the dry-run pack", () => {
    const manifest = parseManifest(readFileSync("package-files.txt", "utf8"));
    const proc = spawnNpmSync(["pack", "--dry-run", "--json", "--ignore-scripts"]);
    expect(proc.exitCode).toBe(0);
    const packed = (
      JSON.parse(new TextDecoder().decode(proc.stdout)) as [{ files: { path: string }[] }]
    )[0]!.files.map((file) => file.path);
    expect(comparePathLists(packed, manifest.paths, manifest.optional)).toEqual([]);
  });

  test("an optional path may be packed or not; an unlisted one may not", () => {
    expect(comparePathLists(["a.ts"], ["a.ts"], ["bin/x"])).toEqual([]);
    expect(comparePathLists(["a.ts", "bin/x"], ["a.ts"], ["bin/x"])).toEqual([]);
    expect(comparePathLists(["a.ts", "bin/y"], ["a.ts"], ["bin/x"])).toEqual([
      "unlisted packed path: bin/y",
    ]);
    const parsed = parseManifest(
      "# Maximum packed size: 1 bytes\n# Maximum unpacked size: 2 bytes\n? bin/x\na.ts\n",
    );
    expect(parsed.paths).toEqual(["a.ts"]);
    expect(parsed.optional).toEqual(["bin/x"]);
  });

  test("checks a real tarball's paths and packed and unpacked sizes", () => {
    const root = makeTemp("pack-tarball-check-");
    const proc = spawnNpmSync(["pack", "--ignore-scripts", "--pack-destination", root]);
    expect(proc.exitCode).toBe(0);
    const tarball = join(root, new TextDecoder().decode(proc.stdout).trim());
    const manifest = parseManifest(readFileSync("package-files.txt", "utf8"));
    expect(checkTarball(tarball, manifest)).toEqual([]);
    expect(
      checkTarball(tarball, { ...manifest, paths: [...manifest.paths, "extra.txt"] }),
    ).toContain("manifest path not packed: extra.txt");
    expect(
      checkTarball(tarball, { ...manifest, ceilings: { packedSize: 1, unpackedSize: 1 } }).some(
        (error) => error.includes("exceeds ceiling"),
      ),
    ).toBe(true);
  });

  test("a release tarball must carry the five forwarder binaries as executables; a local one need not", () => {
    expect(OPTIONAL_PACKED_PATHS).toHaveLength(5);
    expect(OPTIONAL_PACKED_PATHS).toContain("native/forward/bin/win32-x64/o2b-forward.exe");
    const root = makeTemp("pack-release-check-");
    const pkg = join(root, "package");
    mkdirSync(pkg);
    writeFileSync(join(pkg, "a.ts"), "export {};\n");
    const manifest = parseManifest(
      [
        "# Maximum packed size: 100000 bytes",
        "# Maximum unpacked size: 100000 bytes",
        ...OPTIONAL_PACKED_PATHS.map((path) => `? ${path}`),
        "a.ts",
        "",
      ].join("\n"),
    );
    const pack = (name: string): string => {
      const tarball = join(root, name);
      const made = Bun.spawnSync(["tar", "-czf", tarball, "-C", root, "package"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(made.exitCode).toBe(0);
      return tarball;
    };
    // A local build: no binary. Harmless for the local check, refused for a release.
    const local = pack("local.tgz");
    expect(checkTarball(local, manifest)).toEqual([]);
    expect(checkTarball(local, manifest, { release: true })).toEqual(
      OPTIONAL_PACKED_PATHS.map((path) => `release binary not packed: ${path}`),
    );
    // All but the last, one of them not executable.
    const last = OPTIONAL_PACKED_PATHS.length - 1;
    for (const [i, path] of OPTIONAL_PACKED_PATHS.entries()) {
      if (i === last) continue;
      mkdirSync(join(pkg, path, ".."), { recursive: true });
      writeFileSync(join(pkg, path), "binary");
      chmodSync(join(pkg, path), i === 2 ? 0o644 : 0o755);
    }
    // Windows has no execute bit: a chmod there sets only the read-only
    // flag, and its tar lists every file as -rw-rw-rw-, so each binary a
    // tarball made there carries is refused for a release. A file whose name
    // ends in .exe is a program there, and listed as one.
    const windows = process.platform === "win32";
    const notExecutable = (path: string): string =>
      `release binary not an executable file (${windows ? "-rw-rw-rw-" : "-rw-r--r--"}): ${path}`;
    const partial = pack("partial.tgz");
    expect(checkTarball(partial, manifest)).toEqual([]);
    expect(checkTarball(partial, manifest, { release: true })).toEqual([
      ...OPTIONAL_PACKED_PATHS.slice(0, last)
        .filter((_, i) => windows || i === 2)
        .map(notExecutable),
      `release binary not packed: ${OPTIONAL_PACKED_PATHS[last]}`,
    ]);
    // All five, executable: the release check passes (on Windows only the .exe is).
    chmodSync(join(pkg, OPTIONAL_PACKED_PATHS[2]!), 0o755);
    mkdirSync(join(pkg, OPTIONAL_PACKED_PATHS[last]!, ".."), { recursive: true });
    writeFileSync(join(pkg, OPTIONAL_PACKED_PATHS[last]!), "binary");
    chmodSync(join(pkg, OPTIONAL_PACKED_PATHS[last]!), 0o755);
    expect(checkTarball(pack("release.tgz"), manifest, { release: true })).toEqual(
      windows
        ? OPTIONAL_PACKED_PATHS.filter((path) => !path.endsWith(".exe")).map(notExecutable)
        : [],
    );
  });

  test("the package carries every file its forwarders are built from", () => {
    const { paths } = parseManifest(readFileSync("package-files.txt", "utf8"));
    const folder = join(REPO, "native", "forward");
    const sources = readdirSync(folder).filter((name) => name !== "bin");
    expect(sources.length).toBeGreaterThan(3);
    for (const name of sources) expect(paths).toContain(`native/forward/${name}`);
  });

  test("a listing by the tar of macOS, whose modes may end in @ or +, is read the same", () => {
    const path = OPTIONAL_PACKED_PATHS[3]!;
    for (const mode of ["-rwxr-xr-x@", "-rwxr-xr-x+", "-rwxr-xr-x"]) {
      const line = `${mode}  0 user staff 40960 Dec 12 10:00 package/${path}`;
      expect(checkReleaseBinaries(line, [path])).toEqual([]);
    }
    const plain = `-rw-r--r--@  0 user staff 40960 Dec 12 10:00 package/${path}`;
    expect(checkReleaseBinaries(plain, [path])[0]).toContain("not an executable file");
  });

  test.skipIf(process.platform === "win32")(
    "npm pack keeps a built forwarder's execute bit",
    () => {
      const platform = Bun.spawnSync(
        ["bash", join(REPO, "native", "forward", "build.sh"), "--print"],
        {
          stdout: "pipe",
        },
      )
        .stdout.toString()
        .trim();
      const path = `native/forward/bin/${platform}/o2b-forward`;
      if (!existsSync(join(REPO, path))) return; // nothing built in this checkout
      const root = makeTemp("pack-exec-bit-");
      const proc = spawnNpmSync(["pack", "--ignore-scripts", "--pack-destination", root]);
      expect(proc.exitCode).toBe(0);
      const tarball = join(root, new TextDecoder().decode(proc.stdout).trim());
      const verbose = Bun.spawnSync(["tar", "-tvzf", tarball], {
        stdout: "pipe",
      }).stdout.toString();
      expect(checkReleaseBinaries(verbose, [path])).toEqual([]);
    },
  );

  test("npm pack excludes Python bytecode caches", () => {
    const root = makeTemp("pack-bytecode-");
    mkdirSync(join(root, "plugins", "hermes", "__pycache__"), { recursive: true });
    writeFileSync(join(root, "package.json"), readFileSync(join(REPO, "package.json")));
    writeFileSync(join(root, "plugins", "hermes", "__pycache__", "cache.pyc"), "bytecode");

    const proc = spawnNpmSync(["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: root,
    });
    expect(proc.exitCode).toBe(0);
    const packed = (
      JSON.parse(new TextDecoder().decode(proc.stdout)) as [{ files: { path: string }[] }]
    )[0]!.files.map((file) => file.path);
    expect(packed.filter((path) => path.includes("__pycache__") || path.endsWith(".pyc"))).toEqual(
      [],
    );
  });

  test("reports packed paths missing from the manifest", () => {
    expect(comparePathLists(["src/a.ts", "hooks/new.ts"], ["src/a.ts"])).toContain(
      "unlisted packed path: hooks/new.ts",
    );
  });

  test("reports manifest paths missing from the pack", () => {
    expect(comparePathLists(["src/a.ts"], ["src/a.ts", "hooks/old.ts"])).toContain(
      "manifest path not packed: hooks/old.ts",
    );
  });

  test("normalizes backslashes and ignores input order", () => {
    expect(comparePathLists(["hooks\\a.ts", "src\\b.ts"], ["src/b.ts", "hooks/a.ts"])).toEqual([]);
  });

  test("names forbidden paths", () => {
    expect(
      findForbiddenPaths(
        [
          "src/a.ts",
          "tests/core/secret.test.ts",
          ".env",
          "plugins/hermes/__pycache__/cache.pyc",
          "tests/fixtures/decision-model/rerank.json",
        ],
        FORBIDDEN,
      ),
    ).toEqual([
      "forbidden packed path: .env",
      "forbidden packed path: plugins/hermes/__pycache__/cache.pyc",
      "forbidden packed path: tests/core/secret.test.ts",
    ]);
  });

  test("enforces packed and unpacked size ceilings", () => {
    expect(
      checkSizes({ packedSize: 11, unpackedSize: 10 }, { packedSize: 10, unpackedSize: 10 }),
    ).toEqual(["packed size 11 exceeds ceiling 10"]);
    expect(
      checkSizes({ packedSize: 9, unpackedSize: 10 }, { packedSize: 10, unpackedSize: 10 }),
    ).toEqual([]);
  });

  test("names package lifecycle scripts", () => {
    expect(
      findLifecycleScripts({ scripts: { prepare: "x", postinstall: "y", test: "z" } }),
    ).toEqual(["forbidden lifecycle script: postinstall", "forbidden lifecycle script: prepare"]);
  });
});
