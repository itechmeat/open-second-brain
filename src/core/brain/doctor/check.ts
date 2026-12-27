/**
 * The shape every doctor check shares.
 *
 * The checks have nothing to do with one another - a malformed
 * timestamp and an escaping symlink are unrelated conditions - so what
 * holds the pass together is this contract rather than any shared logic:
 * each check reads the one context the pass built and writes findings
 * into the two streams the report is partitioned from. A new check joins
 * the pass by being added to the registry array in `doctor.ts`.
 */

import type { DoctorHost } from "./host.ts";
import type { BoardHealthGroup, BoardNamesGroup, BoardStoreSource } from "../../board/index.ts";
import type {
  PayloadReferencesPort,
  StoreMemoryPort,
  UpkeepPayloadsGroup,
  UpkeepStaleDependenciesGroup,
  UpkeepStorageSizesGroup,
} from "../../upkeep/index.ts";
import type {
  StoreMigrationDiagnosticsGroup,
  StoreMigrationReportGroup,
  StoreMigrationSizesGroup,
} from "../../store-migration/index.ts";
import type { TransportReach } from "../../paths/index.ts";
import type { ClaimsDiagnosticReadsGroup } from "../../claims/index.ts";
import type { SearchConfigOperations, SearchDiagnosticsGroup } from "../../search/index.ts";
import type { UncertainEntry } from "../../integrity/index.ts";
import type { MarkdownNeutralizeMode, MarkerGrammarPort } from "../text/neutralize-markdown.ts";
import type { BrainConfig, DoctorIssue } from "../types.ts";
import type {
  LogRecord,
  UnreadableLogDay,
  BasenameReadPolicy,
  NotesPageIdsGroup,
  NotesRecordReadsGroup,
  RetiredReadPolicy,
} from "../notes/index.ts";
import type {
  PolicyDiagnosticSettingsGroup,
  PolicyDiagnosticSignalsGroup,
} from "../policy/index.ts";
import type {
  DreamDecisionReads,
  DreamDiagnosticsGroup,
  DreamOwnerStatusReads,
} from "../../dream/index.ts";
import type { TopicsTitlesGroup, TopicsViewWriterGroup } from "../../topics/index.ts";
import type { ViewWriterFactsGroup } from "../../view/index.ts";
import type {
  RulesDiagnosticReadsGroup,
  RulesDiagnosticWorkGroup,
  RulesDreamScanGroup,
} from "../../rules/index.ts";
import type { PreferenceRecord } from "./records.ts";
import type { OwnerProtection } from "../secrets/index.ts";
import type { PlatformDirsEnv } from "../../paths/index.ts";
import type { BacklinkIndexPort, OrphanSessionPort } from "../link-graph/index.ts";

/** The basename universe of the wikilinks and the page view it is read through. */
export type KnownBasenamesPort = BasenameReadPolicy &
  Pick<NotesRecordReadsGroup, "collectAllBasenames">;

/** The notes operations the pass and its checks call, with the readers those operations take. */
export type DoctorNotesPort = KnownBasenamesPort &
  RetiredReadPolicy &
  Pick<NotesRecordReadsGroup, "readAllRetiredRecords" | "readLogSnapshot"> &
  Pick<NotesPageIdsGroup, "pageIdToPath" | "reportMergeChain"> &
  MarkerGrammarPort;

/** What the checks read of the settings, the rules, the claims and the search index. */
export type DoctorReadsPort = PolicyDiagnosticSettingsGroup &
  RulesDiagnosticReadsGroup &
  ClaimsDiagnosticReadsGroup &
  SearchDiagnosticsGroup;

/** The payload inventory, the storage measurement and the stale dependencies of upkeep. */
export type DoctorUpkeepPort = Pick<
  UpkeepPayloadsGroup,
  "buildPayloadInventory" | "findOversizedContinuityRows" | "isNameablePlace"
> &
  UpkeepStaleDependenciesGroup &
  UpkeepStorageSizesGroup;

/** What the checks read of the store migration of this machine. */
export type DoctorMigrationPort = StoreMigrationDiagnosticsGroup &
  StoreMigrationSizesGroup &
  Pick<StoreMigrationReportGroup, "AUTO_MIGRATION_STATE" | "autoMigrationReport">;

/** What an approved repair and a remediation write rules with. */
export type DoctorWorkPort = RulesDiagnosticWorkGroup;

/** What a repair reads beyond the pass: its writers, its codes and the next step of a finding. */
export type DoctorRepairPort = DoctorWorkPort & PolicyDiagnosticSignalsGroup;

/** What the pass reads from its caller: the policy and claims operations, and the record views. */
export type DoctorPolicy = DoctorReadsPort &
  DoctorUpkeepPort &
  DoctorMigrationPort &
  DoctorNotesPort &
  BacklinkIndexPort &
  OrphanSessionPort &
  StoreMemoryPort &
  PayloadReferencesPort &
  RulesDreamScanGroup &
  DoctorDreamReads &
  DoctorDreamPort &
  DoctorTopicsPort &
  DoctorViewPort &
  DoctorBoardPort;

/** What the checks read of the dream: its owner, its queue, its replay, its day and its scan. */
export type DoctorDreamPort = DreamDiagnosticsGroup;

/** What the checks read of the topics: the titles of the private decision pages. */
export type DoctorTopicsPort = TopicsTitlesGroup;

/** What the reads of the dream take in turn: the decision model and the settings. */
export type DoctorDreamReads = DreamDecisionReads & DreamOwnerStatusReads;

/** What the checks read of the task board: the names of its files in a view folder, and its capture. */
export type DoctorBoardPort = Pick<BoardNamesGroup, "chooseBoardFamilyNames" | "entryTaking"> &
  BoardHealthGroup;

/** What the check of the view writer reads the role and its publications with. */
export type DoctorViewPort = ViewWriterFactsGroup &
  Pick<TopicsViewWriterGroup, "VIEW_WRITER_KINDS" | "foldViewWriter">;

/** What a repair takes from its caller: everything a pass reads, and its own port. */
export type DoctorRepairPolicy = DoctorPolicy & DoctorRepairPort;

/**
 * Everything the checks read, resolved once per pass.
 *
 * The two record snapshots and the basename universe are built up-front
 * rather than per check: several checks walk the same directories, and
 * re-parsing them once per lint is what this context exists to prevent.
 */
export interface DoctorCheckContext {
  /** The policy operations the checks read from their caller. */
  readonly policy: DoctorPolicy;
  readonly vault: string;
  /** The store whose capture health the board check reads; absent, it skips that part. */
  readonly board?: BoardStoreSource;
  /** Counts the rules a restore would bring back; absent, the check of them says nothing. */
  readonly restorableRules?: () => number;
  /** Wall clock for the age-based lints, so tests can pin it. */
  readonly now: Date;
  /** Resolved `_brain.yaml`, or absent when it could not be loaded. */
  readonly config: BrainConfig | undefined;
  /** What `_brain.yaml` names a command with, when `config` was read from it. */
  readonly commandsInFile?: NonNullable<Parameters<DoctorPolicy["commandFindings"]>[2]>;
  /**
   * Search-index path for index-backed checks. When absent, the store
   * integrity check skips itself and the embeddings-health check falls
   * back to the path the search configuration resolves.
   */
  readonly dbPath: string | undefined;
  /**
   * The `o2b` config file the pass was invoked against (C1).
   *
   * Carried on the context rather than discovered by the check that
   * needs it, so a check reading a runtime gate is testable without
   * mutating process environment. Absent means the caller named none and
   * the resolver falls back to its own default discovery - the same
   * answer the runtime itself would get.
   */
  readonly configPath: string;
  /** Environment record the runtime-gate twins resolve against. Required, as on `configPath`. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Whether the caller may read a vault-relative path, for the checks
   * that count before any finding is filtered: a page it rejects spends
   * no slot of a cap and moves no count. Absent means every page counts.
   */
  readonly readable?: (rel: string) => boolean;
  /**
   * How far the caller had to reach, for the checks whose findings carry
   * whole-vault figures: those figures move when a page the caller may
   * not read appears or goes, so below local reach such a check answers
   * in the uncertain stream, by name and without the figures. Absent
   * reads as local - the shell caller, which already holds the
   * filesystem. A wire surface resolves its caller's reach and passes it
   * here; it never leaves this absent.
   */
  readonly reach?: TransportReach;
  /**
   * The caller is below local reach: the broken-backlinks check ignores
   * references made only by log events of the store's `private` partition,
   * and the store check reports nothing about that partition. Absent reads
   * as false (the operator's own shell).
   */
  readonly withholdsPrivate?: boolean;
  /**
   * The caller reads the pass's errors and warnings alone and drops its
   * advice (a repair and its preview, a count, a semantic verdict). A check that only advises and
   * keeps a result on this machine for that is not run for it. Absent
   * reads as false.
   */
  readonly issuesOnly?: boolean;
  /**
   * Reads the mode of the write-time markdown neutralization gate, as the
   * pass was handed it (`RunDoctorOptions.readMarkdownNeutralizeMode`);
   * the planted-rows finding words itself by it.
   */
  readonly readMarkdownNeutralizeMode: () => MarkdownNeutralizeMode;
  /**
   * Owner protection for the custody reads the token and secrets checks
   * make, supplied by host or entry code through the pass options.
   */
  readonly protectToOwner: OwnerProtection;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  /** Platform directories of the host, for the attestation record check. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The search index stamp read, for the attestation verify recompute. */
  readonly readIndexStamp: (vault: string) => string | null;
  /** What the checks read of this machine and of host code of the installation. */
  readonly host: DoctorHost;
  /** Every valid wikilink target inside `Brain/`, keyed by basename. */
  readonly knownBasenames: ReadonlySet<string>;
  /**
   * Frontmatter ids to the files that declare them. The record checks
   * fill it as they walk and the duplicate-id check reads it once they
   * are done, which is why it is the one mutable member here - the
   * ordering that makes it work is the registry's ordering.
   */
  readonly idIndex: Map<string, string[]>;
  readonly preferences: ReadonlyArray<PreferenceRecord>;
  /**
   * The log days, for the lints that walk the log: on a store-only
   * machine only the event types those lints read (`DOCTOR_LOG_EVENTS`),
   * on an unswitched one every event of the day files.
   */
  readonly logs: ReadonlyArray<LogRecord>;
  /**
   * Log days the snapshot above could not read. Optional so a context
   * built by hand stays valid; absent reads as none.
   */
  readonly unreadableLogDays?: ReadonlyArray<UnreadableLogDay>;
}

/**
 * The two streams a check writes into. `issues` is partitioned by
 * severity into the report's warnings and errors; `uncertain` carries
 * sub-operations the doctor attempted but cannot claim it verified.
 */
export interface DoctorFindings {
  readonly issues: DoctorIssue[];
  readonly uncertain: UncertainEntry[];
}

/**
 * The context a store-side check reads (design D14, task 2.10): the parts
 * of {@link DoctorCheckContext} that do not come from a vault, with the
 * vault itself `null` when none is configured. A store-side check runs in
 * the vault pass and in the no-vault pass alike.
 */
export interface StoreSideCheckContext extends Pick<
  DoctorCheckContext,
  | "policy"
  | "commandsInFile"
  | "now"
  | "dbPath"
  | "configPath"
  | "board"
  | "restorableRules"
  | "readable"
  | "reach"
  | "withholdsPrivate"
  | "issuesOnly"
  | "protectToOwner"
  | "platformDirsEnv"
  | "readIndexStamp"
  | "env"
  | "host"
> {
  readonly vault: string | null;
}

/** A check over the brain store and this machine's state, not the vault's files. */
export interface StoreSideDoctorCheck {
  readonly failSoft: boolean;
  run(ctx: StoreSideCheckContext, out: DoctorFindings): void;
}

export interface DoctorCheck {
  /**
   * True when a throw from `run` is swallowed by the pass, so one
   * broken scan cannot mask the findings of every check after it.
   *
   * False for the checks over the store's structural core - the config,
   * the record frontmatter, the id index, the logs, the backlinks. A
   * failure there does not leave the report incomplete, it leaves it
   * wrong, so the throw propagates out of `runDoctor` instead.
   */
  readonly failSoft: boolean;
  run(ctx: DoctorCheckContext, out: DoctorFindings): void;
}

/**
 * The installation and machine checks of the passes (module catalogue,
 * Hypothesis 15): checks of the host this process runs on rather than of
 * a vault. They are registered when a pass is assembled, each at its
 * established position in every pass that runs it, so the host can supply
 * them on its own; their files stay under `doctor/` until they move to
 * `core/install`.
 */
export interface InstallationChecks {
  /** The count of records that name no session, beside the orphan check (full pass). */
  readonly sessionIdentityCheck: DoctorCheck;
  /** The lessons blocks written into the agent rules files (full and archived-tree passes). */
  readonly lessonsBlockCheck: DoctorCheck;
  /** The stale lock probe, which knows the automatic upgrade's own lock (full pass). */
  readonly staleLockProbe: DoctorCheck;
  /** The discipline window (store-side checks). */
  readonly disciplineDoctorCheck: StoreSideDoctorCheck;
  /** The discipline jobs an earlier release left behind (store-side checks). */
  readonly legacyDisciplineJobsCheck: StoreSideDoctorCheck;
}
