/**
 * Versions of Open Second Brain as the installed-version reader compares
 * them (design D1.1): a strict semantic version 2.0.0 string, ordered by
 * semantic-version precedence, and anything else never a candidate and
 * never older or newer. A pure function: `Bun.semver` is not used, since
 * the OpenClaw bundle runs under Node.
 */

/** A semantic version `MAJOR.MINOR.PATCH` with an optional pre-release and build part. */
export interface SemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  /** The pre-release without its leading `-`, or `""`. */
  readonly prerelease: string;
  /** The version without its build part. */
  readonly version: string;
}

const VERSION_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/** Parses a strict semantic version, or gives `null` for anything else. */
export function parseVersion(value: string): SemVer | null {
  const match = VERSION_RE.exec(value);
  if (match === null) return null;
  return Object.freeze({
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? "",
    version: match[5] === undefined ? value : value.slice(0, value.length - match[5].length - 1),
  });
}

function compareNumbers(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareIdentifiers(a: string, b: string): number {
  const numericA = /^\d+$/.test(a);
  const numericB = /^\d+$/.test(b);
  if (numericA && numericB) return compareNumbers(Number(a), Number(b));
  if (numericA !== numericB) return numericA ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Compares two versions by semantic-version precedence: `-1`, `0` or `1`.
 * A pre-release orders below its release and build metadata is ignored.
 * A string that is not a version is never older or newer: `null`.
 */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === null || right === null) return null;
  for (const key of ["major", "minor", "patch"] as const) {
    const order = compareNumbers(left[key], right[key]);
    if (order !== 0) return order;
  }
  if (left.prerelease === right.prerelease) return 0;
  if (left.prerelease === "") return 1;
  if (right.prerelease === "") return -1;
  const leftParts = left.prerelease.split(".");
  const rightParts = right.prerelease.split(".");
  const shared = Math.min(leftParts.length, rightParts.length);
  for (let index = 0; index < shared; index += 1) {
    const order = compareIdentifiers(leftParts[index] ?? "", rightParts[index] ?? "");
    if (order !== 0) return order;
  }
  return compareNumbers(leftParts.length, rightParts.length);
}
