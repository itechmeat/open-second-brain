/**
 * The files each group of the portability handle loads, by the name of the
 * group. The door test and the load test hold the opener to this table.
 */
export const PORTABILITY_GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  preferences: ["./export.ts"],
  bank: ["./bundle.ts"],
  bankImport: ["./bundle-import.ts"],
  graph: ["./graph.ts"],
  knowledgePack: ["./knowledge-pack.ts"],
  okf: ["./okf.ts"],
  sources: ["./sources.ts"],
  pointer: ["./pointer.ts"],
  profiles: ["./profiles.ts"],
  origins: ["./origin-reach.ts", "./origins.ts"],
  recallSources: ["./recall-sources.ts"],
};
