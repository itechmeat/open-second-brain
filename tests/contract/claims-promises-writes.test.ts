/**
 * The write-side promises 4 to 6 of the claims contract page, exercised
 * through the door of `core/claims` only: controlled label and attribute
 * vocabulary, previewed schema changes, and vault isolation including
 * the bounded memos' eviction case.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openClaims } from "../../src/core/claims/index.ts";
import type { SchemaMutation } from "../../src/core/claims/index.ts";
import { readLabels } from "../../src/core/text/index.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { governWritePath, writeSharedSettingEntries } from "../helpers/policy-capabilities.ts";

const {
  AttributeVocabularyError,
  LabelVocabularyError,
  appendClaimEvent,
  applySchemaAdminMutations,
  assignNoteAttribute,
  assignNoteLabel,
  buildEntityIndex,
  deriveEntityLexicon,
  entityLexicalAliasCandidates,
  getEntity,
  listEntities,
  loadSchemaPack,
  previewSchemaMutations,
  readAttributes,
  readClaimEvents,
  recordDeadEnd,
  resolveEntityLexicon,
  resolvePersonDerivedIndex,
  upsertEntity,
  writeEntityLexicon,
} = await openClaims().groups(
  "attributes",
  "deadEnds",
  "entities",
  "entityIndex",
  "entityLexicon",
  "labels",
  "ledger",
  "schemaAdmin",
  "schemaPack",
);

const mkTemp = tempDirs();

/** A preference type the vault pack does not declare, and one of its aliases. */
const PREVIEW_PREFERENCE_TYPE = "decision";
const PREVIEW_PREFERENCE_ALIAS = "choice";

function configText(extra: ReadonlyArray<string> = []): string {
  return (
    [
      "schema_version: 1",
      "schema:",
      "  preference_types: [research]",
      "  page_types: [paper]",
      "  attributes:",
      "    - paper.status=reading status, e.g. queued or finished",
      "  labels:",
      "    - priority=low",
      "    - priority=high",
      "    - sensitivity=public",
      "    - sensitivity=private",
      ...extra,
    ].join("\n") + "\n"
  );
}

function vaultWithSchema(
  prefix: string,
  opts: { readonly extraConfig?: ReadonlyArray<string>; readonly note?: string } = {},
): string {
  const root = mkTemp(prefix);
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Brain", "entities"), { recursive: true });
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(join(vault, "Brain", "_brain.yaml"), configText(opts.extraConfig), "utf8");
  writeFileSync(
    join(vault, "Notes", "rollout.md"),
    opts.note ?? "---\ntitle: Rollout\ntype: paper\n---\n\n# Rollout\n\nCanary first.\n",
    "utf8",
  );
  return vault;
}

describe("promise 4: labels and attributes stay within the vocabulary", () => {
  test("a refused assignment leaves the note byte-identical and accepted ones are read back", () => {
    const vault = vaultWithSchema("o2b-claims-promise4-");
    const path = join(vault, "Notes", "rollout.md");
    const before = readFileSync(path);
    const pack = loadSchemaPack(vault);
    expect(() =>
      assignNoteLabel(
        vault,
        "Notes/rollout.md",
        {
          dimension: "mood",
          value: "happy",
          pack,
          agent: "tester",
          now: new Date("2026-06-04T10:00:00Z"),
          platformDirsEnv: processDirsEnv(),
          governWritePath,
        },
        defaultConfigPath(),
      ),
    ).toThrow(LabelVocabularyError);
    // A declared dimension with a value outside its vocabulary is refused too.
    expect(() =>
      assignNoteLabel(
        vault,
        "Notes/rollout.md",
        {
          dimension: "priority",
          value: "urgent",
          pack,
          agent: "tester",
          now: new Date("2026-06-04T10:00:00Z"),
          platformDirsEnv: processDirsEnv(),
          governWritePath,
        },
        defaultConfigPath(),
      ),
    ).toThrow(LabelVocabularyError);
    expect(() =>
      assignNoteAttribute(
        vault,
        "Notes/rollout.md",
        { field: "mood", value: "happy", pack, governWritePath },
        defaultConfigPath(),
      ),
    ).toThrow(AttributeVocabularyError);
    expect(readFileSync(path).equals(before)).toBe(true);
    const assigned = assignNoteLabel(
      vault,
      "Notes/rollout.md",
      {
        dimension: "priority",
        value: "high",
        pack,
        agent: "tester",
        now: new Date("2026-06-04T10:00:00Z"),
        platformDirsEnv: processDirsEnv(),
        governWritePath,
      },
      defaultConfigPath(),
    );
    expect(assigned.labels).toEqual(["priority/high"]);
    expect(readLabels({ labels: assigned.labels })).toEqual(["priority/high"]);
    expect(readFileSync(path, "utf8")).toContain("priority/high");
    const attributed = assignNoteAttribute(
      vault,
      "Notes/rollout.md",
      { field: "status", value: "queued", pack, governWritePath },
      defaultConfigPath(),
    );
    expect(attributed.attributes).toEqual(["status=queued"]);
    expect(readAttributes({ attributes: attributed.attributes })).toEqual({
      status: "queued",
    });
    expect(
      assignNoteLabel(
        vault,
        "Notes/rollout.md",
        {
          dimension: "priority",
          value: "high",
          pack,
          agent: "tester",
          now: new Date("2026-06-04T10:00:00Z"),
          platformDirsEnv: processDirsEnv(),
          governWritePath,
        },
        defaultConfigPath(),
      ).changed,
    ).toBe(false);
  });

  test("a relative vault root is refused before any file access", () => {
    const vault = vaultWithSchema("o2b-claims-relative-");
    const pack = loadSchemaPack(vault);
    expect(() =>
      assignNoteLabel(
        "relative/vault",
        "Notes/rollout.md",
        {
          dimension: "priority",
          value: "high",
          pack,
          agent: "tester",
          now: new Date("2026-06-04T10:00:00Z"),
          platformDirsEnv: processDirsEnv(),
          governWritePath,
        },
        defaultConfigPath(),
      ),
    ).toThrow(RangeError);
  });

  test("a missing note is refused, and a claim source missing on disk stays windowless", () => {
    const vault = vaultWithSchema("o2b-claims-missing-");
    const pack = loadSchemaPack(vault);
    expect(() =>
      assignNoteLabel(
        vault,
        "Notes/missing.md",
        {
          dimension: "priority",
          value: "high",
          pack,
          agent: "tester",
          now: new Date("2026-06-04T10:00:00Z"),
          platformDirsEnv: processDirsEnv(),
          governWritePath,
        },
        defaultConfigPath(),
      ),
    ).toThrow(/note does not exist/);
    const written = appendClaimEvent(
      vault,
      {
        ts: "2026-06-04T10:00:00Z",
        agent: "tester",
        entity: "Alice",
        aspect: "employer",
        value: "Acme",
        source: "Notes/missing.md",
      },
      { resolveConfigPath: () => defaultConfigPath(), resolveDeviceId: () => "dev-test" } as never,
    );
    expect(written.event.validFrom).toBeUndefined();
    expect(written.event.validUntil).toBeUndefined();
  });

  test("an invalid Date keeps the engine's own error on a parsed instant", () => {
    const vault = vaultWithSchema("o2b-claims-invalid-date-");
    let expected: Error | null = null;
    try {
      new Date(Number.NaN).toISOString();
    } catch (err) {
      expected = err as Error;
    }
    let raised: unknown;
    try {
      recordDeadEnd(
        vault,
        {
          approach: "x",
          reason: "y",
          agent: "tester",
          now: new Date(Number.NaN),
        },
        {
          snapshot: <T>(_v: string, _r: unknown, op: (s: unknown) => T) =>
            ({ value: op({}) /* unused */ }) as never,
        } as never,
      );
    } catch (err) {
      raised = err;
    }
    expect(raised).toBeInstanceOf(RangeError);
    expect((raised as Error).message).toBe(expected!.message);
  });
});

describe("promise 5: schema changes are previewed before they are written", () => {
  test("a preview writes nothing and applying the same mutations gives the previewed pack", async () => {
    const vault = vaultWithSchema("o2b-claims-promise5-");
    const configPath = join(vault, "Brain", "_brain.yaml");
    const before = readFileSync(configPath);
    const mutations: SchemaMutation[] = [
      { op: "add_type", category: "preference_types", token: PREVIEW_PREFERENCE_TYPE },
      { op: "add_alias", token: PREVIEW_PREFERENCE_TYPE, alias: PREVIEW_PREFERENCE_ALIAS },
    ];
    const preview = previewSchemaMutations(vault, mutations);
    expect(preview.dry_run).toBe(true);
    expect(preview.would_apply).toBe(2);
    expect(preview.pack.declarations.preference_types).toContain(PREVIEW_PREFERENCE_TYPE);
    expect(readFileSync(configPath).equals(before)).toBe(true);
    expect(loadSchemaPack(vault).declarations.preference_types).not.toContain(
      PREVIEW_PREFERENCE_TYPE,
    );
    const applied = await applySchemaAdminMutations(vault, mutations, {
      actor: "tester",
      configPath: defaultConfigPath(),
      now: new Date("2026-06-04T10:00:00Z"),
      host: {
        refuseDocumentDeny: () => {},
        resolveAgentName: () => "tester",
        platformDirsEnv: () => processDirsEnv(),
        writeSharedSettingEntries,
      },
    });
    expect(applied.applied).toBe(2);
    expect(loadSchemaPack(vault)).toEqual(preview.pack);
  });
});

describe("promise 6: vaults do not affect each other", () => {
  const append = (vault: string, value: string, device: string): void => {
    appendClaimEvent(
      vault,
      {
        ts: "2026-06-04T10:00:00Z",
        agent: "tester",
        entity: "widget",
        aspect: "colour",
        value,
        valueKind: "text",
        source: "Brain/inbox/a.md",
      },
      { resolveDeviceId: () => device, resolveConfigPath: () => defaultConfigPath() } as never,
    );
  };

  test("claims, entities, labels, indexes, alias candidates, nicknames and lexicons stay per vault", () => {
    const a = vaultWithSchema("o2b-claims-promise6-a-");
    const b = vaultWithSchema("o2b-claims-promise6-b-");
    const now = new Date("2026-06-04T10:00:00Z");
    const upsert = (vault: string, category: string, name: string) =>
      upsertEntity(vault, {
        category,
        name,
        agent: "tester",
        now,
        platformDirsEnv: processDirsEnv(),
      });
    const aRobert = upsert(a, "people", "Robert Smith").entity.id;
    const bRobert = upsert(b, "people", "Robert Smith").entity.id;
    upsert(a, "org", "Google LLC");
    upsert(b, "org", "Google LLC");
    upsert(a, "org", "Google Inc");
    upsert(b, "org", "Google Inc");
    upsert(a, "org", "Alpha Labs");
    upsert(b, "org", "Beta Labs");
    expect(listEntities(a).map((e) => e.name)).toContain("Alpha Labs");
    expect(listEntities(b).map((e) => e.name)).not.toContain("Alpha Labs");
    expect(listEntities(a).map((e) => e.name)).not.toContain("Beta Labs");

    append(a, "red", "device-a");
    append(b, "blue", "device-b");
    expect(readClaimEvents(a).events.map((e) => e.value)).toEqual(["red"]);
    expect(readClaimEvents(b).events.map((e) => e.value)).toEqual(["blue"]);
    expect(buildEntityIndex(a).entities.some((e) => e.name === "Alpha Labs")).toBe(true);
    expect(buildEntityIndex(b).entities.some((e) => e.name === "Alpha Labs")).toBe(false);
    expect(buildEntityIndex(b).entities.some((e) => e.name === "Beta Labs")).toBe(true);

    writeFileSync(
      join(a, "Brain", "entities", "person-nicknames.json"),
      JSON.stringify({ bob: ["Robert Smith"] }),
      "utf8",
    );
    writeFileSync(
      join(b, "Brain", "entities", "person-nicknames.json"),
      JSON.stringify({ rob: ["Robert Smith"] }),
      "utf8",
    );
    resolvePersonDerivedIndex(a);
    resolvePersonDerivedIndex(b);
    expect(getEntity(a, { query: "Bob" })?.id).toBe(aRobert);
    expect(getEntity(b, { query: "Bob" })).toBeNull();
    expect(getEntity(b, { query: "Rob" })?.id).toBe(bRobert);
    expect(getEntity(a, { query: "Rob" })).toBeNull();
    expect(getEntity(a, { query: "Bob" })?.id).toBe(aRobert);
    expect(getEntity(b, { query: "Rob" })?.id).toBe(bRobert);

    writeFileSync(join(a, "corpus.md"), "alpha alpha alpha\n", "utf8");
    writeFileSync(join(b, "corpus.md"), "beta beta beta\n", "utf8");
    writeEntityLexicon(a, deriveEntityLexicon(a, { now }));
    writeEntityLexicon(b, deriveEntityLexicon(b, { now }));
    const aLexicon = resolveEntityLexicon(a);
    const bLexicon = resolveEntityLexicon(b);
    expect(aLexicon).not.toBeNull();
    expect(bLexicon).not.toBeNull();
    expect(resolveEntityLexicon(a)!.isCommonWord("alpha")).toBe(true);
    expect(resolveEntityLexicon(b)!.isCommonWord("beta")).toBe(true);
    expect(aLexicon!.isCommonWord("alpha")).toBe(true);
    expect(aLexicon!.isCommonWord("beta")).toBe(false);
    expect(bLexicon!.isCommonWord("beta")).toBe(true);
    expect(bLexicon!.isCommonWord("alpha")).toBe(false);

    const packA = loadSchemaPack(a);
    const packB = loadSchemaPack(b);
    assignNoteLabel(
      a,
      "Notes/rollout.md",
      {
        dimension: "priority",
        value: "high",
        pack: packA,
        agent: "tester",
        now,
        platformDirsEnv: processDirsEnv(),
        governWritePath,
      },
      defaultConfigPath(),
    );
    assignNoteLabel(
      b,
      "Notes/rollout.md",
      {
        dimension: "priority",
        value: "low",
        pack: packB,
        agent: "tester",
        now,
        platformDirsEnv: processDirsEnv(),
        governWritePath,
      },
      defaultConfigPath(),
    );
    expect(readFileSync(join(a, "Notes", "rollout.md"), "utf8")).toContain("priority/high");
    expect(readFileSync(join(b, "Notes", "rollout.md"), "utf8")).toContain("priority/low");
    const namesA = new Set(listEntities(a).map((e) => e.name));
    const namesB = new Set(listEntities(b).map((e) => e.name));
    // Each vault has candidates of its own, so the loops below cannot pass
    // on an empty list; a candidate naming the other vault's entity fails.
    const candidatesA = entityLexicalAliasCandidates(a, { threshold: 0.2 });
    const candidatesB = entityLexicalAliasCandidates(b, { threshold: 0.2 });
    expect(candidatesA.length).toBeGreaterThan(0);
    expect(candidatesB.length).toBeGreaterThan(0);
    for (const candidate of candidatesA) {
      expect(namesA.has(candidate.name_a) && namesA.has(candidate.name_b)).toBe(true);
    }
    for (const candidate of candidatesB) {
      expect(namesB.has(candidate.name_a) && namesB.has(candidate.name_b)).toBe(true);
    }
  });

  test("an eviction case opens 17 vaults and the first still answers from its own files", () => {
    const vaults = Array.from({ length: 17 }, (_, index) =>
      vaultWithSchema(`o2b-claims-evict-${index}-`),
    );
    const now = new Date("2026-06-04T10:00:00Z");
    for (const [index, vault] of vaults.entries()) {
      upsertEntity(vault, {
        category: "people",
        name: `Person ${index}`,
        agent: "tester",
        now,
        platformDirsEnv: processDirsEnv(),
      });
      writeFileSync(join(vault, "corpus.md"), `token${index} token${index}\n`, "utf8");
      writeEntityLexicon(vault, deriveEntityLexicon(vault, { now }));
    }
    const first = vaults[0]!;
    const firstIndex = buildEntityIndex(first);
    expect(firstIndex.entities.some((e) => e.name === "Person 0")).toBe(true);
    expect(
      resolvePersonDerivedIndex(first).entityIndex.entities.some((e) => e.name === "Person 0"),
    ).toBe(true);
    expect(resolveEntityLexicon(first)?.isCommonWord("token0")).toBe(true);
    for (const vault of vaults) {
      buildEntityIndex(vault);
      resolvePersonDerivedIndex(vault);
      resolveEntityLexicon(vault);
    }
    const again = buildEntityIndex(first);
    expect(again.entities.some((e) => e.name === "Person 0")).toBe(true);
    expect(again.entities.some((e) => e.name === "Person 16")).toBe(false);
    const againLexicon = resolveEntityLexicon(first);
    expect(againLexicon?.isCommonWord("token0")).toBe(true);
    expect(againLexicon?.isCommonWord("token16")).toBe(false);
  });
});
