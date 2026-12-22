/**
 * Child process for the crash tests of a rollback that meets late records:
 * another process writes two notes once the first record is written back, so
 * they are met by the second read of the store, and the run kills ITSELF with
 * SIGKILL after the killAt-th record. Apart from `kill-child.ts`, since it
 * starts a program the caller names.
 *
 * argv: <vault> <killAt> <the CLI's main file>
 */
import { rollback } from "./outcome.ts";

const [vault, killAt, main] = process.argv.slice(2) as [string, string, string];

const note = (text: string): void => {
  const args = [main, "brain", "note", text, "--agent", "other", "--vault", vault];
  if (!Bun.spawnSync([process.execPath, ...args], { env: { ...process.env } }).success) {
    process.exit(4);
  }
};

rollback(vault, {
  hooks: {
    afterReplayed: (n) => {
      if (n === 1) {
        note("late note one");
        note("late note two");
      }
      if (n === Number(killAt)) process.kill(process.pid, "SIGKILL");
    },
  },
});
// Reaching this line means the kill point was never met.
process.exit(3);
