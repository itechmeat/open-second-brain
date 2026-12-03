/**
 * The admission of a write's body on the pulse page's listener (change
 * pulse-project-order, design D3 steps 5 to 8; change pulse-notices,
 * design D5 checks 5 to 8), shared by `POST /order` and `POST /seen`.
 *
 * After the method, the token, the host and the origin, a write is
 * admitted in this order: its content type is JSON (`type`); the route
 * reads fewer bodies than its slots (`slots`: a request turned away here
 * spends none of the allowance); the route took fewer writes in its
 * window than its rate (`rate`, with the seconds until one is free); the
 * body is no larger than its cap, by its declared length or as soon as it
 * holds more (`large`); and it arrives whole within its deadline, counted
 * from its admission (`late`). The rate is charged before the body is
 * read, so a body refused for its size, its lateness or its shape is
 * counted.
 *
 * Each route has a gate of its own, so a slow order cannot refuse a mark
 * and the two rates never charge each other.
 *
 * A leaf: it reads a request and a clock. Of the routes it knows only
 * the fixed lines of their refusals.
 */

/** The allowance of one write route of one listener. */
export interface PulseWebWriteGate {
  /** The times of the writes counted in the current window. */
  readonly times: number[];
  /** The bodies being read now. */
  reads: number;
}

/** A gate with nothing counted. */
export const newPulseWebWriteGate = (): PulseWebWriteGate => ({ times: [], reads: 0 });

/** The limits of one write route. */
export interface PulseWebWriteLimits {
  /** The most bodies read at once. */
  readonly reads: number;
  /** The most writes taken in {@link windowMs}. */
  readonly writes: number;
  readonly windowMs: number;
  /** The largest body, in bytes. */
  readonly maxBytes: number;
  /** How long a body may take to arrive whole, in milliseconds. */
  readonly bodyMs: number;
}

/** Why a write's body was not admitted. */
export type PulseWebWriteRefusal =
  | { readonly why: "type" | "slots" | "large" | "late" }
  | { readonly why: "rate"; readonly retryAfter: number };

/** The status of each refusal of a write's body. */
const WRITE_STATUS: Readonly<Record<PulseWebWriteRefusal["why"], number>> = {
  type: 415,
  slots: 503,
  rate: 429,
  large: 413,
  late: 408,
};

/** The write routes of the page. */
export type PulseWebWriteRoute = "order" | "seen";

/** The fixed line of each refusal of a write's body, by route: it holds nothing a request sent. */
const WRITE_LINES: Readonly<
  Record<PulseWebWriteRoute, Readonly<Record<PulseWebWriteRefusal["why"], string>>>
> = {
  order: {
    type: "the order is sent as application/json",
    slots: "too many orders are being read at once",
    rate: "too many order writes",
    large: "the order is too large",
    late: "the order did not arrive in time",
  },
  seen: {
    type: "the mark is sent as application/json",
    slots: "too many marks are being read at once",
    rate: "too many marks in a minute",
    large: "the mark is too large",
    late: "the mark did not arrive in time",
  },
};

/** How a refused body of `route` is answered: its status, its fixed line, and the wait a full rate names. */
export function writeRefusalAnswer(
  route: PulseWebWriteRoute,
  refusal: PulseWebWriteRefusal,
): { readonly status: number; readonly line: string; readonly retryAfter?: number } {
  return {
    status: WRITE_STATUS[refusal.why],
    line: WRITE_LINES[route][refusal.why],
    ...(refusal.why === "rate" ? { retryAfter: refusal.retryAfter } : {}),
  };
}

/** Whether a `Content-Type` is JSON, a parameter such as `charset` allowed. */
export function isJsonType(value: string | null): boolean {
  return value !== null && /^application\/json\s*(?:;.*)?$/i.test(value.trim());
}

/**
 * The body of a request: its text, `too-large` as soon as it holds more
 * than `max` bytes, or `late` when it has not arrived whole `ms` after
 * the read began; the reader is cancelled in both refusals.
 */
async function cappedBody(
  req: Request,
  max: number,
  ms: number,
): Promise<string | "too-large" | "late"> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return "too-large";
  if (req.body === null) return "";
  const reader = req.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), ms);
  });
  const chunks: Uint8Array[] = [];
  let size = 0;
  let whole = false;
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- a stream is read one chunk at a time
      const next = await Promise.race([reader.read(), late]);
      if (next === "late") return "late";
      if (next.done) break;
      size += next.value.byteLength;
      if (size > max) return "too-large";
      chunks.push(next.value);
    }
    whole = true;
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    clearTimeout(timer);
    // A refused or late body is not read any further.
    if (!whole) await reader.cancel().catch(() => undefined);
  }
}

/**
 * Admit the body of the write `req` through `gate` under `limits`: its
 * text, or why it was refused.
 */
export async function admitWriteBody(
  req: Request,
  gate: PulseWebWriteGate,
  limits: PulseWebWriteLimits,
): Promise<{ readonly text: string } | { readonly refusal: PulseWebWriteRefusal }> {
  if (!isJsonType(req.headers.get("content-type"))) return { refusal: { why: "type" } };
  // A request turned away because the slots are taken spends none of the
  // allowance: the slot is checked before the rate is charged.
  if (gate.reads >= limits.reads) return { refusal: { why: "slots" } };
  const now = Date.now();
  while (gate.times.length > 0 && now - gate.times[0]! >= limits.windowMs) gate.times.shift();
  if (gate.times.length >= limits.writes) {
    const retryAfter = Math.max(1, Math.ceil((gate.times[0]! + limits.windowMs - now) / 1000));
    return { refusal: { why: "rate", retryAfter } };
  }
  gate.times.push(now);
  gate.reads += 1;
  try {
    const body = await cappedBody(req, limits.maxBytes, limits.bodyMs);
    if (body === "too-large") return { refusal: { why: "large" } };
    if (body === "late") return { refusal: { why: "late" } };
    return { text: body };
  } finally {
    gate.reads -= 1;
  }
}
