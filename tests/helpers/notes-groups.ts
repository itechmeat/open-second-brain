/**
 * The files each group of the notes handle loads, by the name of the
 * group. The door test and the load test hold the opener to this table.
 */
export const NOTES_GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  log: ["./note.ts"],
  create: ["./create-note.ts"],
  batch: ["./write-batch.ts"],
  read: ["./read-note.ts"],
  partEdit: ["./section-edit.ts"],
  scaffold: ["./scaffold-stub.ts"],
  lifecycle: ["./folder-lifecycle.ts", "./lifecycle.ts"],
  session: [
    "./write-session/engine.ts",
    "./write-session/panel.ts",
    "./write-session/personas.ts",
    "./write-session/store.ts",
  ],
  artifacts: ["./write-session/validate.ts"],
  pending: ["./pending/pending-lanes.ts"],
  settlement: ["./pending/settlement.ts"],
  history: [
    "./log-window.ts",
    "./revert.ts",
    "./write-destinations.ts",
    "./write-log.ts",
    "./write-record.ts",
  ],
  advisories: ["./write-advisory.ts"],
  markers: ["./inline.ts"],
  markerScan: ["./inline-scan.ts"],
  markerWriteback: ["./marker-writeback.ts"],
  writebackContract: ["./writeback-contract.ts"],
  walk: ["./note-walk.ts"],
  recordReads: ["./record-reads.ts"],
  pageIds: ["./page-meta/page-id.ts"],
  retarget: ["./wikilink-retarget.ts"],
  promptPrefix: ["./prompt-prefix.ts"],
};
