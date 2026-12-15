/**
 * Exact shapes of view page paths. The implementation lives in the rules
 * module (`brain/gates/view-paths.ts`); this module re-exports it by name
 * so every importer keeps its path.
 */

export {
  isRetiringPageShape,
  isTopicArchivePage,
  isTopicMainPage,
  pageFileInside,
  RESERVED_DEVICE_NAME_RE,
  retiringPageFile,
  topicPageNames,
} from "../brain/gates/view-paths.ts";
