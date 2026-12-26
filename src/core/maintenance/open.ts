/**
 * The maintenance handle: how this machine keeps a vault, its index and its
 * own programs current, and what the host gives the boards and the view, in
 * groups loaded on demand.
 *
 * `openMaintenance()` is synchronous, reads nothing and holds no state.
 * Every group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener. Each member is the
 * function, class or value its file declares, unchanged.
 */

/** The operations the pulse board, its watch service and a render of the human view receive. */
export interface MaintenancePulseGroup extends Pick<
  typeof import("./pulse-operations.ts"),
  | "PULSE_HOST_FACTS"
  | "VIEW_PASS_HOST"
  | "noteMissingPulseOperation"
  | "pulseQuoteOperations"
  | "pulseSettingsOperations"
  | "pulseViewOperations"
  | "viewRenderBoard"
  | "viewRenderPulse"
> {}

/** The task board's store of this machine, and the board work of a dream pass. */
export interface MaintenanceBoardGroup
  extends
    Pick<typeof import("./board-dream-work.ts"), "BOARD_DREAM_WORK">,
    Pick<typeof import("./board-store.ts"), "boardStoreLook"> {}

/** The source of this machine's task board alone, for a command that renders beside it. */
export interface MaintenanceBoardStoreGroup extends Pick<
  typeof import("./board-store.ts"),
  "boardStoreSource"
> {}

/** The steps of the automatic view pass that other modules give. */
export interface MaintenanceViewPassGroup extends Pick<
  typeof import("./view-pass-steps.ts"),
  "viewPassSteps"
> {}

/** Bringing a vault current: its managed files, its index, its store and the owner of the dream. */
export interface MaintenanceCurrentGroup extends Pick<
  typeof import("./ensure-current.ts"),
  "ensureVaultCurrent" | "startSelfHealReindex"
> {}

/** The programs of this checkout: their command lines and their detached starts. */
export interface MaintenanceProgramsGroup
  extends
    Pick<typeof import("./detached-launcher.ts"), "HOST_PULSE_LAUNCH" | "hostDetachedLauncher">,
    Pick<
      typeof import("./o2b-command.ts"),
      | "currentRuntime"
      | "o2bCommand"
      | "runSelf"
      | "selfCommand"
      | "spawnFreshenChild"
      | "spawnSelfDetached"
    > {}

/** The upgrade of the managed files, asked for or started by itself. */
export interface MaintenanceUpgradeGroup
  extends
    Pick<typeof import("./self-heal-upgrade.ts"), "runSelfHealUpgrade">,
    Pick<
      typeof import("./upgrade.ts"),
      | "BrainUpgradeError"
      | "BrainUpgradeStoreOnlyError"
      | "applyUpgrade"
      | "planUpgrade"
      | "upgradeBlockedByStore"
    > {}

/** The record of the automatic upgrade: its lock, its failure and what they mean. */
export interface MaintenanceUpgradeStateGroup extends Pick<
  typeof import("./self-heal-upgrade-state.ts"),
  | "checkSelfHealUpgrade"
  | "clearSelfHealUpgradeFailure"
  | "describeSelfHealUpgradeFailure"
  | "readSelfHealUpgradeFailure"
  | "recordSelfHealUpgradeFailure"
  | "selfHealUpgradeLockAdvice"
> {}

/** The outcome of an automatic rebuild of the search index. */
export interface MaintenanceReindexGroup extends Pick<
  typeof import("./self-heal-reindex.ts"),
  "SELF_HEAL_REINDEX_OUTCOME" | "recordSelfHealOutcome"
> {}

/** The packages of this checkout. */
export interface MaintenanceDependenciesGroup extends Pick<
  typeof import("./dependency-tree.ts"),
  "ensureDependencyTree"
> {}

/** The groups of the handle by name. */
export interface MaintenanceGroups {
  readonly pulse: MaintenancePulseGroup;
  readonly board: MaintenanceBoardGroup;
  readonly boardStore: MaintenanceBoardStoreGroup;
  readonly viewPass: MaintenanceViewPassGroup;
  readonly current: MaintenanceCurrentGroup;
  readonly programs: MaintenanceProgramsGroup;
  readonly upgrade: MaintenanceUpgradeGroup;
  readonly upgradeState: MaintenanceUpgradeStateGroup;
  readonly reindex: MaintenanceReindexGroup;
  readonly dependencies: MaintenanceDependenciesGroup;
}

/** The name of a group of the handle. */
export type MaintenanceGroupName = keyof MaintenanceGroups;

/** The maintenance handle: one loader per group. */
export interface MaintenanceHandle {
  pulse(): Promise<MaintenancePulseGroup>;
  board(): Promise<MaintenanceBoardGroup>;
  boardStore(): Promise<MaintenanceBoardStoreGroup>;
  viewPass(): Promise<MaintenanceViewPassGroup>;
  current(): Promise<MaintenanceCurrentGroup>;
  programs(): Promise<MaintenanceProgramsGroup>;
  upgrade(): Promise<MaintenanceUpgradeGroup>;
  upgradeState(): Promise<MaintenanceUpgradeStateGroup>;
  reindex(): Promise<MaintenanceReindexGroup>;
  dependencies(): Promise<MaintenanceDependenciesGroup>;
}

/** The maintenance of this machine. */
export function openMaintenance(): MaintenanceHandle {
  return {
    async pulse(): Promise<MaintenancePulseGroup> {
      const pulseOperations = await import("./pulse-operations.ts");
      return {
        PULSE_HOST_FACTS: pulseOperations.PULSE_HOST_FACTS,
        VIEW_PASS_HOST: pulseOperations.VIEW_PASS_HOST,
        noteMissingPulseOperation: pulseOperations.noteMissingPulseOperation,
        pulseQuoteOperations: pulseOperations.pulseQuoteOperations,
        pulseSettingsOperations: pulseOperations.pulseSettingsOperations,
        pulseViewOperations: pulseOperations.pulseViewOperations,
        viewRenderBoard: pulseOperations.viewRenderBoard,
        viewRenderPulse: pulseOperations.viewRenderPulse,
      };
    },
    async board(): Promise<MaintenanceBoardGroup> {
      const [boardDreamWork, boardStore] = await Promise.all([
        import("./board-dream-work.ts"),
        import("./board-store.ts"),
      ]);
      return {
        BOARD_DREAM_WORK: boardDreamWork.BOARD_DREAM_WORK,
        boardStoreLook: boardStore.boardStoreLook,
      };
    },
    async boardStore(): Promise<MaintenanceBoardStoreGroup> {
      const boardStore = await import("./board-store.ts");
      return {
        boardStoreSource: boardStore.boardStoreSource,
      };
    },
    async viewPass(): Promise<MaintenanceViewPassGroup> {
      const viewPassSteps = await import("./view-pass-steps.ts");
      return {
        viewPassSteps: viewPassSteps.viewPassSteps,
      };
    },
    async current(): Promise<MaintenanceCurrentGroup> {
      const ensureCurrent = await import("./ensure-current.ts");
      return {
        ensureVaultCurrent: ensureCurrent.ensureVaultCurrent,
        startSelfHealReindex: ensureCurrent.startSelfHealReindex,
      };
    },
    async programs(): Promise<MaintenanceProgramsGroup> {
      const [detachedLauncher, o2bCommand] = await Promise.all([
        import("./detached-launcher.ts"),
        import("./o2b-command.ts"),
      ]);
      return {
        HOST_PULSE_LAUNCH: detachedLauncher.HOST_PULSE_LAUNCH,
        hostDetachedLauncher: detachedLauncher.hostDetachedLauncher,
        currentRuntime: o2bCommand.currentRuntime,
        o2bCommand: o2bCommand.o2bCommand,
        runSelf: o2bCommand.runSelf,
        selfCommand: o2bCommand.selfCommand,
        spawnFreshenChild: o2bCommand.spawnFreshenChild,
        spawnSelfDetached: o2bCommand.spawnSelfDetached,
      };
    },
    async upgrade(): Promise<MaintenanceUpgradeGroup> {
      const [selfHealUpgrade, upgrade] = await Promise.all([
        import("./self-heal-upgrade.ts"),
        import("./upgrade.ts"),
      ]);
      return {
        runSelfHealUpgrade: selfHealUpgrade.runSelfHealUpgrade,
        BrainUpgradeError: upgrade.BrainUpgradeError,
        BrainUpgradeStoreOnlyError: upgrade.BrainUpgradeStoreOnlyError,
        applyUpgrade: upgrade.applyUpgrade,
        planUpgrade: upgrade.planUpgrade,
        upgradeBlockedByStore: upgrade.upgradeBlockedByStore,
      };
    },
    async upgradeState(): Promise<MaintenanceUpgradeStateGroup> {
      const selfHealUpgradeState = await import("./self-heal-upgrade-state.ts");
      return {
        checkSelfHealUpgrade: selfHealUpgradeState.checkSelfHealUpgrade,
        clearSelfHealUpgradeFailure: selfHealUpgradeState.clearSelfHealUpgradeFailure,
        describeSelfHealUpgradeFailure: selfHealUpgradeState.describeSelfHealUpgradeFailure,
        readSelfHealUpgradeFailure: selfHealUpgradeState.readSelfHealUpgradeFailure,
        recordSelfHealUpgradeFailure: selfHealUpgradeState.recordSelfHealUpgradeFailure,
        selfHealUpgradeLockAdvice: selfHealUpgradeState.selfHealUpgradeLockAdvice,
      };
    },
    async reindex(): Promise<MaintenanceReindexGroup> {
      const selfHealReindex = await import("./self-heal-reindex.ts");
      return {
        SELF_HEAL_REINDEX_OUTCOME: selfHealReindex.SELF_HEAL_REINDEX_OUTCOME,
        recordSelfHealOutcome: selfHealReindex.recordSelfHealOutcome,
      };
    },
    async dependencies(): Promise<MaintenanceDependenciesGroup> {
      const dependencyTree = await import("./dependency-tree.ts");
      return {
        ensureDependencyTree: dependencyTree.ensureDependencyTree,
      };
    },
  };
}
