/**
 * The claims handle: the operations of claims, entities and their
 * vocabulary in groups loaded on demand.
 *
 * `openClaims()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener; a caller loads the
 * groups it needs at the point where it needs them. Each member is the
 * function, class or value its file declares, unchanged: every operation
 * that touches a vault, a store or an identity receives it as a parameter,
 * and the policy operations arrive as a parameter from the caller.
 */

/** The schemaPack operation group. */
export interface ClaimsSchemaPackGroup
  extends
    Pick<
      typeof import("./schema-pack.ts"),
      "declaredPageTypes" | "linkConstraintAllows" | "loadSchemaPack"
    >,
    Pick<
      typeof import("./schema-pack-store.ts"),
      "STORE_SCHEMA_PACK_SOURCE" | "schemaRecordAttestation"
    > {}

/** The schemaAdmin operation group. */
export interface ClaimsSchemaAdminGroup
  extends
    Pick<
      typeof import("./schema-admin.ts"),
      | "applySchemaAdminMutations"
      | "buildSchemaGraph"
      | "buildSchemaLint"
      | "buildSchemaStats"
      | "buildSchemaSyncResult"
      | "coerceSchemaMutations"
      | "explainSchemaToken"
      | "getActiveSchemaPack"
      | "listSchemaPacks"
      | "parseSchemaMutationPayloads"
      | "reviewSchemaOrphans"
    >,
    Pick<
      typeof import("./schema-integrity.ts"),
      | "SCHEMA_DECIDED_RECORDS_FIELD"
      | "SCHEMA_IMPORT_BASELINE_ACTION"
      | "SCHEMA_MUTATION_AUDIT_DIR"
      | "SCHEMA_PACK_INTEGRITY"
      | "assessSchemaPackIntegrity"
      | "schemaMutationAuditDir"
    >,
    Pick<
      typeof import("./schema-mutate.ts"),
      "BRAIN_CONFIG_TARGET" | "SCHEMA_ADOPT_ONLY_UNSWITCHED" | "previewSchemaMutations"
    >,
    Pick<typeof import("./schema-report.ts"), "buildSchemaReport"> {}

/** The deadEnds operation group. */
export interface ClaimsDeadEndsGroup extends Pick<
  typeof import("./dead-ends.ts"),
  "DEAD_END_MAX_ACTIVE" | "listDeadEnds" | "recordDeadEnd"
> {}

/** The attributes operation group. */
export interface ClaimsAttributesGroup extends Pick<
  typeof import("./attributes.ts"),
  | "AttributeVocabularyError"
  | "assignNoteAttribute"
  | "readAttributes"
  | "removeNoteAttribute"
  | "validateAttributeAssignment"
> {}

/** The labels operation group. */
export interface ClaimsLabelsGroup extends Pick<
  typeof import("./labels.ts"),
  "LabelVocabularyError" | "assignNoteLabel" | "removeNoteLabel"
> {}

/** The labelSuggest operation group: it alone loads the decision model for labels. */
export interface ClaimsLabelSuggestGroup extends Pick<
  typeof import("./label-suggest.ts"),
  "LabelSuggestPrivateNoteError" | "suggestNoteLabels"
> {}

/** The derivedFacts operation group. */
export interface ClaimsDerivedFactsGroup extends Pick<
  typeof import("./derived-fact.ts"),
  "DeriveFactError" | "deriveFact" | "parseDeriveFactInput"
> {}

/** The designNotes operation group. */
export interface ClaimsDesignNotesGroup extends Pick<
  typeof import("./design-note.ts"),
  "DesignNoteError" | "commitDesignNote" | "planDesignNote"
> {}

/** The claimGraph operation group. */
export interface ClaimsClaimGraphGroup extends Pick<
  typeof import("./claim-graph.ts"),
  | "allClaims"
  | "buildClaimGraph"
  | "currentTruth"
  | "loadClaimGraph"
  | "rebuildClaimGraph"
  | "truthAt"
  | "whatContests"
  | "whatReplaced"
> {}

/** The tensions operation group. */
export interface ClaimsTensionsGroup extends Pick<
  typeof import("./tensions.ts"),
  | "TensionError"
  | "confirmTension"
  | "detectTensionsInVault"
  | "dismissTension"
  | "listTensions"
  | "listUnresolvedTensions"
  | "resolveTension"
  | "showTension"
  | "tensionWarningsForContextItems"
> {}

/** The tensionVerdicts operation group: it alone loads the decision model for tensions. */
export interface ClaimsTensionVerdictsGroup extends Pick<
  typeof import("./tension-verdicts.ts"),
  "verifyTensions"
> {}

/** The ledger operation group. */
export interface ClaimsLedgerGroup extends Pick<
  typeof import("./truth/store.ts"),
  | "CLAIMS_GRAMMAR"
  | "CLAIM_EVENT_MAX_COUNT"
  | "ClaimWindowRefusal"
  | "appendClaimEvent"
  | "readClaimEvents"
  | "sweepClaimEvents"
  | "truthDir"
> {}

/** The truth operation group. */
export interface ClaimsTruthGroup
  extends
    Pick<typeof import("./truth/aggregate.ts"), "aggregateQuantities">,
    Pick<
      typeof import("./truth/claim-events-report.ts"),
      "claimEventsReport" | "statedClaimEntities"
    >,
    Pick<typeof import("./truth/collision.ts"), "collisionCandidates" | "detectAgentCollisions">,
    Pick<typeof import("./truth/conflicts.ts"), "computeTruthStateWithConflicts">,
    Pick<typeof import("./truth/contamination.ts"), "checkEntityContamination">,
    Pick<typeof import("./truth/events-window.ts"), "claimEventLimit">,
    Pick<typeof import("./truth/stated-claims.ts"), "StatedClaimsRefusal" | "appendStatedClaims"> {}

/** The guards operation group. */
export interface ClaimsGuardsGroup
  extends
    Pick<typeof import("./truth/correction-policy.ts"), "correctionEndState">,
    Pick<typeof import("./truth/merge-guard.ts"), "guardEntityMerge">,
    Pick<typeof import("./truth/validity.ts"), "isValidityPoint">,
    Pick<
      typeof import("./entities/frontmatter-tier-merge.ts"),
      "FrontmatterTierConflictError" | "mergeFrontmatterTiered"
    > {}

/** The entityNames operation group. */
export interface ClaimsEntityNamesGroup
  extends
    Pick<
      typeof import("./entities/canonical.ts"),
      | "ENTITY_QUOTE_VARIANT_CAUSE"
      | "InvalidEntityLabelError"
      | "MIN_ANCHOR_FORM_LENGTH"
      | "anyDiffersOnlyByQuoteVariant"
      | "entityIdentityKey"
      | "entityMatchForms"
      | "matchFormVariants"
      | "matchVariantsOccurIn"
      | "normalizeEntityName"
      | "validateEntityCategory"
    >,
    Pick<
      typeof import("./entities/person-variants.ts"),
      "derivePersonNameVariants" | "isPersonCategory" | "personNameComparisonForm"
    > {}

/** The entityScope operation group. */
export interface ClaimsEntityScopeGroup
  extends
    Pick<typeof import("./entities/page-scope.ts"), "vaultPageInStatusScope">,
    Pick<
      typeof import("./entities/status-scope.ts"),
      "ENTITY_STATUS_SCOPE" | "entityStatusInScope"
    >,
    Pick<
      typeof import("./entities/types.ts"),
      | "BRAIN_ENTITY_KIND"
      | "BRAIN_ENTITY_STATUS"
      | "BRAIN_ENTITY_STATUS_VALUES"
      | "isBrainEntityStatus"
    > {}

/** The entityIndex operation group. */
export interface ClaimsEntityIndexGroup extends Pick<
  typeof import("./entities/index-builder.ts"),
  | "ENTITY_CONFLICT_KIND"
  | "buildEntityIndex"
  | "conflictClaimants"
  | "entityIndexOver"
  | "heldApart"
  | "heldApartIds"
> {}

/** The entityLexicon operation group. */
export interface ClaimsEntityLexiconGroup
  extends
    Pick<
      typeof import("./entities/lexicon.ts"),
      | "ENTITY_LEXICON_ARTIFACT_REL"
      | "deriveEntityLexicon"
      | "resolveEntityLexicon"
      | "writeEntityLexicon"
    >,
    Pick<
      typeof import("./entities/person-nicknames.ts"),
      "PERSON_NICKNAMES_ARTIFACT_REL" | "PersonNicknameConfigError" | "resolvePersonNicknameMap"
    > {}

/** The entities operation group. */
export interface ClaimsEntitiesGroup
  extends
    Pick<
      typeof import("./entities/label-hygiene.ts"),
      "findMalformedEntityLabels" | "pruneEntityLabels"
    >,
    Pick<
      typeof import("./entities/registry.ts"),
      | "EntityAmbiguityError"
      | "archiveEntity"
      | "assertUpsertsAtReach"
      | "getEntity"
      | "listEntities"
      | "relateEntities"
      | "resolvePersonDerivedIndex"
      | "resolveWriteTarget"
      | "upsertEntity"
    >,
    Pick<
      typeof import("./entities/semantic-dedup.ts"),
      "entityLexicalAliasCandidates" | "resolveEntitySemanticDedupConfig"
    > {}

/** The entityMerge operation group. */
export interface ClaimsEntityMergeGroup extends Pick<
  typeof import("./entities/page-merge.ts"),
  "EntityMergeError" | "applyEntityMerge" | "entityMergePlanHash" | "planEntityMerge"
> {}

/** The entityPairs operation group: the record that two entities are not the same. */
export interface ClaimsEntityPairsGroup extends Pick<
  typeof import("./entities/not-same.ts"),
  "recordNotSame" | "setEntitiesApart"
> {}

/** The extraction operation group. */
export interface ClaimsExtractionGroup extends Pick<
  typeof import("./fact-extract.ts"),
  "buildAnchorables" | "extractFacts" | "routeExtractedFacts"
> {}

/** The decomposition operation group. */
export interface ClaimsDecompositionGroup
  extends
    Pick<
      typeof import("./atomic-facts.ts"),
      "anchorEntityForms" | "decomposeAtomicFacts" | "entityNameEqualsAnchorForm"
    >,
    Pick<typeof import("./truth/ingest.ts"), "claimsFromAssertion"> {}

/** The beliefs operation group. */
export interface ClaimsBeliefsGroup extends Pick<
  typeof import("./belief-semantic.ts"),
  "BELIEF_VECTORS_BACKFILL_COMMAND" | "isBeliefPath" | "scoreBeliefsByVector"
> {}

/** The entityReads read group: what a search reads of the entity pages. */
export interface ClaimsEntityReadsGroup
  extends
    Pick<typeof import("./entities/registry.ts"), "listEntities" | "resolvePersonDerivedIndex">,
    Pick<
      typeof import("./entities/status-scope.ts"),
      "ENTITY_STATUS_SCOPE" | "entityStatusInScope"
    >,
    Pick<typeof import("./entities/canonical.ts"), "normalizeEntityName">,
    Pick<
      typeof import("./entities/person-variants.ts"),
      "derivePersonNameVariants" | "isPersonCategory" | "personNameComparisonForm"
    > {}

/** The upkeepScan read group: what a hygiene scan reads of the claims. */
export interface ClaimsUpkeepScanGroup
  extends
    Pick<typeof import("./truth/conflicts.ts"), "computeTruthStateWithConflicts">,
    Pick<typeof import("./truth/store.ts"), "readClaimEvents">,
    Pick<
      typeof import("./entities/status-scope.ts"),
      "ENTITY_STATUS_SCOPE" | "entityStatusInScope"
    >,
    Pick<typeof import("./entities/types.ts"), "BRAIN_ENTITY_KIND"> {}

/** The upkeepReads read group: the entity names, index, lexicon and scope upkeep reads. */
export interface ClaimsUpkeepReadsGroup
  extends
    Pick<
      typeof import("./entities/canonical.ts"),
      | "MIN_ANCHOR_FORM_LENGTH"
      | "entityMatchForms"
      | "matchFormVariants"
      | "matchVariantsOccurIn"
      | "normalizeEntityName"
    >,
    Pick<typeof import("./entities/index-builder.ts"), "buildEntityIndex">,
    Pick<typeof import("./entities/lexicon.ts"), "resolveEntityLexicon">,
    Pick<
      typeof import("./entities/status-scope.ts"),
      "ENTITY_STATUS_SCOPE" | "entityStatusInScope"
    > {}

/** The diagnosticReads read group: what the checks of a brain read of the claims. */
export interface ClaimsDiagnosticReadsGroup
  extends
    Pick<typeof import("./dead-ends.ts"), "listDeadEnds">,
    Pick<
      typeof import("./entities/canonical.ts"),
      "ENTITY_QUOTE_VARIANT_CAUSE" | "anyDiffersOnlyByQuoteVariant" | "normalizeEntityName"
    >,
    Pick<
      typeof import("./entities/index-builder.ts"),
      | "ENTITY_CONFLICT_KIND"
      | "buildEntityIndex"
      | "conflictClaimants"
      | "entityIndexOver"
      | "heldApart"
    >,
    Pick<typeof import("./entities/label-hygiene.ts"), "findMalformedEntityLabels">,
    Pick<typeof import("./entities/person-nicknames.ts"), "PERSON_NICKNAMES_ARTIFACT_REL">,
    Pick<typeof import("./entities/person-variants.ts"), "isPersonCategory">,
    Pick<typeof import("./entities/registry.ts"), "resolvePersonDerivedIndex">,
    Pick<
      typeof import("./entities/semantic-dedup.ts"),
      "entityLexicalAliasCandidates" | "resolveEntitySemanticDedupConfig"
    >,
    Pick<
      typeof import("./entities/status-scope.ts"),
      "ENTITY_STATUS_SCOPE" | "entityStatusInScope"
    >,
    Pick<typeof import("./schema-integrity.ts"), "schemaMutationAuditDir">,
    Pick<typeof import("./schema-mutate.ts"), "BRAIN_CONFIG_TARGET"> {}

/** Every group by name. */
export interface ClaimsGroups {
  readonly schemaPack: ClaimsSchemaPackGroup;
  readonly schemaAdmin: ClaimsSchemaAdminGroup;
  readonly deadEnds: ClaimsDeadEndsGroup;
  readonly attributes: ClaimsAttributesGroup;
  readonly labels: ClaimsLabelsGroup;
  readonly labelSuggest: ClaimsLabelSuggestGroup;
  readonly derivedFacts: ClaimsDerivedFactsGroup;
  readonly designNotes: ClaimsDesignNotesGroup;
  readonly claimGraph: ClaimsClaimGraphGroup;
  readonly tensions: ClaimsTensionsGroup;
  readonly tensionVerdicts: ClaimsTensionVerdictsGroup;
  readonly ledger: ClaimsLedgerGroup;
  readonly truth: ClaimsTruthGroup;
  readonly guards: ClaimsGuardsGroup;
  readonly entityNames: ClaimsEntityNamesGroup;
  readonly entityScope: ClaimsEntityScopeGroup;
  readonly entityIndex: ClaimsEntityIndexGroup;
  readonly entityLexicon: ClaimsEntityLexiconGroup;
  readonly entities: ClaimsEntitiesGroup;
  readonly entityMerge: ClaimsEntityMergeGroup;
  readonly entityPairs: ClaimsEntityPairsGroup;
  readonly extraction: ClaimsExtractionGroup;
  readonly decomposition: ClaimsDecompositionGroup;
  readonly beliefs: ClaimsBeliefsGroup;
  readonly entityReads: ClaimsEntityReadsGroup;
  readonly upkeepScan: ClaimsUpkeepScanGroup;
  readonly upkeepReads: ClaimsUpkeepReadsGroup;
  readonly diagnosticReads: ClaimsDiagnosticReadsGroup;
}

/** The name of a group. */
export type ClaimsGroupName = keyof ClaimsGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type ClaimsGroupsOf<K extends ClaimsGroupName> = Intersection<ClaimsGroups[K]>;

/** The claims handle: one loader per group, and the members of several groups at once. */
export interface ClaimsHandle {
  schemaPack(): Promise<ClaimsSchemaPackGroup>;
  schemaAdmin(): Promise<ClaimsSchemaAdminGroup>;
  deadEnds(): Promise<ClaimsDeadEndsGroup>;
  attributes(): Promise<ClaimsAttributesGroup>;
  labels(): Promise<ClaimsLabelsGroup>;
  labelSuggest(): Promise<ClaimsLabelSuggestGroup>;
  derivedFacts(): Promise<ClaimsDerivedFactsGroup>;
  designNotes(): Promise<ClaimsDesignNotesGroup>;
  claimGraph(): Promise<ClaimsClaimGraphGroup>;
  tensions(): Promise<ClaimsTensionsGroup>;
  tensionVerdicts(): Promise<ClaimsTensionVerdictsGroup>;
  ledger(): Promise<ClaimsLedgerGroup>;
  truth(): Promise<ClaimsTruthGroup>;
  guards(): Promise<ClaimsGuardsGroup>;
  entityNames(): Promise<ClaimsEntityNamesGroup>;
  entityScope(): Promise<ClaimsEntityScopeGroup>;
  entityIndex(): Promise<ClaimsEntityIndexGroup>;
  entityLexicon(): Promise<ClaimsEntityLexiconGroup>;
  entities(): Promise<ClaimsEntitiesGroup>;
  entityMerge(): Promise<ClaimsEntityMergeGroup>;
  entityPairs(): Promise<ClaimsEntityPairsGroup>;
  extraction(): Promise<ClaimsExtractionGroup>;
  decomposition(): Promise<ClaimsDecompositionGroup>;
  beliefs(): Promise<ClaimsBeliefsGroup>;
  entityReads(): Promise<ClaimsEntityReadsGroup>;
  upkeepScan(): Promise<ClaimsUpkeepScanGroup>;
  upkeepReads(): Promise<ClaimsUpkeepReadsGroup>;
  diagnosticReads(): Promise<ClaimsDiagnosticReadsGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends ClaimsGroupName>(...names: ReadonlyArray<K>): Promise<ClaimsGroupsOf<K>>;
}

export function openClaims(): ClaimsHandle {
  const handle: ClaimsHandle = {
    async schemaPack(): Promise<ClaimsSchemaPackGroup> {
      const [schemaPack, schemaPackStore] = await Promise.all([
        import("./schema-pack.ts"),
        import("./schema-pack-store.ts"),
      ]);
      return {
        declaredPageTypes: schemaPack.declaredPageTypes,
        linkConstraintAllows: schemaPack.linkConstraintAllows,
        loadSchemaPack: schemaPack.loadSchemaPack,
        STORE_SCHEMA_PACK_SOURCE: schemaPackStore.STORE_SCHEMA_PACK_SOURCE,
        schemaRecordAttestation: schemaPackStore.schemaRecordAttestation,
      };
    },
    async schemaAdmin(): Promise<ClaimsSchemaAdminGroup> {
      const [schemaAdmin, schemaIntegrity, schemaMutate, schemaReport] = await Promise.all([
        import("./schema-admin.ts"),
        import("./schema-integrity.ts"),
        import("./schema-mutate.ts"),
        import("./schema-report.ts"),
      ]);
      return {
        applySchemaAdminMutations: schemaAdmin.applySchemaAdminMutations,
        buildSchemaGraph: schemaAdmin.buildSchemaGraph,
        buildSchemaLint: schemaAdmin.buildSchemaLint,
        buildSchemaStats: schemaAdmin.buildSchemaStats,
        buildSchemaSyncResult: schemaAdmin.buildSchemaSyncResult,
        coerceSchemaMutations: schemaAdmin.coerceSchemaMutations,
        explainSchemaToken: schemaAdmin.explainSchemaToken,
        getActiveSchemaPack: schemaAdmin.getActiveSchemaPack,
        listSchemaPacks: schemaAdmin.listSchemaPacks,
        parseSchemaMutationPayloads: schemaAdmin.parseSchemaMutationPayloads,
        reviewSchemaOrphans: schemaAdmin.reviewSchemaOrphans,
        SCHEMA_DECIDED_RECORDS_FIELD: schemaIntegrity.SCHEMA_DECIDED_RECORDS_FIELD,
        SCHEMA_IMPORT_BASELINE_ACTION: schemaIntegrity.SCHEMA_IMPORT_BASELINE_ACTION,
        SCHEMA_MUTATION_AUDIT_DIR: schemaIntegrity.SCHEMA_MUTATION_AUDIT_DIR,
        SCHEMA_PACK_INTEGRITY: schemaIntegrity.SCHEMA_PACK_INTEGRITY,
        assessSchemaPackIntegrity: schemaIntegrity.assessSchemaPackIntegrity,
        schemaMutationAuditDir: schemaIntegrity.schemaMutationAuditDir,
        BRAIN_CONFIG_TARGET: schemaMutate.BRAIN_CONFIG_TARGET,
        SCHEMA_ADOPT_ONLY_UNSWITCHED: schemaMutate.SCHEMA_ADOPT_ONLY_UNSWITCHED,
        previewSchemaMutations: schemaMutate.previewSchemaMutations,
        buildSchemaReport: schemaReport.buildSchemaReport,
      };
    },
    async deadEnds(): Promise<ClaimsDeadEndsGroup> {
      const deadEnds = await import("./dead-ends.ts");
      return {
        DEAD_END_MAX_ACTIVE: deadEnds.DEAD_END_MAX_ACTIVE,
        listDeadEnds: deadEnds.listDeadEnds,
        recordDeadEnd: deadEnds.recordDeadEnd,
      };
    },
    async attributes(): Promise<ClaimsAttributesGroup> {
      const attributes = await import("./attributes.ts");
      return {
        AttributeVocabularyError: attributes.AttributeVocabularyError,
        assignNoteAttribute: attributes.assignNoteAttribute,
        readAttributes: attributes.readAttributes,
        removeNoteAttribute: attributes.removeNoteAttribute,
        validateAttributeAssignment: attributes.validateAttributeAssignment,
      };
    },
    async labels(): Promise<ClaimsLabelsGroup> {
      const labels = await import("./labels.ts");
      return {
        LabelVocabularyError: labels.LabelVocabularyError,
        assignNoteLabel: labels.assignNoteLabel,
        removeNoteLabel: labels.removeNoteLabel,
      };
    },
    async labelSuggest(): Promise<ClaimsLabelSuggestGroup> {
      const labelSuggest = await import("./label-suggest.ts");
      return {
        LabelSuggestPrivateNoteError: labelSuggest.LabelSuggestPrivateNoteError,
        suggestNoteLabels: labelSuggest.suggestNoteLabels,
      };
    },
    async derivedFacts(): Promise<ClaimsDerivedFactsGroup> {
      const derivedFact = await import("./derived-fact.ts");
      return {
        DeriveFactError: derivedFact.DeriveFactError,
        deriveFact: derivedFact.deriveFact,
        parseDeriveFactInput: derivedFact.parseDeriveFactInput,
      };
    },
    async designNotes(): Promise<ClaimsDesignNotesGroup> {
      const designNote = await import("./design-note.ts");
      return {
        DesignNoteError: designNote.DesignNoteError,
        commitDesignNote: designNote.commitDesignNote,
        planDesignNote: designNote.planDesignNote,
      };
    },
    async claimGraph(): Promise<ClaimsClaimGraphGroup> {
      const claimGraph = await import("./claim-graph.ts");
      return {
        allClaims: claimGraph.allClaims,
        buildClaimGraph: claimGraph.buildClaimGraph,
        currentTruth: claimGraph.currentTruth,
        loadClaimGraph: claimGraph.loadClaimGraph,
        rebuildClaimGraph: claimGraph.rebuildClaimGraph,
        truthAt: claimGraph.truthAt,
        whatContests: claimGraph.whatContests,
        whatReplaced: claimGraph.whatReplaced,
      };
    },
    async tensions(): Promise<ClaimsTensionsGroup> {
      const tensions = await import("./tensions.ts");
      return {
        TensionError: tensions.TensionError,
        confirmTension: tensions.confirmTension,
        detectTensionsInVault: tensions.detectTensionsInVault,
        dismissTension: tensions.dismissTension,
        listTensions: tensions.listTensions,
        listUnresolvedTensions: tensions.listUnresolvedTensions,
        resolveTension: tensions.resolveTension,
        showTension: tensions.showTension,
        tensionWarningsForContextItems: tensions.tensionWarningsForContextItems,
      };
    },
    async tensionVerdicts(): Promise<ClaimsTensionVerdictsGroup> {
      const tensionVerdicts = await import("./tension-verdicts.ts");
      return {
        verifyTensions: tensionVerdicts.verifyTensions,
      };
    },
    async ledger(): Promise<ClaimsLedgerGroup> {
      const truthStore = await import("./truth/store.ts");
      return {
        CLAIMS_GRAMMAR: truthStore.CLAIMS_GRAMMAR,
        CLAIM_EVENT_MAX_COUNT: truthStore.CLAIM_EVENT_MAX_COUNT,
        ClaimWindowRefusal: truthStore.ClaimWindowRefusal,
        appendClaimEvent: truthStore.appendClaimEvent,
        readClaimEvents: truthStore.readClaimEvents,
        sweepClaimEvents: truthStore.sweepClaimEvents,
        truthDir: truthStore.truthDir,
      };
    },
    async truth(): Promise<ClaimsTruthGroup> {
      const [
        truthAggregate,
        truthClaimEventsReport,
        truthCollision,
        truthConflicts,
        truthContamination,
        truthEventsWindow,
        truthStatedClaims,
      ] = await Promise.all([
        import("./truth/aggregate.ts"),
        import("./truth/claim-events-report.ts"),
        import("./truth/collision.ts"),
        import("./truth/conflicts.ts"),
        import("./truth/contamination.ts"),
        import("./truth/events-window.ts"),
        import("./truth/stated-claims.ts"),
      ]);
      return {
        aggregateQuantities: truthAggregate.aggregateQuantities,
        claimEventsReport: truthClaimEventsReport.claimEventsReport,
        statedClaimEntities: truthClaimEventsReport.statedClaimEntities,
        collisionCandidates: truthCollision.collisionCandidates,
        detectAgentCollisions: truthCollision.detectAgentCollisions,
        computeTruthStateWithConflicts: truthConflicts.computeTruthStateWithConflicts,
        checkEntityContamination: truthContamination.checkEntityContamination,
        claimEventLimit: truthEventsWindow.claimEventLimit,
        StatedClaimsRefusal: truthStatedClaims.StatedClaimsRefusal,
        appendStatedClaims: truthStatedClaims.appendStatedClaims,
      };
    },
    async guards(): Promise<ClaimsGuardsGroup> {
      const [truthCorrectionPolicy, truthMergeGuard, truthValidity, entitiesFrontmatterTierMerge] =
        await Promise.all([
          import("./truth/correction-policy.ts"),
          import("./truth/merge-guard.ts"),
          import("./truth/validity.ts"),
          import("./entities/frontmatter-tier-merge.ts"),
        ]);
      return {
        correctionEndState: truthCorrectionPolicy.correctionEndState,
        guardEntityMerge: truthMergeGuard.guardEntityMerge,
        isValidityPoint: truthValidity.isValidityPoint,
        FrontmatterTierConflictError: entitiesFrontmatterTierMerge.FrontmatterTierConflictError,
        mergeFrontmatterTiered: entitiesFrontmatterTierMerge.mergeFrontmatterTiered,
      };
    },
    async entityNames(): Promise<ClaimsEntityNamesGroup> {
      const [entitiesCanonical, entitiesPersonVariants] = await Promise.all([
        import("./entities/canonical.ts"),
        import("./entities/person-variants.ts"),
      ]);
      return {
        ENTITY_QUOTE_VARIANT_CAUSE: entitiesCanonical.ENTITY_QUOTE_VARIANT_CAUSE,
        InvalidEntityLabelError: entitiesCanonical.InvalidEntityLabelError,
        MIN_ANCHOR_FORM_LENGTH: entitiesCanonical.MIN_ANCHOR_FORM_LENGTH,
        anyDiffersOnlyByQuoteVariant: entitiesCanonical.anyDiffersOnlyByQuoteVariant,
        entityIdentityKey: entitiesCanonical.entityIdentityKey,
        entityMatchForms: entitiesCanonical.entityMatchForms,
        matchFormVariants: entitiesCanonical.matchFormVariants,
        matchVariantsOccurIn: entitiesCanonical.matchVariantsOccurIn,
        normalizeEntityName: entitiesCanonical.normalizeEntityName,
        validateEntityCategory: entitiesCanonical.validateEntityCategory,
        derivePersonNameVariants: entitiesPersonVariants.derivePersonNameVariants,
        isPersonCategory: entitiesPersonVariants.isPersonCategory,
        personNameComparisonForm: entitiesPersonVariants.personNameComparisonForm,
      };
    },
    async entityScope(): Promise<ClaimsEntityScopeGroup> {
      const [entitiesPageScope, entitiesStatusScope, entitiesTypes] = await Promise.all([
        import("./entities/page-scope.ts"),
        import("./entities/status-scope.ts"),
        import("./entities/types.ts"),
      ]);
      return {
        vaultPageInStatusScope: entitiesPageScope.vaultPageInStatusScope,
        ENTITY_STATUS_SCOPE: entitiesStatusScope.ENTITY_STATUS_SCOPE,
        entityStatusInScope: entitiesStatusScope.entityStatusInScope,
        BRAIN_ENTITY_KIND: entitiesTypes.BRAIN_ENTITY_KIND,
        BRAIN_ENTITY_STATUS: entitiesTypes.BRAIN_ENTITY_STATUS,
        BRAIN_ENTITY_STATUS_VALUES: entitiesTypes.BRAIN_ENTITY_STATUS_VALUES,
        isBrainEntityStatus: entitiesTypes.isBrainEntityStatus,
      };
    },
    async entityIndex(): Promise<ClaimsEntityIndexGroup> {
      const entitiesIndexBuilder = await import("./entities/index-builder.ts");
      return {
        ENTITY_CONFLICT_KIND: entitiesIndexBuilder.ENTITY_CONFLICT_KIND,
        buildEntityIndex: entitiesIndexBuilder.buildEntityIndex,
        conflictClaimants: entitiesIndexBuilder.conflictClaimants,
        entityIndexOver: entitiesIndexBuilder.entityIndexOver,
        heldApart: entitiesIndexBuilder.heldApart,
        heldApartIds: entitiesIndexBuilder.heldApartIds,
      };
    },
    async entityLexicon(): Promise<ClaimsEntityLexiconGroup> {
      const [entitiesLexicon, entitiesPersonNicknames] = await Promise.all([
        import("./entities/lexicon.ts"),
        import("./entities/person-nicknames.ts"),
      ]);
      return {
        ENTITY_LEXICON_ARTIFACT_REL: entitiesLexicon.ENTITY_LEXICON_ARTIFACT_REL,
        deriveEntityLexicon: entitiesLexicon.deriveEntityLexicon,
        resolveEntityLexicon: entitiesLexicon.resolveEntityLexicon,
        writeEntityLexicon: entitiesLexicon.writeEntityLexicon,
        PERSON_NICKNAMES_ARTIFACT_REL: entitiesPersonNicknames.PERSON_NICKNAMES_ARTIFACT_REL,
        PersonNicknameConfigError: entitiesPersonNicknames.PersonNicknameConfigError,
        resolvePersonNicknameMap: entitiesPersonNicknames.resolvePersonNicknameMap,
      };
    },
    async entities(): Promise<ClaimsEntitiesGroup> {
      const [entitiesLabelHygiene, entitiesRegistry, entitiesSemanticDedup] = await Promise.all([
        import("./entities/label-hygiene.ts"),
        import("./entities/registry.ts"),
        import("./entities/semantic-dedup.ts"),
      ]);
      return {
        findMalformedEntityLabels: entitiesLabelHygiene.findMalformedEntityLabels,
        pruneEntityLabels: entitiesLabelHygiene.pruneEntityLabels,
        EntityAmbiguityError: entitiesRegistry.EntityAmbiguityError,
        archiveEntity: entitiesRegistry.archiveEntity,
        assertUpsertsAtReach: entitiesRegistry.assertUpsertsAtReach,
        getEntity: entitiesRegistry.getEntity,
        listEntities: entitiesRegistry.listEntities,
        relateEntities: entitiesRegistry.relateEntities,
        resolvePersonDerivedIndex: entitiesRegistry.resolvePersonDerivedIndex,
        resolveWriteTarget: entitiesRegistry.resolveWriteTarget,
        upsertEntity: entitiesRegistry.upsertEntity,
        entityLexicalAliasCandidates: entitiesSemanticDedup.entityLexicalAliasCandidates,
        resolveEntitySemanticDedupConfig: entitiesSemanticDedup.resolveEntitySemanticDedupConfig,
      };
    },
    async entityMerge(): Promise<ClaimsEntityMergeGroup> {
      const entitiesPageMerge = await import("./entities/page-merge.ts");
      return {
        EntityMergeError: entitiesPageMerge.EntityMergeError,
        applyEntityMerge: entitiesPageMerge.applyEntityMerge,
        entityMergePlanHash: entitiesPageMerge.entityMergePlanHash,
        planEntityMerge: entitiesPageMerge.planEntityMerge,
      };
    },
    async entityPairs(): Promise<ClaimsEntityPairsGroup> {
      const entitiesNotSame = await import("./entities/not-same.ts");
      return {
        recordNotSame: entitiesNotSame.recordNotSame,
        setEntitiesApart: entitiesNotSame.setEntitiesApart,
      };
    },
    async extraction(): Promise<ClaimsExtractionGroup> {
      const factExtract = await import("./fact-extract.ts");
      return {
        buildAnchorables: factExtract.buildAnchorables,
        extractFacts: factExtract.extractFacts,
        routeExtractedFacts: factExtract.routeExtractedFacts,
      };
    },
    async decomposition(): Promise<ClaimsDecompositionGroup> {
      const [atomicFacts, truthIngest] = await Promise.all([
        import("./atomic-facts.ts"),
        import("./truth/ingest.ts"),
      ]);
      return {
        anchorEntityForms: atomicFacts.anchorEntityForms,
        decomposeAtomicFacts: atomicFacts.decomposeAtomicFacts,
        entityNameEqualsAnchorForm: atomicFacts.entityNameEqualsAnchorForm,
        claimsFromAssertion: truthIngest.claimsFromAssertion,
      };
    },
    async beliefs(): Promise<ClaimsBeliefsGroup> {
      const beliefSemantic = await import("./belief-semantic.ts");
      return {
        BELIEF_VECTORS_BACKFILL_COMMAND: beliefSemantic.BELIEF_VECTORS_BACKFILL_COMMAND,
        isBeliefPath: beliefSemantic.isBeliefPath,
        scoreBeliefsByVector: beliefSemantic.scoreBeliefsByVector,
      };
    },
    async entityReads(): Promise<ClaimsEntityReadsGroup> {
      const [entitiesRegistry, entitiesStatusScope, entitiesCanonical, entitiesPersonVariants] =
        await Promise.all([
          import("./entities/registry.ts"),
          import("./entities/status-scope.ts"),
          import("./entities/canonical.ts"),
          import("./entities/person-variants.ts"),
        ]);
      return {
        listEntities: entitiesRegistry.listEntities,
        resolvePersonDerivedIndex: entitiesRegistry.resolvePersonDerivedIndex,
        ENTITY_STATUS_SCOPE: entitiesStatusScope.ENTITY_STATUS_SCOPE,
        entityStatusInScope: entitiesStatusScope.entityStatusInScope,
        normalizeEntityName: entitiesCanonical.normalizeEntityName,
        derivePersonNameVariants: entitiesPersonVariants.derivePersonNameVariants,
        isPersonCategory: entitiesPersonVariants.isPersonCategory,
        personNameComparisonForm: entitiesPersonVariants.personNameComparisonForm,
      };
    },
    async upkeepScan(): Promise<ClaimsUpkeepScanGroup> {
      const [truthConflicts, truthStore, entitiesStatusScope, entitiesTypes] = await Promise.all([
        import("./truth/conflicts.ts"),
        import("./truth/store.ts"),
        import("./entities/status-scope.ts"),
        import("./entities/types.ts"),
      ]);
      return {
        computeTruthStateWithConflicts: truthConflicts.computeTruthStateWithConflicts,
        readClaimEvents: truthStore.readClaimEvents,
        ENTITY_STATUS_SCOPE: entitiesStatusScope.ENTITY_STATUS_SCOPE,
        entityStatusInScope: entitiesStatusScope.entityStatusInScope,
        BRAIN_ENTITY_KIND: entitiesTypes.BRAIN_ENTITY_KIND,
      };
    },
    async upkeepReads(): Promise<ClaimsUpkeepReadsGroup> {
      const [entitiesCanonical, entitiesIndexBuilder, entitiesLexicon, entitiesStatusScope] =
        await Promise.all([
          import("./entities/canonical.ts"),
          import("./entities/index-builder.ts"),
          import("./entities/lexicon.ts"),
          import("./entities/status-scope.ts"),
        ]);
      return {
        MIN_ANCHOR_FORM_LENGTH: entitiesCanonical.MIN_ANCHOR_FORM_LENGTH,
        entityMatchForms: entitiesCanonical.entityMatchForms,
        matchFormVariants: entitiesCanonical.matchFormVariants,
        matchVariantsOccurIn: entitiesCanonical.matchVariantsOccurIn,
        normalizeEntityName: entitiesCanonical.normalizeEntityName,
        buildEntityIndex: entitiesIndexBuilder.buildEntityIndex,
        resolveEntityLexicon: entitiesLexicon.resolveEntityLexicon,
        ENTITY_STATUS_SCOPE: entitiesStatusScope.ENTITY_STATUS_SCOPE,
        entityStatusInScope: entitiesStatusScope.entityStatusInScope,
      };
    },
    async diagnosticReads(): Promise<ClaimsDiagnosticReadsGroup> {
      const [
        deadEnds,
        entitiesCanonical,
        entitiesIndexBuilder,
        entitiesLabelHygiene,
        entitiesPersonNicknames,
        entitiesPersonVariants,
        entitiesRegistry,
        entitiesSemanticDedup,
        entitiesStatusScope,
        schemaIntegrity,
        schemaMutate,
      ] = await Promise.all([
        import("./dead-ends.ts"),
        import("./entities/canonical.ts"),
        import("./entities/index-builder.ts"),
        import("./entities/label-hygiene.ts"),
        import("./entities/person-nicknames.ts"),
        import("./entities/person-variants.ts"),
        import("./entities/registry.ts"),
        import("./entities/semantic-dedup.ts"),
        import("./entities/status-scope.ts"),
        import("./schema-integrity.ts"),
        import("./schema-mutate.ts"),
      ]);
      return {
        listDeadEnds: deadEnds.listDeadEnds,
        ENTITY_QUOTE_VARIANT_CAUSE: entitiesCanonical.ENTITY_QUOTE_VARIANT_CAUSE,
        anyDiffersOnlyByQuoteVariant: entitiesCanonical.anyDiffersOnlyByQuoteVariant,
        normalizeEntityName: entitiesCanonical.normalizeEntityName,
        ENTITY_CONFLICT_KIND: entitiesIndexBuilder.ENTITY_CONFLICT_KIND,
        buildEntityIndex: entitiesIndexBuilder.buildEntityIndex,
        conflictClaimants: entitiesIndexBuilder.conflictClaimants,
        entityIndexOver: entitiesIndexBuilder.entityIndexOver,
        heldApart: entitiesIndexBuilder.heldApart,
        findMalformedEntityLabels: entitiesLabelHygiene.findMalformedEntityLabels,
        PERSON_NICKNAMES_ARTIFACT_REL: entitiesPersonNicknames.PERSON_NICKNAMES_ARTIFACT_REL,
        isPersonCategory: entitiesPersonVariants.isPersonCategory,
        resolvePersonDerivedIndex: entitiesRegistry.resolvePersonDerivedIndex,
        entityLexicalAliasCandidates: entitiesSemanticDedup.entityLexicalAliasCandidates,
        resolveEntitySemanticDedupConfig: entitiesSemanticDedup.resolveEntitySemanticDedupConfig,
        ENTITY_STATUS_SCOPE: entitiesStatusScope.ENTITY_STATUS_SCOPE,
        entityStatusInScope: entitiesStatusScope.entityStatusInScope,
        schemaMutationAuditDir: schemaIntegrity.schemaMutationAuditDir,
        BRAIN_CONFIG_TARGET: schemaMutate.BRAIN_CONFIG_TARGET,
      };
    },
    async groups<K extends ClaimsGroupName>(
      ...names: ReadonlyArray<K>
    ): Promise<ClaimsGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as ClaimsGroupsOf<K>;
    },
  };
  return handle;
}
