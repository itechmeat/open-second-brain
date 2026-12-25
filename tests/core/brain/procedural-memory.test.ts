import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import {
  listProceduralMemory,
  markProceduralMemoryUsed,
  reconcileProceduralMemory,
} from "../../../src/core/surface/procedural-memory.ts";
import { proceduralMemoryUsagePath } from "../../../src/core/state/machine-state-paths.ts";

let vault: string;

beforeEach(() => {
  vault = join(
    tmpdir(),
    `o2b-procedural-memory-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(vault, { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("procedural memory reconciler", () => {
  test("parses metadata, updates on source changes, and removes stale entries", () => {
    const roots = seedProceduralSources(vault);

    const first = reconcileProceduralMemory(vault, { roots });
    expect(first.total).toBe(2);
    expect(first.added).toBe(2);

    const listed = listProceduralMemory(vault);
    const skill = listed.find((entry) => entry.kind === "skill");
    expect(skill).toBeDefined();
    expect(skill?.triggers).toContain("release");
    expect(skill?.tags).toContain("ops");

    writeFileSync(
      join(vault, "skills", "release", "SKILL.md"),
      [
        "---",
        "version: 2",
        "triggers: [release, changelog]",
        "tags: [ops, ci]",
        "permissions: [read, write]",
        "source: test-suite",
        "---",
        "# Release Skill",
      ].join("\n") + "\n",
      "utf8",
    );

    const second = reconcileProceduralMemory(vault, { roots });
    expect(second.updated).toBeGreaterThanOrEqual(1);

    rmSync(join(vault, "Brain", "procedures", "proc-release-notes.md"));
    const third = reconcileProceduralMemory(vault, { roots });
    expect(third.removed).toBe(1);
    expect(
      listProceduralMemory(vault).some((entry) =>
        entry.sourcePath.includes("proc-release-notes.md"),
      ),
    ).toBe(false);
  });

  test("a root that holds a folder of the fixed core gives no entry of it, nor does such a root", () => {
    mkdirSync(join(vault, "Brain"));
    for (const dir of ["runbooks/.ssh", "runbooks/web", ".Aws"]) {
      mkdirSync(join(vault, dir), { recursive: true });
      writeFileSync(join(vault, dir, "runbook.md"), "# Runbook\n", "utf8");
    }
    symlinkSync(join(vault, "runbooks", ".ssh"), join(vault, "playbooks"), "junction");
    reconcileProceduralMemory(vault, {
      roots: ["runbooks", ".Aws", "playbooks"].map((root) => join(vault, root)),
    });
    expect(listProceduralMemory(vault).map((entry) => entry.sourcePath)).toEqual([
      "runbooks/web/runbook.md",
    ]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a root that may not be read costs its own entries alone", () => {
    mkdirSync(join(vault, "Brain"));
    for (const dir of ["skills", "runbooks"]) mkdirSync(join(vault, dir));
    writeFileSync(join(vault, "runbooks", "runbook.md"), "# Runbook\n", "utf8");
    chmodSync(join(vault, "skills"), 0o000);
    try {
      reconcileProceduralMemory(vault, {
        roots: ["skills", "runbooks"].map((root) => join(vault, root)),
      });
    } finally {
      chmodSync(join(vault, "skills"), 0o755);
    }
    expect(listProceduralMemory(vault).map((entry) => entry.sourcePath)).toEqual([
      "runbooks/runbook.md",
    ]);
  });

  test("usage tracking updates sidecar/index without rewriting source files", () => {
    const roots = seedProceduralSources(vault);
    reconcileProceduralMemory(vault, { roots });

    const sourcePath = join(vault, "skills", "release", "SKILL.md");
    const beforeSource = readFileSync(sourcePath, "utf8");
    const beforeStat = statSync(sourcePath).mtimeMs;

    const entry = listProceduralMemory(vault).find((item) => item.kind === "skill");
    expect(entry).toBeDefined();

    const updated = markProceduralMemoryUsed(vault, entry!.id, new Date("2026-06-01T15:00:00Z"));
    expect(updated?.usedCount).toBe(1);
    expect(updated?.lastUsedAt).toBe("2026-06-01T15:00:00.000Z");

    const afterSource = readFileSync(sourcePath, "utf8");
    const afterStat = statSync(sourcePath).mtimeMs;
    expect(afterSource).toBe(beforeSource);
    expect(afterStat).toBe(beforeStat);

    const usage = readFileSync(proceduralMemoryUsagePath(vault), "utf8");
    expect(usage).toContain(entry!.id);
  });
});

function seedProceduralSources(vaultPath: string): string[] {
  const proceduresDir = join(vaultPath, "Brain", "procedures");
  const skillsDir = join(vaultPath, "skills", "release");
  mkdirSync(proceduresDir, { recursive: true });
  mkdirSync(skillsDir, { recursive: true });

  writeFileSync(
    join(proceduresDir, "proc-release-notes.md"),
    [
      "---",
      "kind: brain-procedure",
      "tags: [docs, release]",
      "triggers: [release]",
      "---",
      "# Release notes procedure",
    ].join("\n") + "\n",
    "utf8",
  );

  writeFileSync(
    join(skillsDir, "SKILL.md"),
    [
      "---",
      "version: 1",
      "triggers: [release]",
      "tags: [ops]",
      "permissions: [read]",
      "source: test-suite",
      "---",
      "# Release Skill",
    ].join("\n") + "\n",
    "utf8",
  );

  return [join(vaultPath, "Brain", "procedures"), join(vaultPath, "skills")];
}
