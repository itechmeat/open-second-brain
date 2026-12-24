/**
 * Runs a fast-check property and returns what the run found instead of
 * throwing it, for the tests that expect a failure and read its
 * counterexample, seed and path. The default reporter, which throws on a
 * failure, is left out; a run that reports nothing is an error.
 */
import * as fc from "fast-check";

export async function checkProperty<Ts>(
  property: fc.Property<Ts>,
  params: Omit<fc.Parameters<Ts>, "noDefaultPlugins" | "plugins">,
): Promise<fc.RunDetails<Ts>> {
  let details: fc.RunDetails<Ts> | undefined;
  await fc.assert(property, {
    ...params,
    noDefaultPlugins: true,
    plugins: [
      () => ({
        onAllRunsComplete: (run) => {
          details = run;
        },
      }),
    ],
  });
  if (details === undefined) throw new Error("the property run reported no result");
  return details;
}
