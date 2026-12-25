/** The long flag every verb accepts to request machine-readable output. */
const JSON_FLAG = "--json";
const JSON_FLAG_ASSIGNMENT = `${JSON_FLAG}=`;

/**
 * Argv terminator. `parseFlags` treats every token after it as positional,
 * so nothing past it can be a flag.
 */
const ARGV_TERMINATOR = "--";

/**
 * True when `argv` requests JSON output as a FLAG rather than as literal
 * content.
 *
 * The scan is faithful to `parseFlags` on the one part of the grammar that
 * needs no per-verb schema: it stops at `--`, after which `o2b brain note
 * -- "--json"` is a note whose text is the flag, not a JSON request.
 *
 * The remaining ambiguity - a `--json` token sitting in the value position
 * of a value-taking flag - is undecidable here, because the two `main.ts`
 * call sites run before per-verb parsing and so have no schema. It stays
 * conservative: the token counts as a flag, which at worst adds a buffered
 * envelope. It is NOT resolved by guessing which flags take values, because
 * guessing wrong in the other direction would drop a real `--json`.
 * Consumers that need the authoritative answer must read their own parsed
 * flag - which is exactly what `advisory-rail.ts` requires of its callers.
 */
export function wantsJsonFlag(argv: ReadonlyArray<string>): boolean {
  for (const arg of argv) {
    if (arg === ARGV_TERMINATOR) return false;
    if (arg === JSON_FLAG || arg.startsWith(JSON_FLAG_ASSIGNMENT)) return true;
  }
  return false;
}

/**
 * Top-level commands that render their own JSON under `--json`. Their
 * stdout is a payload a caller parses, so it is never wrapped by
 * {@link withJsonFallback} and never safe for advisory chrome.
 */
export const COMMANDS_WITH_INTERNAL_JSON: ReadonlySet<string> = new Set([
  "status",
  "install",
  "setup",
  "update",
  "tool-call",
  "secrets",
  "brain",
  "search",
  "vault",
  "state",
  "store",
  "view",
  "dream",
  "topic",
  "discipline",
  "partner",
  "decision-model",
  "doctor",
  "onboarding",
  "version",
]);

/**
 * True when `command` owns its JSON output rather than being wrapped in the
 * {@link withJsonFallback} envelope. This is the single fact table behind
 * two questions: which invocations `main` must wrap, and - via
 * `advisory-rail.ts` - which stdout streams advisory chrome would corrupt.
 * It answers the structural question only; whether the caller actually
 * asked for JSON is the caller's to supply.
 */
export function ownsInternalJson(command: string, rest: ReadonlyArray<string>): boolean {
  if (COMMANDS_WITH_INTERNAL_JSON.has(command)) return true;
  // `mcp` prints JSON only for the probe; `help` renders the manifest.
  if (command === "mcp" && rest.includes("--probe")) return true;
  return command === "help";
}

/**
 * A flag with another flag after it, as help and completion scripts list
 * them: the redactor would read the second as the value of the first.
 */
const FLAG_BEFORE_FLAG_RE =
  /(?<=(?:^|[\s"'])--?[a-z][a-z0-9-]{0,64})(?=[ \t]+(?:--[a-z][a-z0-9-]*|-[a-z])(?:[\s"'\\]|$))/g;

/** A pattern of the credential words of `words`, in every spelling. */
function namesOf(words: ReadonlyArray<string>): string {
  return words.map((word) => word.replaceAll("_", "[-_]?")).join("|");
}

/**
 * The redactor's credential words where they end a longer word
 * (`authtoken=`), with their value, which ends at `end` at the latest.
 */
function gluedAssignment(names: string, end: string): RegExp {
  return new RegExp(`((?:${names})\\s*[=:]\\s*)(?:"[^"]*"|'[^']*'|[^\\s${end}]+)`, "gi");
}

/**
 * The start of a value the redactor does not read as one: under a word that
 * ends in a credential word, or on a line after its label, as a prompt and
 * its answer stand. A quoted value is read whole, a quoted label is none.
 */
function unreadValue(names: string, suffix: string): RegExp {
  return new RegExp(
    `((?<=[a-z0-9])(?:${names})\\s*[=:]\\s*|(?:${names})[ \\t]*[=:][ \\t]*\\r?\\n\\s*)` +
      `(?:("[^"]*"|'[^']*')(?!(?<=(?:${names})(?:${suffix})?["'])[ \\t]*[=:])|(?=\\S))`,
    "gi",
  );
}

/**
 * The output of a wrapped command with its credentials hidden by the common
 * redactor. Ids, hashes and file names stay, since a caller reads them from
 * here. The redactor is loaded only for such output: the thin entry imports
 * this file for every invocation.
 */
export async function redactSecrets(text: string): Promise<string> {
  const { absentMark, LABEL_SUFFIX, REDACTION_PLACEHOLDER, redactRawOutput, SECRET_KEYS } =
    await import("../core/redactor.ts");
  const names = namesOf(SECRET_KEYS);
  // The word at a value's mark is hidden last: it may be a label itself, and
  // the redactor has to read the value behind it first.
  const value = absentMark(text);
  // A separator behind a quoted value ends it, and the rest of the line stays.
  const end = absentMark(text + value);
  const marked = text.replace(
    unreadValue(names, LABEL_SUFFIX),
    (match: string, label: string, quoted: string | undefined, at: number) => {
      if (quoted === undefined) return `${label}${value}`;
      const ended = /[,;:)}\]]/u.test(text.charAt(at + match.length));
      return `${label}${REDACTION_PLACEHOLDER}${ended ? end : ""}`;
    },
  );
  const flag = absentMark(marked);
  return redactRawOutput(marked.replace(FLAG_BEFORE_FLAG_RE, flag), {
    maxInput: Number.POSITIVE_INFINITY,
    redactUrlCredentials: true,
    redactVendorTokens: true,
  })
    .replaceAll(flag, "")
    .replace(
      new RegExp(`${value}(?:"[^"\\n]*"|'[^'\\n]*'|(?:Bearer[ \\t]+)?\\S+)`, "gi"),
      REDACTION_PLACEHOLDER,
    )
    .replaceAll(value, "")
    .replace(gluedAssignment(names, end), `$1${REDACTION_PLACEHOLDER}`)
    .replaceAll(end, "");
}

export async function withJsonFallback(
  command: string,
  run: () => Promise<number>,
): Promise<number> {
  let stdout = "";
  let stderr = "";
  const stdoutWrite = process.stdout.write;
  const stderrWrite = process.stderr.write;

  process.stdout.write = ((chunk: unknown, encodingOrCallback?: unknown, callback?: unknown) => {
    stdout += stringifyChunk(chunk);
    invokeWriteCallback(encodingOrCallback, callback);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: unknown, encodingOrCallback?: unknown, callback?: unknown) => {
    stderr += stringifyChunk(chunk);
    invokeWriteCallback(encodingOrCallback, callback);
    return true;
  }) as typeof process.stderr.write;

  let code: number;
  try {
    code = await run();
  } catch (error) {
    // A store migration's gate refused a write the verb made: a failure the
    // envelope reports like any other, not an error that escapes it. The
    // class is loaded only here: the thin entry imports this file for every
    // invocation, and a verb the gate refused has loaded the gate already.
    const { MigrationInProgressError } = await import("../core/migration-gate.ts");
    if (!(error instanceof MigrationInProgressError)) throw error;
    stderr += `error: ${error.message}\n`;
    code = 1;
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }

  const envelope = {
    ok: code === 0,
    command: await redactSecrets(command),
    code,
    stdout: await redactSecrets(stdout),
    stderr: await redactSecrets(stderr),
  };
  process.stdout.write(`${JSON.stringify(envelope, null, 2)}\n`);
  return code;
}

function stringifyChunk(chunk: unknown): string {
  if (typeof chunk === "string") return chunk;
  if (chunk instanceof Uint8Array) return Buffer.from(chunk).toString("utf8");
  return String(chunk);
}

function invokeWriteCallback(encodingOrCallback: unknown, callback: unknown): void {
  if (typeof encodingOrCallback === "function") {
    encodingOrCallback();
  } else if (typeof callback === "function") {
    callback();
  }
}
