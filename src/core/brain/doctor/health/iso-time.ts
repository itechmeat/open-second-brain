// The ISO time parser lives in the kernel text module
// (`core/text/iso-time.ts`), exported by name through its door. This file
// keeps the health path as a plain by-name delegate for its existing
// importers.
import {
  ISO_DATE_ONLY_RE as TEXT_ISO_DATE_ONLY_RE,
  isValidIsoInstant as textIsValidIsoInstant,
  parseIsoUtc as textParseIsoUtc,
} from "../../../text/index.ts";

/** Date-only ISO form (`YYYY-MM-DD`), which the doctor's checkIso allows. */
export const ISO_DATE_ONLY_RE = TEXT_ISO_DATE_ONLY_RE;

/** Parse an ISO timestamp deterministically; see the kernel parser. */
export function parseIsoUtc(value: string): number {
  return textParseIsoUtc(value);
}

/** True when `value` is a parseable date-only or full ISO timestamp. */
export function isValidIsoInstant(value: string): boolean {
  return textIsValidIsoInstant(value);
}
