/**
 * A process standing for one hook: it asks the question of
 * `prefix-yield-question.ts` of the store at argv[2] argv[3] times, with
 * its memory, and prints how many numbers each answer held.
 */
import { askNumbers } from "./prefix-yield-question.ts";

for (let i = 0; i < Number(process.argv[3]); i++) {
  const { shards } = askNumbers(process.argv[2]!);
  process.stdout.write(`ok ${shards.flatMap((shard) => shard.yielded).length}\n`);
}
