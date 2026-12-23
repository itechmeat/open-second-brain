/**
 * What a page writer does with the fields a page holds, where keeping them
 * whole is not the answer: a field that belonged to the text now replaced,
 * a value the writer owns, a page that cannot be read, a vault whose schema
 * pack cannot be read, and the brain an operation is given.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { openNotes } from "../../../src/core/brain/notes/index.ts";
import { openPortability } from "../../../src/core/brain/portability/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { retiredPageKeys } from "../../../src/core/paths/index.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { distillSource } from "../../../src/core/sources/distill/distill-source.ts";
import { ingestSource } from "../../../src/core/sources/ingest/ingest.ts";
import { writeResearchReport } from "../../../src/core/sources/research/research.ts";
import {
  keepHeldFields,
  keepHeldFieldsInText,
  parseFrontmatter,
  writeFrontmatterAtomic,
} from "../../../src/core/vault.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { testPortabilityPolicy } from "../../helpers/portability-policy.ts";
import { testMarkerGrammar, testRulePolicy } from "../../helpers/rule-policy.ts";
import { makeTwoBrains } from "../../helpers/two-brains.ts";
import { makeLaneEnv, type LaneEnv } from "./fixtures/lane-env.ts";

const { importVaultGraph } = await openPortability().groups("graph");
const { wouldRewritePreference, writePreference } = await openRules().groups("preferences");

const NOW = new Date("2026-11-07T12:00:00Z");
const NOTE = "Articles/a.md";

let lane: LaneEnv | null = null;
afterEach(() => {
  lane?.cleanup();
  lane = null;
});

function legacyVault(): string {
  lane = makeLaneEnv("legacy");
  return lane.vault;
}

function page(vault: string, rel: string, text: string): string {
  const path = join(vault, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

describe("the fields a render keeps", () => {
  test("a key named like an inherited property stays", () => {
    const held = { constructor: "someone" };
    expect(keepHeldFields(held, { kind: "x" })).toEqual({ kind: "x", ...held });
    expect(keepHeldFieldsInText(held, "---\nkind: x\n---\n\nBody.\n")).toContain(
      "\nconstructor: someone\n",
    );
  });

  test("a `tags` the writer renders as a count is its own value", () => {
    expect(keepHeldFields({ tags: "3", house_key: "kept" }, { tags: 4 })).toEqual({
      tags: 4,
      house_key: "kept",
    });
  });
});

describe("a page rendered anew after its validity window was closed", () => {
  const options = (now: Date) => ({
    ...testMarkerGrammar,
    policy: testRulePolicy,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    agent: "tester",
    now,
    platformDirsEnv: processDirsEnv(),
  });
  const writers: ReadonlyArray<readonly [string, (vault: string) => string]> = [
    [
      "ingest",
      (vault) => {
        const input = {
          sourcePath: NOTE,
          summary: "A summary.",
          extraction: { entities: [], relations: [] },
        };
        return ingestSource(vault, input, SNAPSHOT_GATE, options(NOW)).summaryPath;
      },
    ],
    [
      "distill",
      (vault) =>
        distillSource(vault, { sourcePath: NOTE, claims: [{ text: "A claim." }] }, options(NOW))
          .distillationPath,
    ],
    [
      "research",
      (vault) =>
        writeResearchReport(
          vault,
          {
            title: "Restaking risk",
            sources: [NOTE],
            findings: [{ statement: "Slashing compounds", sources: [NOTE] }],
          },
          { agent: "@t", now: NOW },
        ).reportPath,
    ],
  ];
  test.each(writers)("%s drops the end of the window with its successor", (_name, write) => {
    const vault = legacyVault();
    page(vault, NOTE, "# A\n\nSlashing. ^p1\n");
    const path = join(vault, write(vault));
    const [meta, body] = parseFrontmatter(path);
    const closed = { superseded_by: "[[b]]", valid_until: "2026-11-01", house_key: "kept" };
    writeFrontmatterAtomic(path, { ...meta, ...closed }, body, { overwrite: true });
    write(vault);
    const [next] = parseFrontmatter(path);
    expect(next["house_key"]).toBe("kept");
    expect(next["superseded_by"]).toBeUndefined();
    expect(next["valid_until"]).toBeUndefined();
  });
});

test("an end still ahead on a live page stays when the page is rendered anew", () => {
  expect(retiredPageKeys({ valid_until: "2999-01-01" }, NOW)).not.toContain("valid_until");
  for (const held of [
    { valid_until: "2026-11-01" },
    { valid_until: "2999-01-01", superseded_by: "[[b]]" },
    { valid_until: "2999-01-01", _status: "tombstoned" },
  ]) {
    expect(retiredPageKeys(held, NOW)).toContain("valid_until");
  }
});

describe("a graph import that overwrites", () => {
  const overwrite = (vault: string, relations: Record<string, string[]>) =>
    importVaultGraph(
      vault,
      { nodes: [{ path: NOTE, title: "New", links: ["b"], relations }] },
      {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
        mode: "overwrite",
      },
    );

  test("leaves block text, nested values and comments as written", () => {
    const vault = legacyVault();
    const own = [
      "# a remark",
      "summary: |",
      "  first line",
      "  second line",
      "address:",
      "  city: Paris",
    ].join("\n");
    const path = page(vault, NOTE, `---\ntitle: Old\n${own}\nrelated: "[[gone]]"\n---\n\nOld.\n`);
    expect(overwrite(vault, {}).overwritten).toEqual([NOTE]);
    const text = readFileSync(path, "utf8");
    expect(text).toContain(`\n${own}\n`);
    expect(text).toContain("title: New");
    expect(text).toContain("[[b]]");
    expect(text).not.toContain("gone");
    expect(text).not.toContain("Old.");
  });

  test("a relation named like a field the page holds does not replace it", () => {
    const vault = legacyVault();
    const path = page(vault, NOTE, "---\ntitle: Old\nvisibility: private\n---\n\nOld.\n");
    overwrite(vault, { visibility: ["held"], related: ["c"] });
    const [meta, body] = parseFrontmatter(path);
    expect(meta["visibility"]).toBe("private");
    expect(JSON.stringify(meta["related"])).toContain("c");
    // What it names is still linked.
    expect(body).toContain("[[held]]");
  });

  test.each([true, false])(
    "a relation name no field can have is a link (page there: %p)",
    (there) => {
      const vault = legacyVault();
      const path = join(vault, NOTE);
      if (there) page(vault, NOTE, "---\ntitle: Old\n---\n\nOld.\n");
      const { created, overwritten } = overwrite(vault, { "see also": ["d"], "part of": ["d"] });
      expect([...created, ...overwritten]).toEqual([NOTE]);
      expect(readFileSync(path, "utf8").split("[[d]]")).toHaveLength(2);
    },
  );
});

test("a persona whose added field names a private page is refused and stays as it was", async () => {
  const vault = legacyVault();
  const { setPersona } = await openNotes().groups("session");
  setPersona(vault, { slug: "legal", lens: "law", prompt: "Read as a lawyer." });
  page(vault, "Articles/reserved.md", "---\nvisibility: private\n---\n\nText.\n");
  const path = join(vault, "Brain", "personas", "legal.md");
  const [meta, body] = parseFrontmatter(path);
  writeFrontmatterAtomic(path, { ...meta, basis: "[[Articles/reserved]]" }, body, {
    overwrite: true,
  });
  const before = readFileSync(path, "utf8");
  expect(() =>
    setPersona(vault, { slug: "legal", lens: "law", prompt: "Read as a judge." }),
  ).toThrow("persona legal is private");
  expect(readFileSync(path, "utf8")).toBe(before);
});

describe("a preference written again", () => {
  const input = {
    slug: "tabs",
    topic: "tabs",
    principle: "Use tabs.",
    created_at: "2026-05-01T00:00:00Z",
    unconfirmed_until: "2026-05-08T00:00:00Z",
    status: "confirmed",
    evidenced_by: [],
  } as const;

  test("in a vault whose schema pack cannot be read keeps the person's fields only", () => {
    const vault = legacyVault();
    const policy = {
      ...testRulePolicy,
      loadSchemaPack: () => {
        throw new Error("no pack");
      },
    };
    const options = { policy, platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() };
    const { path } = writePreference(vault, input, options);
    const [meta, body] = parseFrontmatter(path);
    // `_retired_by` is the framework's, and an active rule renders none.
    const held = { _retired_by: "[[old]]", house_key: "kept" };
    writeFrontmatterAtomic(path, { ...meta, ...held }, body, { overwrite: true });
    writePreference(vault, { ...input, principle: "Use spaces." }, { ...options, overwrite: true });
    const [next] = parseFrontmatter(path);
    expect(next["principle"]).toBe("Use spaces.");
    expect(next["house_key"]).toBe("kept");
    expect(next["_retired_by"]).toBeUndefined();
    // The planning walk judges by the same fields, so it plans no second write.
    expect(
      wouldRewritePreference(
        vault,
        { ...input, principle: "Use spaces." },
        processDirsEnv(),
        defaultConfigPath(),
        policy,
      ),
    ).toBe(false);
  });

  test("is judged by the brain it is given, not the one the environment names", () => {
    const two = makeTwoBrains();
    try {
      const { vault, configPath } = two.given;
      const platformDirsEnv = processDirsEnv();
      writePreference(vault, input, { policy: testRulePolicy, platformDirsEnv, configPath });
      const rewrites = (principle: string) =>
        wouldRewritePreference(
          vault,
          { ...input, principle },
          platformDirsEnv,
          configPath,
          testRulePolicy,
        );
      expect(rewrites("Use tabs.")).toBe(false);
      expect(rewrites("Use spaces.")).toBe(true);
    } finally {
      two.cleanup();
    }
  });
});
