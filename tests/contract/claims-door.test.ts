/**
 * The public surface of the door of `core/claims`: the door exports the
 * opener `openClaims` and type names only, each type forwarded from the
 * file that declares it in a whole type statement. Every operation is a
 * member of exactly one group of the claims handle; `CLAIMS_GROUP_FILES`
 * holds the files each group loads and `INVENTORY` the members each file
 * contributes, each member the identical binding its file declares. The
 * private cache hooks and the facts a kernel door declares stay out, and
 * the handler files reach claims only through the door.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { openClaims } from "../../src/core/claims/index.ts";
import { CLAIMS_GROUP_FILES, CLAIMS_READ_GROUP_FILES } from "../helpers/claims-groups.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);
const mkTemp = tempDirs();
const REPO = resolve(import.meta.dir, "..", "..");
const TSCONFIG = join(REPO, "tsconfig.json");
const DOOR = join(REPO, "src", "core", "claims", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./atomic-facts.ts": {
    values: ["anchorEntityForms", "decomposeAtomicFacts", "entityNameEqualsAnchorForm"],
    types: ["AtomicEntityLike"],
  },
  "./attributes.ts": {
    values: [
      "AttributeVocabularyError",
      "assignNoteAttribute",
      "readAttributes",
      "removeNoteAttribute",
      "validateAttributeAssignment",
    ],
    types: [],
  },
  "./belief-semantic.ts": {
    values: ["BELIEF_VECTORS_BACKFILL_COMMAND", "isBeliefPath", "scoreBeliefsByVector"],
    types: ["BeliefVectorScores", "StoredBeliefVector"],
  },
  "./claim-graph.ts": {
    values: [
      "allClaims",
      "buildClaimGraph",
      "currentTruth",
      "loadClaimGraph",
      "rebuildClaimGraph",
      "truthAt",
      "whatContests",
      "whatReplaced",
    ],
    types: ["ClaimGraph", "ClaimGraphStorePages", "ClaimNode"],
  },
  "./dead-ends.ts": {
    values: ["DEAD_END_MAX_ACTIVE", "listDeadEnds", "recordDeadEnd"],
    types: ["DeadEndEntry"],
  },
  "./derived-fact.ts": {
    values: ["DeriveFactError", "deriveFact", "parseDeriveFactInput"],
    types: ["DeriveFactInput"],
  },
  "./design-note.ts": {
    values: ["DesignNoteError", "commitDesignNote", "planDesignNote"],
    types: ["DesignNoteReads"],
  },
  "./entities/canonical.ts": {
    values: [
      "ENTITY_QUOTE_VARIANT_CAUSE",
      "InvalidEntityLabelError",
      "MIN_ANCHOR_FORM_LENGTH",
      "anyDiffersOnlyByQuoteVariant",
      "entityIdentityKey",
      "entityMatchForms",
      "matchFormVariants",
      "matchVariantsOccurIn",
      "normalizeEntityName",
      "validateEntityCategory",
    ],
    types: ["EntityLexiconHandle", "ValidateEntityLabelOptions"],
  },
  "./entities/frontmatter-tier-merge.ts": {
    values: ["FrontmatterTierConflictError", "mergeFrontmatterTiered"],
    types: ["MergeFrontmatterTieredOptions"],
  },
  "./entities/index-builder.ts": {
    values: ["ENTITY_CONFLICT_KIND", "buildEntityIndex", "conflictClaimants", "entityIndexOver"],
    types: ["EntityIndex"],
  },
  "./entities/label-hygiene.ts": {
    values: ["findMalformedEntityLabels", "pruneEntityLabels"],
    types: [],
  },
  "./entities/lexicon.ts": {
    values: [
      "ENTITY_LEXICON_ARTIFACT_REL",
      "deriveEntityLexicon",
      "resolveEntityLexicon",
      "writeEntityLexicon",
    ],
    types: [],
  },
  "./entities/page-merge.ts": {
    values: ["EntityMergeError", "applyEntityMerge", "entityMergePlanHash", "planEntityMerge"],
    types: ["EntityMergePlan"],
  },
  "./entities/page-scope.ts": { values: ["vaultPageInStatusScope"], types: [] },
  "./entities/person-nicknames.ts": {
    values: [
      "PERSON_NICKNAMES_ARTIFACT_REL",
      "PersonNicknameConfigError",
      "resolvePersonNicknameMap",
    ],
    types: [],
  },
  "./entities/person-variants.ts": {
    values: ["derivePersonNameVariants", "isPersonCategory", "personNameComparisonForm"],
    types: [],
  },
  "./entities/registry.ts": {
    values: [
      "EntityAmbiguityError",
      "archiveEntity",
      "assertUpsertsAtReach",
      "getEntity",
      "listEntities",
      "relateEntities",
      "resolvePersonDerivedIndex",
      "resolveWriteTarget",
      "upsertEntity",
    ],
    types: ["PersonDerivedIndex"],
  },
  "./entities/semantic-dedup.ts": {
    values: ["entityLexicalAliasCandidates", "resolveEntitySemanticDedupConfig"],
    types: ["EntityAliasCandidate"],
  },
  "./entities/status-scope.ts": {
    values: ["ENTITY_STATUS_SCOPE", "entityStatusInScope"],
    types: [],
  },
  "./entities/types.ts": {
    values: [
      "BRAIN_ENTITY_KIND",
      "BRAIN_ENTITY_STATUS",
      "BRAIN_ENTITY_STATUS_VALUES",
      "isBrainEntityStatus",
    ],
    types: ["BrainEntity", "EntityConflict", "EntityRef"],
  },
  "./fact-extract.ts": {
    values: ["buildAnchorables", "extractFacts", "routeExtractedFacts"],
    types: ["AnchorableEntity"],
  },
  "./label-suggest.ts": {
    values: ["LabelSuggestPrivateNoteError", "suggestNoteLabels"],
    types: [],
  },
  "./labels.ts": {
    values: ["LabelVocabularyError", "assignNoteLabel", "removeNoteLabel"],
    types: [],
  },
  "./schema-admin.ts": {
    values: [
      "applySchemaAdminMutations",
      "buildSchemaGraph",
      "buildSchemaLint",
      "buildSchemaStats",
      "buildSchemaSyncResult",
      "coerceSchemaMutations",
      "explainSchemaToken",
      "getActiveSchemaPack",
      "listSchemaPacks",
      "parseSchemaMutationPayloads",
      "reviewSchemaOrphans",
    ],
    types: [],
  },
  "./schema-integrity.ts": {
    values: [
      "SCHEMA_DECIDED_RECORDS_FIELD",
      "SCHEMA_IMPORT_BASELINE_ACTION",
      "SCHEMA_MUTATION_AUDIT_DIR",
      "SCHEMA_PACK_INTEGRITY",
      "assessSchemaPackIntegrity",
      "schemaMutationAuditDir",
    ],
    types: ["SchemaPackIntegrity"],
  },
  "./schema-mutate.ts": {
    values: ["BRAIN_CONFIG_TARGET", "SCHEMA_ADOPT_ONLY_UNSWITCHED", "previewSchemaMutations"],
    types: ["SchemaMutation", "SchemaMutationHost"],
  },
  "./schema-pack-store.ts": {
    values: ["STORE_SCHEMA_PACK_SOURCE", "schemaRecordAttestation"],
    types: [],
  },
  "./schema-pack.ts": {
    values: ["declaredPageTypes", "linkConstraintAllows", "loadSchemaPack"],
    types: ["BlockedRelationRow", "LinkConstraintMap", "SchemaPack"],
  },
  "./schema-report.ts": {
    values: ["buildSchemaReport"],
    types: ["BrainSchemaReport", "SchemaReportFinding", "SchemaReportReads"],
  },
  "./tension-verdicts.ts": { values: ["verifyTensions"], types: [] },
  "./tensions.ts": {
    values: [
      "TensionError",
      "confirmTension",
      "detectTensionsInVault",
      "dismissTension",
      "listTensions",
      "listUnresolvedTensions",
      "resolveTension",
      "showTension",
      "tensionWarningsForContextItems",
    ],
    types: ["TensionNoteWalk", "TensionRecord"],
  },
  "./truth/aggregate.ts": { values: ["aggregateQuantities"], types: [] },
  "./truth/claim-events-report.ts": {
    values: ["claimEventsReport", "statedClaimEntities"],
    types: [],
  },
  "./truth/collision.ts": { values: ["collisionCandidates", "detectAgentCollisions"], types: [] },
  "./truth/conflicts.ts": { values: ["computeTruthStateWithConflicts"], types: [] },
  "./truth/contamination.ts": {
    values: ["checkEntityContamination"],
    types: ["ContaminationEntityLike"],
  },
  "./truth/correction-policy.ts": { values: ["correctionEndState"], types: ["CorrectionEndState"] },
  "./truth/events-window.ts": { values: ["claimEventLimit"], types: [] },
  "./truth/ingest.ts": { values: ["claimsFromAssertion"], types: [] },
  "./truth/merge-guard.ts": { values: ["guardEntityMerge"], types: ["GuardEntityLike"] },
  "./truth/stated-claims.ts": {
    values: ["StatedClaimsRefusal", "appendStatedClaims"],
    types: ["StatedClaim"],
  },
  "./truth/store.ts": {
    values: [
      "CLAIMS_GRAMMAR",
      "CLAIM_EVENT_MAX_COUNT",
      "ClaimWindowRefusal",
      "appendClaimEvent",
      "readClaimEvents",
      "sweepClaimEvents",
      "truthDir",
    ],
    types: ["ResolveClaimDeviceId"],
  },
  "./truth/types.ts": { values: [], types: ["ClaimEvent"] },
  "./truth/validity.ts": { values: ["isValidityPoint"], types: [] },
};

/** The types the opener adds to the door, each forwarded from `./open.ts`. */
const OPENER_TYPES: ReadonlyArray<string> = [
  "ClaimsGroupName",
  "ClaimsGroups",
  "ClaimsGroupsOf",
  "ClaimsHandle",
  ...Object.keys({ ...CLAIMS_GROUP_FILES, ...CLAIMS_READ_GROUP_FILES }).map(
    (group) => `Claims${group[0]!.toUpperCase()}${group.slice(1)}Group`,
  ),
];
/** The read groups: members of other groups repeated over fewer files, by the file that declares each. */
const READ_GROUPS: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  entityReads: {
    "./entities/registry.ts": ["listEntities", "resolvePersonDerivedIndex"],
    "./entities/status-scope.ts": ["ENTITY_STATUS_SCOPE", "entityStatusInScope"],
    "./entities/canonical.ts": ["normalizeEntityName"],
    "./entities/person-variants.ts": [
      "derivePersonNameVariants",
      "isPersonCategory",
      "personNameComparisonForm",
    ],
  },
  upkeepScan: {
    "./truth/conflicts.ts": ["computeTruthStateWithConflicts"],
    "./truth/store.ts": ["readClaimEvents"],
    "./entities/status-scope.ts": ["ENTITY_STATUS_SCOPE", "entityStatusInScope"],
    "./entities/types.ts": ["BRAIN_ENTITY_KIND"],
  },
  upkeepReads: {
    "./entities/canonical.ts": [
      "MIN_ANCHOR_FORM_LENGTH",
      "entityMatchForms",
      "matchFormVariants",
      "matchVariantsOccurIn",
      "normalizeEntityName",
    ],
    "./entities/index-builder.ts": ["buildEntityIndex"],
    "./entities/lexicon.ts": ["resolveEntityLexicon"],
    "./entities/status-scope.ts": ["ENTITY_STATUS_SCOPE", "entityStatusInScope"],
  },
  diagnosticReads: {
    "./dead-ends.ts": ["listDeadEnds"],
    "./entities/canonical.ts": [
      "ENTITY_QUOTE_VARIANT_CAUSE",
      "anyDiffersOnlyByQuoteVariant",
      "normalizeEntityName",
    ],
    "./entities/index-builder.ts": [
      "ENTITY_CONFLICT_KIND",
      "buildEntityIndex",
      "conflictClaimants",
      "entityIndexOver",
    ],
    "./entities/label-hygiene.ts": ["findMalformedEntityLabels"],
    "./entities/person-nicknames.ts": ["PERSON_NICKNAMES_ARTIFACT_REL"],
    "./entities/person-variants.ts": ["isPersonCategory"],
    "./entities/registry.ts": ["resolvePersonDerivedIndex"],
    "./entities/semantic-dedup.ts": [
      "entityLexicalAliasCandidates",
      "resolveEntitySemanticDedupConfig",
    ],
    "./entities/status-scope.ts": ["ENTITY_STATUS_SCOPE", "entityStatusInScope"],
    "./schema-integrity.ts": ["schemaMutationAuditDir"],
    "./schema-mutate.ts": ["BRAIN_CONFIG_TARGET"],
  },
};
/** The names the door forwarded from a kernel door before, by the door that declares each. */
const KERNEL_NAMES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "src/core/paths/index.ts": ["SCHEMA_VOCAB_CATEGORIES", "isKnownSchemaToken"],
  "src/core/text/index.ts": ["normalizeSchemaToken", "readLabels"],
};

const MEMBER_COUNT = 143;
const TYPE_COUNT = 37;
const PRIVATE_NAMES = ["__clearEntityIndexCache", "__clearEntityLexiconCache"] as const;
/** The compiler codes of an import of a name a module does not export. */
const MISSING_EXPORT = [2305, 2724];
const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
/** Every member of the groups: the values that left the door's own exports. */
const memberValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const inventoryTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));
const expectedValues = ["openClaims"];
const expectedTypes = sorted([...inventoryTypes, ...OPENER_TYPES]);

interface DoorStatements extends Forwarded {
  readonly origin: ReadonlyMap<string, string>;
}

function doorStatements(path: string): DoorStatements {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  const values: string[] = [];
  const types: string[] = [];
  const origin = new Map<string, string>();
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      throw new Error(`${path}: a door holds only named re-exports`);
    }
    for (const element of statement.exportClause.elements) {
      if (element.isTypeOnly)
        throw new Error(`${path}: inline type modifier on ${element.name.text}`);
      (statement.isTypeOnly ? types : values).push(element.name.text);
      origin.set(element.name.text, statement.moduleSpecifier.text);
    }
  }
  return { values, types, origin };
}

function compilerOptions(): ts.CompilerOptions {
  const config = ts.readConfigFile(TSCONFIG, ts.sys.readFile);
  return ts.parseJsonConfigFileContent(config.config, ts.sys, REPO, undefined, TSCONFIG).options;
}

const HANDLER_FILES = [
  "src/cli/brain/verbs/truth.ts",
  "src/cli/brain/verbs/facts.ts",
  "src/cli/brain/verbs/dead-end.ts",
  "src/cli/brain/verbs/label.ts",
  "src/cli/brain/verbs/attr.ts",
  "src/cli/brain/verbs/schema.ts",
  "src/cli/brain/verbs/entity.ts",
  "src/cli/brain/verbs/claims.ts",
  "src/cli/brain/verbs/tension.ts",
  "src/cli/brain/verbs/design-note.ts",
  "src/cli/brain/verbs/bridges.ts",
  "src/mcp/brain/entity-tools.ts",
  "src/mcp/brain/knowledge-claim-tools.ts",
  "src/mcp/brain/knowledge-truth-tools.ts",
  "src/mcp/brain/admin-policy-tools.ts",
  "src/mcp/brain/design-note-tools.ts",
  "src/mcp/brain/derive-tools.ts",
  "src/mcp/brain/tension-tools.ts",
  "src/mcp/brain/knowledge-lane-tools.ts",
  "src/mcp/schema-tools.ts",
];
// The one registration value a handler still takes from its recorded inner
// edge because the tool table is built at module load.
const ALLOWED_INNER: Readonly<Record<string, string>> = {
  "src/mcp/brain/entity-tools.ts": "core/claims/entities/types.ts",
};

describe("the door of core/claims", () => {
  test("the inventory holds the measured members and types", () => {
    expect([memberValues.length, inventoryTypes.length]).toEqual([MEMBER_COUNT, TYPE_COUNT]);
  });

  test("it exports exactly its opener and whole-statement types", async () => {
    const statements = doorStatements(DOOR);
    expect(sorted(statements.values)).toEqual(expectedValues);
    expect(sorted(statements.types)).toEqual(expectedTypes);
    const loaded = await import(DOOR);
    expect(sorted(Object.keys(loaded))).toEqual(expectedValues);
  });

  test("each type name is forwarded from the file that declares it", () => {
    const { origin } = doorStatements(DOOR);
    expect(origin.get("openClaims")).toBe("./open.ts");
    for (const name of OPENER_TYPES) {
      expect([name, origin.get(name)]).toEqual([name, "./open.ts"]);
    }
    for (const [specifier, forwarded] of Object.entries(INVENTORY)) {
      for (const name of forwarded.types) {
        expect([name, origin.get(name)]).toEqual([name, specifier]);
      }
    }
  });

  test("each group holds exactly the values of its files, each the value its file declares", async () => {
    const handle = openClaims() as unknown as Record<string, () => Promise<object>>;
    const loaded = await Promise.all(
      Object.entries(CLAIMS_GROUP_FILES).map(async ([group, files]) => ({
        group,
        files,
        members: (await handle[group]!()) as Record<string, unknown>,
        modules: (await Promise.all(
          files.map((file) => import(join(REPO, "src", "core", "claims", file))),
        )) as ReadonlyArray<Record<string, unknown>>,
      })),
    );
    const seen: string[] = [];
    for (const { group, files, members, modules } of loaded) {
      const expected = files.flatMap((file) => INVENTORY[file]?.values ?? []);
      expect([group, sorted(Object.keys(members))]).toEqual([group, sorted(expected)]);
      files.forEach((file, index) => {
        for (const name of INVENTORY[file]!.values) {
          expect([group, name, members[name] === modules[index]![name]]).toEqual([
            group,
            name,
            true,
          ]);
        }
      });
      seen.push(...expected);
    }
    // Every member is in one group, so several groups merge without a clash.
    expect(sorted(seen)).toEqual(memberValues);
    const [merged, ledger, guards] = (await Promise.all([
      openClaims().groups("ledger", "guards"),
      openClaims().ledger(),
      openClaims().guards(),
    ])) as unknown as ReadonlyArray<Record<string, unknown>>;
    expect(merged).toEqual({ ...ledger, ...guards });
  });

  test("each read group repeats exactly its members, each the binding its file declares", async () => {
    const handle = openClaims() as unknown as Record<
      string,
      () => Promise<Record<string, unknown>>
    >;
    expect(Object.keys(READ_GROUPS)).toEqual(Object.keys(CLAIMS_READ_GROUP_FILES));
    for (const [group, byFile] of Object.entries(READ_GROUPS)) {
      expect([group, Object.keys(byFile)]).toEqual([group, [...CLAIMS_READ_GROUP_FILES[group]!]]);
    }
    await Promise.all(
      Object.entries(READ_GROUPS).map(async ([group, byFile]) => {
        const members = await handle[group]!();
        expect([group, sorted(Object.keys(members))]).toEqual([
          group,
          sorted(Object.values(byFile).flat()),
        ]);
        await Promise.all(
          Object.entries(byFile).map(async ([file, names]) => {
            const declared = (await import(join(REPO, "src", "core", "claims", file))) as Record<
              string,
              unknown
            >;
            for (const name of names) {
              expect([group, name, name in declared && members[name] === declared[name]]).toEqual([
                group,
                name,
                true,
              ]);
              expect([name, memberValues.includes(name)]).toEqual([name, true]);
            }
          }),
        );
      }),
    );
  });

  test("no group holds a fact a kernel door declares, and that door exports it", async () => {
    for (const [door, names] of Object.entries(KERNEL_NAMES)) {
      const kernel = (await import(join(REPO, door))) as Record<string, unknown>;
      for (const name of names) {
        expect([name, name in kernel, memberValues.includes(name)]).toEqual([name, true, false]);
      }
    }
    expect(expectedTypes).not.toContain("BrainSchemaVocabulary");
  });

  test("the two private cache hooks are neither exported nor a member of a group", () => {
    for (const name of PRIVATE_NAMES) expect(memberValues).not.toContain(name);
    const compileCase = (source: string): number[] => {
      const dir = mkTemp("o2b-claims-door-private-");
      const file = join(dir, "case.ts");
      writeFileSync(file, `${source}\n`);
      const program = ts.createProgram([file], compilerOptions());
      const sourceFile = program.getSourceFile(file)!;
      return [
        ...program.getSyntacticDiagnostics(sourceFile),
        ...program.getSemanticDiagnostics(sourceFile),
      ].map((d) => d.code);
    };
    const door = JSON.stringify(DOOR);
    // The neighbour compiles clean, so a diagnostic below is the missing export.
    expect(compileCase(`import { openClaims } from ${door}; export { openClaims };`)).toEqual([]);
    for (const name of PRIVATE_NAMES) {
      const codes = compileCase(`import { ${name} } from ${door}; export { ${name} };`);
      expect([name, codes.some((code) => MISSING_EXPORT.includes(code))]).toEqual([name, true]);
    }
  });

  test("every handler reaches claims only through the door, except its recorded registration value", () => {
    for (const handler of HANDLER_FILES) {
      const file = join(REPO, handler);
      const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
      const inner: string[] = [];
      const visit = (node: ts.Node): void => {
        // A static import and a literal dynamic `import(...)` reach a file alike.
        const literal =
          ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)
            ? node.moduleSpecifier
            : ts.isCallExpression(node) &&
                node.expression.kind === ts.SyntaxKind.ImportKeyword &&
                node.arguments.length > 0 &&
                ts.isStringLiteral(node.arguments[0]!)
              ? node.arguments[0]
              : undefined;
        if (literal !== undefined) {
          const spec = literal.text;
          const normalized = spec.replace(/^(?:\.\.\/|\/)+/, "");
          const folded = normalized.includes("core/claims/")
            ? "core/claims/" + normalized.split("core/claims/")[1]
            : normalized;
          if (folded.startsWith("core/claims/") && folded !== "core/claims/index.ts") {
            const allowed = ALLOWED_INNER[handler];
            if (allowed === undefined || !normalized.endsWith(allowed.split("core/claims/")[1]!))
              inner.push(folded);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      expect([handler, inner]).toEqual([handler, []]);
    }
  });
});
