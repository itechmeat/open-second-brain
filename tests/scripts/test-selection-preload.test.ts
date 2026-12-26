/**
 * Task 1.4 of the affected-tests change: the common preload applies to
 * every test and the shared MCP preload only to the shared row of
 * `scripts/test-mcp-modes.ts`. Both rows keep isolation, attribution and
 * cleanup; only the shared row loads the shared server, exactly once. The
 * selection reads the effective preloads and scopes their dependencies.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { MCP_TEST_MODES, rowArguments } from "../../scripts/test-mcp-modes.ts";
import { readPreloads } from "../../scripts/test-selection/preload.ts";
import { InputError } from "../../scripts/test-selection/inputs.ts";
import {
  BASE_FILES,
  fixtureRepo,
  type FixtureRepo,
  testFile,
} from "../helpers/selection-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(120_000);

const mint = tempDirs();
const ROOT = join(import.meta.dir, "..", "..");

const PROBE = `
import { test } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
test("probe", () => {
  const tmp = process.env["TMPDIR"] ?? "";
  writeFileSync(process.env["PROBE_OUT"] ?? "", JSON.stringify({
    device: process.env["O2B_DEVICE_ID"] ?? null,
    config: process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? null,
    tmp,
    shared: process.env["OPEN_SECOND_BRAIN_SHARED_SERVER"] ?? null,
    sharedRoots: readdirSync(dirname(tmp)).filter((name) => name.startsWith("o2b-test-shared-")).length,
    loaded: Object.keys(require.cache).map((k) => k.replaceAll("\\\\", "/")).filter((k) => /src\\/mcp\\/server\\.ts$|tests\\/helpers\\/shared-mode\\.ts$/.test(k)),
  }));
});
`;

interface Probe {
  readonly device: string | null;
  readonly config: string | null;
  readonly tmp: string;
  readonly shared: string | null;
  readonly sharedRoots: number;
  readonly loaded: string[];
}

function runRow(name: "process" | "shared"): { probe: Probe; leftovers: string[]; code: number } {
  const row = MCP_TEST_MODES.find((r) => r.name === name)!;
  const dir = mint("o2b-preload-probe-");
  const outer = mint("o2b-preload-tmp-");
  const probeFile = join(dir, "probe.test.ts");
  writeFileSync(probeFile, PROBE);
  const out = join(dir, "probe.json");
  const [, ...args] = rowArguments(row, [probeFile]);
  const proc = Bun.spawnSync(
    [process.execPath, "test", ...args.filter((arg) => arg !== `./${probeFile}`), probeFile],
    {
      cwd: ROOT,
      env: {
        PATH: process.env["PATH"] ?? "",
        HOME: dir,
        TMPDIR: outer,
        TEMP: outer,
        TMP: outer,
        PROBE_OUT: out,
        ...row.env,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  return {
    probe: JSON.parse(readFileSync(out, "utf8")) as Probe,
    leftovers: readdirSync(outer),
    code: proc.exitCode ?? 1,
  };
}

describe("the two rows of scripts/test-mcp-modes.ts", () => {
  test("only the shared row adds the shared preload, after the common one", () => {
    const [processRow, sharedRow] = MCP_TEST_MODES;
    expect(rowArguments(processRow, ["tests/mcp/x.test.ts"])).toEqual([
      "test",
      "--isolate",
      "./tests/mcp/x.test.ts",
    ]);
    expect(rowArguments(sharedRow, ["--parallel", "tests/mcp/x.test.ts"])).toEqual([
      "test",
      "--preload",
      "./tests/helpers/shared-mode-preload.ts",
      "--isolate",
      "--parallel",
      "./tests/mcp/x.test.ts",
    ]);
    expect(readPreloads(readFileSync(join(ROOT, "bunfig.toml"), "utf8"))).toEqual([
      "tests/setup.ts",
    ]);
  });

  test.each(["process", "shared"] as const)(
    "the %s row keeps common isolation and cleans up after itself",
    (name) => {
      const { probe, leftovers, code } = runRow(name);
      expect(code).toBe(0);
      expect(probe.device).toBe("test-device");
      expect(probe.config).not.toBeNull();
      expect(probe.tmp).toContain("o2b-run-");
      expect(leftovers).toEqual([]);
    },
  );

  test("the shared row installs the shared server exactly once; the process row never loads it", () => {
    const shared = runRow("shared").probe;
    expect(shared.shared).toBe("on");
    expect(shared.sharedRoots).toBe(1);
    expect(shared.loaded.length).toBe(2);
    const plain = runRow("process").probe;
    expect(plain.shared).toBeNull();
    expect(plain.sharedRoots).toBe(0);
    expect(plain.loaded).toEqual([]);
  });
});

describe("reading preload configuration", () => {
  test.each([
    ["an absent file", null, []],
    ["one entry", '[test]\npreload = "./tests/setup.ts"\n', ["tests/setup.ts"]],
    [
      "several entries",
      '[test]\npreload = ["./tests/setup.ts", "./tests/extra.ts"]\n',
      ["tests/setup.ts", "tests/extra.ts"],
    ],
    [
      "a list over lines",
      '[test]\npreload = [\n  "./tests/a.ts",\n  "./tests/b.ts",\n]\n',
      ["tests/a.ts", "tests/b.ts"],
    ],
  ])("%s", (_name, text, expected) => {
    expect(readPreloads(text)).toEqual(expected);
  });

  test.each([
    ["a value that is no string", "[test]\npreload = 3\n"],
    ["a path outside the repository", '[test]\npreload = "../outside.ts"\n'],
    ["an absolute path", '[test]\npreload = "/tmp/x.ts"\n'],
    ["two preload keys", '[test]\npreload = "./a.ts"\npreload = "./b.ts"\n'],
  ])("%s is invalid", (_name, text) => {
    expect(() => readPreloads(text)).toThrow(InputError);
  });
});

describe("selection over preloads", () => {
  const common = (files: Record<string, string>): FixtureRepo =>
    fixtureRepo(mint("o2b-preload-repo-"), files);
  const select = (repo: FixtureRepo, path: string) =>
    repo.plan({ base: repo.head(), records: [{ status: "M", path, mode: "100644" }] }).plan;

  let repo: FixtureRepo;
  beforeAll(() => {
    repo = common({
      "bunfig.toml": '[test]\npreload = ["./tests/setup.ts", "./tests/extra-setup.ts"]\n',
      "tests/setup.ts":
        'import { clean } from "./helpers/cleanup.ts";\nimport { lock } from "../src/core/lock.ts";\nclean();\nvoid lock;\n',
      "tests/extra-setup.ts": "export {};\n",
      "tests/helpers/cleanup.ts":
        'import { rmSync } from "node:fs";\nimport { tmpdir } from "node:os";\nimport { join } from "node:path";\nexport function clean(): void {\n  rmSync(join(tmpdir(), "leftover"), { recursive: true, force: true });\n}\n',
      "src/core/lock.ts": 'export function lock() {\n  return require("./local-lock.ts");\n}\n',
      "src/core/local-lock.ts": "export const held = false;\n",
      "src/core/a.ts": "export const a = 1;\n",
      "src/mcp/server.ts": "export class MCPServer {}\n",
      "tests/helpers/shared-mode.ts":
        'import { MCPServer } from "../../src/mcp/server.ts";\nexport const server = MCPServer;\n',
      "tests/helpers/shared-mode-preload.ts":
        'import { server } from "./shared-mode.ts";\nvoid server;\n',
      "tests/core/a.test.ts": testFile("../../src/core/a.ts"),
      "tests/core/b.test.ts": testFile(),
      "tests/mcp/one.test.ts": testFile(),
      "tests/mcp/two.test.ts": testFile("../../src/mcp/server.ts"),
      "tests/mcp/three.test.ts": testFile(),
      "tests/mcp/shared/isolation.test.ts": testFile("../../helpers/shared-mode.ts"),
    });
  });

  test("a change inside either common preload's closure, the fixed literal load included, runs everything", () => {
    for (const path of [
      "tests/helpers/cleanup.ts",
      "src/core/lock.ts",
      "src/core/local-lock.ts",
      "tests/extra-setup.ts",
    ]) {
      const plan = select(repo, path);
      expect(plan.mode).toBe("full");
      expect(plan.reasons).toContainEqual({ code: "common-preload", path });
    }
  });

  test("audited cleanup in the common closure propagates to no test", () => {
    const plan = select(repo, "src/core/a.ts");
    expect(plan.mode).toBe("affected");
    expect(plan.selected).toEqual(["tests/core/a.test.ts"]);
  });

  test("a shared-only dependency runs every shared MCP test and keeps the primary selection", () => {
    const plan = select(repo, "tests/helpers/shared-mode.ts");
    expect(plan.mode).toBe("affected");
    expect(plan.selected).toEqual(["tests/mcp/shared/isolation.test.ts"]);
    expect(plan.mcpShared.files).toEqual([
      "tests/mcp/one.test.ts",
      "tests/mcp/shared/isolation.test.ts",
      "tests/mcp/three.test.ts",
      "tests/mcp/two.test.ts",
    ]);
    // With no primary consumer at all, a shared-only change cannot establish primary coverage.
    const preloadOnly = select(repo, "tests/helpers/shared-mode-preload.ts");
    expect(preloadOnly.mode).toBe("full");
    expect(preloadOnly.reasons).toContainEqual({ code: "empty-selection" });
  });

  test("a change of the shared server keeps its primary consumers and runs every shared MCP test", () => {
    const plan = select(repo, "src/mcp/server.ts");
    expect(plan.mode).toBe("affected");
    // Its explicit importers only: tests that merely run under a preload are not consumers.
    expect(plan.selected).toEqual(["tests/mcp/shared/isolation.test.ts", "tests/mcp/two.test.ts"]);
    expect(plan.mcpShared.files).toEqual([
      "tests/mcp/one.test.ts",
      "tests/mcp/shared/isolation.test.ts",
      "tests/mcp/three.test.ts",
      "tests/mcp/two.test.ts",
    ]);
    expect(plan.mcpShared.reasons).toContainEqual({
      code: "shared-setup-dependency",
      path: "src/mcp/server.ts",
    });
  });

  test("an ordinary MCP test edit repeats only that file in shared mode", () => {
    const plan = select(repo, "tests/mcp/one.test.ts");
    expect(plan.selected).toEqual(["tests/mcp/one.test.ts"]);
    expect(plan.mcpShared.files).toEqual(["tests/mcp/one.test.ts"]);
  });

  test("an invalid configured target runs everything", () => {
    const broken = common({
      "bunfig.toml": '[test]\npreload = ["./tests/missing.ts"]\n',
      "src/core/a.ts": "export const a = 1;\n",
      "tests/core/a.test.ts": testFile("../../src/core/a.ts"),
      "tests/core/b.test.ts": testFile(),
    });
    const plan = select(broken, "src/core/a.ts");
    expect(plan.mode).toBe("full");
    expect(plan.reasons).toContainEqual({ code: "invalid-preload", path: "tests/missing.ts" });
  });

  test("an unresolved load in the common closure runs everything", () => {
    const open = common({
      "tests/setup.ts": 'const name = process.env["X"] ?? "./y.ts";\nawait import(name);\n',
      "src/core/a.ts": "export const a = 1;\n",
      "tests/core/a.test.ts": testFile("../../src/core/a.ts"),
      "tests/core/b.test.ts": testFile(),
    });
    const plan = select(open, "src/core/a.ts");
    expect(plan.mode).toBe("full");
    expect(plan.reasons.map((r) => r.code)).toContain("common-unresolved-load");
  });

  test("an unaudited repository read in the common closure runs everything", () => {
    const reads = common({
      "tests/setup.ts":
        'import { readdirSync } from "node:fs";\nimport { join } from "node:path";\nreaddirSync(join(import.meta.dir, "..", "src"));\n',
      "src/core/a.ts": "export const a = 1;\n",
      "tests/core/a.test.ts": testFile("../../src/core/a.ts"),
      "tests/core/b.test.ts": testFile(),
    });
    const plan = select(reads, "src/core/a.ts");
    expect(plan.mode).toBe("full");
    expect(plan.reasons.map((r) => r.code)).toContain("common-operation");
  });

  test("without a bunfig.toml there is no common preload", () => {
    const bare = fixtureRepo(
      mint("o2b-preload-bare-"),
      {
        "package.json": '{"name":"bare","private":true}\n',
        ".github/linux-test-timings.json": BASE_FILES[".github/linux-test-timings.json"]!,
        ".github/windows-test-timings.json": BASE_FILES[".github/windows-test-timings.json"]!,
        "src/core/a.ts": "export const a = 1;\n",
        "tests/core/a.test.ts": testFile("../../src/core/a.ts"),
        "tests/core/b.test.ts": testFile(),
      },
      true,
    );
    const plan = select(bare, "src/core/a.ts");
    expect(plan.mode).toBe("affected");
    expect(plan.selected).toEqual(["tests/core/a.test.ts"]);
  });
});
