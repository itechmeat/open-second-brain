import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Unit tests for `readVaultInstructionFile` - reads a vault-root
 * user-authored instruction file (default `VAULT.md`) and returns
 * its content plus a vault-relative path. `brain_context` consumes
 * this so agents see operator-curated context alongside the
 * preference-derived active block.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readVaultInstructionFile } from "../../../src/core/brain/vault-instruction-file.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";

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
