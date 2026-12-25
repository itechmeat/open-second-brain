/**
 * The child of an observed work fault proof: loads the properties module
 * beside it in the disposable staged tree, runs one invariant's generated
 * property and prints one JSON report. It changes no file of the tree.
 *
 *   bun tests/verification/observed-work/fault-child.ts <invariant>
 */
import { withoutDiskSync } from "../../helpers/without-disk-sync.ts";
import { PropertyViolation, runProperty, type Invariant } from "./properties.ts";

const [invariant] = process.argv.slice(2);
if (invariant === undefined) {
  console.error("usage: fault-child.ts <invariant>");
  process.exit(2);
}
// The histories write a store; the invariants say nothing about a power cut.
withoutDiskSync();
try {
  const counters = await runProperty(invariant as Invariant);
  console.log(JSON.stringify({ ok: true, counters }));
} catch (error) {
  // fast-check reports the violation as the cause of its own error.
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  console.log(
    JSON.stringify({
      ok: false,
      name: cause instanceof Error ? cause.name : "Error",
      message: cause instanceof Error ? cause.message : String(cause),
      wrongResult: cause instanceof PropertyViolation ? cause.wrongResult : null,
    }),
  );
}
