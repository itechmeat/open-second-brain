/**
 * Owner protection as a required input of the custody files.
 *
 * On POSIX the keyfile is created `0600` inside a `0700` directory, so
 * no other local account can read the key. Windows ignores those mode
 * arguments: the equivalent there is an explicit ACL, which only host
 * code may set, because it starts the ACL tools. The custody files
 * therefore receive the protection as an interface named for their
 * subject, supplied by host or entry code at the existing call point -
 * in production, `restrictToOwner` from `core/runtime/owner-acl.ts`,
 * whose signature this type mirrors exactly.
 *
 * Every custody entry point that takes this interface refuses by name
 * when it is absent, before any write or effect, through
 * {@link requireOwnerProtection}: owner protection is required wherever
 * protection ran before, and nothing silently skips it.
 *
 * The interface also carries the warning channel of the custody files:
 * a repair the protection cannot make is reported through `warn`, which
 * the host implementation writes to standard error, so the portable
 * files write to no stream of their own. The text and the
 * warn-and-continue behaviour are the ones the files had before.
 */

/** Restrict `path` to the current user: the Windows ACL, a no-op elsewhere. */
export type OwnerRestriction = (
  path: string,
  kind: "file" | "directory",
  platform?: NodeJS.Platform,
  force?: boolean,
) => boolean;

/** Report a warning the operation continues past; the host writes it to standard error. */
export type OwnerWarning = (text: string) => void;

/** Brand that only the host restriction carries; never declared at run time. */
declare const ownerOnlyRestriction: unique symbol;

/**
 * The restriction as the custody files take it, with its warning
 * channel. The brand has no value and no exported name, so a plain
 * function does not type-check here:
 * the one value of this type is `restrictToOwner`, branded where it is
 * defined in `core/runtime/owner-acl.ts`, and every other supply forwards
 * a value it received. `tests/core/architecture/owner-protection-census.test.ts`
 * holds the one branding cast to that file.
 */
export type OwnerProtection = OwnerRestriction & {
  readonly warn: OwnerWarning;
  readonly [ownerOnlyRestriction]: true;
};

/** Return `protectToOwner` itself, or refuse by name when it is absent. */
export function requireOwnerProtection(
  protectToOwner: OwnerProtection | undefined,
): OwnerProtection {
  if (typeof protectToOwner !== "function") {
    throw new Error(
      "owner protection is required: supply the current-user restriction from host or entry code",
    );
  }
  return protectToOwner;
}
