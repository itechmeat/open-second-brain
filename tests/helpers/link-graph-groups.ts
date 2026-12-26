/**
 * The files each group of the link graph handle loads, by the name of the
 * group. The door test and the load test hold the opener to this table.
 */
export const LINK_GRAPH_GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  backlinks: ["./backlinks.ts"],
  bridges: ["./bridge-discovery.ts"],
  communities: ["./communities.ts"],
  coOccurrence: ["./co-occurrence.ts"],
  conceptCluster: ["./concept-cluster.ts"],
  graphStats: ["./graph-index.ts"],
  hallways: ["./hallways.ts"],
  hubs: ["./hub-candidates.ts"],
  links: ["./format-wikilink.ts"],
  mocAudit: ["./moc-audit.ts"],
  orphanRepair: ["./orphan-repair.ts"],
  repairLane: ["./graph-holdout.ts", "./repair-lane.ts"],
  sessionMining: ["./session-mining.ts"],
  sessionRefs: ["./session-refs.ts"],
  unlinked: ["./unlinked-mentions.ts"],
  snapshot: ["./graph-index.ts"],
  noteLinks: ["./note-links.ts"],
};

/** The values each group takes of a file that two groups share; every other group takes all of its files. */
export const LINK_GRAPH_SHARED_FILE_MEMBERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  graphStats: ["graphStats"],
  snapshot: ["degreeForPath", "getGraphSnapshot"],
};
