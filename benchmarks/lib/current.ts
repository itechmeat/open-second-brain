/** The scenarios and metrics as their files stand now, for the results that are held against them. */
import { join } from "node:path";

import type { Current, Expected, Wanted } from "./compare.ts";
import { metricHashes, partHashes } from "./hashes.ts";
import type { Parts } from "./parts.ts";
import { selectChecks } from "./registry.ts";
import type { ResultLine } from "./result.ts";

export function currentOf(parts: Parts): ReadonlyMap<string, Current> {
  return new Map<string, Current>([
    ...[...parts.metrics.values()].map((one) => [one.id, metricHashes(one, parts.root)] as const),
    ...[...parts.scenarios.values()].map(
      ({ id, path, part }) =>
        [
          id,
          {
            ...partHashes(join(parts.root, path), parts.root),
            class: part.class,
            pulse: part.pulse ?? false,
          },
        ] as const,
    ),
  ]);
}

/** The checks `names` stand for, which must have a result. */
export const wantedOf = (parts: Parts, names: readonly string[]): Wanted[] =>
  selectChecks(parts, names).flatMap(({ scenario: { id, part }, checks }) =>
    checks.map((check) => ({
      id,
      part: check.id,
      class: part.class,
      pulse: part.pulse ?? false,
    })),
  );

/** What must have a result beside `lines`: all of each level they hold something of. */
export function expectedOf(parts: Parts, lines: readonly ResultLine[]): Expected {
  const isMetric = ({ id }: ResultLine): boolean => parts.metrics.has(id);
  return {
    checks: lines.every(isMetric) ? [] : wantedOf(parts, [...parts.scenarios.keys()]),
    metrics: lines.some(isMetric) ? [...parts.metrics.keys()] : [],
  };
}
