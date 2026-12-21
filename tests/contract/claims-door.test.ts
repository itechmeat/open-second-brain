/**
 * The door of `core/claims`: pinned value and type inventory, source
 * bindings, whole-statement type exports, the private cache hooks kept
 * out, and the handler files that reach claims only through the door.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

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
      "QUOTE_VARIANT_FOLD_TARGET",
      "QUOTE_VARIANT_FOLD_TARGET_DOUBLE",
      "anyDiffersOnlyByQuoteVariant",
      "entityIdentityKey",
      "entityMatchForms",
      "foldQuoteVariantsByClass",
      "matchFormVariants",
      "matchVariantsOccurIn",
      "normalizeEntityName",
      "validateEntityCategory",
    ],
    types: ["EntityLexiconHandle", "ValidateEntityLabelOptions"],
  },
  "./entities/frontmatter-tier-merge.ts": {
    values: [
      "DEFAULT_TIER_MAP",
      "FrontmatterTierConflictError",
      "mergeFrontmatterTiered",
      "resolveFieldTier",
      "tieredFieldsForKind",
    ],
    types: ["MergeFrontmatterTieredOptions"],
  },
  "./entities/index-builder.ts": {
    values: ["ENTITY_CONFLICT_KIND", "buildEntityIndex", "conflictClaimants"],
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
  "./entities/topic-key.ts": { values: ["topicKey"], types: [] },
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
    values: ["LabelVocabularyError", "assignNoteLabel", "readLabels", "removeNoteLabel"],
    types: [],
  },
  "./owner-scoped-facts.ts": { values: ["isPreferenceVisible", "preferenceOwner"], types: [] },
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
    values: ["FRONTMATTER_TIERS", "declaredPageTypes", "linkConstraintAllows", "loadSchemaPack"],
    types: ["BlockedRelationRow", "FrontmatterTier", "LinkConstraintMap", "SchemaPack"],
  },
  "./schema-report.ts": {
    values: ["buildSchemaReport"],
    types: ["BrainSchemaReport", "SchemaReportFinding", "SchemaReportReads"],
  },
  "./schema-vocab.ts": {
    values: ["SCHEMA_VOCAB_CATEGORIES", "isKnownSchemaToken", "normalizeSchemaToken"],
    types: ["BrainSchemaVocabulary"],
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
    values: ["checkEntityContamination", "hasEntityContaminationMarker"],
    types: ["ContaminationEntityLike"],
  },
  "./truth/correction-coupling.ts": {
    values: ["chainVerdict", "couplingVerdict"],
    types: ["ChainResolution", "CouplingInput", "CouplingVerdict"],
  },
  "./truth/correction-policy.ts": { values: ["correctionEndState"], types: ["CorrectionEndState"] },
  "./truth/events-window.ts": { values: ["claimEventLimit"], types: [] },
  "./truth/frontmatter-validity.ts": {
    values: ["VALID_FROM_KEY", "VALID_UNTIL_KEY", "boundaryToMs", "isValidAt"],
    types: ["ValidityBounds"],
  },
  "./truth/ingest.ts": { values: ["claimsFromAssertion"], types: [] },
  "./truth/merge-guard.ts": { values: ["guardEntityMerge"], types: ["GuardEntityLike"] },
  "./truth/memory-lifecycle-state.ts": {
    values: [
      "LIFECYCLE_STATUS_KEY",
      "LIFECYCLE_STATUS_KEY_NORMALIZED",
      "MAX_CHAIN_DEPTH",
      "SUPERSEDED_BY_KEY",
      "TOMBSTONED_AT_KEY",
      "TOMBSTONE_REASON_KEY",
      "isTombstoned",
      "normalizeChainLink",
      "readLifecycleState",
      "readScalar",
      "resolveChainTip",
    ],
    types: ["ChainLookup", "ChainLookupEntry", "LifecycleState", "ResolveChainTipResult"],
  },
  "./truth/provenance-level.ts": {
    values: ["PROVENANCE_LEVELS", "asProvenanceLevel", "provenanceTrustRank"],
    types: ["ProvenanceLevel"],
  },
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
  "./truth/trust-order.ts": { values: ["provenanceLevelOf", "sortByProvenanceTrust"], types: [] },
  "./truth/types.ts": { values: [], types: ["ClaimEvent"] },
  "./truth/validity.ts": { values: ["isValidityPoint"], types: [] },
};

const VALUE_COUNT = 179;
const TYPE_COUNT = 48;
const PRIVATE_NAMES = ["__clearEntityIndexCache", "__clearEntityLexiconCache"] as const;
/** The compiler codes of an import of a name a module does not export. */
const MISSING_EXPORT = [2305, 2724];
const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
const expectedValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const expectedTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));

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
  "src/mcp/brain/entity-tools.ts",
  "src/mcp/brain/knowledge-claim-tools.ts",
  "src/mcp/brain/knowledge-truth-tools.ts",
  "src/mcp/brain/admin-policy-tools.ts",
  "src/mcp/brain/design-note-tools.ts",
  "src/mcp/brain/derive-tools.ts",
  "src/mcp/brain/tension-tools.ts",
  "src/mcp/schema-tools.ts",
];
// The one registration value a handler still takes from its recorded inner
// edge because the tool table is built at module load.
const ALLOWED_INNER: Readonly<Record<string, string>> = {
  "src/mcp/brain/entity-tools.ts": "core/claims/entities/types.ts",
};

describe("the door of core/claims", () => {
  test("the inventory holds the measured values and types", () => {
    expect([expectedValues.length, expectedTypes.length]).toEqual([VALUE_COUNT, TYPE_COUNT]);
  });

  test("it exports exactly its values and whole-statement types", async () => {
    const statements = doorStatements(DOOR);
    expect(sorted(statements.values)).toEqual(expectedValues);
    expect(sorted(statements.types)).toEqual(expectedTypes);
    const loaded = await import(DOOR);
    expect(sorted(Object.keys(loaded))).toEqual(expectedValues);
  });

  test("each name is forwarded from the file that declares it", () => {
    const { origin } = doorStatements(DOOR);
    for (const [specifier, forwarded] of Object.entries(INVENTORY)) {
      for (const name of [...forwarded.values, ...forwarded.types]) {
        expect([name, origin.get(name)]).toEqual([name, specifier]);
      }
    }
  });

  test("the two private cache hooks are not exported", async () => {
    const loaded = (await import(DOOR)) as Record<string, unknown>;
    for (const name of PRIVATE_NAMES) expect(loaded[name]).toBeUndefined();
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
    expect(
      compileCase(`import { buildEntityIndex } from ${door}; export { buildEntityIndex };`),
    ).toEqual([]);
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
