/**
 * What the readiness report says when Claude Code does not see the contract
 * of `AGENTS.md`: the status, the way out it prints, and the version it asks
 * for. `claude` is a file that is never started; its answers come through
 * the seam for client versions.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";

import { openInstall } from "../../src/core/install/index.ts";
import {
  CANONICAL_WRITEBACK_BLOCK_BODY,
  DEFAULT_BEGIN_MARKER,
  DEFAULT_END_MARKER,
} from "../../src/core/paths/index.ts";
import { processDirsEnv, restrictToOwner } from "../../src/core/runtime/index.ts";
import { instructionFilesAbove } from "../helpers/claude-code-files.ts";
import { searchOperations } from "../helpers/search-ports.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const { READINESS_STATUS, runReadinessProbes } = await openInstall().readiness();

const BLOCK = `${DEFAULT_BEGIN_MARKER}\n${CANONICAL_WRITEBACK_BLOCK_BODY}\n${DEFAULT_END_MARKER}\n`;
/** Stands in every file under test and must never reach the report. */
const PRIVATE_TEXT = "the harbour opens at dawn";
const CURRENT = { exitCode: 0, stdout: "2.1.277 (Claude Code)\n" };

type Answer = { readonly exitCode: number; readonly stdout: string } | Error;

let home: string;
let vault: string;
let agents: string;
let bin: string;
let asked: string[];

beforeEach(() => {
  home = realpathSync(mkTemp("o2b-claude-report-"));
  vault = join(home, "Mes idées", "vault");
  agents = put(join(vault, "AGENTS.md"), `${PRIVATE_TEXT}\n${BLOCK}`);
  put(
    join(vault, ".claude", "settings.local.json"),
    JSON.stringify({ claudeMdExcludes: instructionFilesAbove(home) }),
  );
  bin = join(home, "bin");
  chmodSync(put(join(bin, "claude"), ""), 0o755);
  asked = [];
});

function put(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

async function report(
  options: {
    readonly answer?: Answer;
    readonly path?: string;
    readonly env?: Record<string, string>;
  } = {},
) {
  const configPath = put(join(home, "config.yaml"), `vault: ${JSON.stringify(vault)}\n`);
  const answer = options.answer ?? CURRENT;
  const { probes } = await runReadinessProbes({
    configPath,
    config: configPath,
    vault,
    home,
    cwd: vault,
    env: { PATH: options.path ?? bin, ...options.env },
    protectToOwner: restrictToOwner,
    searchOperations,
    platformDirsEnv: processDirsEnv(),
    clientVersionRunner: async (argv) => {
      // The other probes of the report ask as well, for the plugins.
      if (argv.includes("--version")) asked.push(argv.join(" "));
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  const verdict = probes.find((probe) => probe.name === "writeback_contract")!;
  expect(verdict.detail).not.toContain(PRIVATE_TEXT);
  return verdict;
}

describe("a file that hides AGENTS.md", () => {
  test("fails, and adding the printed line to it makes the report pass", async () => {
    const names = ["CLAUDE.md", join(".claude", "CLAUDE.md"), "CLAUDE.local.md"];
    for (const name of names) {
      const file = put(join(vault, name), `${PRIVATE_TEXT}\n`);
      const before = await report();
      expect([name, before.status]).toEqual([name, READINESS_STATUS.fail]);
      expect(before.detail).toContain(file);
      expect(before.detail).toContain("--settings");
      const line = /add the line "([^"]+)"/.exec(before.detail)?.[1];
      writeFileSync(file, `${PRIVATE_TEXT}\n\n${line}\n`);
      expect([name, (await report()).status]).toEqual([name, READINESS_STATUS.pass]);
      rmSync(file);
    }
  });

  test("above the vault the way out is the setting, and following it makes the report pass", async () => {
    const file = put(join(home, "CLAUDE.md"), PRIVATE_TEXT);
    const settings = join(home, ".claude", "settings.json");
    const before = await report();
    expect(before.status).toBe(READINESS_STATUS.fail);
    expect(before.detail).toContain(file);
    expect(before.detail).toContain(settings);
    expect(before.detail).not.toContain("add the line");
    const value = /to (claude-md\S*agents-md)/.exec(before.detail)?.[1];
    const plugin = "cc-plugin-agents-md@builtin";
    put(
      settings,
      JSON.stringify({ pluginConfigs: { [plugin]: { options: { instructionFiles: value } } } }),
    );
    expect((await report()).status).toBe(READINESS_STATUS.pass);
  });

  test("above the vault it counts only where Claude Code is on the path or has its folder", async () => {
    const file = put(join(home, "CLAUDE.md"), PRIVATE_TEXT);
    const absent = await report({ path: "" });
    expect(absent.status).toBe(READINESS_STATUS.pass);
    expect(absent.detail).not.toContain(file);
    // The user moved the folder; the one named by the environment is the one that counts.
    const moved = join(home, "profile");
    mkdirSync(moved);
    const env = { CLAUDE_CONFIG_DIR: moved };
    expect((await report({ path: "", env })).status).toBe(READINESS_STATUS.fail);
  });

  test("a file that is excluded is named without a change of the result", async () => {
    const file = put(join(vault, "CLAUDE.local.md"), PRIVATE_TEXT);
    put(
      join(vault, ".claude", "settings.json"),
      JSON.stringify({ claudeMdExcludes: [file.replaceAll(sep, "/")] }),
    );
    const verdict = await report();
    expect(verdict.status).toBe(READINESS_STATUS.pass);
    expect(verdict.detail).toContain(file);
    expect(verdict.detail).toContain("not known");
  });

  test("a linked CLAUDE.md stays unknown, says that it cannot be written, and is left alone", async () => {
    const target = put(join(vault, "real.md"), PRIVATE_TEXT);
    const link = join(vault, "CLAUDE.md");
    symlinkSync(target, link);
    const pointed = readlinkSync(link);
    const verdict = await report();
    expect(verdict.status).toBe(READINESS_STATUS.unknown);
    expect(verdict.detail).toContain("refuse to write through the link");
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect([readlinkSync(link), readFileSync(target, "utf8")]).toEqual([pointed, PRIVATE_TEXT]);
    expect(asked).toEqual([]);
  });
});

describe("the setting that keeps AGENTS.md from Claude Code", () => {
  test("fails without any CLAUDE.md and names the setting and its file", async () => {
    const settings = join(home, ".claude", "settings.json");
    for (const value of ["claude-md", "managed-only"]) {
      const options = { instructionFiles: value };
      put(settings, JSON.stringify({ pluginConfigs: { "agents-md@builtin": { options } } }));
      const verdict = await report();
      expect([value, verdict.status]).toEqual([value, READINESS_STATUS.fail]);
      expect(verdict.detail).toContain("Project instructions");
      expect(verdict.detail).toContain(value);
      expect(verdict.detail).toContain(settings);
    }
  });
});

describe("the version of Claude Code", () => {
  test("only a version that reads AGENTS.md passes, and an answer without one is unknown", async () => {
    const missing = Object.assign(new Error("gone"), { code: "ENOENT" });
    const cases: ReadonlyArray<readonly [string, Answer, string]> = [
      ["older", { exitCode: 0, stdout: "2.1.276 (Claude Code)\n" }, READINESS_STATUS.fail],
      ["first", CURRENT, READINESS_STATUS.pass],
      ["later", { exitCode: 0, stdout: "2.10.0\n" }, READINESS_STATUS.pass],
      ["other text", { exitCode: 0, stdout: "welcome\n" }, READINESS_STATUS.unknown],
      ["nothing", { exitCode: 0, stdout: "" }, READINESS_STATUS.unknown],
      ["an error", { exitCode: 1, stdout: "2.1.277\n" }, READINESS_STATUS.unknown],
      ["no answer", new Error("timed out"), READINESS_STATUS.unknown],
      ["gone meanwhile", missing, READINESS_STATUS.pass],
    ];
    for (const [name, answer, status] of cases) {
      const verdict = await report({ answer });
      expect([name, verdict.status]).toEqual([name, status]);
      expect([name, verdict.detail.includes("2.1.277")]).toEqual([
        name,
        status !== READINESS_STATUS.pass,
      ]);
    }
    expect(new Set(asked)).toEqual(new Set(["claude --version"]));
  });

  test("is asked only when AGENTS.md alone carries the contract and claude is on the path", async () => {
    await report({ path: "" });
    put(join(vault, "CLAUDE.md"), "@AGENTS.md\n");
    await report();
    writeFileSync(join(vault, "CLAUDE.md"), BLOCK);
    writeFileSync(agents, PRIVATE_TEXT);
    await report();
    expect(asked).toEqual([]);
  });
});
