/**
 * Access tokens of the web page for the tests: made at run time from a
 * label, long enough for the setting's minimum, and plainly no secret.
 */
export const pageToken = (label: string): string => `${label}-token-0123456789`;
