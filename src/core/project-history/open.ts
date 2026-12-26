/**
 * The project history handle: what a repository on this machine tells about
 * a project, in groups loaded on demand.
 *
 * `openProjectHistory()` is synchronous, reads nothing and holds no state.
 * Every group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener. Each member is the
 * function, class or value its file declares, unchanged: every operation
 * receives its repository folder and its vault as parameters.
 */

/** The repository group: the bounded reads of a repository's place, its layout, the work of a session in it and the state of a store kept in it. */
export interface ProjectHistoryRepositoryGroup extends Pick<
  typeof import("./git/reader.ts"),
  | "GIT_PROBE_TIMEOUT_MS"
  | "GitUnansweredError"
  | "checkoutStateOf"
  | "commitsSince"
  | "derivedStoreGitState"
  | "holdsCommit"
  | "readCheckoutState"
  | "readGitRepositoryLayout"
  | "readGitWorkspaceIdentity"
  | "readLocalBranches"
  | "readNewestCommitSubjects"
  | "readWorkCheckout"
  | "uncommittedPaths"
> {}

/** The history group: the ingest of commits and tags, their records and the decisions they state. */
export interface ProjectHistoryHistoryGroup
  extends
    Pick<typeof import("./git/decisions.ts"), "mineCommitDecisions">,
    Pick<typeof import("./git/ingest.ts"), "GitIngestError" | "ingestGitHistory">,
    Pick<typeof import("./git/store.ts"), "listGitCommits" | "listGitRepos" | "listGitTags"> {}

/** The architecture group: the notes on the modules and manifests of a project. */
export interface ProjectHistoryArchitectureGroup
  extends
    Pick<typeof import("./architect/generate.ts"), "generateArchDocs">,
    Pick<typeof import("./architect/manifests.ts"), "MANIFEST_STATUS"> {}

/** The noteHistory group: the phases of one note, from the commits that touch it. */
export interface ProjectHistoryNoteHistoryGroup extends Pick<
  typeof import("./note-history.ts"),
  "decomposeNoteHistory" | "decomposeNoteHistoryAwaited"
> {}

/** The codegraph group: the index of the partner program, its report and its health. */
export interface ProjectHistoryCodegraphGroup
  extends
    Pick<
      typeof import("./partner/codegraph.ts"),
      "CODEGRAPH_CLI" | "checkCodegraph" | "findCodeProjects"
    >,
    Pick<
      typeof import("./partner/codegraph-health.ts"),
      "GRAPH_HEALTH_CODES" | "summarizeGraphHealth"
    >,
    Pick<typeof import("./partner/codegraph-report.ts"), "buildCodegraphReport">,
    Pick<
      typeof import("./partner/codegraph-awaited.ts"),
      "buildCodegraphReportAwaited" | "checkCodegraphAwaited"
    > {}

/** The resume group: what a session start says of a project, from what its caller read. */
export interface ProjectHistoryResumeGroup
  extends
    Pick<typeof import("./resume/block.ts"), "resumeBlock">,
    Pick<typeof import("./resume/records.ts"), "digestRecord" | "handoffRecord"> {}

/** The groups of the handle by name. */
export interface ProjectHistoryGroups {
  readonly repository: ProjectHistoryRepositoryGroup;
  readonly history: ProjectHistoryHistoryGroup;
  readonly architecture: ProjectHistoryArchitectureGroup;
  readonly noteHistory: ProjectHistoryNoteHistoryGroup;
  readonly codegraph: ProjectHistoryCodegraphGroup;
  readonly resume: ProjectHistoryResumeGroup;
}

/** The name of a group of the handle. */
export type ProjectHistoryGroupName = keyof ProjectHistoryGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type ProjectHistoryGroupsOf<K extends ProjectHistoryGroupName> = Intersection<
  ProjectHistoryGroups[K]
>;

/** The project history handle: one loader per group, and the members of several groups at once. */
export interface ProjectHistoryHandle {
  repository(): Promise<ProjectHistoryRepositoryGroup>;
  history(): Promise<ProjectHistoryHistoryGroup>;
  architecture(): Promise<ProjectHistoryArchitectureGroup>;
  noteHistory(): Promise<ProjectHistoryNoteHistoryGroup>;
  codegraph(): Promise<ProjectHistoryCodegraphGroup>;
  resume(): Promise<ProjectHistoryResumeGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends ProjectHistoryGroupName>(
    ...names: ReadonlyArray<K>
  ): Promise<ProjectHistoryGroupsOf<K>>;
}

/** The operations of the project history. */
export function openProjectHistory(): ProjectHistoryHandle {
  const handle: ProjectHistoryHandle = {
    async repository(): Promise<ProjectHistoryRepositoryGroup> {
      const reader = await import("./git/reader.ts");
      return {
        GIT_PROBE_TIMEOUT_MS: reader.GIT_PROBE_TIMEOUT_MS,
        GitUnansweredError: reader.GitUnansweredError,
        checkoutStateOf: reader.checkoutStateOf,
        commitsSince: reader.commitsSince,
        derivedStoreGitState: reader.derivedStoreGitState,
        holdsCommit: reader.holdsCommit,
        readCheckoutState: reader.readCheckoutState,
        readGitRepositoryLayout: reader.readGitRepositoryLayout,
        readGitWorkspaceIdentity: reader.readGitWorkspaceIdentity,
        readLocalBranches: reader.readLocalBranches,
        readNewestCommitSubjects: reader.readNewestCommitSubjects,
        readWorkCheckout: reader.readWorkCheckout,
        uncommittedPaths: reader.uncommittedPaths,
      };
    },
    async history(): Promise<ProjectHistoryHistoryGroup> {
      const [decisions, ingest, store] = await Promise.all([
        import("./git/decisions.ts"),
        import("./git/ingest.ts"),
        import("./git/store.ts"),
      ]);
      return {
        mineCommitDecisions: decisions.mineCommitDecisions,
        GitIngestError: ingest.GitIngestError,
        ingestGitHistory: ingest.ingestGitHistory,
        listGitCommits: store.listGitCommits,
        listGitRepos: store.listGitRepos,
        listGitTags: store.listGitTags,
      };
    },
    async architecture(): Promise<ProjectHistoryArchitectureGroup> {
      const [generate, manifests] = await Promise.all([
        import("./architect/generate.ts"),
        import("./architect/manifests.ts"),
      ]);
      return {
        generateArchDocs: generate.generateArchDocs,
        MANIFEST_STATUS: manifests.MANIFEST_STATUS,
      };
    },
    async noteHistory(): Promise<ProjectHistoryNoteHistoryGroup> {
      const noteHistory = await import("./note-history.ts");
      return {
        decomposeNoteHistory: noteHistory.decomposeNoteHistory,
        decomposeNoteHistoryAwaited: noteHistory.decomposeNoteHistoryAwaited,
      };
    },
    async codegraph(): Promise<ProjectHistoryCodegraphGroup> {
      const [codegraph, health, report, awaited] = await Promise.all([
        import("./partner/codegraph.ts"),
        import("./partner/codegraph-health.ts"),
        import("./partner/codegraph-report.ts"),
        import("./partner/codegraph-awaited.ts"),
      ]);
      return {
        CODEGRAPH_CLI: codegraph.CODEGRAPH_CLI,
        checkCodegraph: codegraph.checkCodegraph,
        findCodeProjects: codegraph.findCodeProjects,
        GRAPH_HEALTH_CODES: health.GRAPH_HEALTH_CODES,
        summarizeGraphHealth: health.summarizeGraphHealth,
        buildCodegraphReport: report.buildCodegraphReport,
        buildCodegraphReportAwaited: awaited.buildCodegraphReportAwaited,
        checkCodegraphAwaited: awaited.checkCodegraphAwaited,
      };
    },
    async resume(): Promise<ProjectHistoryResumeGroup> {
      const [block, records] = await Promise.all([
        import("./resume/block.ts"),
        import("./resume/records.ts"),
      ]);
      return {
        resumeBlock: block.resumeBlock,
        digestRecord: records.digestRecord,
        handoffRecord: records.handoffRecord,
      };
    },
    async groups<K extends ProjectHistoryGroupName>(
      ...names: ReadonlyArray<K>
    ): Promise<ProjectHistoryGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as ProjectHistoryGroupsOf<K>;
    },
  };
  return handle;
}
