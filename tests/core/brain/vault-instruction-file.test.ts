import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Unit tests for `readVaultInstructionFile` - reads a vault-root
 * user-authored instruction file (default `VAULT.md`) and returns
 * its content plus a vault-relative path. `brain_context` consumes
 * this so agents see operator-curated context alongside the
 * preference-derived active block.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  PURPOSE_MAX,
  purposeLine,
  readVaultInstructionFile,
  readVaultPurpose,
} from "../../../src/core/brain/vault-instruction-file.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { astralLetters, codePointsMatching } from "../../helpers/unicode-samples.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-vault-instruction-"));
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

/**
 * An instruction file that EXISTS and cannot be read used to answer
 * `null`, which is the same answer a vault with no instruction file
 * gives - so `brain_context` dropped the field and the operator was told
 * nothing. Absence and failure are different answers.
 */
describe("readVaultInstructionFile - an unreadable file is a failure, not an absence", () => {
  // chmod cannot make a file unreadable to root, nor on Windows.
  test.skipIf(CHMOD_CANNOT_DENY)("throws naming the path and the reason", () => {
    const path = join(vault, "VAULT.md");
    writeFileSync(path, "# Vault\n");
    chmodSync(path, 0o000);
    try {
      let thrown: unknown;
      try {
        readVaultInstructionFile(vault, defaultConfigPath());
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toContain(path);
      expect((thrown as Error).message.toLowerCase()).toContain("permission denied");
    } finally {
      chmodSync(path, 0o600);
    }
  });
});

describe("readVaultInstructionFile - default name", () => {
  test("returns null when VAULT.md is absent", () => {
    const r = readVaultInstructionFile(vault, defaultConfigPath());
    expect(r).toBeNull();
  });

  test("reads VAULT.md content with line count and vault-relative path", () => {
    const body = "# Vault\n\nI work on X.\nDeadlines matter.\n";
    writeFileSync(join(vault, "VAULT.md"), body);
    const r = readVaultInstructionFile(vault, defaultConfigPath());
    expect(r).not.toBeNull();
    expect(r!.content).toBe(body);
    expect(r!.path).toBe("VAULT.md");
    expect(r!.lines).toBe(4);
  });
});

describe("readVaultInstructionFile - what is no regular file", () => {
  // A read of a pipe waits for a writer: whoever asked would never be answered.
  test.skipIf(process.platform === "win32")("a pipe is no file, and nobody opens it", () => {
    execFileSync("mkfifo", [join(vault, "VAULT.md")]);
    const asked: string[] = [];
    const readable = (rel: string): boolean => asked.push(rel) < 0;
    const reach = { readable, shown: (text: string) => text };
    expect(readVaultInstructionFile(vault, defaultConfigPath(), undefined, reach)).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe("readVaultInstructionFile - configurable name", () => {
  test("reads GUIDE.md when caller passes name override", () => {
    writeFileSync(join(vault, "GUIDE.md"), "# Custom\n");
    const r = readVaultInstructionFile(vault, defaultConfigPath(), "GUIDE.md");
    expect(r).not.toBeNull();
    expect(r!.path).toBe("GUIDE.md");
  });

  test("returns null for an override pointing at a nonexistent file", () => {
    const r = readVaultInstructionFile(vault, defaultConfigPath(), "MISSING.md");
    expect(r).toBeNull();
  });

  test("rejects absolute-path override with an error", () => {
    expect(() => readVaultInstructionFile(vault, defaultConfigPath(), "/etc/passwd")).toThrow();
  });

  test("rejects relative path with .. traversal", () => {
    expect(() => readVaultInstructionFile(vault, defaultConfigPath(), "../leak.md")).toThrow();
  });

  test("rejects empty override", () => {
    expect(() => readVaultInstructionFile(vault, defaultConfigPath(), "")).toThrow();
  });
});

describe("readVaultInstructionFile - shape", () => {
  test("frozen result object", () => {
    writeFileSync(join(vault, "VAULT.md"), "single line");
    const r = readVaultInstructionFile(vault, defaultConfigPath());
    expect(Object.isFrozen(r!)).toBe(true);
  });

  test("counts newlines correctly for trailing-newline file", () => {
    writeFileSync(join(vault, "VAULT.md"), "line one\nline two\n");
    const r = readVaultInstructionFile(vault, defaultConfigPath());
    expect(r!.lines).toBe(2);
  });

  test("counts newlines correctly for no-trailing-newline file", () => {
    writeFileSync(join(vault, "VAULT.md"), "line one\nline two");
    const r = readVaultInstructionFile(vault, defaultConfigPath());
    expect(r!.lines).toBe(2);
  });

  test("empty file is treated as zero lines", () => {
    writeFileSync(join(vault, "VAULT.md"), "");
    const r = readVaultInstructionFile(vault, defaultConfigPath());
    expect(r!.lines).toBe(0);
    expect(r!.content).toBe("");
  });
});

describe("readVaultPurpose", () => {
  const read = (text: string): string | null => {
    writeFileSync(join(vault, "VAULT.md"), text);
    return readVaultPurpose(vault, defaultConfigPath());
  };

  test("gives the field as it is written, whatever ends the lines", () => {
    expect(read("---\npurpose: Trips and costs\n---\n")).toBe("Trips and costs");
    expect(read("\uFEFF---\r\npurpose: Trips and costs\r\n---\r\n")).toBe("Trips and costs");
  });

  test("a file without the field, a list and a missing file have none", () => {
    expect(readVaultPurpose(vault, defaultConfigPath())).toBeNull();
    expect(read("# Vault\n")).toBeNull();
    expect(read("---\npurpose: [Trips, Costs]\n---\n")).toBeNull();
  });
});

describe("purposeLine", () => {
  test("300 characters with line breaks and controls become one line cut at a word", () => {
    const raw = "Trips\r\nand\u0007 costs\u2028 ".repeat(20).slice(0, 300);
    const line = purposeLine(raw)!;
    expect(raw).toHaveLength(300);
    expect(line).toBe(`${"Trips and costs ".repeat(6)}Trips and`);
    expect(line).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}]/u);
  });

  test("every character that is not seen goes, those that turn the direction of text included", () => {
    const marks = [
      ...codePointsMatching(/\p{Bidi_Control}/u, 11),
      ...codePointsMatching(/\p{Default_Ignorable_Code_Point}/u, 60),
      String.fromCodePoint(0xe0041),
      "\ufff9\ufffa\ufffb",
    ];
    expect(purposeLine(`Tr${marks.join("")}ips`)).toBe("Trips");
    expect(purposeLine(marks.join(" "))).toBeNull();
  });

  test("a line end that is a control character separates words", () => {
    expect(purposeLine("Trips\u0085and\u2028costs")).toBe("Trips and costs");
  });

  test("the cut falls at the last word that is whole inside the limit", () => {
    const fits = `${"a".repeat(PURPOSE_MAX - 4)} bcd`;
    expect(PURPOSE_MAX).toBe(110);
    expect(purposeLine(fits)).toBe(fits);
    expect(purposeLine(`${fits} e`)).toBe(fits);
    expect(purposeLine(`${fits}e`)).toBe("a".repeat(PURPOSE_MAX - 4));
  });

  test("a word longer than the limit is cut without splitting a letter of two units", () => {
    const [letter] = astralLetters(1);
    expect(purposeLine(letter!.repeat(100))).toBe(letter!.repeat(PURPOSE_MAX / 2));
    expect(purposeLine(`a${letter!.repeat(100)}`)).toBe(`a${letter!.repeat(PURPOSE_MAX / 2 - 1)}`);
  });

  test("a cut at a word never leaves the placeholder of a private region alone", () => {
    const shown = purposeLine(`***PRIVATE*** ${"x".repeat(200)}`)!;
    expect(shown).toBe(`***PRIVATE*** ${"x".repeat(PURPOSE_MAX - "***PRIVATE*** ".length)}`);
    expect(purposeLine(`***PRIVATE*** Trips ${"x".repeat(200)}`)).toBe("***PRIVATE*** Trips");
  });

  test("the text is shown to the caller as one line and before the cut", () => {
    const long = "x".repeat(200);
    expect(purposeLine(`in\n${long} by year`, (line) => line.replace(`in ${long}`, "there"))).toBe(
      "there by year",
    );
  });

  test("a line that names a place of the host and held unseen characters is no purpose", () => {
    const line = (raw: string) =>
      purposeLine(
        raw,
        (text) => text.replace("/srv/vault", "<vault>"),
        (text) => text.includes("/srv/vault"),
      );
    expect(line("Trips in /srv\u200b/vault")).toBeNull();
    expect(line("Trips in /srv/vault")).toBe("Trips in <vault>");
    expect(line("Tr\u200bips")).toBe("Trips");
  });

  test.each([
    ["nothing", ""],
    ["white space and controls", " \t\n\u0000 "],
    ["the mark of a folded block", ">"],
    ["the mark of a literal block with its options", "|2-"],
    ["the placeholder of a private region", "***PRIVATE***"],
    ["two placeholders", "***PRIVATE*** ***PRIVATE***"],
  ])("%s is no purpose", (_, raw) => {
    expect(purposeLine(raw)).toBeNull();
  });

  test("a text that only begins like the mark of a block is one", () => {
    expect(purposeLine("> Trips")).toBe("> Trips");
  });
});
