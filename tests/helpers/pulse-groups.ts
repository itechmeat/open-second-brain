/**
 * The groups of the pulse handle as the door test pins them: the files a
 * group loads by its own imports, with the members each gives.
 */
export const PULSE_GROUP_MEMBERS: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  call: {
    "./handler.ts": [
      "isChildSession",
      "openPulseStore",
      "pulseRead",
      "pulseRenumberDisplaced",
      "pulseSessionEnd",
      "pulseWrite",
    ],
    "./identity.ts": [
      "pulseEarlierProjectOf",
      "pulseFolderKeyOf",
      "pulseGoneProjectOf",
      "pulseGroupOf",
      "pulseKnownIn",
      "pulseProjectOf",
      "pulseSessionOf",
    ],
  },
  reply: {
    "./ask-rule.ts": ["PULSE_ASK_RULE"],
    "./constants.ts": ["PULSE_BLOCK_ORIGIN"],
    "./language-rule.ts": ["PULSE_LANGUAGE_RULE"],
    "./notice-rule.ts": ["PULSE_NOTICE_RULE"],
    "./reply.ts": ["renderReplyBusy", "renderReplyContext", "replyLines"],
    "./snapshot.ts": ["pulseReplyIndex"],
  },
  block: {
    "./session-block.ts": ["pulseSessionBlock"],
  },
  board: {
    "./constants.ts": ["PULSE_HOOK_LOCK_BUDGET_MS", "PULSE_STREAM", "pulseOneLine"],
    "./snapshot.ts": [
      "PulseBoardBusyError",
      "pulseTurnReminderOn",
      "pulseViewWriterRole",
      "readPulseSnapshot",
      "readSettingsRecords",
      "refreshPulse",
    ],
    "./view-operations.ts": [
      "requireMembers",
      "requirePulseLaunchOperations",
      "requirePulseViewOperations",
    ],
  },
  listing: {
    "./constants.ts": [
      "PULSE_LINE_BREAK_CHARS",
      "PULSE_OUTSIDE_GROUP",
      "PULSE_OUTSIDE_ID",
      "PULSE_OUTSIDE_LETTERS",
      "PULSE_PAGE_LOCK",
      "PULSE_STATE_DIR",
      "PULSE_TEXT_FILE_MAX_BYTES",
    ],
    "./details-blocks.ts": ["pulseDetailsBlocks", "pulseDetailsSpans"],
    "./group-order.ts": ["PULSE_OLD_ORDER_PREFIX", "orderPulseGroups"],
    "./i18n.ts": ["PULSE_FIXED_LANGUAGE", "PULSE_STRINGS", "pulseGroupLabel", "pulseTokenMarks"],
    "./listing.ts": [
      "pulseReplaces",
      "pulseSections",
      "pulseShownDeadline",
      "pulseShownStale",
      "pulseTally",
    ],
    "./name-rule.ts": ["pulseShownName"],
  },
  owner: {
    "./adopt.ts": ["adoptPulseGroup"],
    "./move.ts": ["movePulseItem"],
    "./name-rule.ts": ["pulseNameRefusal"],
    "./project-name-read.ts": ["pulseProjectNamesOf"],
    "./project-names.ts": ["clearPulseProjectName", "pulseTrimName", "writePulseProjectName"],
    "./resolver.ts": ["listSpellingItems"],
  },
  order: {
    "./project-order.ts": ["clearPulseProjectOrder", "writePulseProjectOrder"],
  },
  quote: {
    "./rename.ts": ["ownerQuoteProblem", "readCallerTranscript"],
  },
  seen: {
    "./seen.ts": ["pulseMarkSeen"],
  },
  dispatch: {
    "./constants.ts": ["PULSE_TRIGGER_TEST_BUFFER", "PULSE_TRIGGER_TEST_OUTPUT_CHARS"],
    "./trigger-run.ts": ["pulseCommandFailure", "runPulseDispatcher", "testPulseCommand"],
  },
  outdated: {
    "./outdated-facts.ts": ["namedServerFacts", "serverFolderName", "serverProjectName"],
    "./outdated-marks.ts": [
      "OUTDATED_MARK_FORMAT",
      "countOutdatedServers",
      "outdatedServerMarkExists",
      "writeOutdatedServerMark",
    ],
  },
  ask: {
    "./ask-verdict.ts": [
      "PULSE_ASK_DECISION_WAIT_MS",
      "askVerdictConfig",
      "askVerdictMode",
      "askVerdictRequest",
      "fencedLineMask",
      "runAskVerdict",
    ],
    "./resolver.ts": ["TOKEN_PATTERN"],
  },
  wake: {
    "./wake-signal.ts": ["pokePulseWake", "pulseStateFolder", "pulseWakeHeld", "pulseWakePath"],
  },
  fold: {
    "./fold.ts": ["foldPulse", "readPulseRecords"],
    "./records.ts": ["isPulseRecordKind", "isPulseV2RecordKind"],
  },
};

/** The types the door forwards, by the file that declares each. */
export const PULSE_DOOR_TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./ask-verdict.ts": ["AskVerdictFn"],
  "./change-context.ts": ["ChangeRefusal", "PulseChangeInput"],
  "./dispatcher-host.ts": ["PulseDispatcherHost"],
  "./fold.ts": ["FoldedItem", "PulseFold"],
  "./handler.ts": [
    "PulseCall",
    "PulseCaller",
    "PulseReadAnswer",
    "PulseRefusal",
    "PulseWriteAnswer",
    "PulseWriteInput",
  ],
  "./host-facts.ts": ["PulseCommandSettings", "PulseHostFacts", "PulsePlaceHost"],
  "./i18n.ts": ["PulseStrings"],
  "./model-operations.ts": ["PulseModelOperations"],
  "./outdated-marks.ts": ["OutdatedCountOptions"],
  "./project-names.ts": ["PulseNameWrite"],
  "./project-order.ts": ["PulseOrderContext"],
  "./quote-operations.ts": ["PulseQuoteOperations"],
  "./read.ts": ["CompactItem", "FullItem"],
  "./settings-operations.ts": ["PulseSettingsOperations"],
  "./snapshot.ts": ["RefreshResult"],
  "./types.ts": [
    "OutdatedServerCount",
    "PulseSnapshot",
    "SnapshotGroup",
    "SnapshotItem",
    "SnapshotSession",
  ],
  "./view-operations.ts": [
    "BoardPageStep",
    "BoardPageStepLoader",
    "CurrentPulseSnapshot",
    "PulseLaunchOperations",
    "PulseLaunchOptions",
    "PulsePageOptions",
    "PulsePageOutcome",
    "PulseSpawned",
    "PulseViewOperations",
  ],
};
