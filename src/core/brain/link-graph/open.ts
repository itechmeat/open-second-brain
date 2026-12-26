/**
 * The link graph handle: the operations over the links of a vault and the
 * graph lanes built on them, in groups loaded on demand.
 *
 * `openLinkGraph()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener; a caller loads the
 * group it needs at the point where it needs it. Each member is the
 * function, class or value its file declares, unchanged: every operation
 * receives its vault or store as a parameter, and the operations of the
 * rules, claims and notes modules arrive from the caller, in the ports the
 * files of this module declare.
 */

/** The backlinks operation group. */
export interface LinkGraphBacklinksGroup extends Pick<
  typeof import("./backlinks.ts"),
  "buildBacklinkIndex"
> {}

/** The bridges operation group. */
export interface LinkGraphBridgesGroup extends Pick<
  typeof import("./bridge-discovery.ts"),
  | "BRIDGE_DEFAULT_MAX_PROPOSALS"
  | "BRIDGE_DEFAULT_MIN_SIMILARITY"
  | "acceptBridge"
  | "bridgePairKey"
  | "discoverBridges"
  | "dismissBridge"
  | "dismissedBridgesPath"
  | "readDismissedBridges"
  | "writeBridgeProposals"
> {}

/** The communities operation group. */
export interface LinkGraphCommunitiesGroup extends Pick<
  typeof import("./communities.ts"),
  "COMMUNITY_DEFAULT_MIN_SIZE" | "detectCommunities" | "materializeClusterNotes"
> {}

/** The coOccurrence operation group. */
export interface LinkGraphCoOccurrenceGroup extends Pick<
  typeof import("./co-occurrence.ts"),
  "computeCoOccurrenceSuggestions" | "writeCoOccurrenceSuggestions"
> {}

/** The conceptCluster operation group. */
export interface LinkGraphConceptClusterGroup extends Pick<
  typeof import("./concept-cluster.ts"),
  "buildConceptCluster"
> {}

/** The graphStats operation group. */
export interface LinkGraphGraphStatsGroup extends Pick<
  typeof import("./graph-index.ts"),
  "graphStats"
> {}

/** The hallways operation group. */
export interface LinkGraphHallwaysGroup extends Pick<
  typeof import("./hallways.ts"),
  | "DEFAULT_PROMOTION_MIN_SESSIONS"
  | "HALLWAYS_PROPOSALS_REL"
  | "computeHallways"
  | "dismissHallwayKey"
  | "hallwaysKeyId"
  | "readDismissedHallwayKeys"
  | "writeHallwaysArtifact"
  | "writeHallwaysProposals"
> {}

/** The hubs operation group. */
export interface LinkGraphHubsGroup extends Pick<
  typeof import("./hub-candidates.ts"),
  "createIdeaHubStager" | "loadStagedHubRecords"
> {}

/** The links operation group. */
export interface LinkGraphLinksGroup extends Pick<
  typeof import("./format-wikilink.ts"),
  "buildWikilinkIndex" | "normalizeWikilinks"
> {}

/** The mocAudit operation group. */
export interface LinkGraphMocAuditGroup extends Pick<
  typeof import("./moc-audit.ts"),
  "MocAuditError" | "auditMoc"
> {}

/** The orphanRepair operation group. */
export interface LinkGraphOrphanRepairGroup extends Pick<
  typeof import("./orphan-repair.ts"),
  "ORPHAN_REPAIR_CONFIRM_PHRASE" | "OrphanRepairConfirmationError" | "runOrphanRepair"
> {}

/** The repairLane operation group. */
export interface LinkGraphRepairLaneGroup
  extends
    Pick<typeof import("./graph-holdout.ts"), "evaluateGraphHoldouts">,
    Pick<
      typeof import("./repair-lane.ts"),
      | "REPAIR_CONFIRM_PHRASE"
      | "RepairConfirmationError"
      | "collectRepairCandidatesWithRefusals"
      | "isRepairRefusalAction"
      | "runRepairLane"
    > {}

/** The sessionMining operation group. */
export interface LinkGraphSessionMiningGroup extends Pick<
  typeof import("./session-mining.ts"),
  "SESSION_MINING_FAMILIES" | "openSessionMining"
> {}

/** The sessionRefs operation group. */
export interface LinkGraphSessionRefsGroup extends Pick<
  typeof import("./session-refs.ts"),
  "ORPHAN_SESSION_SITE" | "collectKnownSessionIds" | "scanOrphanedSessionRefs"
> {}

/** The unlinked operation group. */
export interface LinkGraphUnlinkedGroup extends Pick<
  typeof import("./unlinked-mentions.ts"),
  "findUnlinkedMentions"
> {}

/** The snapshot operation group. */
export interface LinkGraphSnapshotGroup extends Pick<
  typeof import("./graph-index.ts"),
  "degreeForPath" | "getGraphSnapshot"
> {}

/** The noteLinks operation group. */
export interface LinkGraphNoteLinksGroup extends Pick<
  typeof import("./note-links.ts"),
  "NOTE_CHAIN_MAX_HOPS" | "openNoteGraph"
> {}

/** The groups of the handle by name. */
export interface LinkGraphGroups {
  readonly backlinks: LinkGraphBacklinksGroup;
  readonly bridges: LinkGraphBridgesGroup;
  readonly communities: LinkGraphCommunitiesGroup;
  readonly coOccurrence: LinkGraphCoOccurrenceGroup;
  readonly conceptCluster: LinkGraphConceptClusterGroup;
  readonly graphStats: LinkGraphGraphStatsGroup;
  readonly hallways: LinkGraphHallwaysGroup;
  readonly hubs: LinkGraphHubsGroup;
  readonly links: LinkGraphLinksGroup;
  readonly mocAudit: LinkGraphMocAuditGroup;
  readonly orphanRepair: LinkGraphOrphanRepairGroup;
  readonly repairLane: LinkGraphRepairLaneGroup;
  readonly sessionMining: LinkGraphSessionMiningGroup;
  readonly sessionRefs: LinkGraphSessionRefsGroup;
  readonly unlinked: LinkGraphUnlinkedGroup;
  readonly snapshot: LinkGraphSnapshotGroup;
  readonly noteLinks: LinkGraphNoteLinksGroup;
}

/** The name of a group of the handle. */
export type LinkGraphGroupName = keyof LinkGraphGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type LinkGraphGroupsOf<K extends LinkGraphGroupName> = Intersection<LinkGraphGroups[K]>;

/** The link graph handle: one loader per group, and the members of several groups at once. */
export interface LinkGraphHandle {
  backlinks(): Promise<LinkGraphBacklinksGroup>;
  bridges(): Promise<LinkGraphBridgesGroup>;
  communities(): Promise<LinkGraphCommunitiesGroup>;
  coOccurrence(): Promise<LinkGraphCoOccurrenceGroup>;
  conceptCluster(): Promise<LinkGraphConceptClusterGroup>;
  graphStats(): Promise<LinkGraphGraphStatsGroup>;
  hallways(): Promise<LinkGraphHallwaysGroup>;
  hubs(): Promise<LinkGraphHubsGroup>;
  links(): Promise<LinkGraphLinksGroup>;
  mocAudit(): Promise<LinkGraphMocAuditGroup>;
  orphanRepair(): Promise<LinkGraphOrphanRepairGroup>;
  repairLane(): Promise<LinkGraphRepairLaneGroup>;
  sessionMining(): Promise<LinkGraphSessionMiningGroup>;
  sessionRefs(): Promise<LinkGraphSessionRefsGroup>;
  unlinked(): Promise<LinkGraphUnlinkedGroup>;
  snapshot(): Promise<LinkGraphSnapshotGroup>;
  noteLinks(): Promise<LinkGraphNoteLinksGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends LinkGraphGroupName>(...names: ReadonlyArray<K>): Promise<LinkGraphGroupsOf<K>>;
}

export function openLinkGraph(): LinkGraphHandle {
  const handle: LinkGraphHandle = {
    async backlinks(): Promise<LinkGraphBacklinksGroup> {
      const backlinks = await import("./backlinks.ts");
      return {
        buildBacklinkIndex: backlinks.buildBacklinkIndex,
      };
    },
    async bridges(): Promise<LinkGraphBridgesGroup> {
      const bridgeDiscovery = await import("./bridge-discovery.ts");
      return {
        BRIDGE_DEFAULT_MAX_PROPOSALS: bridgeDiscovery.BRIDGE_DEFAULT_MAX_PROPOSALS,
        BRIDGE_DEFAULT_MIN_SIMILARITY: bridgeDiscovery.BRIDGE_DEFAULT_MIN_SIMILARITY,
        acceptBridge: bridgeDiscovery.acceptBridge,
        bridgePairKey: bridgeDiscovery.bridgePairKey,
        discoverBridges: bridgeDiscovery.discoverBridges,
        dismissBridge: bridgeDiscovery.dismissBridge,
        dismissedBridgesPath: bridgeDiscovery.dismissedBridgesPath,
        readDismissedBridges: bridgeDiscovery.readDismissedBridges,
        writeBridgeProposals: bridgeDiscovery.writeBridgeProposals,
      };
    },
    async communities(): Promise<LinkGraphCommunitiesGroup> {
      const communities = await import("./communities.ts");
      return {
        COMMUNITY_DEFAULT_MIN_SIZE: communities.COMMUNITY_DEFAULT_MIN_SIZE,
        detectCommunities: communities.detectCommunities,
        materializeClusterNotes: communities.materializeClusterNotes,
      };
    },
    async coOccurrence(): Promise<LinkGraphCoOccurrenceGroup> {
      const coOccurrence = await import("./co-occurrence.ts");
      return {
        computeCoOccurrenceSuggestions: coOccurrence.computeCoOccurrenceSuggestions,
        writeCoOccurrenceSuggestions: coOccurrence.writeCoOccurrenceSuggestions,
      };
    },
    async conceptCluster(): Promise<LinkGraphConceptClusterGroup> {
      const conceptCluster = await import("./concept-cluster.ts");
      return {
        buildConceptCluster: conceptCluster.buildConceptCluster,
      };
    },
    async graphStats(): Promise<LinkGraphGraphStatsGroup> {
      const graphIndex = await import("./graph-index.ts");
      return {
        graphStats: graphIndex.graphStats,
      };
    },
    async hallways(): Promise<LinkGraphHallwaysGroup> {
      const hallways = await import("./hallways.ts");
      return {
        DEFAULT_PROMOTION_MIN_SESSIONS: hallways.DEFAULT_PROMOTION_MIN_SESSIONS,
        HALLWAYS_PROPOSALS_REL: hallways.HALLWAYS_PROPOSALS_REL,
        computeHallways: hallways.computeHallways,
        dismissHallwayKey: hallways.dismissHallwayKey,
        hallwaysKeyId: hallways.hallwaysKeyId,
        readDismissedHallwayKeys: hallways.readDismissedHallwayKeys,
        writeHallwaysArtifact: hallways.writeHallwaysArtifact,
        writeHallwaysProposals: hallways.writeHallwaysProposals,
      };
    },
    async hubs(): Promise<LinkGraphHubsGroup> {
      const hubCandidates = await import("./hub-candidates.ts");
      return {
        createIdeaHubStager: hubCandidates.createIdeaHubStager,
        loadStagedHubRecords: hubCandidates.loadStagedHubRecords,
      };
    },
    async links(): Promise<LinkGraphLinksGroup> {
      const formatWikilink = await import("./format-wikilink.ts");
      return {
        buildWikilinkIndex: formatWikilink.buildWikilinkIndex,
        normalizeWikilinks: formatWikilink.normalizeWikilinks,
      };
    },
    async mocAudit(): Promise<LinkGraphMocAuditGroup> {
      const mocAudit = await import("./moc-audit.ts");
      return {
        MocAuditError: mocAudit.MocAuditError,
        auditMoc: mocAudit.auditMoc,
      };
    },
    async orphanRepair(): Promise<LinkGraphOrphanRepairGroup> {
      const orphanRepair = await import("./orphan-repair.ts");
      return {
        ORPHAN_REPAIR_CONFIRM_PHRASE: orphanRepair.ORPHAN_REPAIR_CONFIRM_PHRASE,
        OrphanRepairConfirmationError: orphanRepair.OrphanRepairConfirmationError,
        runOrphanRepair: orphanRepair.runOrphanRepair,
      };
    },
    async repairLane(): Promise<LinkGraphRepairLaneGroup> {
      const [graphHoldout, repairLane] = await Promise.all([
        import("./graph-holdout.ts"),
        import("./repair-lane.ts"),
      ]);
      return {
        evaluateGraphHoldouts: graphHoldout.evaluateGraphHoldouts,
        REPAIR_CONFIRM_PHRASE: repairLane.REPAIR_CONFIRM_PHRASE,
        RepairConfirmationError: repairLane.RepairConfirmationError,
        collectRepairCandidatesWithRefusals: repairLane.collectRepairCandidatesWithRefusals,
        isRepairRefusalAction: repairLane.isRepairRefusalAction,
        runRepairLane: repairLane.runRepairLane,
      };
    },
    async sessionMining(): Promise<LinkGraphSessionMiningGroup> {
      const sessionMining = await import("./session-mining.ts");
      return {
        SESSION_MINING_FAMILIES: sessionMining.SESSION_MINING_FAMILIES,
        openSessionMining: sessionMining.openSessionMining,
      };
    },
    async sessionRefs(): Promise<LinkGraphSessionRefsGroup> {
      const sessionRefs = await import("./session-refs.ts");
      return {
        ORPHAN_SESSION_SITE: sessionRefs.ORPHAN_SESSION_SITE,
        collectKnownSessionIds: sessionRefs.collectKnownSessionIds,
        scanOrphanedSessionRefs: sessionRefs.scanOrphanedSessionRefs,
      };
    },
    async unlinked(): Promise<LinkGraphUnlinkedGroup> {
      const unlinkedMentions = await import("./unlinked-mentions.ts");
      return {
        findUnlinkedMentions: unlinkedMentions.findUnlinkedMentions,
      };
    },
    async snapshot(): Promise<LinkGraphSnapshotGroup> {
      const graphIndex = await import("./graph-index.ts");
      return {
        degreeForPath: graphIndex.degreeForPath,
        getGraphSnapshot: graphIndex.getGraphSnapshot,
      };
    },
    async noteLinks(): Promise<LinkGraphNoteLinksGroup> {
      const noteLinks = await import("./note-links.ts");
      return {
        NOTE_CHAIN_MAX_HOPS: noteLinks.NOTE_CHAIN_MAX_HOPS,
        openNoteGraph: noteLinks.openNoteGraph,
      };
    },
    async groups<K extends LinkGraphGroupName>(
      ...names: ReadonlyArray<K>
    ): Promise<LinkGraphGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as LinkGraphGroupsOf<K>;
    },
  };
  return handle;
}
