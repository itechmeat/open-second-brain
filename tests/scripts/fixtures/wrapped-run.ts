/**
 * A run of the model checks with a stand-in for the checker's launcher: like
 * `apalache-mc` it makes a folder `SANY...` below the temporary folder it
 * is given, puts a file in it and leaves it there. It writes the marker file
 * with that folder, its own process id and that of a process it started.
 * Then it fails, or with `stays` it waits to be stopped.
 *
 *   bun wrapped-run.ts <root> <marker> [stays]
 */
import { endOnSignals, verifyModels } from "../../../scripts/verify-models.ts";
import { runBounded } from "../../../scripts/verification/bounded-process.ts";

const [, , root, marker, mode] = process.argv;
const LAUNCHER = `
  dir=$(mktemp -d -t SANYXXXXXXXXXX) && echo library > "$dir/library"
  sleep 60 &
  printf '%s\\n' "$dir" $$ $! > "$1.part" && mv "$1.part" "$1"
  [ "$2" = stays ] && wait
  exit 1`;

endOnSignals();
const { exitCode } = await verifyModels(["--root", root!], {
  checker: (call) => runBounded("sh", ["-c", LAUNCHER, "sh", marker!, mode ?? "fails"], call),
});
process.exit(exitCode);
