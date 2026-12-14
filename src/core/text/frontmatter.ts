/**
 * The shape of a page's frontmatter as the readers parse it and the
 * writers render it: a map of keys to strings, numbers, booleans or lists
 * of strings. `../types.ts` re-exports both types.
 */

/** Frontmatter values can be strings, numbers, booleans, or arrays of strings. */
export type FrontmatterValue = string | number | boolean | ReadonlyArray<string>;
export type FrontmatterMap = Record<string, FrontmatterValue>;
