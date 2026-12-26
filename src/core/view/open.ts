/**
 * The human view handle: the render passes, the writer role and the owner's
 * reads and edits of the pages, in groups loaded on demand.
 *
 * `openView()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener; a caller loads the
 * group it needs at the point where it needs it. Each member is the
 * function or value its file declares, unchanged: the store, the folder and
 * every operation of another module arrive as parameters, in the ports of
 * `ports.ts`.
 */

/** One render pass over an open store. */
export interface ViewPassGroup extends Pick<typeof import("./render.ts"), "runViewPass"> {}

/** The pass a trigger starts, the report of it, and its limits in a process of its own. */
export interface ViewAutoGroup
  extends
    Pick<
      typeof import("./auto-render.ts"),
      "autoViewAudit" | "describeAutoView" | "requireAutoViewPass" | "runAutoViewPass"
    >,
    Pick<typeof import("./constants.ts"), "VIEW_WORKER_BUDGET_MS" | "VIEW_WORKER_CEILING_MS"> {}

/** Whether a session start owes a pass. */
export interface ViewStartGroup extends Pick<typeof import("./start-pass.ts"), "claimStartPass"> {}

/** The step a dream pass ends with. */
export interface ViewDreamStepGroup extends Pick<
  typeof import("./dream-view-step.ts"),
  "viewDreamPassStep"
> {}

/** The writer role. */
export interface ViewWriterGroup extends Pick<
  typeof import("./writer.ts"),
  "claimViewWriter" | "requestViewWriter"
> {}

/** The records the writer leaves of its passes, and how long it may leave none, for the doctor. */
export interface ViewWriterFactsGroup extends Pick<
  typeof import("./constants.ts"),
  | "VIEW_PASS_KIND"
  | "VIEW_RENDER_KIND"
  | "VIEW_WRITER_HERE_COMMAND"
  | "VIEW_WRITER_SILENCE_DAYS"
  | "VIEW_WRITER_SILENCE_MS"
> {}

/** The replaced versions of a page. */
export interface ViewRecoverGroup
  extends
    Pick<typeof import("./recover.ts"), "listReplacedVersions">,
    Pick<typeof import("./constants.ts"), "VIEW_RECOVER_DAYS"> {}

/** The owner's large edit of a page. */
export interface ViewAcceptGroup extends Pick<
  typeof import("./accept.ts"),
  "applyLargeEdit" | "isLargeEdit" | "keptLargeEdit"
> {}

/** The page of one topic, as a command and a tool show it. */
export interface ViewTopicPageGroup extends Pick<
  typeof import("./topic-show.ts"),
  "runTopicShowWithPage"
> {}

/** The page of the pulse board: its text, its refresh, and where it lies. */
export interface ViewPulsePageGroup extends Pick<
  typeof import("./pulse-page.ts"),
  "pulsePageFile" | "pulsePageLocation" | "refreshPulsePage" | "renderPulsePage"
> {}

/** The groups of the handle by name. */
export interface ViewGroups {
  readonly pass: ViewPassGroup;
  readonly auto: ViewAutoGroup;
  readonly start: ViewStartGroup;
  readonly dreamStep: ViewDreamStepGroup;
  readonly writer: ViewWriterGroup;
  readonly writerFacts: ViewWriterFactsGroup;
  readonly recover: ViewRecoverGroup;
  readonly accept: ViewAcceptGroup;
  readonly topicPage: ViewTopicPageGroup;
  readonly pulsePage: ViewPulsePageGroup;
}

/** The name of a group. */
export type ViewGroupName = keyof ViewGroups;

type UnionToIntersection<U> = (U extends unknown ? (value: U) => void : never) extends (
  value: infer I,
) => void
  ? I
  : never;

/** The members of the named groups, in one object. */
export type ViewGroupsOf<K extends ViewGroupName> = UnionToIntersection<ViewGroups[K]>;

/** The handle: one loader per group, and a joint loader. */
export type ViewHandle = {
  readonly [K in ViewGroupName]: () => Promise<ViewGroups[K]>;
} & {
  /** The members of several groups, loaded together. */
  readonly groups: <K extends ViewGroupName>(
    ...names: ReadonlyArray<K>
  ) => Promise<ViewGroupsOf<K>>;
};

/** The human view of Open Second Brain, its groups loaded on demand. */
export function openView(): ViewHandle {
  const handle: ViewHandle = {
    async pass(): Promise<ViewPassGroup> {
      const render = await import("./render.ts");
      return {
        runViewPass: render.runViewPass,
      };
    },
    async auto(): Promise<ViewAutoGroup> {
      const [autoRender, constants] = await Promise.all([
        import("./auto-render.ts"),
        import("./constants.ts"),
      ]);
      return {
        VIEW_WORKER_BUDGET_MS: constants.VIEW_WORKER_BUDGET_MS,
        VIEW_WORKER_CEILING_MS: constants.VIEW_WORKER_CEILING_MS,
        autoViewAudit: autoRender.autoViewAudit,
        describeAutoView: autoRender.describeAutoView,
        requireAutoViewPass: autoRender.requireAutoViewPass,
        runAutoViewPass: autoRender.runAutoViewPass,
      };
    },
    async start(): Promise<ViewStartGroup> {
      const startPass = await import("./start-pass.ts");
      return {
        claimStartPass: startPass.claimStartPass,
      };
    },
    async dreamStep(): Promise<ViewDreamStepGroup> {
      const dreamViewStep = await import("./dream-view-step.ts");
      return {
        viewDreamPassStep: dreamViewStep.viewDreamPassStep,
      };
    },
    async writer(): Promise<ViewWriterGroup> {
      const writer = await import("./writer.ts");
      return {
        claimViewWriter: writer.claimViewWriter,
        requestViewWriter: writer.requestViewWriter,
      };
    },
    async writerFacts(): Promise<ViewWriterFactsGroup> {
      const constants = await import("./constants.ts");
      return {
        VIEW_PASS_KIND: constants.VIEW_PASS_KIND,
        VIEW_RENDER_KIND: constants.VIEW_RENDER_KIND,
        VIEW_WRITER_HERE_COMMAND: constants.VIEW_WRITER_HERE_COMMAND,
        VIEW_WRITER_SILENCE_DAYS: constants.VIEW_WRITER_SILENCE_DAYS,
        VIEW_WRITER_SILENCE_MS: constants.VIEW_WRITER_SILENCE_MS,
      };
    },
    async recover(): Promise<ViewRecoverGroup> {
      const [recover, constants] = await Promise.all([
        import("./recover.ts"),
        import("./constants.ts"),
      ]);
      return {
        listReplacedVersions: recover.listReplacedVersions,
        VIEW_RECOVER_DAYS: constants.VIEW_RECOVER_DAYS,
      };
    },
    async accept(): Promise<ViewAcceptGroup> {
      const accept = await import("./accept.ts");
      return {
        applyLargeEdit: accept.applyLargeEdit,
        isLargeEdit: accept.isLargeEdit,
        keptLargeEdit: accept.keptLargeEdit,
      };
    },
    async topicPage(): Promise<ViewTopicPageGroup> {
      const topicShow = await import("./topic-show.ts");
      return {
        runTopicShowWithPage: topicShow.runTopicShowWithPage,
      };
    },
    async pulsePage(): Promise<ViewPulsePageGroup> {
      const pulsePage = await import("./pulse-page.ts");
      return {
        pulsePageFile: pulsePage.pulsePageFile,
        pulsePageLocation: pulsePage.pulsePageLocation,
        refreshPulsePage: pulsePage.refreshPulsePage,
        renderPulsePage: pulsePage.renderPulsePage,
      };
    },
    async groups<K extends ViewGroupName>(...names: ReadonlyArray<K>): Promise<ViewGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as ViewGroupsOf<K>;
    },
  };
  return handle;
}
