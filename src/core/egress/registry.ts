/**
 * Registry R2 - every path that hands vault bytes to a destination the
 * operator names, and what each one does about secrets.
 *
 * The vault has no git transport and deliberately never will, so there is
 * no commit or push boundary to gate. The boundary that exists is the
 * export surface: six verbs that write to a path outside the vault. Five
 * of them never called the shared redactor, and the sixth used a private
 * key-name-only copy. Wiring five call sites fixes five call sites; this
 * registry plus `tests/core/architecture/egress-census.test.ts` is what
 * stops a seventh appearing unredacted.
 *
 * An eighth appeared anyway, and how it appeared is the more useful half.
 * `o2b brain explorer --export` wrote the whole preference graph to an
 * operator-named file with no scan for a whole release, and the census
 * reported a clean sweep throughout - because its destination rule was a
 * hardcoded list of destination WORDS, and this flag was spelled
 * `export`. A registry whose membership rule is a name list is the same
 * defect as a boundary that is only a label, one level up. The rule was
 * widened, and a second rule added for the destinations that are not
 * files at all: the endpoints this product POSTs vault-derived bytes to.
 *
 * The census derives the POPULATION from source - a module that declares
 * an operator-named destination flag, or sends a body over the network,
 * is an egress path - and asks this table to account for it. It also
 * checks the declaration against the source rather than trusting it: an
 * entry claiming
 * {@link EGRESS_REDACTION.sharedRedactor} whose module no longer calls
 * `redactForEgress` fails, and so does one that declares LESS than its
 * module does - the answer to which is to flip the declaration, never to
 * remove the call.
 *
 * A `reason` is required on every entry, not only on the unredacted ones.
 * "It redacts" says nothing about WHAT leaves and what a reader should
 * still check, and that is the sentence a person reviewing an export path
 * actually needs.
 */

/**
 * What a given egress path does about secrets on the way out.
 *
 * There used to be a third status, `upstream_read_model` - "something
 * upstream already redacted this". It is gone, and its removal is a
 * finding rather than a tidy-up: the one entry that claimed it was
 * leaking a vendor key, a bare high-entropy token and a `user:pass@host`
 * URL, because its upstream redacted at write time with the redactor's
 * DEFAULT options rather than the export boundary's. A status whose truth
 * cannot be read out of the module it describes is a place for a leak to
 * live, and the census that checks declarations against source could not
 * check that one. Every remaining status is decidable from the module's
 * own text.
 */
export const EGRESS_REDACTION = Object.freeze({
  /** Every outbound byte goes through `redactForEgress`. */
  sharedRedactor: "shared_redactor",
  /** The destination carries no vault content, so there is nothing to scan. */
  noVaultContent: "no_vault_content",
  /**
   * Vault-derived bytes go to a network destination without passing the
   * shared guard. Unlike the status this registry deleted, it is decidable
   * from the module's own text - the census asserts such an entry does NOT
   * call `redactForEgress`, so the day one starts scanning, the
   * declaration has to be flipped rather than left describing a gap that
   * closed. It exists because a continuous unscanned egress that no table
   * mentions is worse than one that is written down: the entry's `reason`
   * is where the decision and its cost are stated.
   */
  unscannedNetworkPayload: "unscanned_network_payload",
} as const);

export type EgressRedactionStatus = (typeof EGRESS_REDACTION)[keyof typeof EGRESS_REDACTION];

export const EGRESS_REDACTION_STATUSES: ReadonlyArray<EgressRedactionStatus> = Object.freeze([
  EGRESS_REDACTION.sharedRedactor,
  EGRESS_REDACTION.noVaultContent,
  EGRESS_REDACTION.unscannedNetworkPayload,
]);

/** Takes `unknown`: a status can arrive from a hand-edited declaration. */
export function isEgressRedactionStatus(value: unknown): value is EgressRedactionStatus {
  return (
    typeof value === "string" &&
    (EGRESS_REDACTION_STATUSES as ReadonlyArray<string>).includes(value)
  );
}

export interface EgressSite {
  /** Stable id. Names the path in a refusal message. */
  readonly id: string;
  /** The operator-visible command, spelled as it is typed. */
  readonly verb: string;
  /** Repo-relative module that declares the destination. The census key. */
  readonly module: string;
  readonly redaction: EgressRedactionStatus;
  /** What the status alone does not say. Never empty. */
  readonly reason: string;
}

const R = EGRESS_REDACTION;

/**
 * Every declared egress path, keyed by its own id.
 *
 * Five entries were converted by this unit rather than merely described:
 * before it, `bank-export`, `graph-export`, `okf-export`, `brain export`
 * and `export-config` all wrote vault-derived bytes with no shared scan.
 */
export const EGRESS_SITES = Object.freeze({
  "brain-bank-export": {
    id: "brain-bank-export",
    verb: "o2b brain bank-export",
    module: "src/cli/brain/verbs/bank-export.ts",
    redaction: R.sharedRedactor,
    reason:
      "the widest export in the tree: preferences, the page graph, page contracts and " +
      "the sources dashboard composed into one file. Redaction runs over the bundle " +
      "TREE and the JSON is serialised afterwards, so a note whose text happens to " +
      "contain a credential assignment cannot mangle the document's own quoting. A page " +
      "whose content_class carries the reserved prompt-derived value is left out of both " +
      "page sections - graph node and contract - and the omission is named on stderr; " +
      "--include-prompt-derived carries it back in. The sources dashboard is an aggregate " +
      "over signal records, carries no page text, and is not class-filtered.",
  },
  "brain-graph-export": {
    id: "brain-graph-export",
    verb: "o2b brain graph-export",
    module: "src/cli/brain/verbs/graph-export.ts",
    redaction: R.sharedRedactor,
    reason:
      "carries no page body, but does carry every page title, path and typed-relation " +
      "target - a credential pasted into a title left through here verbatim. A page whose " +
      "content_class carries the reserved prompt-derived value has no node in the graph - " +
      "title, path and relations go with it - and the omission is named on stderr; " +
      "--include-prompt-derived carries it back in. Link and relation targets inside a " +
      "kept node are that page's own declared citations and are not rewritten.",
  },
  "brain-okf-export": {
    id: "brain-okf-export",
    verb: "o2b brain okf-export",
    module: "src/cli/brain/verbs/okf-export.ts",
    redaction: R.sharedRedactor,
    reason:
      "the only export that carries page bodies VERBATIM, which is its interchange " +
      "contract and also why it is the widest leak by volume. The manifest is redacted " +
      "as a tree and `okf.json` re-serialised from it; the markdown files are redacted " +
      "as text. A bundle whose secrets were removed is no longer a lossless round-trip " +
      "of the vault, and the verb says so rather than implying otherwise. What it does NOT " +
      "do is filter by the informal privacy labels: a page carrying `private: true` in its " +
      "frontmatter exports in full, because the `<private>` region marker is this product's " +
      "only content-derived privacy primitive and these composers are content composers, " +
      "not visibility filters. What it DOES filter, since the content class shipped, is the " +
      "server-derived class itself: a page stamped content_class: prompt-derived is absent " +
      "from the manifest and no file is written for it, every omission is named on stderr, " +
      "and --include-prompt-derived carries the pages back in.",
  },
  "brain-export": {
    id: "brain-export",
    verb: "o2b brain export",
    module: "src/cli/brain/verbs/export.ts",
    redaction: R.sharedRedactor,
    reason:
      "preference principles are free text an agent wrote, and the llms-txt form is " +
      "meant to be pasted into a foreign prompt - the destination least likely to be " +
      "read before it is shared. One entry covers all three of the verb's formats " +
      "because the census keys on the MODULE and the destination is declared once, in " +
      "the verb: the JSON and transcript forms are redacted as TREES and serialised " +
      "afterwards, llms-txt as text. What proves each branch scans is a per-handler " +
      "check in the census, not the guard-call count - counting guards against " +
      "DESTINATIONS is an inequality, and this module declares one destination against " +
      "three guards, so a fourth handler that scanned nothing would satisfy it. The " +
      "transcript form is the widest of the three by far - whole recorded " +
      "conversations with whichever runtime wrote them, which is where a key pasted " +
      "into a prompt actually lives. Its records are guarded ONE AT A TIME, so a " +
      "single oversized turn cannot put a machine's whole corpus past the scan window, " +
      "and a refusal names the conversation rather than the run - by its basename, " +
      "except when the basename is itself the secret-shaped identifier, where it is " +
      "named by runtime and start instant instead. The transcript branch is also the " +
      "one caller that passes `foreignIdentifiers`, because its `session_id` and " +
      "`turn_id` were named by the harness that wrote the transcript rather than by " +
      "this vault, so the guard's vendor-prefix-only rule for identifiers - an " +
      "argument about ids this build constructs - does not cover them. The formats " +
      "carry no page-classed material - the two preference forms serialise preference " +
      "rows, which never take the content-class stamp, and the transcript corpus is " +
      "runtime session logs, not vault pages - so the default content-class exclusion " +
      "has nothing to remove here; the transcript branch still does not apply it " +
      "SILENTLY: a record that carries the reserved class is omitted and named, and a " +
      "corpus the policy would empty is a refusal, never an empty file.",
  },
  "config-export": {
    id: "config-export",
    verb: "o2b export-config",
    module: "src/cli/dispatch.ts",
    redaction: R.sharedRedactor,
    reason:
      "the machine-config snapshot an operator hands to someone else when reporting a " +
      "problem. It used a private copy that matched five substrings against KEY NAMES " +
      "and never inspected a value, so a credential stored under a name that copy did " +
      "not recognise was written out in full.",
  },
  "brain-continuity-export": {
    id: "brain-continuity-export",
    verb: "o2b brain continuity export",
    module: "src/cli/brain/verbs/continuity.ts",
    redaction: R.sharedRedactor,
    reason:
      "was declared as covered by its read model, which was wrong in both directions. " +
      "The upstream call redacts at WRITE time with the redactor's DEFAULT options, so " +
      "`redactTokens` and `redactUrlCredentials` were both off and a vendor key, a bare " +
      "high-entropy token and a `user:pass@host` URL all left through here verbatim - " +
      "the two flags the export boundary exists to turn on. Write-time coverage also " +
      "says nothing about a record already on disk or appended by another writer, since " +
      "the read model never re-scans. The verb now scans what it READ, which answers " +
      "both, and gains the truncation refusal the other five already had. Continuity " +
      "records are structured events, not pages, and never take the content-class " +
      "stamp, so the default class exclusion removes nothing here.",
  },
  "brain-explorer-export": {
    id: "brain-explorer-export",
    verb: "o2b brain explorer --export",
    module: "src/cli/brain/verbs/explorer.ts",
    redaction: R.sharedRedactor,
    reason:
      "a self-contained HTML file with the whole rule graph embedded as JSON: every " +
      "preference and retired principle verbatim, plus each one's topic, scope and " +
      "provenance counts. It is the export most likely to be handed to a person rather " +
      "than a program - it opens in a browser - and it was the one export that never " +
      "scanned anything. Redaction runs over the graph TREE before the template " +
      "substitution, so a principle whose text contains a quote cannot disturb the " +
      "document. The label rule holds here too: a preference is not withheld for carrying " +
      "a `private` tag, because the `<private>` region marker is the only content-derived " +
      "privacy primitive in this product. The content-class default removes nothing here " +
      "either: preferences and retired principles are operator-curated rows and never " +
      "take the prompt-derived stamp, which is written by note creation, the session " +
      "import and the report writers only.",
  },
  "brain-knowledge-pack-export": {
    id: "brain-knowledge-pack-export",
    verb: "o2b brain knowledge-pack export",
    module: "src/cli/brain/verbs/knowledge-pack.ts",
    redaction: R.sharedRedactor,
    reason:
      "a selected subset - preference principles and page bodies verbatim - built to be " +
      "handed to someone else, so it is the one export that also filters by LABEL before " +
      "it scans: a page declaring `visibility:`, an entry carrying `owner:`, an " +
      "unreviewed `OKF Review/` candidate, and - since the content class shipped - a page " +
      "stamped content_class: prompt-derived are blocked and named, never written. What is " +
      "carried is redacted as a tree (OKF manifest, preference rows) and as text (pages) " +
      "BEFORE the pack is sealed, so the sha256 table hashes the bytes that left and a " +
      "recipient's integrity check verifies the redacted copy, not the vault. Preference " +
      "rows leave without their evidence links and rendered body.",
  },
  "brain-secret-bundle-export": {
    id: "brain-secret-bundle-export",
    verb: "o2b brain secret export",
    module: "src/cli/brain/verbs/secret.ts",
    redaction: R.sharedRedactor,
    reason:
      "the operator-named file carries every stored credential value RE-ENCRYPTED " +
      "under a passphrase-derived key, so the shared guard runs over the bundle's " +
      "METADATA INVENTORY and never over the wrapped values, whose base64 bodies a " +
      "structural scan could only mangle. The inventory is scanned as an ARRAY of " +
      "entries - a name like `api-key` as a mapping KEY is the redactor's credential-" +
      "assignment shape and would replace the whole entry - and the KDF block is " +
      "excluded, because its random salt is exactly the high-entropy shape the token " +
      "pass exists to catch. Allow patterns are free text and scan in full; a " +
      "REWRITTEN entry name or env-var mapping refuses the export, since an " +
      "identifier is never rewritten into the file that has to carry it. What the " +
      "status does NOT claim: the file's secrecy is exactly the passphrase's " +
      "strength against offline guessing wherever the file travels.",
  },
  "search-embedding-openai-compat": {
    id: "search-embedding-openai-compat",
    verb: "o2b search index (embedding provider)",
    module: "src/core/search/embeddings/openai-compat.ts",
    redaction: R.unscannedNetworkPayload,
    reason:
      "the largest and most continuous egress in this product: the BODY of every indexed " +
      "chunk that may leave the machine is POSTed to whichever endpoint the operator " +
      "configured, and nothing scans it for secrets. An endpoint on another machine gets " +
      "no text of a private page, of a page whose visibility cannot be told, of the logs, " +
      "digests and store records, of a `<private>` region, or of a page that repeats one of " +
      "these: the indexer leaves those out " +
      "before it asks for a vector. A loopback endpoint gets every chunk. It is declared unscanned rather than wired to the " +
      "guard because redaction here would corrupt the thing being built - a vector " +
      "computed over a placeholder is a vector for the placeholder, so the chunk would " +
      "come back unfindable while the index reported success, which is a silent failure " +
      "where this one is at least a stated exposure. The controls that do exist are " +
      "the operator's: semantic search is off until an endpoint and a key are configured, " +
      "and the endpoint is whichever host they name, including a local one. The request " +
      "also carries any extra body fields the operator declared in `embedding_extra_body`, " +
      "verbatim, next to the owned model, input and encoding fields.",
  },
  "search-embedding-zeroentropy": {
    id: "search-embedding-zeroentropy",
    verb: "o2b search index (zeroentropy provider)",
    module: "src/core/search/embeddings/zeroentropy.ts",
    redaction: R.unscannedNetworkPayload,
    reason:
      "the same chunk bodies as the OpenAI-compatible provider, private text left out the " +
      "same way, to a second vendor's embed endpoint under the same operator-configured base URL. Listed separately " +
      "rather than folded into one 'embedding' entry because the census keys on the " +
      "module, and a provider that stops being reachable from the resolver would " +
      "otherwise leave a declaration covering a path nobody can find.",
  },
  "search-rerank-cross-encoder": {
    id: "search-rerank-cross-encoder",
    verb: "o2b search query --rerank",
    module: "src/core/search/rerank/cross-encoder.ts",
    redaction: R.unscannedNetworkPayload,
    reason:
      "sends the QUERY plus the candidate documents to a rerank endpoint, so it carries " +
      "vault text the embedding path may never have seen - the top-of-pool bodies of the " +
      "current result set, chosen by relevance to what the operator just asked. Unscanned " +
      "for the same reason as the embedding path: a reranker scoring placeholders returns " +
      "an order computed over text nobody wrote.",
  },
  "decision-model-systemone": {
    id: "decision-model-systemone",
    verb: "decision_model_uses (for example o2b search query with search_rerank_kind: decision-model)",
    module: "src/core/decision-model/systemone.ts",
    redaction: R.sharedRedactor,
    reason:
      "the optional decision-model route: a masked, clipped state (for a rerank, the QUERY " +
      "plus the top candidate passages as P0..Pn) and the question texts, POSTed to the " +
      "operator's configured `/v1/systemone` endpoint. Unlike the embedding and rerank " +
      "paths it IS scanned: a judgment over a redacted passage is still a usable judgment, " +
      "so the whole body passes the shared guard and a refusal sends nothing. Pages whose " +
      "visibility carries the reserved `private` token, or cannot be resolved, never enter " +
      "the state, and `<private>` regions are stripped first. The same module sends the " +
      "Vercel AI Gateway `/v1/evaluate` variant (`vercel-evaluate.ts` only renames fields) " +
      "and the self-hosted `laya` / `openjev` presets, which default to a loopback base URL " +
      "where nothing leaves the machine. Off unless the operator enables it in machine " +
      "config AND the named key variable is set (a loopback self-hosted server needs no " +
      "key); a vault can opt out.",
  },
  "decision-model-llm-emulation": {
    id: "decision-model-llm-emulation",
    verb: "decision_model_uses with decision_model_provider: llm-emulation",
    module: "src/core/decision-model/llm-emulation.ts",
    redaction: R.sharedRedactor,
    reason:
      "the optional, uncalibrated decision emulation: the same masked, clipped state and " +
      "question texts as the `/v1/systemone` route, POSTed as a chat completion to the " +
      "operator's OpenAI-compatible endpoint, which asks a GENERATIVE model for " +
      "probabilities only. The state and questions pass the shared guard before the body " +
      "is built and a refusal sends nothing; the state is fenced as untrusted content. " +
      "Never selected implicitly and never a fallback: it runs only when the operator names " +
      "this provider, every record is `calibrated: false`, and `enforce` is refused unless " +
      "`decision_model_allow_uncalibrated` is true.",
  },
  "decision-model-converse": {
    id: "decision-model-converse",
    verb: "decision_model_uses with decision_model_provider: converse",
    module: "src/core/decision-model/converse.ts",
    redaction: R.sharedRedactor,
    reason:
      "the optional decision-model route through a bearer-authenticated gateway that speaks " +
      "the Bedrock-style Converse protocol: the same masked, clipped state and question texts " +
      "as every decision route, POSTed as a chat-shaped request to the operator's configured " +
      "gateway. The state and questions pass the shared guard before the body is built and a " +
      "refusal sends nothing; the state is fenced as untrusted content because the mapping is " +
      "chat-shaped, and the scan carries the resolved bearer key as a literal so a value that " +
      "leaked into vault text cannot ride along with the credential it would otherwise meet. " +
      "Off unless the operator enables it in machine config AND the named key variable is " +
      "set; a vault can opt out.",
  },
  "brain-telegram-capture": {
    id: "brain-telegram-capture",
    verb: "o2b brain telegram-run",
    module: "src/core/sources/capture/telegram-capture.ts",
    redaction: R.unscannedNetworkPayload,
    reason:
      "POSTs reply text to the Telegram Bot API, and the `/catchup` reply is composed " +
      "from vault content. The transport is built only by the CLI runner verb, so an " +
      "install that never starts the runner never reaches this path at all - which is " +
      "why it is a declared narrow exposure rather than a guard call: the bytes are a " +
      "chat message the operator asked to be sent, and refusing to send one because it " +
      "quotes a credential-shaped string would break the surface without protecting a " +
      "destination the operator did not already choose.",
  },
  "research-external-fetch": {
    id: "research-external-fetch",
    verb: "o2b brain research",
    module: "src/core/sources/research/external-fetch.ts",
    redaction: R.unscannedNetworkPayload,
    reason:
      "the one transport every research provider's POST goes through, which is why it is " +
      "declared here rather than at the provider modules that name the endpoints and " +
      "never call the network themselves. What leaves is an agent-composed search query, " +
      "not a page body, and the path is key-gated: with no key configured every call is " +
      "a typed `disabled` error, so an install that never sets one has no egress here.",
  },
  "brain-board-export": {
    id: "brain-board-export",
    verb: "o2b brain board export",
    module: "src/cli/brain/verbs/board.ts",
    redaction: R.sharedRedactor,
    reason:
      "the task board's snapshot export of a slice, as text, JSON or CSV, to standard output " +
      "or to the path `--out` names. Every card is a record of this machine's private " +
      "partition, so the file carries private cards by design and the verb says so; what the " +
      "guard adds is the secret scan: the one projection `show` computes is redacted as a TREE " +
      "and the export is rendered from it afterwards, so a credential pasted into a card title " +
      "leaves as the placeholder and cannot disturb the CSV or JSON quoting. The store keeps the " +
      "title as written. The MCP tool returns the export in its answer only and names no " +
      "destination.",
  },
  "install-adapter-out": {
    id: "install-adapter-out",
    verb: "o2b install --out",
    module: "src/cli/install/install.ts",
    redaction: R.noVaultContent,
    reason:
      "writes an adapter configuration rendered from install templates plus the " +
      "resolved config path. It reads no vault note and composes no vault content, so " +
      "there is no vault payload to scan. In population only because it names a " +
      "destination, which is the syntactic rule the census uses on purpose - deciding " +
      "'is this vault content' is what this entry is for, not what the sweep should " +
      "guess.",
  },
} as const satisfies Readonly<Record<string, EgressSite>>);

export type EgressSiteId = keyof typeof EGRESS_SITES;

/** Takes `unknown`: an id can arrive from a caller outside TypeScript. */
export function isEgressSiteId(value: unknown): value is EgressSiteId {
  return typeof value === "string" && Object.hasOwn(EGRESS_SITES, value);
}
