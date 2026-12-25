/**
 * What the readiness report says about the shipped skills that Claude Code
 * does not offer: its list of plugins, the folder it loads ours from, and the
 * hosts that cannot be asked. No test starts the real program: the answers
 * come through the seam for client programs, or from a stand-in of that name
 * on a path of its own.
 */

import { beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { openInstall } from "../../../src/core/install/index.ts";
import { processDirsEnv, restrictToOwner } from "../../../src/core/runtime/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const { manifestPath, READINESS_STATUS, runReadinessProbes } = await openInstall().groups(
  "environment",
  "readiness",
);

const ID = "open-second-brain@open-second-brain";
/** The skills of this checkout, which is the package under test. */
const SHIPPED = realpathSync(join(import.meta.dir, "..", "..", "..", "skills"));
const SKILLS = readdirSync(SHIPPED).toSorted();
const [FIRST, SECOND, ...OTHERS] = SKILLS as [string, string, ...string[]];
/** Long enough for a cold start of a small program on a loaded machine. */
const PATIENT_MS = 30_000;
const CLAUDE = IS_WINDOWS ? "claude.cmd" : "claude";

type Answer = { readonly exitCode: number; readonly stdout: string };
type Row = Record<string, unknown>;

let root: string;
let vault: string;
let copy: string;
let asked: number;

beforeEach(() => {
  root = realpathSync.native(mkTemp("o2b-skills-"));
  vault = join(root, "Mes idées", "vault");
  mkdirSync(vault, { recursive: true });
  copy = withSkills("copy");
  // Found on the path; started only where a test gives it something to do.
  chmodSync(put(join(root, "bin", CLAUDE), ""), 0o755);
  asked = 0;
});

/** A folder that holds the named skills, as an installed copy of the plugin does. */
function withSkills(name: string, skills: ReadonlyArray<string> = SKILLS): string {
  const folder = join(root, name);
  mkdirSync(folder);
  for (const skill of skills) put(join(folder, "skills", skill, "SKILL.md"), `# ${skill}\n`);
  return folder;
}

function put(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const without = (folder: string, skill: string): void =>
  rmSync(join(folder, "skills", skill), { recursive: true });

/** One installation as Claude Code lists it. */
const row = (over: Row = {}): Row => ({
  id: ID,
  version: "1.0.0",
  scope: "user",
  enabled: true,
  installPath: copy,
  ...over,
});

const text = (stdout: string, exitCode = 0): Answer => ({ exitCode, stdout });
const listed = (...rows: Row[]): Answer =>
  text(`${JSON.stringify([{ id: "other@market", enabled: false }, ...rows], null, 2)}\n`);

/** The verdict on the skills when `claude` gives `answer`; without one the stand-in is started. */
async function report(
  answer: Answer | Error | null,
  env: Record<string, string> = {},
): Promise<{ readonly status: string; readonly detail: string }> {
  const configPath = put(join(root, "config.yaml"), `vault: ${JSON.stringify(vault)}\n`);
  const { probes } = await runReadinessProbes({
    configPath,
    config: configPath,
    vault,
    home: root,
    cwd: root,
    env: { PATH: join(root, "bin"), ...env },
    protectToOwner: restrictToOwner,
    searchOperations,
    platformDirsEnv: processDirsEnv(),
    expectedTools: async () => [],
    perCheckTimeoutMs: PATIENT_MS,
    ...(answer === null
      ? {}
      : {
          clientVersionRunner: async () => {
            asked += 1;
            if (answer instanceof Error) throw answer;
            return answer;
          },
        }),
  });
  return probes.find((probe) => probe.name === "host_skills")!;
}

/** The shipped skills a detail names, each as a word of its own. */
const named = (detail: string): string[] => {
  const words = new Set(detail.split(/[\s,;:]+/));
  return SKILLS.filter((skill) => words.has(skill));
};

/** The status and the named skills for the given installations. */
async function judged(...rows: Row[]): Promise<[string, string[]]> {
  const { status, detail } = await report(listed(...rows));
  return [status, named(detail)];
}

describe("the skills Claude Code offers", () => {
  test("a copy with every skill passes; without one folder it fails and names that skill", async () => {
    expect((await report(listed(row()))).status).toBe(READINESS_STATUS.pass);
    without(copy, SECOND);
    // A folder without its SKILL.md is no skill.
    mkdirSync(join(copy, "skills", SECOND));
    const verdict = await report(listed(row()));
    expect([verdict.status, named(verdict.detail)]).toEqual([READINESS_STATUS.fail, [SECOND]]);
    expect(verdict.detail).toContain(copy);
    expect(verdict.detail).toContain(`claude plugin update ${ID} --scope user`);
    rmSync(copy, { recursive: true });
    expect(await judged(row())).toEqual([READINESS_STATUS.fail, SKILLS]);
  });

  test("a disabled plugin hides every skill, and the way to enable it is named", async () => {
    const verdict = await report(listed(row({ enabled: false })));
    expect([verdict.status, named(verdict.detail)]).toEqual([READINESS_STATUS.fail, SKILLS]);
    expect(verdict.detail).toContain(`claude plugin enable ${ID}`);
  });

  test("the update names the scope of the installation, and none that is not known", async () => {
    without(copy, FIRST);
    const update = `"claude plugin update ${ID}`;
    const cases: ReadonlyArray<readonly [Row, string]> = [
      [{ scope: "project", projectPath: vault }, `${update} --scope project"`],
      [{ scope: "local", projectPath: vault }, `${update} --scope local"`],
      [{ scope: "managed" }, `${update} --scope managed"`],
      [{ scope: "user; true" }, `${update}"`],
      [{ scope: undefined }, `${update}"`],
    ];
    for (const [over, command] of cases) {
      expect((await report(listed(row(over)))).detail).toContain(command);
    }
  });

  test("a folder of the marketplace that is told as null is none", async () => {
    without(copy, FIRST);
    const { status, detail } = await report(listed(row({ readFromFolder: null })));
    expect([status, named(detail)]).toEqual([READINESS_STATUS.fail, [FIRST]]);
    expect(detail).toContain(`claude plugin update ${ID}`);
  });

  test("a package whose folder of skills cannot be read leaves the other hosts their lines", async () => {
    const cursor = {
      target: "cursor",
      applied_at: "2026-01-01T00:00:00Z",
      operation: "manual",
      config_path: null,
    };
    put(manifestPath(vault), JSON.stringify({ schema_version: 1, installs: { cursor } }));
    const real = fs.readdirSync;
    const reads = spyOn(fs, "readdirSync").mockImplementation(((...args: [string]) => {
      if (args[0] === SHIPPED) throw Object.assign(new Error("gone"), { code: "ENOENT" });
      return real(...args);
    }) as typeof real);
    try {
      const { status, detail } = await report(listed(row()));
      expect(status).toBe(READINESS_STATUS.unknown);
      expect(detail).toContain("holds no skills to compare with");
      expect(detail).toContain("cursor: unknown, because ");
    } finally {
      reads.mockRestore();
    }
  });

  test("a shipped skill that cannot be looked at is still compared", async () => {
    without(copy, FIRST);
    const closed = join(SHIPPED, FIRST, "SKILL.md");
    const real = fs.statSync;
    const looks = spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof real>) => {
      if (args[0] === closed) throw Object.assign(new Error("closed"), { code: "EACCES" });
      return real(...args);
    }) as typeof real);
    try {
      expect(await judged(row())).toEqual([READINESS_STATUS.fail, [FIRST]]);
    } finally {
      looks.mockRestore();
    }
  });

  test("each installation that lacks a skill has its own step", async () => {
    without(copy, FIRST);
    const other = withSkills("other", [SECOND, ...OTHERS]);
    const readFromFolder = withSkills("marketplace", [SECOND, ...OTHERS]);
    const { status, detail } = await report(
      listed(
        row(),
        row({ scope: "project", projectPath: vault, installPath: other }),
        row({ scope: "local", projectPath: vault, readFromFolder }),
      ),
    );
    expect([status, named(detail)]).toEqual([READINESS_STATUS.fail, [FIRST]]);
    const [, fix = ""] = detail.split("fix: ");
    expect(fix).toContain(`"claude plugin update ${ID} --scope user"`);
    expect(fix).toContain(`"claude plugin update ${ID} --scope project"`);
    expect(fix).toContain(`the plugin in ${readFromFolder} up to date`);
    expect(fix).not.toContain("--scope local");
  });

  test("a plugin loaded in place is judged by the folder it is loaded from", async () => {
    const readFromFolder = withSkills("marketplace");
    without(copy, FIRST);
    expect((await report(listed(row({ readFromFolder })))).status).toBe(READINESS_STATUS.pass);
    without(readFromFolder, SECOND);
    const verdict = await report(listed(row({ readFromFolder })));
    expect([verdict.status, named(verdict.detail)]).toEqual([READINESS_STATUS.fail, [SECOND]]);
    expect(verdict.detail).toContain(readFromFolder);
  });

  test("without an installation that counts for the vault Claude Code has no line", async () => {
    const elsewhere = row({ scope: "project", projectPath: root, enabled: false });
    const missing = Object.assign(new Error("gone"), { code: "ENOENT" });
    for (const answer of [listed(), listed(elsewhere), listed(row({ id: `x-${ID}` })), missing]) {
      const { status, detail } = await report(answer);
      expect([status, detail.includes("claude-code:")]).toEqual([READINESS_STATUS.skipped, false]);
    }
    asked = 0;
    const { status } = await report(listed(row()), { PATH: "" });
    expect([status, asked]).toEqual([READINESS_STATUS.skipped, 0]);
  });

  test("the installations of the user and of the vault count, another project's never", async () => {
    const poor = withSkills("poor", OTHERS);
    const elsewhere = row({ scope: "local", projectPath: root, installPath: poor });
    const own = row({ scope: "project", projectPath: join(vault, "."), installPath: poor });
    expect((await report(listed(row(), elsewhere))).status).toBe(READINESS_STATUS.pass);
    expect(await judged(own)).toEqual([READINESS_STATUS.fail, [FIRST, SECOND]]);
    // Which of the two is loaded is not told, so a skill in one of them is no proof.
    expect(await judged(row(), own)).toEqual([READINESS_STATUS.unknown, [FIRST, SECOND]]);
  });

  test("another answer is unknown, never a pass and never no line", async () => {
    const answers: ReadonlyArray<readonly [string, Answer | Error]> = [
      ["an error code", { ...listed(row()), exitCode: 1 }],
      ["nothing", text("")],
      ["other text", text("No plugins installed.\n")],
      ["cut off", text(listed(row()).stdout.slice(0, -5))],
      ["no list", text("{}")],
      ["an entry that is none", text("[7]")],
      ["an entry without an id", text("[{}]")],
      ["no state", listed(row({ enabled: "yes" }))],
      ["no folder", listed(row({ installPath: undefined }))],
      ["a relative folder", listed(row({ installPath: "copy" }))],
      ["a project that is no path", listed(row({ projectPath: 7 }))],
      ["a plugin that did not load", listed(row({ errors: ["the manifest is broken"] }))],
      ["silence", new Error("timed out after 4000ms")],
    ];
    for (const [name, answer] of answers) {
      const { status, detail } = await report(answer);
      expect([name, status]).toEqual([name, READINESS_STATUS.unknown]);
      expect(detail).toContain("claude-code: unknown, because ");
    }
  });

  test("text of the answer stays on one line and short", async () => {
    const long = join(root, `a\n[PASS] b\u001b[2J${"c".repeat(5000)}`);
    const answers = [listed(row({ installPath: long })), new Error(`x\n${"y".repeat(9000)}`)];
    for (const answer of answers) {
      const { detail } = await report(answer);
      expect(detail).not.toMatch(/\p{Cc}/u);
      expect(detail.length).toBeLessThan(2000);
    }
  });
});

describe("the hosts that cannot be asked", () => {
  test("each is unknown with the reason and leaves the result alone", async () => {
    const entry = (target: string) => ({
      target,
      applied_at: "2026-01-01T00:00:00Z",
      operation: "manual",
      config_path: null,
    });
    const installs = { codex: entry("codex"), cursor: entry("cursor") };
    put(manifestPath(vault), JSON.stringify({ schema_version: 1, installs }));
    const cases: ReadonlyArray<readonly [Answer, string]> = [
      [listed(), READINESS_STATUS.skipped],
      [listed(row()), READINESS_STATUS.pass],
      [listed(row({ enabled: false })), READINESS_STATUS.fail],
    ];
    for (const [answer, status] of cases) {
      const verdict = await report(answer);
      expect(verdict.status).toBe(status);
      expect(verdict.detail).toMatch(/codex: unknown, because .+; cursor: unknown, because /);
    }
  });

  test("a record of the hosts that cannot be read is said to be so, and the result stays", async () => {
    put(manifestPath(vault), "{ not json");
    const { status, detail } = await report(listed());
    expect(status).toBe(READINESS_STATUS.skipped);
    expect(detail).toContain("unknown, because the install manifest");
  });
});

describe("the program itself", () => {
  /** Make `claude` run `source` under the runtime of the tests. */
  function standIn(source: string): Record<string, string> {
    const program = put(join(root, "stand-in.ts"), source);
    const start = IS_WINDOWS
      ? `@"${process.execPath}" "${program}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${program}" "$@"\n`;
    writeFileSync(join(root, "bin", CLAUDE), start);
    const { SystemRoot = "", COMSPEC = "" } = process.env;
    return IS_WINDOWS ? { SystemRoot, COMSPEC } : {};
  }

  test("is asked in the vault, with the caller's environment, and its whole answer is read", async () => {
    const seen = join(root, "seen.json");
    const env = standIn(
      `await Bun.write(${JSON.stringify(seen)}, JSON.stringify([process.cwd(), process.argv.slice(2)]));
       const answer = await Bun.file(process.env.STAND_IN_ANSWER).text();
       const second = answer.indexOf("\\n") + 1;
       process.stdout.write(answer.slice(0, second));
       await Bun.sleep(100);
       process.stdout.write(answer.slice(second));`,
    );
    // Longer than a pipe holds, over many lines, and not written at once.
    const answer = listed(row({ notes: Array(9000).fill("a long note") }));
    const STAND_IN_ANSWER = put(join(root, "answer.json"), answer.stdout);
    const verdict = await report(null, { ...env, STAND_IN_ANSWER });
    expect(verdict).toMatchObject({ status: READINESS_STATUS.pass });
    const [cwd, argv] = JSON.parse(readFileSync(seen, "utf8")) as [string, string[]];
    expect([realpathSync.native(cwd), argv]).toEqual([vault, ["plugin", "list", "--json"]]);
  });

  test("that writes without end is cut off, and the skills are unknown", async () => {
    const env = standIn(
      'const line = "x".repeat(65536); for (;;) await Bun.write(Bun.stdout, line);',
    );
    const { status, detail } = await report(null, env);
    expect(status).toBe(READINESS_STATUS.unknown);
    expect(detail).toContain("more than");
  });
});
