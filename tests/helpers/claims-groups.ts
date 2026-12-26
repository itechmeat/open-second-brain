/**
 * The files each group of the claims handle loads, by the name of the
 * group. The door test and the load test hold the opener to this table.
 */
export const CLAIMS_GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  schemaPack: ["./schema-pack.ts", "./schema-pack-store.ts"],
  schemaAdmin: [
    "./schema-admin.ts",
    "./schema-integrity.ts",
    "./schema-mutate.ts",
    "./schema-report.ts",
  ],
  deadEnds: ["./dead-ends.ts"],
  attributes: ["./attributes.ts"],
  labels: ["./labels.ts"],
  labelSuggest: ["./label-suggest.ts"],
  derivedFacts: ["./derived-fact.ts"],
  designNotes: ["./design-note.ts"],
  claimGraph: ["./claim-graph.ts"],
  tensions: ["./tensions.ts"],
  tensionVerdicts: ["./tension-verdicts.ts"],
  ledger: ["./truth/store.ts"],
  truth: [
    "./truth/aggregate.ts",
    "./truth/claim-events-report.ts",
    "./truth/collision.ts",
    "./truth/conflicts.ts",
    "./truth/contamination.ts",
    "./truth/events-window.ts",
    "./truth/stated-claims.ts",
  ],
  guards: [
    "./truth/correction-policy.ts",
    "./truth/merge-guard.ts",
    "./truth/validity.ts",
    "./entities/frontmatter-tier-merge.ts",
  ],
  entityNames: ["./entities/canonical.ts", "./entities/person-variants.ts"],
  entityScope: ["./entities/page-scope.ts", "./entities/status-scope.ts", "./entities/types.ts"],
  entityIndex: ["./entities/index-builder.ts"],
  entityLexicon: ["./entities/lexicon.ts", "./entities/person-nicknames.ts"],
  entities: [
    "./entities/label-hygiene.ts",
    "./entities/registry.ts",
    "./entities/semantic-dedup.ts",
  ],
  entityMerge: ["./entities/page-merge.ts"],
  entityPairs: ["./entities/not-same.ts"],
  extraction: ["./fact-extract.ts"],
  decomposition: ["./atomic-facts.ts", "./truth/ingest.ts"],
  beliefs: ["./belief-semantic.ts"],
};

/**
 * The files of the read groups, which repeat members of the groups above
 * over fewer files; the door test names the members of each.
 */
export const CLAIMS_READ_GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  entityReads: [
    "./entities/registry.ts",
    "./entities/status-scope.ts",
    "./entities/canonical.ts",
    "./entities/person-variants.ts",
  ],
  upkeepScan: [
    "./truth/conflicts.ts",
    "./truth/store.ts",
    "./entities/status-scope.ts",
    "./entities/types.ts",
  ],
  upkeepReads: [
    "./entities/canonical.ts",
    "./entities/index-builder.ts",
    "./entities/lexicon.ts",
    "./entities/status-scope.ts",
  ],
  diagnosticReads: [
    "./dead-ends.ts",
    "./entities/canonical.ts",
    "./entities/index-builder.ts",
    "./entities/label-hygiene.ts",
    "./entities/person-nicknames.ts",
    "./entities/person-variants.ts",
    "./entities/registry.ts",
    "./entities/semantic-dedup.ts",
    "./entities/status-scope.ts",
    "./schema-integrity.ts",
    "./schema-mutate.ts",
  ],
};
