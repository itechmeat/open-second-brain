/**
 * Where the human view is written (spec `human-view` "Configurable
 * target"). The explicit-source calculation lives in the kernel paths
 * module (`src/core/paths/view-target.ts`), and the process forms that
 * read the environment and the machine config live in `src/core/config.ts`.
 * This file keeps the names every importer uses.
 */

export {
  configuredViewTarget,
  resolveViewTargetFrom,
  VIEW_DEFAULT_DIR,
  ViewTargetError,
} from "../paths/index.ts";
export type {
  ViewTarget,
  ViewTargetHost,
  ViewTargetOrigin,
  ViewTargetSource,
} from "../paths/index.ts";
export {
  configuredViewTargetDir,
  resolveViewTarget,
  resolveViewTargetDir,
  VIEW_TARGET_HOST,
} from "../config.ts";
