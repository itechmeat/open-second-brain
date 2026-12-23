import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Tests for `note-title-resolver.ts` - the fail-closed marker-target
 * resolver used by the `set` write-back marker (Task 5, today-operator-
 * surface). Mirrors the config + `read_paths` fixture pattern used by
 * `tests/core/brain.inline-scan.test.ts`.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, parse, relative } from "node:path";

import { brainDirs } from "../../../src/core/brain/paths.ts";
import { DEFAULT_BRAIN_CONFIG_YAML } from "../../../src/core/brain/config-template.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { NoteTitleResolutionError } from "../../../src/core/paths/index.ts";
import {
  resolveNoteTarget,
  resolveVaultNotePath,
  withoutVaultDrive,
} from "../../../src/core/brain/notes/note-title-resolver.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-note-title-resolver-"));
  const dirs = brainDirs(vault);
  for (const d of [dirs.brain, dirs.log]) {
    mkdirSync(d, { recursive: true });
  }
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function writeConfig(extra: string): void {
  atomicWriteFileSync(
    join(brainDirs(vault).brain, "_brain.yaml"),
    `${DEFAULT_BRAIN_CONFIG_YAML}${extra}`,
  );
}

function writeMd(rel: string, content = "hello\n"): string {
  const path = join(vault, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content, "utf8");
  return path;
}

describe("resolveNoteTarget - path-target delegation", () => {
  beforeEach(() => {
    writeConfig("\nnotes:\n  read_paths:\n    - Daily\n");
  });

  test("existing vault-relative path resolves as-is", () => {
    writeMd("Daily/2026-07-17.md");
    expect(
      resolveNoteTarget(
        vault,
        "Daily/2026-07-17.md",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      ),
    ).toBe("Daily/2026-07-17.md");
  });

  test("missing .md extension is appended before delegation", () => {
    writeMd("Daily/2026-07-17.md");
    expect(
      resolveNoteTarget(
        vault,
        "Daily/2026-07-17",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      ),
    ).toBe("Daily/2026-07-17.md");
  });

  test("wikilink-wrapped path target resolves the same way", () => {
    writeMd("Daily/2026-07-17.md");
    expect(
      resolveNoteTarget(
        vault,
        "[[Daily/2026-07-17]]",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      ),
    ).toBe("Daily/2026-07-17.md");
  });

  test("nonexistent path target throws a typed path_not_found error", () => {
    let caught: unknown;
    try {
      resolveNoteTarget(
        vault,
        "Daily/does-not-exist.md",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NoteTitleResolutionError);
    expect((caught as NoteTitleResolutionError).code).toBe("path_not_found");
  });

  test("path traversal outside the vault throws path_not_found, never escapes", () => {
    let caught: unknown;
    try {
      resolveNoteTarget(
        vault,
        "../outside.md",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NoteTitleResolutionError);
    expect((caught as NoteTitleResolutionError).code).toBe("path_not_found");
  });
});

describe("resolveNoteTarget - Obsidian-style title resolution", () => {
  beforeEach(() => {
    writeConfig("\nnotes:\n  read_paths:\n    - Daily\n    - Journal\n");
  });

  test("unique basename match across configured note paths resolves to its path", () => {
    writeMd("Daily/Project Kickoff.md");
    expect(
      resolveNoteTarget(
        vault,
        "Project Kickoff",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      ),
    ).toBe("Daily/Project Kickoff.md");
  });

  test("bare target matches the same as a wikilink-wrapped target", () => {
    writeMd("Journal/Weekly Review.md");
    expect(
      resolveNoteTarget(
        vault,
        "[[Weekly Review]]",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      ),
    ).toBe("Journal/Weekly Review.md");
  });

  test("wikilink alias and anchor decoration are stripped before matching", () => {
    writeMd("Daily/Weekly Review.md");
    expect(
      resolveNoteTarget(
        vault,
        "[[Weekly Review#Section|Display Text]]",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      ),
    ).toBe("Daily/Weekly Review.md");
  });

  test("zero matches throws a typed not_found error", () => {
    let caught: unknown;
    try {
      resolveNoteTarget(
        vault,
        "No Such Note",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NoteTitleResolutionError);
    expect((caught as NoteTitleResolutionError).code).toBe("not_found");
  });

  test("ambiguous match throws a typed error listing sorted candidates, never a guess", () => {
    writeMd("Journal/Weekly Review.md");
    writeMd("Daily/Weekly Review.md");
    let caught: unknown;
    try {
      resolveNoteTarget(
        vault,
        "Weekly Review",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NoteTitleResolutionError);
    const error = caught as NoteTitleResolutionError;
    expect(error.code).toBe("ambiguous");
    expect(error.candidates).toEqual(["Daily/Weekly Review.md", "Journal/Weekly Review.md"]);
  });

  test("empty target throws a typed empty_target error", () => {
    let caught: unknown;
    try {
      resolveNoteTarget(vault, "   ", processDirsEnv(), defaultConfigPath(), testRulePolicy);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NoteTitleResolutionError);
    expect((caught as NoteTitleResolutionError).code).toBe("empty_target");
  });

  test("empty bracket pair is not a recognised wikilink form - treated as literal text, not_found", () => {
    // Mirrors the rest of the codebase's wikilink grammar (see
    // `ANCHORED_WIKILINK_RE` / `parseWikilink`): an empty `[[]]` body
    // does not satisfy the non-empty-content wikilink pattern, so it
    // falls through as bare text rather than unwrapping to "".
    let caught: unknown;
    try {
      resolveNoteTarget(vault, "[[]]", processDirsEnv(), defaultConfigPath(), testRulePolicy);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NoteTitleResolutionError);
    expect((caught as NoteTitleResolutionError).code).toBe("not_found");
  });

  test("ignore-path exclusion drops matches under an excluded subtree", () => {
    // Self-contained config (mirrors the note-walk test): DEFAULT_BRAIN_CONFIG_YAML
    // already defines a top-level `vault:` block, so appending a second one via
    // writeConfig would make this fixture parser-dependent. Write the whole
    // document once with the single `vault:` block we want under test.
    atomicWriteFileSync(
      join(brainDirs(vault).brain, "_brain.yaml"),
      "schema_version: 1\nnotes:\n  read_paths:\n    - Daily\nvault:\n  ignore_paths:\n    - Daily/Archive\n",
    );
    writeMd("Daily/Archive/Old Note.md");
    let caught: unknown;
    try {
      resolveNoteTarget(vault, "Old Note", processDirsEnv(), defaultConfigPath(), testRulePolicy);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NoteTitleResolutionError);
    expect((caught as NoteTitleResolutionError).code).toBe("not_found");
  });

  test("a note outside every configured read path is not matched", () => {
    writeMd("Elsewhere/Stray Note.md");
    let caught: unknown;
    try {
      resolveNoteTarget(vault, "Stray Note", processDirsEnv(), defaultConfigPath(), testRulePolicy);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NoteTitleResolutionError);
    expect((caught as NoteTitleResolutionError).code).toBe("not_found");
  });

  test("no configured read_paths at all yields a not_found error, never a crash", () => {
    writeConfig("");
    writeMd("Daily/Weekly Review.md");
    let caught: unknown;
    try {
      resolveNoteTarget(
        vault,
        "Weekly Review",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NoteTitleResolutionError);
    expect((caught as NoteTitleResolutionError).code).toBe("not_found");
  });
});

describe("a vault root that is not absolute", () => {
  test("is refused as the caller's fault, never read against the working folder", () => {
    writeMd("Daily/a.md");
    for (const root of ["", " ", relative(process.cwd(), vault) || "."]) {
      if (isAbsolute(root)) continue; // Windows: the temporary folder is on another drive
      expect(() => resolveVaultNotePath(root, "Daily/a.md")).toThrow(RangeError);
      for (const target of ["Daily/a.md", "a", "[[a]]"]) {
        expect(() =>
          resolveNoteTarget(root, target, processDirsEnv(), defaultConfigPath(), testRulePolicy),
        ).toThrow(RangeError);
      }
    }
  });
});

describe("an absolute vault root that does not exist", () => {
  test("holds no note, so each kind of target is refused with its own code", () => {
    const codeOf = (target: string): unknown => {
      const root = join(vault, "missing");
      try {
        return resolveNoteTarget(
          root,
          target,
          processDirsEnv(),
          defaultConfigPath(),
          testRulePolicy,
        );
      } catch (error) {
        return error instanceof NoteTitleResolutionError ? error.code : error;
      }
    };
    expect([codeOf("Daily/a.md"), codeOf("a"), codeOf("[[a]]")]).toEqual([
      "path_not_found",
      "not_found",
      "not_found",
    ]);
  });
});

describe("a drive-relative note path", () => {
  const VAULT = "C:\\vault";

  test("loses a prefix that names the drive of the vault, in either case", () => {
    expect(withoutVaultDrive(VAULT, "C:notes/a.md")).toBe("notes/a.md");
    expect(withoutVaultDrive(VAULT, "c:notes\\a.md")).toBe("notes\\a.md");
  });

  test("is refused with the message of a path outside the vault on another drive", () => {
    for (const root of [VAULT, "\\\\server\\share\\vault"]) {
      expect(() => withoutVaultDrive(root, "D:notes/a.md")).toThrow(
        "note path resolves outside the vault: D:notes/a.md",
      );
    }
  });

  test("leaves every other path as it is", () => {
    for (const path of ["notes/a.md", "C:\\vault\\a.md", "notes/C:a.md"]) {
      expect(withoutVaultDrive(VAULT, path)).toBe(path);
    }
  });

  test.skipIf(process.platform !== "win32")("resolves inside the vault on Windows", () => {
    writeMd("notes/a.md");
    const drive = parse(vault).root.slice(0, 2);
    const inside = resolveVaultNotePath(vault, "notes/a.md");
    expect(resolveVaultNotePath(vault, `${drive}notes/a.md`)).toBe(inside);
    const other = drive.toUpperCase() === "D:" ? "E:" : "D:";
    expect(() => resolveVaultNotePath(vault, `${other}notes/a.md`)).toThrow(
      `note path resolves outside the vault: ${other}notes/a.md`,
    );
  });

  test.skipIf(process.platform === "win32")("is an ordinary file name elsewhere", () => {
    writeMd("C:a.md");
    expect(resolveVaultNotePath(vault, "C:a.md")).toBe(
      join(resolveVaultNotePath(vault, "."), "C:a.md"),
    );
  });
});
