// The version comparison lives in the kernel text module
// (`core/text/semver.ts`), exported by name through its door. This file
// keeps the install path as a plain by-name re-export for its existing
// importers.
export { compareVersions, parseVersion } from "../text/index.ts";
export type { SemVer } from "../text/index.ts";
