import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
/**
 * Tests for `inline-scan.ts` — the vault walker that finds @o2b markers,
 * dedups against the existing inbox, writes signals, and rewrites the
 * source files.
 */

import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brainDirs } from "../../src/core/brain/paths.ts";
import { DEFAULT_BRAIN_CONFIG_YAML } from "../../src/core/brain/config-template.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { scanInline } from "../../src/core/brain/notes/inline-scan.ts";
import { DECLARED_SKILL_PROPOSALS } from "../../src/core/surface/skill-proposals.ts";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-inline-scan-"));
  const dirs = brainDirs(tmp);
  for (const d of [
    dirs.brain,
    dirs.inbox,
    dirs.processed,
    dirs.preferences,
    dirs.retired,
    dirs.log,
    dirs.snapshots,
  ]) {
    mkdirSync(d, { recursive: true });
  }
  // v0.11.0: scanInline walks only folders listed under
  // `notes.read_paths`. All existing tests use Daily/ as the marker
  // container, so we declare it here once; specific tests that need
  // a different shape override this file.
  atomicWriteFileSync(
    join(dirs.brain, "_brain.yaml"),
    `${DEFAULT_BRAIN_CONFIG_YAML}\nnotes:\n  read_paths:\n    - Daily\n`,
  );
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function writeMd(rel: string, content: string): string {
  const path = join(tmp, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content, "utf8");
  return path;
}

describe("scanInline empty notes.read_paths", () => {
  test("no notes config + no opts.paths -> scanInline does no work", async () => {
    // Override the beforeEach config to drop notes.read_paths entirely.
    atomicWriteFileSync(join(brainDirs(tmp).brain, "_brain.yaml"), DEFAULT_BRAIN_CONFIG_YAML);
    // Plant a marker in Daily/ — old behaviour would find it.
    writeMd("Daily/2026-05-16.md", "@o2b feedback negative topic=should-be-skipped principle=p\n");
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.scanned).toBe(0);
    expect(result.found).toBe(0);
    expect(result.created).toBe(0);
  });

  test("opts.paths still overrides absent config (explicit > config)", async () => {
    atomicWriteFileSync(join(brainDirs(tmp).brain, "_brain.yaml"), DEFAULT_BRAIN_CONFIG_YAML);
    writeMd(
      "Journal/2026-05-16.md",
      "@o2b feedback negative topic=explicit-override principle=p\n",
    );
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      paths: ["Journal"],
      configPath: defaultConfigPath(),
    });
    expect(result.found).toBe(1);
    expect(result.created).toBe(1);
  });

  test("notes.read_paths with multiple entries walks each root", async () => {
    atomicWriteFileSync(
      join(brainDirs(tmp).brain, "_brain.yaml"),
      `${DEFAULT_BRAIN_CONFIG_YAML}\nnotes:\n  read_paths:\n    - Daily\n    - Journal\n`,
    );
    writeMd("Daily/2026-05-16.md", "@o2b feedback negative topic=daily-one principle=p\n");
    writeMd("Journal/2026-05-16.md", "@o2b feedback negative topic=journal-one principle=p\n");
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.found).toBe(2);
    expect(result.created).toBe(2);
  });

  test("read_path that does not exist on disk is skipped silently", async () => {
    atomicWriteFileSync(
      join(brainDirs(tmp).brain, "_brain.yaml"),
      `${DEFAULT_BRAIN_CONFIG_YAML}\nnotes:\n  read_paths:\n    - Daily\n    - Missing\n`,
    );
    writeMd("Daily/2026-05-16.md", "@o2b feedback negative topic=found-here principle=p\n");
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.found).toBe(1);
    expect(result.errors.length).toBe(0);
  });
});

describe("scanInline required operations", () => {
  test("a scan without the skill proposal queue refuses by name and writes nothing", async () => {
    const before =
      "@o2b feedback negative topic=written-first principle=p\n" +
      '@o2b skill name="release check" body="run the suite, then the linter"\n';
    const path = writeMd("Daily/2026-05-16.md", before);
    await expect(
      scanInline(tmp, {
        ...({ agent: "test" } as unknown as Parameters<typeof scanInline>[1]),
        platformDirsEnv: processDirsEnv(),
      }),
    ).rejects.toThrow(/scanInline requires .*skillProposals/);
    expect(readdirSync(brainDirs(tmp).inbox).filter((n) => n.endsWith(".md"))).toEqual([]);
    expect(readFileSync(path, "utf8")).toBe(before);
  });
});

describe("scanInline", () => {
  test("finds an inline marker in Daily/ and creates a signal in inbox/", async () => {
    writeMd(
      "Daily/2026-05-16.md",
      'Note text\n@o2b feedback negative topic=mocking principle="don\'t mock DB"\n',
    );
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.scanned).toBeGreaterThan(0);
    expect(result.found).toBe(1);
    expect(result.created).toBe(1);
    expect(result.deduped).toBe(0);

    const inboxFiles = readdirSync(brainDirs(tmp).inbox).filter((n) => n.endsWith(".md"));
    expect(inboxFiles.length).toBe(1);
    const sig = readFileSync(join(brainDirs(tmp).inbox, inboxFiles[0]!), "utf8");
    expect(sig).toMatch(/^source_type: inline$/m);
    expect(sig).toMatch(/^dedup_hash: /m);
    expect(sig).toMatch(/topic: mocking/);
  });

  test("skips Brain/ when walking (no self-recursion)", async () => {
    // Plant a marker-like line INSIDE Brain/ to confirm we skip it.
    writeFileSync(
      join(brainDirs(tmp).inbox, "sig-fake.md"),
      "---\nkind: brain-signal\n---\n@o2b feedback negative topic=fake principle=x\n",
      "utf8",
    );
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.found).toBe(0);
  });

  test("rewrites the source file to '@o2b✓ [[sig-...]]'", async () => {
    const notePath = writeMd(
      "Daily/2026-05-16.md",
      "@o2b feedback negative topic=rewrite principle=p\n",
    );
    await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    const after = readFileSync(notePath, "utf8");
    expect(after).toMatch(
      /^@o2b✓ \[\[sig-.*-rewrite\]\] feedback negative topic=rewrite principle=p$/m,
    );
  });

  test("names a marker it stored and could not mark because the note changed meanwhile", async () => {
    const principle = "@o2b feedback negative topic=gone principle=p";
    const kept = "@o2b feedback negative topic=kept principle=q";
    const notePath = writeMd("Daily/2026-05-16.md", `${principle}\n${kept}\n`);
    const result = await scanInline(tmp, {
      policy: {
        ...testRulePolicy,
        writeSignal: (...args) => {
          const written = testRulePolicy.writeSignal(...args);
          // The author rewords the first marker while the scan stores it.
          writeFileSync(notePath, `${principle}, reworded\n${kept}\n`);
          return written;
        },
      },
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.created).toBe(2);
    expect(result.errors).toEqual([
      {
        path: notePath,
        message: expect.stringMatching(/^feedback marker at line 1 was stored as sig-/),
      },
    ]);
    const after = readFileSync(notePath, "utf8");
    expect(after).toContain(`${principle}, reworded\n`);
    expect(after).toMatch(/^@o2b✓ \[\[sig-.*-kept\]\]/m);
  });

  test("is idempotent on second run (rewritten markers ignored)", async () => {
    writeMd("Daily/2026-05-16.md", "@o2b feedback negative topic=idemp principle=p\n");
    const first = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(first.created).toBe(1);

    const second = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(second.found).toBe(0);
    expect(second.created).toBe(0);
    expect(second.deduped).toBe(0);
  });

  test("dedups against an existing inbox signal with the same dedup_hash", async () => {
    // First run creates one signal.
    const notePath = writeMd(
      "Daily/2026-05-16.md",
      "@o2b feedback negative topic=dup principle=p\n",
    );
    await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });

    // Restore the marker (simulate user re-pasting).
    writeFileSync(notePath, "@o2b feedback negative topic=dup principle=p\n");

    const second = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(second.found).toBe(1);
    expect(second.created).toBe(0);
    expect(second.deduped).toBe(1);

    // Only one signal on disk.
    const inboxFiles = readdirSync(brainDirs(tmp).inbox).filter((n) => n.endsWith(".md"));
    expect(inboxFiles.length).toBe(1);
  });

  test("--dry-run does not write signals or rewrite files", async () => {
    const notePath = writeMd(
      "Daily/2026-05-16.md",
      "@o2b feedback negative topic=dry principle=p\n",
    );
    const before = readFileSync(notePath, "utf8");
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      dryRun: true,
      configPath: defaultConfigPath(),
    });
    expect(result.found).toBe(1);
    expect(result.created).toBe(0);
    expect(readFileSync(notePath, "utf8")).toBe(before);
    const inboxFiles = readdirSync(brainDirs(tmp).inbox).filter((n) => n.endsWith(".md"));
    expect(inboxFiles.length).toBe(0);
  });

  test("processes a fenced 'o2b' block and writes signal + rewrites info-string", async () => {
    atomicWriteFileSync(
      join(brainDirs(tmp).brain, "_brain.yaml"),
      `${DEFAULT_BRAIN_CONFIG_YAML}\nnotes:\n  read_paths:\n    - Projects\n`,
    );
    const notePath = writeMd(
      "Projects/foo.md",
      [
        "Before",
        "```o2b",
        "kind: feedback",
        "signal: positive",
        "topic: block-test",
        "principle: long form text",
        "```",
        "After",
        "",
      ].join("\n"),
    );
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.created).toBe(1);
    const after = readFileSync(notePath, "utf8");
    expect(after).toMatch(/^```o2b-checked$/m);
    expect(after).toMatch(/^<!-- @o2b✓ \[\[sig-.*-block-test\]\] -->$/m);
  });

  test("--paths narrows the walker to specific subdirs", async () => {
    writeMd("Daily/d.md", "@o2b feedback negative topic=in-daily principle=p\n");
    writeMd("Projects/p.md", "@o2b feedback negative topic=in-projects principle=p\n");
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      paths: ["Daily"],
      configPath: defaultConfigPath(),
    });
    expect(result.created).toBe(1);
    const inboxFiles = readdirSync(brainDirs(tmp).inbox).filter((n) => n.endsWith(".md"));
    const content = inboxFiles.map((f) => readFileSync(join(brainDirs(tmp).inbox, f), "utf8"));
    const joined = content.join("");
    expect(joined).toMatch(/topic: in-daily/);
    expect(joined).not.toMatch(/topic: in-projects/);
  });

  test("--exclude excludes additional directories", async () => {
    writeMd("Daily/d.md", "@o2b feedback negative topic=ok principle=p\n");
    writeMd("Private/p.md", "@o2b feedback negative topic=secret principle=p\n");
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      exclude: ["Private"],
      configPath: defaultConfigPath(),
    });
    expect(result.created).toBe(1);
    const inboxFiles = readdirSync(brainDirs(tmp).inbox).filter((n) => n.endsWith(".md"));
    const joined = inboxFiles
      .map((f) => readFileSync(join(brainDirs(tmp).inbox, f), "utf8"))
      .join("");
    expect(joined).toMatch(/topic: ok/);
    expect(joined).not.toMatch(/topic: secret/);
  });

  test("skips .git and node_modules by default", async () => {
    writeMd(".git/info.md", "@o2b feedback negative topic=git principle=p\n");
    writeMd("node_modules/lib.md", "@o2b feedback negative topic=nm principle=p\n");
    writeMd("Daily/d.md", "@o2b feedback negative topic=visible principle=p\n");
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.created).toBe(1);
  });

  test("skips files larger than 1 MiB", async () => {
    atomicWriteFileSync(
      join(brainDirs(tmp).brain, "_brain.yaml"),
      `${DEFAULT_BRAIN_CONFIG_YAML}\nnotes:\n  read_paths:\n    - Big\n`,
    );
    // Build a marker preceded by 1.5 MiB of filler.
    const filler = "x".repeat(1_500_000);
    writeMd("Big/huge.md", `${filler}\n@o2b feedback negative topic=huge principle=p\n`);
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.found).toBe(0);
    expect(result.errors.some((e) => e.message.includes("too large"))).toBe(true);
  });

  test("ignores loop and set markers: no signal, no rewrite", async () => {
    const notePath = writeMd(
      "Daily/2026-05-16.md",
      [
        "@o2b feedback negative topic=kept principle=p",
        "@o2b loop follow up on the vendor id=vendor",
        "@o2b loop close id=old-loop",
        "@o2b set note=Roadmap field=completion value=65",
        "",
      ].join("\n"),
    );
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    // Only the feedback marker becomes a signal; loop / set are ignored.
    expect(result.found).toBe(1);
    expect(result.created).toBe(1);
    const inboxFiles = readdirSync(brainDirs(tmp).inbox).filter((n) => n.endsWith(".md"));
    expect(inboxFiles.length).toBe(1);
    // Loop / set markers are left verbatim - never annotated with the
    // `@o2b✓` consumed sentinel.
    const after = readFileSync(notePath, "utf8");
    expect(after).toContain("@o2b loop follow up on the vendor id=vendor");
    expect(after).toContain("@o2b loop close id=old-loop");
    expect(after).toContain("@o2b set note=Roadmap field=completion value=65");
    expect(after).not.toMatch(/@o2b✓.*loop/);
    expect(after).not.toMatch(/@o2b✓.*set/);
  });

  test("counts malformed marker attempts without creating signals", async () => {
    writeMd("Daily/bad.md", "@o2b feedback negative topic=missing-principle\n");
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.found).toBe(0);
    expect(result.created).toBe(0);
    expect(result.malformed).toBe(1);
  });

  test("v0.10.9: skips files under .obsidian via shared vault.ignore_paths", async () => {
    // The bootstrap writes DEFAULT_BRAIN_CONFIG_YAML which declares
    // `.obsidian` in `vault.ignore_paths`.
    mkdirSync(join(tmp, ".obsidian", "plugins", "foo"), { recursive: true });
    writeFileSync(
      join(tmp, ".obsidian", "plugins", "foo", "note.md"),
      `@o2b feedback negative topic=obsidian-leak principle="should not be captured"\n`,
      "utf8",
    );
    writeMd("Daily/keep.md", `@o2b feedback negative topic=visible principle=p\n`);
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.created).toBe(1);
    const inbox = readdirSync(brainDirs(tmp).inbox);
    expect(inbox.some((f) => f.includes("obsidian-leak"))).toBe(false);
    expect(inbox.some((f) => f.includes("visible"))).toBe(true);
  });

  test("v0.10.9: hardcoded Brain skip survives an empty vault.ignore_paths declaration", async () => {
    // Operator explicitly empties the policy. Brain/ MUST still be
    // skipped because scan-inline cannot self-reference the derived
    // layer regardless of operator choice.
    atomicWriteFileSync(
      join(brainDirs(tmp).brain, "_brain.yaml"),
      `schema_version: 1\nvault:\n  ignore_paths:\n`,
    );
    writeFileSync(
      join(brainDirs(tmp).brain, "stray.md"),
      `@o2b feedback positive topic=brain-self principle=x\n`,
      "utf8",
    );
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.found).toBe(0);
  });

  test("v0.10.9: hardcoded Brain rule is path-scoped — nested 'Brain' dirs keep being scanned", async () => {
    atomicWriteFileSync(
      join(brainDirs(tmp).brain, "_brain.yaml"),
      `${DEFAULT_BRAIN_CONFIG_YAML}\nnotes:\n  read_paths:\n    - projects\n`,
    );
    // The hard-skip targets `<vault>/Brain` specifically. A project
    // directory like `projects/Brain/notes.md` is unrelated to the
    // derived layer and must still be discoverable by scan-inline.
    writeMd(
      "projects/Brain/notes.md",
      `@o2b feedback negative topic=nested-brain-keep principle=p\n`,
    );
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.created).toBe(1);
    const inbox = readdirSync(brainDirs(tmp).inbox);
    expect(inbox.some((f) => f.includes("nested-brain-keep"))).toBe(true);
  });

  test("v0.10.9: vault.ignore_paths additions are respected", async () => {
    atomicWriteFileSync(
      join(brainDirs(tmp).brain, "_brain.yaml"),
      `schema_version: 1\nvault:\n  ignore_paths:\n    - Drafts\nnotes:\n  read_paths:\n    - Drafts\n    - Daily\n`,
    );
    writeMd("Drafts/x.md", `@o2b feedback negative topic=drafted principle=p\n`);
    writeMd("Daily/d.md", `@o2b feedback negative topic=visible principle=p\n`);
    const result = await scanInline(tmp, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      skillProposals: DECLARED_SKILL_PROPOSALS,
      agent: "test",
      configPath: defaultConfigPath(),
    });
    expect(result.created).toBe(1);
    const inbox = readdirSync(brainDirs(tmp).inbox);
    expect(inbox.some((f) => f.includes("drafted"))).toBe(false);
  });
});
