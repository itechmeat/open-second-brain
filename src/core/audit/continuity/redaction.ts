import {
  COOKIE_LIST_NAME_RE,
  gluedCookiesHidden,
  isCookieEntry,
  isCookieValue,
  itemHoldsCredential,
  keyHidesValue,
  privateRegionTexts,
  REDACTION_PLACEHOLDER,
  redactRawOutput,
  siblingPairDeclaresSecret,
  stripPrivateRegions,
  stripSignInSecrets,
} from "../../redactor.ts";

export interface SafePayloadResult {
  readonly payload: Readonly<Record<string, unknown>>;
  readonly private: boolean;
  readonly redacted: boolean;
}

/**
 * Payload fields that are maps from a page or a session to a number or a
 * verdict: their keys are references, so no key of theirs names a
 * credential.
 */
const REFERENCE_MAPS: ReadonlySet<string> = new Set(["by_source", "verdicts"]);

/** First words of a field that says something about a credential (`has_password`). */
const FLAG_FIELD_RE = /^(?:has|is|needs?|requires?|missing|no)(?=[-_A-Z])/;
/** The working directory of a shell, which shares its name with a password. */
const DIRECTORY_FIELD = "pwd";
const ABSOLUTE_PATH_RE = /^(?:[/~]|[A-Za-z]:[\\/])/;

/**
 * Whether `value` is a credential by the name of its field. Under a flag and
 * under a path, which may be the reference of a page as well as the name of
 * a parameter, only a text is one.
 */
const declaresCredential = (name: unknown, value: unknown): boolean =>
  typeof name === "string" &&
  keyHidesValue(name) &&
  (typeof value === "string" || !(name.includes("/") || FLAG_FIELD_RE.test(name)));

/** Whether a `{name, value}` pair names its value as a credential or a cookie. */
const pairDeclaresCredential = (item: unknown): boolean =>
  siblingPairDeclaresSecret(item, (name) =>
    declaresCredential(name, (item as Record<string, unknown>)["value"]),
  );

const isDirectory = (name: string, value: unknown): boolean =>
  name.toLowerCase() === DIRECTORY_FIELD &&
  typeof value === "string" &&
  ABSOLUTE_PATH_RE.test(value);

/**
 * A payload as it may be stored: private regions, one-time codes, login
 * links and credentials out. The value under a field whose name declares a
 * credential is hidden whole, whatever its type; null stays, since absence
 * is no secret.
 */
export function safeContinuityPayload(
  payload: Readonly<Record<string, unknown>>,
): SafePayloadResult {
  let sawPrivate = false;
  let sawRedaction = false;
  const safe = Object.freeze(
    Object.fromEntries(
      Object.entries(payload).map(([key, child]) => [
        key,
        REFERENCE_MAPS.has(key) && isRecord(child)
          ? Object.freeze(
              Object.fromEntries(Object.entries(child).map(([ref, v]) => [ref, sanitizeValue(v)])),
            )
          : sanitizeField(key, child),
      ]),
    ),
  );
  return Object.freeze({
    payload: safe,
    private: sawPrivate,
    redacted: sawRedaction,
  });

  function sanitizeField(key: string, child: unknown): unknown {
    if ((declaresCredential(key, child) && !isDirectory(key, child)) || isCookieValue(key, child)) {
      return hidden(child);
    }
    if (Array.isArray(child)) {
      const entries = COOKIE_LIST_NAME_RE.test(key);
      return sanitizeList(child, (item) => !entries && isCookieValue(key, item), entries);
    }
    return sanitizeValue(child);
  }

  /** The placeholder for `value`; its private regions still mark the row. */
  function hidden(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    sanitizeValue(value);
    if (value !== REDACTION_PLACEHOLDER) sawRedaction = true;
    return REDACTION_PLACEHOLDER;
  }

  /** The items of a list, the value after a credential flag and the value of a named pair hidden. */
  function sanitizeList(
    items: ReadonlyArray<unknown>,
    isSecret: (item: unknown) => boolean = () => false,
    cookieEntries = false,
  ): unknown {
    // An item taken as a flag's value is no flag of its own.
    let valueTaken = false;
    return Object.freeze(
      gluedCookiesHidden(items).map((item, index) => {
        if (item !== items[index]) sawRedaction = true;
        valueTaken = itemHoldsCredential(items, index, valueTaken);
        if (valueTaken || isSecret(item)) return hidden(item);
        const named = pairDeclaresCredential(item) || (cookieEntries && isCookieEntry(item));
        return named ? sanitizeRecord(item as Record<string, unknown>, true) : sanitizeValue(item);
      }),
    );
  }

  function sanitizeRecord(value: Record<string, unknown>, hideValue: boolean): unknown {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      out[key] = hideValue && key === "value" ? hidden(child) : sanitizeField(key, child);
    }
    return Object.freeze(out);
  }

  function sanitizeValue(value: unknown): unknown {
    if (typeof value === "string") {
      // The redactor's own region scan, linear in the value's length and
      // the same rule the strip below applies; a lazy-dot pattern here was
      // quadratic on a run of open tags (21.8 s at 720 KB).
      if (privateRegionTexts(value).length > 0) sawPrivate = true;
      const stripped = stripPrivateRegions(value);
      const redacted = redactRawOutput(stripSignInSecrets(stripped));
      if (redacted.includes(REDACTION_PLACEHOLDER) && redacted !== stripped) sawRedaction = true;
      return redacted;
    }
    if (Array.isArray(value)) return sanitizeList(value);
    if (isRecord(value)) {
      return sanitizeRecord(value, pairDeclaresCredential(value));
    }
    return value;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
