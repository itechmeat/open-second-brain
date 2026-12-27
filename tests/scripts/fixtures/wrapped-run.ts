/**
 * A run of the model checks with a stand-in for the checker's launcher: like
 * `apalache-mc` it makes a folder `SANY...` below the temporary folder it
 * is given, puts a file in it and leaves it there. Then it fails, or with
 * `stays` it writes the marker file and waits to be stopped.
 *
 *   bun wrapped-run.ts <root> <marker> [stays]
 */
import { endOnSignals, verifyModels } from "../../../scripts/verify-models.ts";
import { runBounded } from "../../../scripts/verification/bounded-process.ts";

const [, , root, marker, mode] = process.argv;
const LAUNCHER = `
  dir=$(mktemp -d -t SANYXXXXXXXXXX) && echo library > "$dir/library"
  echo "$dir" > "$1.part" && mv "$1.part" "$1"
  [ "$2" = stays ] && sleep 60
  exit 1`;

endOnSignals();
const { exitCode } = await verifyModels(["--root", root!], {
  checker: (call) => runBounded("sh", ["-c", LAUNCHER, "sh", marker!, mode ?? "fails"], call),
});
process.exit(exitCode);
