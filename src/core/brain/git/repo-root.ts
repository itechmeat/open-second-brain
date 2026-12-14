/**
 * The name of the repository a directory is in, found by reading files
 * only. The bodies are facts of the kernel fs module
 * (`core/fs/repository-root.ts`), re-exported here by name so every
 * importer keeps its path. The docblocks live with the bodies there.
 */

export { repositoryRoot, repositoryRootName, repositoryRootNameBefore } from "../../fs/index.ts";
export type { RepositoryRoot } from "../../fs/index.ts";
