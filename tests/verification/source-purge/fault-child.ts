/**
 * The child of a fault proof of the folder forget: loads the properties module
 * beside it in the disposable staged tree, runs one invariant's generated
 * property and prints one JSON report. It changes no file.
 *
 *   bun tests/verification/source-purge/fault-child.ts <invariant>
 */
import { INVARIANTS, runProperty } from "./properties.ts";

const [invariant] = process.argv.slice(2);
if (!INVARIANTS.some((known) => known === invariant)) {
  console.error("usage: fault-child.ts <invariant>");
  process.exit(2);
}
try {
  const counters = await runProperty();
  console.log(JSON.stringify({ ok: true, counters }));
} catch (error) {
  const wrongResult =
    error !== null &&
    typeof error === "object" &&
    "wrongResult" in error &&
    typeof (error as { wrongResult?: unknown }).wrongResult === "string"
      ? (error as { wrongResult: string }).wrongResult
      : null;
  console.log(
    JSON.stringify({
      ok: false,
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : String(error),
      wrongResult,
    }),
  );
}
