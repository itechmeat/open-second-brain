/**
 * Which files keep the contract of `AGENTS.md` from Claude Code: the three
 * names it reads, in the vault and above it, the imports it follows, the
 * user's setting, and the files the audit does not read. What the readiness
 * report makes of it is in `tests/core/doctor-readiness-claude.test.ts`.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, posix, sep, win32 } from "node:path";

import { openNotes } from "../../../src/core/brain/notes/index.ts";
import {
  CANONICAL_WRITEBACK_BLOCK_BODY,
  CLAUDE_CODE_MEMORY_MAX_BYTES,
  DEFAULT_BEGIN_MARKER,
  DEFAULT_END_MARKER,
  claudeCodeImportPaths,
} from "../../../src/core/paths/index.ts";
import { instructionFilesAbove } from "../../helpers/claude-code-files.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const { auditClaudeCodeInstructions, auditWorkspaceWritebackContract } =
  await openNotes().writebackContract();

const BLOCK = `# Work\n\n${DEFAULT_BEGIN_MARKER}\n${CANONICAL_WRITEBACK_BLOCK_BODY}\n${DEFAULT_END_MARKER}\n`;
const FREE_TEXT = "Answer briefly.\n";

let home: string;
let settingsFolder: string;
let vault: string;
let agents: string;

beforeEach(() => {
  home = realpathSync(mkTemp("o2b-claude-files-"));
  settingsFolder = join(home, ".claude");
  vault = join(home, "Mes idées", "vault");
  agents = join(vault, "AGENTS.md");
  put(agents, BLOCK);
  put(join(settingsFolder, "settings.json"), "{}");
  // Both folders a test takes for the vault keep the files of the machine out.
  for (const folder of [vault, home]) {
    put(join(folder, ".claude", "settings.local.json"), excluding());
  }
});

/** Settings that exclude `patterns` and every instruction file above the test's own home. */
function excluding(...patterns: ReadonlyArray<unknown>): string {
  return JSON.stringify({ claudeMdExcludes: [...instructionFilesAbove(home), ...patterns] });
}

function put(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** The audit, without the rows of excluded files above the test's own home. */
function audit(options: { readonly vault?: string; readonly present?: boolean } = {}) {
  const at = options.vault ?? vault;
  const found = auditClaudeCodeInstructions(auditWorkspaceWritebackContract(at), {
    vault: at,
    home,
    settingsFolder,
    present: options.present ?? true,
  });
  if (found === null) return null;
  const foreign = new Set(instructionFilesAbove(home));
  return {
    ...found,
    rows: found.rows.filter((row) => !foreign.has(row.path.replaceAll(sep, "/"))),
  };
}

/** The rows as `[outcome, path]`, in the order of the audit. */
const outcomes = (...options: Parameters<typeof audit>): string[][] =>
  audit(...options)!.rows.map((row) => [row.outcome, row.path]);

const setting = (instructionFiles: unknown, plugin = "cc-plugin-agents-md@builtin"): string =>
  JSON.stringify({ pluginConfigs: { [plugin]: { options: { instructionFiles } } } });

/** `path` as an import of Claude Code spells it: forward slashes, a backslash before each space. */
const spelled = (path: string): string => path.replaceAll(sep, "/").replaceAll(" ", "\\ ");

describe("the files that hide AGENTS.md", () => {
  test("each of the three names counts in the vault and in every folder above it", () => {
    const names = ["CLAUDE.md", join(".claude", "CLAUDE.md"), "CLAUDE.local.md"];
    for (const folder of [vault, dirname(vault), home]) {
      for (const name of names) {
        // The one file of the home folder that is the user's own.
        if (folder === home && name === names[1]) continue;
        const file = put(join(folder, name), FREE_TEXT);
        expect(outcomes()).toEqual([["hidden", file]]);
        rmSync(file);
      }
    }
    expect(audit()).toEqual({ rows: [], agentsFileAlone: true });
  });

  test("without a managed block in AGENTS.md there is nothing to hide", () => {
    put(join(vault, "CLAUDE.md"), FREE_TEXT);
    put(agents, FREE_TEXT);
    expect(audit()).toBeNull();
    rmSync(agents);
    expect(audit()).toBeNull();
  });

  test("without Claude Code only the files of the vault are looked at", () => {
    put(join(dirname(vault), "CLAUDE.md"), FREE_TEXT);
    expect(outcomes({ present: false })).toEqual([]);
    const inVault = put(join(vault, "CLAUDE.local.md"), FREE_TEXT);
    expect(outcomes({ present: false })).toEqual([["hidden", inVault]]);
  });

  test("the user's own CLAUDE.md never counts, also when the vault is the home folder", () => {
    put(join(settingsFolder, "CLAUDE.md"), FREE_TEXT);
    expect(outcomes()).toEqual([]);
    put(join(home, "AGENTS.md"), BLOCK);
    expect(outcomes({ vault: home })).toEqual([]);
    // A settings folder elsewhere has its own; the one in the home folder stays the user's.
    settingsFolder = join(home, "profile");
    put(join(settingsFolder, "CLAUDE.md"), FREE_TEXT);
    expect(outcomes({ vault: home })).toEqual([]);
    const local = put(join(home, "CLAUDE.local.md"), FREE_TEXT);
    expect(outcomes({ vault: home })).toEqual([["hidden", local]]);
  });

  test("a vault reached through a linked folder has the parents of its real place", () => {
    const hiding = put(join(dirname(vault), "CLAUDE.md"), FREE_TEXT);
    const linked = join(mkTemp("o2b-claude-link-"), "vault");
    symlinkSync(vault, linked, "junction");
    expect(outcomes({ vault: linked })).toEqual([["hidden", hiding]]);
  });

  test("a marker without its pair shows nothing where no other row names the file", () => {
    const file = put(join(vault, "CLAUDE.md"), FREE_TEXT);
    const strays = ["CLAUDE.local.md", join(".claude", "CLAUDE.md"), join("..", "CLAUDE.md")];
    for (const marker of [DEFAULT_BEGIN_MARKER, DEFAULT_END_MARKER]) {
      for (const name of strays) {
        const stray = put(join(vault, name), `Notes\n${marker}\n`);
        expect([name, outcomes()]).toEqual([
          name,
          expect.arrayContaining([
            ["hidden", file],
            ["hidden", stray],
          ]),
        ]);
        rmSync(stray);
      }
      // A broken block in CLAUDE.md or AGENTS.md of the vault has a row that names it.
      put(file, `Notes\n${marker}\n`);
      expect(outcomes()).toEqual([]);
      put(file, "@AGENTS.md\n");
      put(agents, `Notes\n${marker}\n`);
      expect(outcomes()).toEqual([]);
      put(agents, BLOCK);
      put(file, FREE_TEXT);
    }
  });

  test("one file that carries the block shows it, whatever the others hold", () => {
    put(join(vault, "CLAUDE.md"), FREE_TEXT);
    put(join(dirname(vault), "CLAUDE.md"), BLOCK);
    expect(audit()).toEqual({ rows: [], agentsFileAlone: false });
  });
});

/** A file that holds `lines`, with the line ends of either system. */
function bothLineEnds(lines: string): string[] {
  const text = `# Notes\n\n${lines}\n`;
  return [text, text.replace(/\r?\n/g, "\r\n")];
}

describe("the imports of a file", () => {
  test("every documented spelling that leads to AGENTS.md shows the contract", () => {
    const spellings = [
      "@AGENTS.md",
      "@./AGENTS.md",
      "- @AGENTS.md\r",
      "Read @AGENTS.md before you answer.",
      `@~/${spelled(join("Mes idées", "vault", "AGENTS.md"))}`,
      `@${spelled(agents)}`,
      "```\n@other.md\n```\n\n@AGENTS.md",
      "Use ```x``` here.\n@AGENTS.md\n```\nnever closed",
      "~~~~\n~~~\n~~~~\n@AGENTS.md\n\n- ```\n  never closed",
      // Of a comment, a code span and a fence, the one that opens first holds the marks of the others.
      "<!--\n```\n-->\n\n@AGENTS.md",
      "<!-- it`s -->\n@AGENTS.md\n\nUse `x`.",
      "Notes <!-- a ` mark --> here\n@AGENTS.md\nand `code`.",
      "Notes <!-- `\n~~~\n--> here ``` \n@AGENTS.md",
      "A lone ` mark.\n\n<!-- it`s -->\n@AGENTS.md",
      "`<!--` opens a comment.\n@AGENTS.md",
      "```html\n<!--\n```\n@AGENTS.md",
      "- item\n\n    ```html\n    <!--\n    ```\n\n@AGENTS.md",
      "A lone ` mark.\n```js\nx`y <!--\n```\n@AGENTS.md",
      "A lone ` mark.\n\n`<!--` opens a comment.\n@AGENTS.md",
      "A lone ` mark.\n\n@AGENTS.md\n\nAnother ` mark.",
      "    ```\n\n@AGENTS.md",
      ">     ```\n> @AGENTS.md\n\nEnd.",
      `${"    ```js\n\n".repeat(40)}@AGENTS.md`,
      "    ```\n\n- item\n\n    ~~~html\n    <!--\n    ~~~\n\n@AGENTS.md",
    ];
    for (const line of spellings.flatMap(bothLineEnds)) {
      put(join(vault, "CLAUDE.md"), line);
      expect([line, outcomes()]).toEqual([line, []]);
    }
    // A file above the vault imports from its own folder.
    rmSync(join(vault, "CLAUDE.md"));
    put(join(dirname(vault), "CLAUDE.md"), "@vault/AGENTS.md\n");
    expect(outcomes()).toEqual([]);
  });

  test("what Claude Code does not import leaves the file hiding AGENTS.md", () => {
    const file = join(vault, "CLAUDE.local.md");
    const lookalikes = [
      "`@AGENTS.md`",
      "```md\n@AGENTS.md\n```",
      "~~~\n@AGENTS.md",
      "<!-- @AGENTS.md -->",
      "<!--\n```\n-->\n```\n@AGENTS.md\n```",
      "<!-- ` --> `@AGENTS.md`",
      "`<!--` and `-->`\n\n```\n@AGENTS.md\n```",
      "<!--\n\n@AGENTS.md",
      "    ```\n\n<!-- @AGENTS.md -->",
      "    ```\n\n- item\n\n    ~~~\n    @AGENTS.md\n    ~~~\n",
      "- ```\n  @AGENTS.md\n\nThe item has ended.",
      "@@AGENTS.md",
      "me@AGENTS.md",
      "@AGENTS.md.bak",
      '@"AGENTS.md"',
      `@${agents.replaceAll(sep, "/")}`,
      "@..\\vault\\AGENTS.md",
      "@.",
    ];
    for (const line of lookalikes.flatMap(bothLineEnds)) {
      put(file, line);
      expect([line, outcomes()]).toEqual([line, [["hidden", file]]]);
    }
  });

  test("an import is followed over four files and no further, from the folder of its file", () => {
    const file = put(join(vault, "CLAUDE.md"), "@docs/1.md\n");
    put(join(vault, "docs", "1.md"), "@2.md\n");
    put(join(vault, "docs", "2.md"), "@3.md\n");
    put(join(vault, "docs", "3.md"), "@../AGENTS.md\n");
    expect(outcomes()).toEqual([]);
    put(join(vault, "docs", "3.md"), "@4.md\n");
    put(join(vault, "docs", "4.md"), "@../AGENTS.md\n");
    expect(outcomes()).toEqual([["hidden", file]]);
  });

  test("a file with more imports than one audit follows leaves only itself open", () => {
    const words = Array.from({ length: 1100 }, (_, at) => `@word${at}`).join(" ");
    const file = put(join(vault, "CLAUDE.md"), `${words}\n`);
    expect(outcomes()).toEqual([["undecided", file]]);
    put(join(dirname(vault), "CLAUDE.md"), BLOCK);
    expect(outcomes()).toEqual([]);
  });

  test("files that import each other end the search", () => {
    const file = put(join(vault, "CLAUDE.md"), "@other.md\n@CLAUDE.md\n");
    put(join(vault, "other.md"), "@CLAUDE.md\n@other.md\n");
    expect(outcomes()).toEqual([["hidden", file]]);
  });

  test("an import that is a link or too large leaves the answer open; a folder does not", () => {
    const file = put(join(vault, "CLAUDE.md"), "@other.md\n");
    mkdirSync(join(vault, "other.md"));
    expect(outcomes()).toEqual([["hidden", file]]);
    rmSync(join(vault, "other.md"), { recursive: true });
    symlinkSync(agents, join(vault, "other.md"));
    expect(outcomes()).toEqual([["undecided", file]]);
    rmSync(join(vault, "other.md"));
    put(join(vault, "other.md"), "x".repeat(CLAUDE_CODE_MEMORY_MAX_BYTES + 1));
    expect(outcomes()).toEqual([["undecided", file]]);
    // The setting that turns AGENTS.md off is no proved failure then, and the file says why.
    const settings = put(join(settingsFolder, "settings.json"), setting("claude-md"));
    expect(outcomes()).toEqual([
      ["undecided", settings],
      ["undecided", file],
    ]);
  });

  test("paths follow the rules of the system, a drive letter included", () => {
    const prose =
      "@C:/Mes\\ idées/AGENTS.md @~/a.md @b.md @//host/share/c.md @~other/d.md @C:\\e.md";
    expect(
      claudeCodeImportPaths(prose, { folder: "D:\\vault", home: "C:\\Users\\me", paths: win32 }),
    ).toEqual(["C:\\Mes idées\\AGENTS.md", "C:\\Users\\me\\a.md", "D:\\vault\\b.md"]);
    expect(
      claudeCodeImportPaths("@/a/b.md @c.md", { folder: "/v", home: "/h", paths: posix }),
    ).toEqual(["/a/b.md", "/v/c.md"]);
  });
});

describe("the setting of Claude Code", () => {
  const settings = (): string => join(settingsFolder, "settings.json");

  test("each value decides whether a file without the contract hides AGENTS.md", () => {
    const file = put(join(vault, "CLAUDE.md"), FREE_TEXT);
    const cases: ReadonlyArray<readonly [string, string[][]]> = [
      [setting("claude-md-or-agents-md"), [["hidden", file]]],
      [setting("claude-md-and-agents-md"), []],
      [setting("claude-md-and-agents-md", "agents-md@builtin"), []],
      [setting("claude-md"), [["hidden", settings()]]],
      [setting("managed-only"), [["hidden", settings()]]],
    ];
    for (const [text, expected] of cases) {
      put(settings(), text);
      expect([text, outcomes()]).toEqual([text, expected]);
    }
  });

  test("a CLAUDE.md with the contract is enough for claude-md and not for managed-only", () => {
    put(join(vault, "CLAUDE.md"), "@AGENTS.md\n");
    put(settings(), setting("claude-md"));
    expect(outcomes()).toEqual([]);
    put(settings(), setting("managed-only"));
    expect(outcomes()).toEqual([["hidden", settings()]]);
  });

  test("the reader of AGENTS.md switched off counts as claude-md, whatever the setting says", () => {
    const off = (plugin: string, value: unknown = false): string =>
      JSON.stringify({
        ...(JSON.parse(setting("claude-md-and-agents-md")) as object),
        enabledPlugins: { [plugin]: value },
      });
    for (const plugin of ["cc-plugin-agents-md@builtin", "agents-md@builtin"]) {
      put(settings(), off(plugin));
      expect([plugin, outcomes()]).toEqual([plugin, [["hidden", settings()]]]);
      expect(audit()!.rows[0]!.detail).toContain(`"${plugin}"`);
      const file = put(join(vault, "CLAUDE.md"), "@AGENTS.md\n");
      expect([plugin, outcomes()]).toEqual([plugin, []]);
      rmSync(file);
      put(settings(), off(plugin, true));
      expect([plugin, outcomes()]).toEqual([plugin, []]);
    }
    put(settings(), off("other@builtin"));
    expect(outcomes()).toEqual([]);
  });

  test("with both names of the reader in the settings, the current name decides", () => {
    for (const current of [true, false]) {
      const plugins = {
        "agents-md@builtin": !current,
        "cc-plugin-agents-md@builtin": current,
      };
      put(settings(), JSON.stringify({ enabledPlugins: plugins }));
      expect([current, outcomes()]).toEqual([current, current ? [] : [["hidden", settings()]]]);
    }
  });

  test("settings that cannot be read are said to be so, and the default judges the files", () => {
    const file = put(join(vault, "CLAUDE.md"), FREE_TEXT);
    for (const text of ["{ not json", "[]", setting("another value"), setting(1)]) {
      put(settings(), text);
      expect([text, outcomes()]).toEqual([
        text,
        [
          ["undecided", settings()],
          ["hidden", file],
        ],
      ]);
    }
  });

  test("a file that claudeMdExcludes covers is noted, from each of the three settings files", () => {
    const file = put(join(dirname(vault), "CLAUDE.md"), FREE_TEXT);
    const patterns = [file.replaceAll(sep, "/"), "**/Mes idées/*.md"];
    const places = [
      settings(),
      join(vault, ".claude", "settings.json"),
      join(vault, ".claude", "settings.local.json"),
    ];
    for (const place of places) {
      for (const pattern of patterns) {
        put(place, excluding(pattern, 7));
        expect([place, pattern, outcomes()]).toEqual([place, pattern, [["noted", file]]]);
      }
      put(place, excluding("**/other/CLAUDE.md"));
      expect(outcomes()).toEqual([["hidden", file]]);
    }
  });

  test("an excluded file is not read, so its block shows Claude Code nothing", () => {
    const excluded = put(join(dirname(vault), "CLAUDE.md"), BLOCK);
    const file = put(join(vault, "CLAUDE.md"), FREE_TEXT);
    put(settings(), JSON.stringify({ claudeMdExcludes: [excluded.replaceAll(sep, "/")] }));
    expect(outcomes()).toEqual([
      ["hidden", file],
      ["noted", excluded],
    ]);
  });
});

describe("files the audit does not read", () => {
  test("a link and an unreadable file leave the answer open for every other file", () => {
    const other = put(join(vault, "CLAUDE.local.md"), FREE_TEXT);
    const unread = join(vault, ".claude", "CLAUDE.md");
    mkdirSync(dirname(unread), { recursive: true });
    const makers = [
      () => symlinkSync(agents, unread),
      () => mkdirSync(unread),
      () => put(unread, "x".repeat(CLAUDE_CODE_MEMORY_MAX_BYTES + 1)),
    ];
    for (const make of makers) {
      make();
      expect(audit()!.agentsFileAlone).toBe(false);
      expect(outcomes()).toEqual([
        ["undecided", unread],
        ["undecided", other],
      ]);
      rmSync(unread, { recursive: true });
    }
  });

  test("where Claude Code reads both kinds of files, a link is only noted", () => {
    const linked = join(vault, "CLAUDE.local.md");
    symlinkSync(agents, linked);
    put(join(settingsFolder, "settings.json"), setting("claude-md-and-agents-md"));
    expect(outcomes()).toEqual([["noted", linked]]);
  });
});
