/**
 * The legacy-writer side of the seeded missing-publication fault:
 * `fault-check-legacy.ts <tree-root> <work-dir>` prints one JSON verdict
 * line. It appends one spilled record through the legacy descriptor
 * writer (`src/core/store/appender.ts`) of the tree it is pointed at
 * and reads it back through the legacy shard reader: `ok: true` means
 * the blob the line names was published, `ok: false` carries the
 * `blob-missing` discrepancy the seeded fault produces. The same fault
 * must fail here and at the door (design Decision 5.4).
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [treeRoot, workDir] = process.argv.slice(2);
if (treeRoot === undefined || workDir === undefined) {
  throw new Error("usage: fault-check-legacy.ts <tree-root> <work-dir>");
}
// The legacy writers resolve their device-local state from the process
// environment; pin it inside the work directory before importing them.
process.env["HOME"] = join(workDir, "home");
process.env["XDG_STATE_HOME"] = join(workDir, "state");
delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
delete process.env["O2B_DEVICE_ID"];

const BASE = Date.UTC(2026, 0, 15, 12, 0, 0);
const fromTree = (rel: string): string => pathToFileURL(join(treeRoot, ...rel.split("/"))).href;
const appender = (await import(fromTree("src/core/store/appender.ts"))) as {
  appendRecord: (store: never, input: never, options?: { now?: () => number }) => { path: string };
};
const storeInit = (await import(fromTree("src/core/store/store-init.ts"))) as {
  initStore: (options: { root: string }) => unknown;
};
const storeOpen = (await import(fromTree("src/core/store/store-open.ts"))) as {
  openStore: (options: { root: string; device: string }) => never;
};
const reader = (await import(fromTree("src/core/store/reader.ts"))) as {
  readShard: (
    path: string,
    options?: { partitionRoot?: string },
  ) => { records: ReadonlyArray<{ bodyState: string }> };
};

const root = join(workDir, "store");
storeInit.initStore({ root });
const descriptor = storeOpen.openStore({ root, device: "dev-a" });
const appended = appender.appendRecord(
  descriptor,
  {
    partition: "shared",
    stream: "events",
    kind: "note-set",
    agent: "tester",
    body: { text: "z".repeat(20_000) },
  } as never,
  { now: () => BASE },
);
const read = reader.readShard(appended.path, { partitionRoot: join(root, "shared") });
const ok = read.records[0]?.bodyState === "blob";
process.stdout.write(
  `${JSON.stringify(ok ? { ok: true } : { ok: false, discrepancy: "blob-missing" })}\n`,
);
process.exit(ok ? 0 : 3);
