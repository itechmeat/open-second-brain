/**
 * A process that asks the question of `prefix-yield-question.ts` of the
 * store at argv[2], then appends one record: it prints how the shard was
 * read and the clock of what it wrote.
 */
import { appendRecords } from "../../../../src/core/store/appender.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { askNumbers } from "./prefix-yield-question.ts";

const root = process.argv[2]!;
process.stdout.write(`${askNumbers(root).shards[0]!.read}\n`);
const [written] = appendRecords(openStore({ root, device: process.env["O2B_DEVICE_ID"]! }), [
  { partition: "shared", stream: "events", kind: "note", agent: "t", body: { n: 2 } },
]);
process.stdout.write(`${written!.record.hlc}\n`);
