/**
 * Preload for a worker of the capture outbox: in the place of a child for an
 * entry of other settings runs a process that answers at once that it
 * failed, with the name in `CHILD_FAILURE`.
 */
const spawn = Bun.spawn.bind(Bun) as (argv: string[], options: unknown) => unknown;
const answer = `process.stdout.write(${JSON.stringify(
  JSON.stringify({ failure: process.env["CHILD_FAILURE"] }),
)})`;
(Bun as unknown as { spawn: typeof spawn }).spawn = (argv, options) =>
  spawn(argv.includes("--entry") ? [process.execPath, "-e", answer] : argv, options);
