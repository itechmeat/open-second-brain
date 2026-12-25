/**
 * The portability handle: the exports and imports of a vault, the installed
 * knowledge packs and the registries beside the configuration in groups
 * loaded on demand.
 *
 * `openPortability()` is synchronous, reads nothing and holds no state.
 * Every group is loaded through literal dynamic imports of its own files,
 * so loading the door loads only the door and this opener; a caller loads
 * the groups it needs at the point where it needs them. Each member is the
 * function, class or value its file declares, unchanged: every operation
 * that touches a vault or a registry receives its path as a parameter, and
 * the operations of the rules and policy modules arrive as a parameter from
 * the caller, in the port each file declares.
 */

/** The preferences operation group. */
export interface PortabilityPreferencesGroup extends Pick<
  typeof import("./export.ts"),
  | "EXPORT_FORMATS"
  | "exportPreferencesJson"
  | "exportPreferencesLlmsTxtDetailed"
  | "isExportFormat"
  | "preferenceDenialNotice"
> {}

/** The bank operation group. */
export interface PortabilityBankGroup extends Pick<
  typeof import("./bundle.ts"),
  "exportBankBundleDetailed"
> {}

/** The bankImport operation group, apart from the export so that an import loads none of the exporters. */
export interface PortabilityBankImportGroup extends Pick<
  typeof import("./bundle-import.ts"),
  "BankImportError" | "importBankBundle"
> {}

/** The graph operation group. */
export interface PortabilityGraphGroup extends Pick<
  typeof import("./graph.ts"),
  "exportVaultGraph" | "importVaultGraph"
> {}

/** The knowledgePack operation group. */
export interface PortabilityKnowledgePackGroup extends Pick<
  typeof import("./knowledge-pack.ts"),
  | "KnowledgePackError"
  | "installKnowledgePack"
  | "listInstalledKnowledgePacks"
  | "previewKnowledgePack"
  | "readKnowledgePack"
  | "sealKnowledgePack"
  | "selectKnowledgePack"
  | "uninstallKnowledgePack"
> {}

/** The okf operation group. */
export interface PortabilityOkfGroup extends Pick<
  typeof import("./okf.ts"),
  | "OKF_INDEX_FILENAME"
  | "OKF_MANIFEST_FILENAME"
  | "OKF_PAGE_DIRS"
  | "buildLog"
  | "buildOkfBundleFromPages"
  | "collectOkfPages"
  | "importOkfBundle"
  | "readOkfBundle"
  | "renderIndex"
  | "renderOkfManifest"
  | "writeOkfBundle"
> {}

/** The sources operation group. */
export interface PortabilitySourcesGroup extends Pick<
  typeof import("./sources.ts"),
  "aggregateSources"
> {}

/** The pointer operation group. */
export interface PortabilityPointerGroup extends Pick<
  typeof import("./pointer.ts"),
  | "linkedProjectsStatus"
  | "listLinkedProjects"
  | "registerLinkedProject"
  | "removeVaultPointer"
  | "restoreVaultPointer"
  | "unregisterLinkedProject"
  | "writeVaultPointer"
> {}

/** The profiles operation group. */
export interface PortabilityProfilesGroup extends Pick<
  typeof import("./profiles.ts"),
  "createProfile" | "listProfiles" | "switchProfile"
> {}

/** The origins operation group. */
export interface PortabilityOriginsGroup
  extends
    Pick<typeof import("./origin-reach.ts"), "ORIGIN_REACH" | "ORIGIN_REACH_REASON">,
    Pick<typeof import("./origins.ts"), "listSearchOrigins"> {}

/** The recallSources operation group. */
export interface PortabilityRecallSourcesGroup extends Pick<
  typeof import("./recall-sources.ts"),
  "addRecallSource" | "listRecallSources" | "removeRecallSource"
> {}

/** The groups of the handle by name. */
export interface PortabilityGroups {
  readonly preferences: PortabilityPreferencesGroup;
  readonly bank: PortabilityBankGroup;
  readonly bankImport: PortabilityBankImportGroup;
  readonly graph: PortabilityGraphGroup;
  readonly knowledgePack: PortabilityKnowledgePackGroup;
  readonly okf: PortabilityOkfGroup;
  readonly sources: PortabilitySourcesGroup;
  readonly pointer: PortabilityPointerGroup;
  readonly profiles: PortabilityProfilesGroup;
  readonly origins: PortabilityOriginsGroup;
  readonly recallSources: PortabilityRecallSourcesGroup;
}

/** The name of a group of the handle. */
export type PortabilityGroupName = keyof PortabilityGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type PortabilityGroupsOf<K extends PortabilityGroupName> = Intersection<
  PortabilityGroups[K]
>;

/** The portability handle: one loader per group, and the members of several groups at once. */
export interface PortabilityHandle {
  preferences(): Promise<PortabilityPreferencesGroup>;
  bank(): Promise<PortabilityBankGroup>;
  bankImport(): Promise<PortabilityBankImportGroup>;
  graph(): Promise<PortabilityGraphGroup>;
  knowledgePack(): Promise<PortabilityKnowledgePackGroup>;
  okf(): Promise<PortabilityOkfGroup>;
  sources(): Promise<PortabilitySourcesGroup>;
  pointer(): Promise<PortabilityPointerGroup>;
  profiles(): Promise<PortabilityProfilesGroup>;
  origins(): Promise<PortabilityOriginsGroup>;
  recallSources(): Promise<PortabilityRecallSourcesGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends PortabilityGroupName>(
    ...names: ReadonlyArray<K>
  ): Promise<PortabilityGroupsOf<K>>;
}

export function openPortability(): PortabilityHandle {
  const handle: PortabilityHandle = {
    async preferences(): Promise<PortabilityPreferencesGroup> {
      const exports = await import("./export.ts");
      return {
        EXPORT_FORMATS: exports.EXPORT_FORMATS,
        exportPreferencesJson: exports.exportPreferencesJson,
        exportPreferencesLlmsTxtDetailed: exports.exportPreferencesLlmsTxtDetailed,
        isExportFormat: exports.isExportFormat,
        preferenceDenialNotice: exports.preferenceDenialNotice,
      };
    },
    async bank(): Promise<PortabilityBankGroup> {
      const bundle = await import("./bundle.ts");
      return {
        exportBankBundleDetailed: bundle.exportBankBundleDetailed,
      };
    },
    async bankImport(): Promise<PortabilityBankImportGroup> {
      const bundleImport = await import("./bundle-import.ts");
      return {
        BankImportError: bundleImport.BankImportError,
        importBankBundle: bundleImport.importBankBundle,
      };
    },
    async graph(): Promise<PortabilityGraphGroup> {
      const graph = await import("./graph.ts");
      return {
        exportVaultGraph: graph.exportVaultGraph,
        importVaultGraph: graph.importVaultGraph,
      };
    },
    async knowledgePack(): Promise<PortabilityKnowledgePackGroup> {
      const knowledgePack = await import("./knowledge-pack.ts");
      return {
        KnowledgePackError: knowledgePack.KnowledgePackError,
        installKnowledgePack: knowledgePack.installKnowledgePack,
        listInstalledKnowledgePacks: knowledgePack.listInstalledKnowledgePacks,
        previewKnowledgePack: knowledgePack.previewKnowledgePack,
        readKnowledgePack: knowledgePack.readKnowledgePack,
        sealKnowledgePack: knowledgePack.sealKnowledgePack,
        selectKnowledgePack: knowledgePack.selectKnowledgePack,
        uninstallKnowledgePack: knowledgePack.uninstallKnowledgePack,
      };
    },
    async okf(): Promise<PortabilityOkfGroup> {
      const okf = await import("./okf.ts");
      return {
        OKF_INDEX_FILENAME: okf.OKF_INDEX_FILENAME,
        OKF_MANIFEST_FILENAME: okf.OKF_MANIFEST_FILENAME,
        OKF_PAGE_DIRS: okf.OKF_PAGE_DIRS,
        buildLog: okf.buildLog,
        buildOkfBundleFromPages: okf.buildOkfBundleFromPages,
        collectOkfPages: okf.collectOkfPages,
        importOkfBundle: okf.importOkfBundle,
        readOkfBundle: okf.readOkfBundle,
        renderIndex: okf.renderIndex,
        renderOkfManifest: okf.renderOkfManifest,
        writeOkfBundle: okf.writeOkfBundle,
      };
    },
    async sources(): Promise<PortabilitySourcesGroup> {
      const sources = await import("./sources.ts");
      return {
        aggregateSources: sources.aggregateSources,
      };
    },
    async pointer(): Promise<PortabilityPointerGroup> {
      const pointer = await import("./pointer.ts");
      return {
        linkedProjectsStatus: pointer.linkedProjectsStatus,
        listLinkedProjects: pointer.listLinkedProjects,
        registerLinkedProject: pointer.registerLinkedProject,
        removeVaultPointer: pointer.removeVaultPointer,
        restoreVaultPointer: pointer.restoreVaultPointer,
        unregisterLinkedProject: pointer.unregisterLinkedProject,
        writeVaultPointer: pointer.writeVaultPointer,
      };
    },
    async profiles(): Promise<PortabilityProfilesGroup> {
      const profiles = await import("./profiles.ts");
      return {
        createProfile: profiles.createProfile,
        listProfiles: profiles.listProfiles,
        switchProfile: profiles.switchProfile,
      };
    },
    async origins(): Promise<PortabilityOriginsGroup> {
      const [originReach, origins] = await Promise.all([
        import("./origin-reach.ts"),
        import("./origins.ts"),
      ]);
      return {
        ORIGIN_REACH: originReach.ORIGIN_REACH,
        ORIGIN_REACH_REASON: originReach.ORIGIN_REACH_REASON,
        listSearchOrigins: origins.listSearchOrigins,
      };
    },
    async recallSources(): Promise<PortabilityRecallSourcesGroup> {
      const recallSources = await import("./recall-sources.ts");
      return {
        addRecallSource: recallSources.addRecallSource,
        listRecallSources: recallSources.listRecallSources,
        removeRecallSource: recallSources.removeRecallSource,
      };
    },
    async groups<K extends PortabilityGroupName>(
      ...names: ReadonlyArray<K>
    ): Promise<PortabilityGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as PortabilityGroupsOf<K>;
    },
  };
  return handle;
}
