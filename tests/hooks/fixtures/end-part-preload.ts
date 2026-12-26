/**
 * Preload for a process that runs the parts of a session end: in the place
 * of each runs a process that never ends (`END_PARTS=hang`) or that ends
 * with an error (`END_PARTS=fail`).
 */
const spawn = Bun.spawn.bind(Bun) as (argv: string[], options: unknown) => unknown;
const instead =
  process.env["END_PARTS"] === "hang" ? "setInterval(() => {}, 60_000)" : "process.exit(1)";
(Bun as unknown as { spawn: typeof spawn }).spawn = (argv, options) =>
  spawn(argv.includes("--end-part") ? [process.execPath, "-e", instead] : argv, options);
