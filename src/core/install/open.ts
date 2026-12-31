/**
 * The install handle: how Open Second Brain is put into the programs of this
 * machine, checked there and taken out again, in groups loaded on demand.
 *
 * `openInstall()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener. Each member is the
 * function, class or value its file declares, unchanged: every operation
 * receives its environment, its vault and the operations of other modules it
 * needs from the caller, and refuses by name when one is missing.
 */

/** The environment group: the environment of a run, the host kinds and the record of what was installed. */
export interface InstallEnvironmentGroup
  extends
    Pick<
      typeof import("./env.ts"),
      "VAULT_NOT_CONFIGURED_REASON" | "buildInstallEnv" | "openInstallBlockReader"
    >,
    Pick<typeof import("./host-kinds.ts"), "HOST_KINDS">,
    Pick<typeof import("./manifest.ts"), "manifestPath">,
    Pick<typeof import("./types.ts"), "InstallError"> {}

/** The adapters group: the registered hosts and the server entries each one receives. */
export interface InstallAdaptersGroup
  extends
    Pick<typeof import("./adapters/all.ts"), "registerAllAdapters">,
    Pick<typeof import("./grok-asset.ts"), "grokMcpServers">,
    Pick<typeof import("./payload-host.ts"), "payloadAsWritten">,
    Pick<typeof import("./payload.ts"), "PayloadError" | "buildPayload">,
    Pick<typeof import("./registry.ts"), "defaultRegistry"> {}

/** The aider group: the context file and the session frame of a host without servers. */
export interface InstallAiderGroup extends Pick<
  typeof import("./adapters/aider-wrapper.ts"),
  "bracketAiderSession" | "renderAiderSidecar" | "resolveAiderSidecarPath"
> {}

/** The instructions group: the managed block in the instruction file of a host. */
export interface InstallInstructionsGroup extends Pick<
  typeof import("./instruction-block.ts"),
  | "applyInstructionBlock"
  | "instructionBlockTargetFor"
  | "instructionStepNoPrecedenceReason"
  | "planInstructionBlock"
  | "readInstructionBlockLock"
  | "uninstallInstructionBlock"
> {}

/** The rulesBlock group: the managed block of rules and its refusals. */
export interface InstallRulesBlockGroup extends Pick<
  typeof import("./rules-block.ts"),
  | "FUTURE_ANCHOR_ALLOWANCE_MS"
  | "RULES_BLOCK_ERROR_KIND"
  | "RULES_BLOCK_ID"
  | "RulesBlockError"
  | "readRulesBlock"
  | "removeRulesBlock"
  | "writeRulesBlock"
> {}

/** The orient group: the question a session is asked before its first tool call. */
export interface InstallOrientGroup extends Pick<
  typeof import("./pretool-orient.ts"),
  "decideOrient"
> {}

/** The headless group: the command that starts each host on a prompt, without its interface. */
export interface InstallHeadlessGroup extends Pick<
  typeof import("./headless-hosts.ts"),
  "HEADLESS_HOSTS" | "headlessHostOf"
> {}

/** The versions group: where the running code came from and which versions the host holds. */
export interface InstallVersionsGroup
  extends
    Pick<
      typeof import("./installed-version.ts"),
      | "applyingEntry"
      | "compareVersions"
      | "installRecordPathOf"
      | "installedVerdict"
      | "machineEntry"
      | "parseVersion"
      | "readInstallRecord"
      | "readSeenFile"
    >,
    Pick<typeof import("./integrations.ts"), "installedIntegrations">,
    Pick<
      typeof import("./origin.ts"),
      "assertNotRunnerCache" | "classifyOrigin" | "installOrigin"
    > {}

/** The launchers group: the launcher folder and the entries that lead to it. */
export interface InstallLaunchersGroup
  extends
    Pick<
      typeof import("./launcher-entry-state.ts"),
      | "LAUNCHER_MARKER"
      | "entryState"
      | "launcherTarget"
      | "launcherText"
      | "posixEntryState"
      | "windowsEntryState"
    >,
    Pick<
      typeof import("./launcher-layout.ts"),
      | "CLI_NAMES"
      | "LAUNCHER_FILE_MAX_BYTES"
      | "LAUNCHER_FORMAT"
      | "POINTER_NAME"
      | "launcherDir"
      | "launcherFileName"
      | "launcherLineEnd"
      | "launcherScriptBody"
      | "pointerProblem"
      | "pointerWorks"
      | "readLauncherFormat"
      | "readPointer"
      | "realOrResolved"
      | "samePath"
      | "scriptOf"
      | "within"
    > {}

/** The update group: the update of the installed targets, and which of them it would find changed. */
export interface InstallUpdateGroup
  extends
    Pick<typeof import("./adapters/recorded.ts"), "registerRecordedAdapters">,
    Pick<typeof import("./update.ts"), "driftedRegistrations" | "runUpdate"> {}

/** The commandProbe group: whether the program a host was told to start is still there. */
export interface InstallCommandProbeGroup extends Pick<
  typeof import("./command-probe.ts"),
  "COMMAND_PROBE_VERDICT" | "probeCommandResolvability"
> {}

/** The brain group: the creation of a brain in a vault, or in a store without one. */
export interface InstallBrainGroup extends Pick<typeof import("./init.ts"), "bootstrapBrain"> {}

/** The store group: the creation of the configured store, and the check of the claims a new brain needs. */
export interface InstallStoreGroup extends Pick<
  typeof import("./init-store.ts"),
  "ensureBrainStore" | "requireNewBrainClaims"
> {}

/** The boardHost group: the reads of this machine the task board asks its host for. */
export interface InstallBoardHostGroup extends Pick<
  typeof import("./board-host.ts"),
  "BOARD_HOST"
> {}

/** The ownership group: the statement of what the product keeps and sends. */
export interface InstallOwnershipGroup
  extends
    Pick<typeof import("./ownership-measure.ts"), "measureDataOwnership">,
    Pick<typeof import("./ownership.ts"), "renderDataOwnership"> {}

/** The readiness group: the probes of a finished install. */
export interface InstallReadinessGroup extends Pick<
  typeof import("./doctor-readiness.ts"),
  "READINESS_STATUS" | "runReadinessProbes"
> {}

/** The connection group: the check that starts a registered server and asks it for its tools. */
export interface InstallConnectionGroup
  extends
    Pick<
      typeof import("./connection-check.ts"),
      "CONNECTION_STATUS" | "CONNECTION_TIMEOUT_MS" | "checkConnections" | "connectionDeadline"
    >,
    Pick<typeof import("./wire-probe.ts"), "probeWire"> {}

/** The resolverParity group: the comparison with the vault the Hermes plugin resolves. */
export interface InstallResolverParityGroup extends Pick<
  typeof import("./doctor-hermes-parity.ts"),
  "checkHermesResolverParity"
> {}

/** The selftest group: the round trip through a scratch store. */
export interface InstallSelftestGroup extends Pick<
  typeof import("./doctor-selftest.ts"),
  "SELFTEST_STAGE_NAMES" | "runDoctorSelftest" | "selftestJsonPayload"
> {}

/** The friction group: what each host costs, side by side. */
export interface InstallFrictionGroup extends Pick<
  typeof import("./friction.ts"),
  "FRICTION_DIMENSIONS" | "buildFrictionMatrix" | "diffFrictionRows" | "frictionRowFor"
> {}

/** The configTemplate group: the settings file a new vault gets. */
export interface InstallConfigTemplateGroup extends Pick<
  typeof import("../brain/config-template.ts"),
  "DEFAULT_BRAIN_CONFIG_YAML"
> {}

/** The groups of the handle by name. */
export interface InstallGroups {
  readonly environment: InstallEnvironmentGroup;
  readonly adapters: InstallAdaptersGroup;
  readonly aider: InstallAiderGroup;
  readonly instructions: InstallInstructionsGroup;
  readonly rulesBlock: InstallRulesBlockGroup;
  readonly orient: InstallOrientGroup;
  readonly headless: InstallHeadlessGroup;
  readonly versions: InstallVersionsGroup;
  readonly launchers: InstallLaunchersGroup;
  readonly update: InstallUpdateGroup;
  readonly commandProbe: InstallCommandProbeGroup;
  readonly brain: InstallBrainGroup;
  readonly store: InstallStoreGroup;
  readonly configTemplate: InstallConfigTemplateGroup;
  readonly boardHost: InstallBoardHostGroup;
  readonly ownership: InstallOwnershipGroup;
  readonly readiness: InstallReadinessGroup;
  readonly connection: InstallConnectionGroup;
  readonly resolverParity: InstallResolverParityGroup;
  readonly selftest: InstallSelftestGroup;
  readonly friction: InstallFrictionGroup;
}

/** The name of a group of the handle. */
export type InstallGroupName = keyof InstallGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type InstallGroupsOf<K extends InstallGroupName> = Intersection<InstallGroups[K]>;

/** The install handle: one loader per group, and the members of several groups at once. */
export interface InstallHandle {
  environment(): Promise<InstallEnvironmentGroup>;
  adapters(): Promise<InstallAdaptersGroup>;
  aider(): Promise<InstallAiderGroup>;
  instructions(): Promise<InstallInstructionsGroup>;
  rulesBlock(): Promise<InstallRulesBlockGroup>;
  orient(): Promise<InstallOrientGroup>;
  headless(): Promise<InstallHeadlessGroup>;
  versions(): Promise<InstallVersionsGroup>;
  launchers(): Promise<InstallLaunchersGroup>;
  update(): Promise<InstallUpdateGroup>;
  commandProbe(): Promise<InstallCommandProbeGroup>;
  brain(): Promise<InstallBrainGroup>;
  store(): Promise<InstallStoreGroup>;
  configTemplate(): Promise<InstallConfigTemplateGroup>;
  boardHost(): Promise<InstallBoardHostGroup>;
  ownership(): Promise<InstallOwnershipGroup>;
  readiness(): Promise<InstallReadinessGroup>;
  connection(): Promise<InstallConnectionGroup>;
  resolverParity(): Promise<InstallResolverParityGroup>;
  selftest(): Promise<InstallSelftestGroup>;
  friction(): Promise<InstallFrictionGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends InstallGroupName>(...names: ReadonlyArray<K>): Promise<InstallGroupsOf<K>>;
}

export function openInstall(): InstallHandle {
  const handle: InstallHandle = {
    async environment(): Promise<InstallEnvironmentGroup> {
      const [env, hostKinds, manifest, types] = await Promise.all([
        import("./env.ts"),
        import("./host-kinds.ts"),
        import("./manifest.ts"),
        import("./types.ts"),
      ]);
      return {
        VAULT_NOT_CONFIGURED_REASON: env.VAULT_NOT_CONFIGURED_REASON,
        buildInstallEnv: env.buildInstallEnv,
        openInstallBlockReader: env.openInstallBlockReader,
        HOST_KINDS: hostKinds.HOST_KINDS,
        manifestPath: manifest.manifestPath,
        InstallError: types.InstallError,
      };
    },
    async adapters(): Promise<InstallAdaptersGroup> {
      const [adaptersAll, grokAsset, payloadHost, payload, registry] = await Promise.all([
        import("./adapters/all.ts"),
        import("./grok-asset.ts"),
        import("./payload-host.ts"),
        import("./payload.ts"),
        import("./registry.ts"),
      ]);
      return {
        registerAllAdapters: adaptersAll.registerAllAdapters,
        grokMcpServers: grokAsset.grokMcpServers,
        payloadAsWritten: payloadHost.payloadAsWritten,
        PayloadError: payload.PayloadError,
        buildPayload: payload.buildPayload,
        defaultRegistry: registry.defaultRegistry,
      };
    },
    async aider(): Promise<InstallAiderGroup> {
      const adaptersAiderWrapper = await import("./adapters/aider-wrapper.ts");
      return {
        bracketAiderSession: adaptersAiderWrapper.bracketAiderSession,
        renderAiderSidecar: adaptersAiderWrapper.renderAiderSidecar,
        resolveAiderSidecarPath: adaptersAiderWrapper.resolveAiderSidecarPath,
      };
    },
    async instructions(): Promise<InstallInstructionsGroup> {
      const instructionBlock = await import("./instruction-block.ts");
      return {
        applyInstructionBlock: instructionBlock.applyInstructionBlock,
        instructionBlockTargetFor: instructionBlock.instructionBlockTargetFor,
        instructionStepNoPrecedenceReason: instructionBlock.instructionStepNoPrecedenceReason,
        planInstructionBlock: instructionBlock.planInstructionBlock,
        readInstructionBlockLock: instructionBlock.readInstructionBlockLock,
        uninstallInstructionBlock: instructionBlock.uninstallInstructionBlock,
      };
    },
    async rulesBlock(): Promise<InstallRulesBlockGroup> {
      const rulesBlock = await import("./rules-block.ts");
      return {
        FUTURE_ANCHOR_ALLOWANCE_MS: rulesBlock.FUTURE_ANCHOR_ALLOWANCE_MS,
        RULES_BLOCK_ERROR_KIND: rulesBlock.RULES_BLOCK_ERROR_KIND,
        RULES_BLOCK_ID: rulesBlock.RULES_BLOCK_ID,
        RulesBlockError: rulesBlock.RulesBlockError,
        readRulesBlock: rulesBlock.readRulesBlock,
        removeRulesBlock: rulesBlock.removeRulesBlock,
        writeRulesBlock: rulesBlock.writeRulesBlock,
      };
    },
    async orient(): Promise<InstallOrientGroup> {
      const pretoolOrient = await import("./pretool-orient.ts");
      return {
        decideOrient: pretoolOrient.decideOrient,
      };
    },
    async headless(): Promise<InstallHeadlessGroup> {
      const headlessHosts = await import("./headless-hosts.ts");
      return {
        HEADLESS_HOSTS: headlessHosts.HEADLESS_HOSTS,
        headlessHostOf: headlessHosts.headlessHostOf,
      };
    },
    async versions(): Promise<InstallVersionsGroup> {
      const [installedVersion, integrations, origin] = await Promise.all([
        import("./installed-version.ts"),
        import("./integrations.ts"),
        import("./origin.ts"),
      ]);
      return {
        applyingEntry: installedVersion.applyingEntry,
        compareVersions: installedVersion.compareVersions,
        installRecordPathOf: installedVersion.installRecordPathOf,
        installedVerdict: installedVersion.installedVerdict,
        machineEntry: installedVersion.machineEntry,
        parseVersion: installedVersion.parseVersion,
        readInstallRecord: installedVersion.readInstallRecord,
        readSeenFile: installedVersion.readSeenFile,
        installedIntegrations: integrations.installedIntegrations,
        assertNotRunnerCache: origin.assertNotRunnerCache,
        classifyOrigin: origin.classifyOrigin,
        installOrigin: origin.installOrigin,
      };
    },
    async launchers(): Promise<InstallLaunchersGroup> {
      const [launcherEntryState, launcherLayout] = await Promise.all([
        import("./launcher-entry-state.ts"),
        import("./launcher-layout.ts"),
      ]);
      return {
        LAUNCHER_MARKER: launcherEntryState.LAUNCHER_MARKER,
        entryState: launcherEntryState.entryState,
        launcherTarget: launcherEntryState.launcherTarget,
        launcherText: launcherEntryState.launcherText,
        posixEntryState: launcherEntryState.posixEntryState,
        windowsEntryState: launcherEntryState.windowsEntryState,
        CLI_NAMES: launcherLayout.CLI_NAMES,
        LAUNCHER_FILE_MAX_BYTES: launcherLayout.LAUNCHER_FILE_MAX_BYTES,
        LAUNCHER_FORMAT: launcherLayout.LAUNCHER_FORMAT,
        POINTER_NAME: launcherLayout.POINTER_NAME,
        launcherDir: launcherLayout.launcherDir,
        launcherFileName: launcherLayout.launcherFileName,
        launcherLineEnd: launcherLayout.launcherLineEnd,
        launcherScriptBody: launcherLayout.launcherScriptBody,
        pointerProblem: launcherLayout.pointerProblem,
        pointerWorks: launcherLayout.pointerWorks,
        readLauncherFormat: launcherLayout.readLauncherFormat,
        readPointer: launcherLayout.readPointer,
        realOrResolved: launcherLayout.realOrResolved,
        samePath: launcherLayout.samePath,
        scriptOf: launcherLayout.scriptOf,
        within: launcherLayout.within,
      };
    },
    async update(): Promise<InstallUpdateGroup> {
      const [recorded, update] = await Promise.all([
        import("./adapters/recorded.ts"),
        import("./update.ts"),
      ]);
      return {
        registerRecordedAdapters: recorded.registerRecordedAdapters,
        driftedRegistrations: update.driftedRegistrations,
        runUpdate: update.runUpdate,
      };
    },
    async commandProbe(): Promise<InstallCommandProbeGroup> {
      const commandProbe = await import("./command-probe.ts");
      return {
        COMMAND_PROBE_VERDICT: commandProbe.COMMAND_PROBE_VERDICT,
        probeCommandResolvability: commandProbe.probeCommandResolvability,
      };
    },
    async brain(): Promise<InstallBrainGroup> {
      const init = await import("./init.ts");
      return {
        bootstrapBrain: init.bootstrapBrain,
      };
    },
    async store(): Promise<InstallStoreGroup> {
      const initStore = await import("./init-store.ts");
      return {
        ensureBrainStore: initStore.ensureBrainStore,
        requireNewBrainClaims: initStore.requireNewBrainClaims,
      };
    },
    async configTemplate(): Promise<InstallConfigTemplateGroup> {
      const configTemplate = await import("../brain/config-template.ts");
      return {
        DEFAULT_BRAIN_CONFIG_YAML: configTemplate.DEFAULT_BRAIN_CONFIG_YAML,
      };
    },
    async boardHost(): Promise<InstallBoardHostGroup> {
      const boardHost = await import("./board-host.ts");
      return {
        BOARD_HOST: boardHost.BOARD_HOST,
      };
    },
    async ownership(): Promise<InstallOwnershipGroup> {
      const [ownershipMeasure, ownership] = await Promise.all([
        import("./ownership-measure.ts"),
        import("./ownership.ts"),
      ]);
      return {
        measureDataOwnership: ownershipMeasure.measureDataOwnership,
        renderDataOwnership: ownership.renderDataOwnership,
      };
    },
    async readiness(): Promise<InstallReadinessGroup> {
      const doctorReadiness = await import("./doctor-readiness.ts");
      return {
        READINESS_STATUS: doctorReadiness.READINESS_STATUS,
        runReadinessProbes: doctorReadiness.runReadinessProbes,
      };
    },
    async connection(): Promise<InstallConnectionGroup> {
      const [connectionCheck, wireProbe] = await Promise.all([
        import("./connection-check.ts"),
        import("./wire-probe.ts"),
      ]);
      return {
        CONNECTION_STATUS: connectionCheck.CONNECTION_STATUS,
        CONNECTION_TIMEOUT_MS: connectionCheck.CONNECTION_TIMEOUT_MS,
        checkConnections: connectionCheck.checkConnections,
        connectionDeadline: connectionCheck.connectionDeadline,
        probeWire: wireProbe.probeWire,
      };
    },
    async resolverParity(): Promise<InstallResolverParityGroup> {
      const doctorHermesParity = await import("./doctor-hermes-parity.ts");
      return {
        checkHermesResolverParity: doctorHermesParity.checkHermesResolverParity,
      };
    },
    async selftest(): Promise<InstallSelftestGroup> {
      const doctorSelftest = await import("./doctor-selftest.ts");
      return {
        SELFTEST_STAGE_NAMES: doctorSelftest.SELFTEST_STAGE_NAMES,
        runDoctorSelftest: doctorSelftest.runDoctorSelftest,
        selftestJsonPayload: doctorSelftest.selftestJsonPayload,
      };
    },
    async friction(): Promise<InstallFrictionGroup> {
      const friction = await import("./friction.ts");
      return {
        FRICTION_DIMENSIONS: friction.FRICTION_DIMENSIONS,
        buildFrictionMatrix: friction.buildFrictionMatrix,
        diffFrictionRows: friction.diffFrictionRows,
        frictionRowFor: friction.frictionRowFor,
      };
    },
    async groups<K extends InstallGroupName>(
      ...names: ReadonlyArray<K>
    ): Promise<InstallGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as InstallGroupsOf<K>;
    },
  };
  return handle;
}
