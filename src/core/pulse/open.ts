/**
 * The pulse handle: the operations of the pulse board in groups loaded on
 * demand.
 *
 * `openPulse()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener; a caller loads the
 * group it needs at the point where it needs it. Each member is the
 * function, class or value its file declares, unchanged: a store arrives as
 * a parameter or is opened from the configuration path of the call, and the
 * values of the process and the machine arrive from the caller, in the
 * ports the files of this module declare.
 */

/** The reads, the writes and the end of a session, with the readers of the project a call belongs to. */
export interface PulseCallGroup
  extends
    Pick<
      typeof import("./handler.ts"),
      | "isChildSession"
      | "openPulseStore"
      | "pulseRead"
      | "pulseRenumberDisplaced"
      | "pulseSessionEnd"
      | "pulseWrite"
    >,
    Pick<
      typeof import("./identity.ts"),
      | "pulseEarlierProjectOf"
      | "pulseGoneProjectOf"
      | "pulseFolderKeyOf"
      | "pulseGroupOf"
      | "pulseKnownIn"
      | "pulseProjectOf"
      | "pulseSessionOf"
    > {}

/** What the prompt hook renders for the owner's reply lines, with the rules shown to an agent. */
export interface PulseReplyGroup
  extends
    Pick<typeof import("./ask-rule.ts"), "PULSE_ASK_RULE">,
    Pick<typeof import("./constants.ts"), "PULSE_BLOCK_ORIGIN">,
    Pick<typeof import("./language-rule.ts"), "PULSE_LANGUAGE_RULE">,
    Pick<typeof import("./notice-rule.ts"), "PULSE_NOTICE_RULE">,
    Pick<typeof import("./reply.ts"), "renderReplyBusy" | "renderReplyContext" | "replyLines">,
    Pick<typeof import("./snapshot.ts"), "pulseReplyIndex"> {}

/** The block of the board a session starts with. */
export interface PulseBlockGroup extends Pick<
  typeof import("./session-block.ts"),
  "pulseSessionBlock"
> {}

/** The refresh, the snapshot and the settings of the board, with the check of what a refresh receives. */
export interface PulseBoardGroup
  extends
    Pick<
      typeof import("./snapshot.ts"),
      | "PulseBoardBusyError"
      | "pulseTurnReminderOn"
      | "pulseViewWriterRole"
      | "readPulseSnapshot"
      | "readSettingsRecords"
      | "refreshPulse"
    >,
    Pick<
      typeof import("./constants.ts"),
      "PULSE_HOOK_LOCK_BUDGET_MS" | "PULSE_STREAM" | "pulseOneLine"
    >,
    Pick<
      typeof import("./view-operations.ts"),
      "requireMembers" | "requirePulseLaunchOperations" | "requirePulseViewOperations"
    > {}

/** How a snapshot is shown: sections, tally, deadlines, order, names, marks and strings. */
export interface PulseListingGroup
  extends
    Pick<
      typeof import("./constants.ts"),
      | "PULSE_LINE_BREAK_CHARS"
      | "PULSE_OUTSIDE_GROUP"
      | "PULSE_OUTSIDE_ID"
      | "PULSE_OUTSIDE_LETTERS"
      | "PULSE_PAGE_LOCK"
      | "PULSE_STATE_DIR"
      | "PULSE_TEXT_FILE_MAX_BYTES"
    >,
    Pick<typeof import("./details-blocks.ts"), "pulseDetailsBlocks" | "pulseDetailsSpans">,
    Pick<typeof import("./group-order.ts"), "PULSE_OLD_ORDER_PREFIX" | "orderPulseGroups">,
    Pick<
      typeof import("./i18n.ts"),
      "PULSE_FIXED_LANGUAGE" | "PULSE_STRINGS" | "pulseGroupLabel" | "pulseTokenMarks"
    >,
    Pick<
      typeof import("./listing.ts"),
      "pulseReplaces" | "pulseSections" | "pulseShownDeadline" | "pulseShownStale" | "pulseTally"
    >,
    Pick<typeof import("./name-rule.ts"), "pulseShownName"> {}

/** The writes of the owner alone, and the names they are typed with. */
export interface PulseOwnerGroup
  extends
    Pick<typeof import("./adopt.ts"), "adoptPulseGroup">,
    Pick<typeof import("./move.ts"), "movePulseItem">,
    Pick<typeof import("./name-rule.ts"), "pulseNameRefusal">,
    Pick<typeof import("./project-name-read.ts"), "pulseProjectNamesOf">,
    Pick<
      typeof import("./project-names.ts"),
      "clearPulseProjectName" | "pulseTrimName" | "writePulseProjectName"
    >,
    Pick<typeof import("./resolver.ts"), "listSpellingItems"> {}

/** The owner's order of the projects, written from the board's page or a command. */
export interface PulseOrderGroup extends Pick<
  typeof import("./project-order.ts"),
  "clearPulseProjectOrder" | "writePulseProjectOrder"
> {}

/** The owner's words in the transcript of the calling session. */
export interface PulseQuoteGroup extends Pick<
  typeof import("./rename.ts"),
  "ownerQuoteProblem" | "readCallerTranscript"
> {}

/** The owner's mark of a notice as seen. */
export interface PulseSeenGroup extends Pick<typeof import("./seen.ts"), "pulseMarkSeen"> {}

/** The dispatcher of the change command, and its test run. */
export interface PulseDispatchGroup
  extends
    Pick<
      typeof import("./constants.ts"),
      "PULSE_TRIGGER_TEST_BUFFER" | "PULSE_TRIGGER_TEST_OUTPUT_CHARS"
    >,
    Pick<
      typeof import("./trigger-run.ts"),
      "pulseCommandFailure" | "runPulseDispatcher" | "testPulseCommand"
    > {}

/** The marks of outdated servers, their count and what is named of each. */
export interface PulseOutdatedGroup
  extends
    Pick<
      typeof import("./outdated-facts.ts"),
      "namedServerFacts" | "serverFolderName" | "serverProjectName"
    >,
    Pick<
      typeof import("./outdated-marks.ts"),
      | "OUTDATED_MARK_FORMAT"
      | "countOutdatedServers"
      | "outdatedServerMarkExists"
      | "writeOutdatedServerMark"
    > {}

/** The verdict over an ask an agent wrote outside the board. */
export interface PulseAskGroup
  extends
    Pick<
      typeof import("./ask-verdict.ts"),
      | "PULSE_ASK_DECISION_WAIT_MS"
      | "askVerdictConfig"
      | "askVerdictMode"
      | "askVerdictRequest"
      | "fencedLineMask"
      | "runAskVerdict"
    >,
    Pick<typeof import("./resolver.ts"), "TOKEN_PATTERN"> {}

/** The wake signal of a listening watch service, and the folder of the board's device-local files. */
export interface PulseWakeGroup extends Pick<
  typeof import("./wake-signal.ts"),
  "pokePulseWake" | "pulseStateFolder" | "pulseWakeHeld" | "pulseWakePath"
> {}

/** The merge of the board's records. */
export interface PulseFoldGroup
  extends
    Pick<typeof import("./fold.ts"), "foldPulse" | "readPulseRecords">,
    Pick<typeof import("./records.ts"), "isPulseRecordKind" | "isPulseV2RecordKind"> {}

/** The groups of the handle by name. */
export interface PulseGroups {
  readonly call: PulseCallGroup;
  readonly reply: PulseReplyGroup;
  readonly block: PulseBlockGroup;
  readonly board: PulseBoardGroup;
  readonly listing: PulseListingGroup;
  readonly owner: PulseOwnerGroup;
  readonly order: PulseOrderGroup;
  readonly quote: PulseQuoteGroup;
  readonly seen: PulseSeenGroup;
  readonly dispatch: PulseDispatchGroup;
  readonly outdated: PulseOutdatedGroup;
  readonly ask: PulseAskGroup;
  readonly wake: PulseWakeGroup;
  readonly fold: PulseFoldGroup;
}

/** The name of a group of the handle. */
export type PulseGroupName = keyof PulseGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type PulseGroupsOf<K extends PulseGroupName> = Intersection<PulseGroups[K]>;

/** The pulse handle: one loader per group, and the members of several groups at once. */
export interface PulseHandle {
  call(): Promise<PulseCallGroup>;
  reply(): Promise<PulseReplyGroup>;
  block(): Promise<PulseBlockGroup>;
  board(): Promise<PulseBoardGroup>;
  listing(): Promise<PulseListingGroup>;
  owner(): Promise<PulseOwnerGroup>;
  order(): Promise<PulseOrderGroup>;
  quote(): Promise<PulseQuoteGroup>;
  seen(): Promise<PulseSeenGroup>;
  dispatch(): Promise<PulseDispatchGroup>;
  outdated(): Promise<PulseOutdatedGroup>;
  ask(): Promise<PulseAskGroup>;
  wake(): Promise<PulseWakeGroup>;
  fold(): Promise<PulseFoldGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends PulseGroupName>(...names: ReadonlyArray<K>): Promise<PulseGroupsOf<K>>;
}

export function openPulse(): PulseHandle {
  const handle: PulseHandle = {
    async call(): Promise<PulseCallGroup> {
      const [handler, identity] = await Promise.all([
        import("./handler.ts"),
        import("./identity.ts"),
      ]);
      return {
        isChildSession: handler.isChildSession,
        openPulseStore: handler.openPulseStore,
        pulseRead: handler.pulseRead,
        pulseRenumberDisplaced: handler.pulseRenumberDisplaced,
        pulseSessionEnd: handler.pulseSessionEnd,
        pulseWrite: handler.pulseWrite,
        pulseEarlierProjectOf: identity.pulseEarlierProjectOf,
        pulseGoneProjectOf: identity.pulseGoneProjectOf,
        pulseFolderKeyOf: identity.pulseFolderKeyOf,
        pulseGroupOf: identity.pulseGroupOf,
        pulseKnownIn: identity.pulseKnownIn,
        pulseProjectOf: identity.pulseProjectOf,
        pulseSessionOf: identity.pulseSessionOf,
      };
    },
    async reply(): Promise<PulseReplyGroup> {
      const [askRule, constants, languageRule, noticeRule, reply, snapshot] = await Promise.all([
        import("./ask-rule.ts"),
        import("./constants.ts"),
        import("./language-rule.ts"),
        import("./notice-rule.ts"),
        import("./reply.ts"),
        import("./snapshot.ts"),
      ]);
      return {
        PULSE_ASK_RULE: askRule.PULSE_ASK_RULE,
        PULSE_BLOCK_ORIGIN: constants.PULSE_BLOCK_ORIGIN,
        PULSE_LANGUAGE_RULE: languageRule.PULSE_LANGUAGE_RULE,
        PULSE_NOTICE_RULE: noticeRule.PULSE_NOTICE_RULE,
        renderReplyBusy: reply.renderReplyBusy,
        renderReplyContext: reply.renderReplyContext,
        replyLines: reply.replyLines,
        pulseReplyIndex: snapshot.pulseReplyIndex,
      };
    },
    async block(): Promise<PulseBlockGroup> {
      const sessionBlock = await import("./session-block.ts");
      return {
        pulseSessionBlock: sessionBlock.pulseSessionBlock,
      };
    },
    async board(): Promise<PulseBoardGroup> {
      const [constants, snapshot, viewOperations] = await Promise.all([
        import("./constants.ts"),
        import("./snapshot.ts"),
        import("./view-operations.ts"),
      ]);
      return {
        PULSE_HOOK_LOCK_BUDGET_MS: constants.PULSE_HOOK_LOCK_BUDGET_MS,
        PULSE_STREAM: constants.PULSE_STREAM,
        pulseOneLine: constants.pulseOneLine,
        PulseBoardBusyError: snapshot.PulseBoardBusyError,
        pulseTurnReminderOn: snapshot.pulseTurnReminderOn,
        pulseViewWriterRole: snapshot.pulseViewWriterRole,
        readPulseSnapshot: snapshot.readPulseSnapshot,
        readSettingsRecords: snapshot.readSettingsRecords,
        refreshPulse: snapshot.refreshPulse,
        requireMembers: viewOperations.requireMembers,
        requirePulseLaunchOperations: viewOperations.requirePulseLaunchOperations,
        requirePulseViewOperations: viewOperations.requirePulseViewOperations,
      };
    },
    async listing(): Promise<PulseListingGroup> {
      const [constants, detailsBlocks, groupOrder, i18n, listing, nameRule] = await Promise.all([
        import("./constants.ts"),
        import("./details-blocks.ts"),
        import("./group-order.ts"),
        import("./i18n.ts"),
        import("./listing.ts"),
        import("./name-rule.ts"),
      ]);
      return {
        PULSE_LINE_BREAK_CHARS: constants.PULSE_LINE_BREAK_CHARS,
        PULSE_OUTSIDE_GROUP: constants.PULSE_OUTSIDE_GROUP,
        PULSE_OUTSIDE_ID: constants.PULSE_OUTSIDE_ID,
        PULSE_OUTSIDE_LETTERS: constants.PULSE_OUTSIDE_LETTERS,
        PULSE_PAGE_LOCK: constants.PULSE_PAGE_LOCK,
        PULSE_STATE_DIR: constants.PULSE_STATE_DIR,
        PULSE_TEXT_FILE_MAX_BYTES: constants.PULSE_TEXT_FILE_MAX_BYTES,
        pulseDetailsBlocks: detailsBlocks.pulseDetailsBlocks,
        pulseDetailsSpans: detailsBlocks.pulseDetailsSpans,
        PULSE_OLD_ORDER_PREFIX: groupOrder.PULSE_OLD_ORDER_PREFIX,
        orderPulseGroups: groupOrder.orderPulseGroups,
        PULSE_FIXED_LANGUAGE: i18n.PULSE_FIXED_LANGUAGE,
        PULSE_STRINGS: i18n.PULSE_STRINGS,
        pulseGroupLabel: i18n.pulseGroupLabel,
        pulseTokenMarks: i18n.pulseTokenMarks,
        pulseReplaces: listing.pulseReplaces,
        pulseSections: listing.pulseSections,
        pulseShownDeadline: listing.pulseShownDeadline,
        pulseShownStale: listing.pulseShownStale,
        pulseTally: listing.pulseTally,
        pulseShownName: nameRule.pulseShownName,
      };
    },
    async owner(): Promise<PulseOwnerGroup> {
      const [adopt, move, nameRule, projectNameRead, projectNames, resolver] = await Promise.all([
        import("./adopt.ts"),
        import("./move.ts"),
        import("./name-rule.ts"),
        import("./project-name-read.ts"),
        import("./project-names.ts"),
        import("./resolver.ts"),
      ]);
      return {
        adoptPulseGroup: adopt.adoptPulseGroup,
        movePulseItem: move.movePulseItem,
        pulseNameRefusal: nameRule.pulseNameRefusal,
        pulseProjectNamesOf: projectNameRead.pulseProjectNamesOf,
        clearPulseProjectName: projectNames.clearPulseProjectName,
        pulseTrimName: projectNames.pulseTrimName,
        writePulseProjectName: projectNames.writePulseProjectName,
        listSpellingItems: resolver.listSpellingItems,
      };
    },
    async order(): Promise<PulseOrderGroup> {
      const projectOrder = await import("./project-order.ts");
      return {
        clearPulseProjectOrder: projectOrder.clearPulseProjectOrder,
        writePulseProjectOrder: projectOrder.writePulseProjectOrder,
      };
    },
    async quote(): Promise<PulseQuoteGroup> {
      const rename = await import("./rename.ts");
      return {
        ownerQuoteProblem: rename.ownerQuoteProblem,
        readCallerTranscript: rename.readCallerTranscript,
      };
    },
    async seen(): Promise<PulseSeenGroup> {
      const seen = await import("./seen.ts");
      return {
        pulseMarkSeen: seen.pulseMarkSeen,
      };
    },
    async dispatch(): Promise<PulseDispatchGroup> {
      const [constants, triggerRun] = await Promise.all([
        import("./constants.ts"),
        import("./trigger-run.ts"),
      ]);
      return {
        PULSE_TRIGGER_TEST_BUFFER: constants.PULSE_TRIGGER_TEST_BUFFER,
        PULSE_TRIGGER_TEST_OUTPUT_CHARS: constants.PULSE_TRIGGER_TEST_OUTPUT_CHARS,
        pulseCommandFailure: triggerRun.pulseCommandFailure,
        runPulseDispatcher: triggerRun.runPulseDispatcher,
        testPulseCommand: triggerRun.testPulseCommand,
      };
    },
    async outdated(): Promise<PulseOutdatedGroup> {
      const [outdatedFacts, outdatedMarks] = await Promise.all([
        import("./outdated-facts.ts"),
        import("./outdated-marks.ts"),
      ]);
      return {
        namedServerFacts: outdatedFacts.namedServerFacts,
        serverFolderName: outdatedFacts.serverFolderName,
        serverProjectName: outdatedFacts.serverProjectName,
        OUTDATED_MARK_FORMAT: outdatedMarks.OUTDATED_MARK_FORMAT,
        countOutdatedServers: outdatedMarks.countOutdatedServers,
        outdatedServerMarkExists: outdatedMarks.outdatedServerMarkExists,
        writeOutdatedServerMark: outdatedMarks.writeOutdatedServerMark,
      };
    },
    async ask(): Promise<PulseAskGroup> {
      const [askVerdict, resolver] = await Promise.all([
        import("./ask-verdict.ts"),
        import("./resolver.ts"),
      ]);
      return {
        PULSE_ASK_DECISION_WAIT_MS: askVerdict.PULSE_ASK_DECISION_WAIT_MS,
        askVerdictConfig: askVerdict.askVerdictConfig,
        askVerdictMode: askVerdict.askVerdictMode,
        askVerdictRequest: askVerdict.askVerdictRequest,
        fencedLineMask: askVerdict.fencedLineMask,
        runAskVerdict: askVerdict.runAskVerdict,
        TOKEN_PATTERN: resolver.TOKEN_PATTERN,
      };
    },
    async wake(): Promise<PulseWakeGroup> {
      const wakeSignal = await import("./wake-signal.ts");
      return {
        pokePulseWake: wakeSignal.pokePulseWake,
        pulseStateFolder: wakeSignal.pulseStateFolder,
        pulseWakeHeld: wakeSignal.pulseWakeHeld,
        pulseWakePath: wakeSignal.pulseWakePath,
      };
    },
    async fold(): Promise<PulseFoldGroup> {
      const [fold, records] = await Promise.all([import("./fold.ts"), import("./records.ts")]);
      return {
        foldPulse: fold.foldPulse,
        readPulseRecords: fold.readPulseRecords,
        isPulseRecordKind: records.isPulseRecordKind,
        isPulseV2RecordKind: records.isPulseV2RecordKind,
      };
    },
    async groups<K extends PulseGroupName>(...names: ReadonlyArray<K>): Promise<PulseGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as PulseGroupsOf<K>;
    },
  };
  return handle;
}
