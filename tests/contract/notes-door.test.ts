/**
 * The public surface of the door of `core/brain/notes`: the door exports
 * the opener `openNotes` and type names only, each type forwarded from the
 * file that declares it in a whole type statement. Every operation is a
 * member of exactly one group of the notes handle; `NOTES_GROUP_FILES`
 * holds the files each group loads and `INVENTORY` the members each file
 * contributes, each member the identical binding its file declares. Names a
 * kernel door declares and names only tests take stay out, and the command
 * and tool files reach notes only through the door.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import { openNotes } from "../../src/core/brain/notes/index.ts";
import { NOTES_GROUP_FILES } from "../helpers/notes-groups.ts";
import { sourcePath, sourceProgram } from "../helpers/source-program.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);
const mkTemp = tempDirs();
const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = join(REPO, "src", "core", "brain", "notes", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./create-note.ts": { values: ["createNote"], types: ["CreateNoteInput", "CreateNoteResult"] },
  "./destructive-effects.ts": { values: [], types: ["SourceCleanupEffects"] },
  "./folder-lifecycle.ts": {
    values: ["folderLifecycle", "isFolderLifecycleAction"],
    types: ["FolderLifecycleResult"],
  },
  "./index-refresh.ts": {
    values: [],
    types: ["IndexEvidence", "NoteRefreshOperations", "PostWriteRefreshClaim"],
  },
  "./inline-scan.ts": { values: ["scanInline"], types: [] },
  "./inline.ts": {
    values: [
      "MARKDOWN_MARKER_GRAMMAR",
      "discoverMarkers",
      "discoverMarkersDetailed",
      "isFeedbackMarker",
    ],
    types: ["ParsedMarker"],
  },
  "./lifecycle.ts": {
    values: ["noteLifecycle"],
    types: ["NoteLifecycleResult", "NoteReferenceReport"],
  },
  "./log-window.ts": { values: ["LogWindowBoundError"], types: [] },
  "./marker-routing.ts": { values: [], types: ["SkillProposalQueue"] },
  "./marker-writeback.ts": {
    values: ["MarkerWritebackGuardrailError", "applyMarkerWritebacks"],
    types: ["MarkerWritebackEntry"],
  },
  "./note-walk.ts": {
    values: ["buildNoteWalkRules", "resolveNoteRoots", "tensionNoteWalk", "walkMarkdownFiles"],
    types: [
      "BasenameReadPolicy",
      "MarkerScanPolicy",
      "NoteAttributePolicy",
      "NoteBatchPolicy",
      "NoteRootsPolicy",
      "NoteTargetPolicy",
      "NoteViewGuardPolicy",
      "NoteWalkFile",
      "NoteWalkPolicy",
      "PendingPageResolutionPolicy",
      "PendingResolutionPolicy",
      "PendingSignalReads",
      "RetiredReadPolicy",
      "WikilinkRetargetPolicy",
    ],
  },
  "./note.ts": { values: ["appendBrainNote"], types: [] },
  "./page-meta/page-id.ts": {
    values: [
      "MergeChainError",
      "pageIdToPath",
      "reportMergeChain",
      "resolveCanonicalId",
      "setMergedInto",
    ],
    types: [],
  },
  "./pending/pending-lanes.ts": {
    values: [
      "InvalidPendingIdError",
      "PendingApplyConflictError",
      "PendingSignalNotFoundError",
      "applyPendingLane",
      "assertStagedTargetsAtReach",
      "laneOfId",
      "listPendingLane",
      "listPendingPages",
      "rejectPendingLane",
      "settledEntryIsPrivate",
      "stageForReview",
    ],
    types: ["PendingViewGuard"],
  },
  "./pending/settlement.ts": {
    values: ["interestFolder", "recordPendingInterest", "settledWriteReport"],
    types: ["SettledRow", "SettledWrite", "StagedWrite", "StagedWritePort"],
  },
  "./prompt-prefix.ts": {
    values: [
      "canonicalSegment",
      "deterministicPrefix",
      "emitPromptPrefixMetric",
      "summarizePrefixPass",
    ],
    types: [],
  },
  "./read-note.ts": { values: ["readNotePart"], types: ["NotePart", "ReadNotePartInput"] },
  "./section-edit.ts": { values: ["editedText"], types: [] },
  "./record-reads.ts": {
    values: ["collectAllBasenames", "readAllRetiredRecords", "readLogSnapshot"],
    types: ["LogRecord", "LogSnapshot", "UnreadableLogDay"],
  },
  "./revert.ts": {
    values: ["NOTE_REVERT_ACTION", "applyNoteRevert", "noteRevertDigest", "planNoteRevert"],
    types: ["NoteRevertEntry", "NoteRevertSelector"],
  },
  "./scaffold-stub.ts": {
    values: ["requireScaffoldPolicy", "scaffoldStub"],
    types: ["ScaffoldStubInput", "ScaffoldStubResult"],
  },
  "./wikilink-retarget.ts": {
    values: ["basenameCollides", "retargetWikilinks"],
    types: [
      "RetargetWikilinksOptions",
      "WikilinkRetarget",
      "WikilinkRetargetReport",
      "WikilinkRewriteFailure",
    ],
  },
  "./write-advisory.ts": {
    values: ["adviseIncomingFeedback", "adviseUnroutableCapture", "captureRoutingHintField"],
    types: ["CaptureRoutingHint", "PreferenceForContradiction", "WriteConflictAdvisory"],
  },
  "./write-batch.ts": {
    values: ["applyWriteBatch"],
    types: [
      "AppendNoteOperation",
      "NoteWriteAudit",
      "UpdateNoteOperation",
      "WriteBatchOpResult",
      "WriteBatchReceipt",
      "WriteBatchResult",
      "WriteOperation",
    ],
  },
  "./write-destinations.ts": { values: ["listWriteDestinations"], types: ["WriteDestinationRow"] },
  "./write-log.ts": {
    values: ["isLegacyPairDevice", "listNoteWrites"],
    types: ["NoteWriteRecord"],
  },
  "./write-path-advisory.ts": { values: [], types: ["WritePathAdvisoryField"] },
  "./write-record.ts": { values: ["WRITE_IMAGE_RETENTION_DAYS", "pruneWriteImages"], types: [] },
  "./write-session/engine.ts": {
    values: [
      "WriteSessionRequestError",
      "abandonSession",
      "approveSession",
      "noSourcePageNamed",
      "openArtifactSession",
      "sessionEnvelope",
      "sessionNamesSourcePage",
      "sessionTargetWithheld",
    ],
    types: [
      "SessionBindingPolicy",
      "SessionSubmitPolicy",
      "SourcePageClaim",
      "SourcePageLookup",
      "WriteSessionRequestReason",
    ],
  },
  "./write-session/panel.ts": {
    values: ["dispatchSubmit", "openPanelSession", "submitToPanelSession"],
    types: [],
  },
  "./write-session/personas.ts": {
    values: ["listPersonas", "removePersona", "setPersona"],
    types: [],
  },
  "./write-session/store.ts": {
    values: ["listWriteSessions", "readWriteSession", "sweepWriteSessions"],
    types: [],
  },
  "./write-session/types.ts": { values: [], types: ["WriteSessionEnvelope", "WriteSessionIntent"] },
  "./write-session/validate.ts": { values: ["validateArtifact"], types: [] },
  "./writeback-contract.ts": {
    values: [
      "WRITEBACK_CONTRACT_FINDING",
      "WRITEBACK_CONTRACT_RECOVERY",
      "auditClaudeCodeInstructions",
      "auditWorkspaceWritebackContract",
      "resolveShadowedInstructionContracts",
    ],
    types: ["ClaudeCodeInstructionRow", "WritebackContractFinding", "WritebackContractShadow"],
  },
};

/** The types the opener adds to the door, each forwarded from `./open.ts`. */
const OPENER_TYPES: ReadonlyArray<string> = [
  "NotesGroupName",
  "NotesGroups",
  "NotesGroupsOf",
  "NotesHandle",
  ...Object.keys(NOTES_GROUP_FILES).map(
    (group) => `Notes${group[0]!.toUpperCase()}${group.slice(1)}Group`,
  ),
];
/**
 * Names a notes file reads or forwards for its own tests, by the kernel
 * door that declares each: importers take them there, never through this door.
 */
const KERNEL_NAMES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "src/core/paths/index.ts": [
    "ARTIFACT_MAX_BYTES",
    "CREATE_NOTE_IF_EXISTS",
    "CreateNoteError",
    "MAX_BATCH_OPERATIONS",
    "NOTE_CONFIG_INVALID_CODE",
    "NOTE_LIFECYCLE_ACTIONS",
    "NOTE_REVERT_ERROR",
    "NOTE_WRITE_OPS",
    "NoteEditError",
    "NoteLifecycleError",
    "NoteRevertError",
    "NoteTemplateError",
    "NoteTitleResolutionError",
    "PENDING_STAGED_DIAGNOSTIC_CODE",
    "PENDING_STAGE_CONFLICT_CODE",
    "PendingStageConflictError",
    "ReadNoteError",
    "ScaffoldStubError",
    "WRITE_BATCH_RECEIPT_STATUS",
    "WRITE_PATH_ADVISORY_KEY",
    "WriteBatchError",
    "WriteRefusedError",
  ],
};

const MEMBER_COUNT = 85;
const TYPE_COUNT = 67;
/** Names only tests take from a module file. */
const PRIVATE_NAMES = ["encodePendingTargetPath", "decodePendingTargetPath"] as const;
/** The compiler codes of an import of a name a module does not export. */
const MISSING_EXPORT = [2305, 2724];
const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();
/** Every member of the groups: the values that left the door's own exports. */
const memberValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const inventoryTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));
const expectedValues = ["openNotes"];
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

/** The handlers of the commands and tools notes owns, and the other entries that reach notes code. */
const HANDLER_FILES = [
  "src/cli/brain/verbs/apply-markers.ts",
  "src/cli/brain/verbs/feedback.ts",
  "src/cli/brain/verbs/import-session.ts",
  "src/cli/brain/verbs/lessons.ts",
  "src/cli/brain/verbs/note.ts",
  "src/cli/brain/verbs/note-lifecycle.ts",
  "src/cli/brain/verbs/panel.ts",
  "src/cli/brain/verbs/pending.ts",
  "src/cli/brain/verbs/scaffold-stub.ts",
  "src/cli/brain/verbs/scan-inline.ts",
  "src/cli/brain/verbs/session.ts",
  "src/cli/brain/verbs/tension.ts",
  "src/cli/brain/verbs/writes.ts",
  "src/cli/brain/helpers.ts",
  "src/cli/brain/upgrade-render.ts",
  "src/mcp/brain/context-session-tools.ts",
  "src/mcp/brain/evidence-tools.ts",
  "src/mcp/brain/feedback-tool.ts",
  "src/mcp/brain/ingest-source-tools.ts",
  "src/mcp/brain/lifecycle-file-tools.ts",
  "src/mcp/brain/notes-shared.ts",
  "src/mcp/brain/notes-tools.ts",
  "src/mcp/brain/notes-write-tools.ts",
  "src/mcp/brain/query-tools.ts",
  "src/mcp/brain/query-writes-tools.ts",
  "src/mcp/brain/tension-tools.ts",
  "src/mcp/brain/write-batch-tools.ts",
  "src/mcp/rule-claims-operations.ts",
  "src/mcp/tool-error-codes.ts",
];

describe("the door of core/brain/notes", () => {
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
    expect(origin.get("openNotes")).toBe("./open.ts");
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
    const handle = openNotes() as unknown as Record<string, () => Promise<object>>;
    const loaded = await Promise.all(
      Object.entries(NOTES_GROUP_FILES).map(async ([group, files]) => ({
        group,
        files,
        members: (await handle[group]!()) as Record<string, unknown>,
        modules: (await Promise.all(
          files.map((file) => import(join(REPO, "src", "core", "brain", "notes", file))),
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
    const [merged, walk, retarget] = (await Promise.all([
      openNotes().groups("walk", "retarget"),
      openNotes().walk(),
      openNotes().retarget(),
    ])) as unknown as ReadonlyArray<Record<string, unknown>>;
    expect(merged).toEqual({ ...walk, ...retarget });
  });

  test("no group holds a fact a kernel door declares, and that door exports it", async () => {
    for (const [door, names] of Object.entries(KERNEL_NAMES)) {
      const kernel = (await import(sourcePath(door))) as Record<string, unknown>;
      for (const name of names) {
        expect([name, name in kernel, memberValues.includes(name)]).toEqual([name, true, false]);
      }
    }
  });

  test("the names only tests take are neither exported nor a member of a group", () => {
    for (const name of PRIVATE_NAMES) expect(memberValues).not.toContain(name);
    const compileCase = (source: string): number[] => {
      const dir = mkTemp("o2b-notes-door-private-");
      const file = join(dir, "case.ts");
      writeFileSync(file, `${source}\n`);
      const program = sourceProgram([file]);
      const sourceFile = program.getSourceFile(file)!;
      return [
        ...program.getSyntacticDiagnostics(sourceFile),
        ...program.getSemanticDiagnostics(sourceFile),
      ].map((d) => d.code);
    };
    const door = JSON.stringify(DOOR);
    // The neighbour compiles clean, so a diagnostic below is the missing export.
    expect(compileCase(`import { openNotes } from ${door}; export { openNotes };`)).toEqual([]);
    for (const name of PRIVATE_NAMES) {
      const codes = compileCase(`import { ${name} } from ${door}; export { ${name} };`);
      expect([name, codes.some((code) => MISSING_EXPORT.includes(code))]).toEqual([name, true]);
    }
  });

  test("every handler reaches notes only through the door", () => {
    for (const handler of HANDLER_FILES) {
      const file = sourcePath(handler);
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
          const folded = normalized.includes("core/brain/notes/")
            ? "core/brain/notes/" + normalized.split("core/brain/notes/")[1]
            : normalized;
          if (folded.startsWith("core/brain/notes/") && folded !== "core/brain/notes/index.ts") {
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
