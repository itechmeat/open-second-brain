/**
 * Child process for the anticipatory queue's kill test: it drains
 * `vault`'s queue with a refresh that kills its own process with SIGKILL
 * on its first call - a refresh worker that died between marking a
 * request in flight and removing it.
 *
 * argv: <vault>
 * The environment (state directories) is the parent's.
 */
import { drainAnticipatoryQueue } from "../../../../src/core/delivery/anticipatory-queue.ts";

const [vault] = process.argv.slice(2) as [string];
await drainAnticipatoryQueue(vault, () => {
  process.kill(process.pid, "SIGKILL");
});
