/**
 * The language law of Open Second Brain, enforced over every tracked file.
 *
 * The product knows two languages: English, the language of its fixed
 * words, and the user's language, whatever the user writes in, which it
 * never names. Nothing in the repository ties it to any other language:
 * no other language or script is named, no letter of another script is
 * written, and no language tag but `en` and `fr` is used as an example. A
 * test that needs text that is not English uses French; a test that needs
 * a property French does not have (a letter outside the Latin script, a
 * caseless letter, a combining mark that survives composition) builds its
 * input from Unicode properties (`tests/helpers/unicode-samples.ts`).
 *
 * Three rules, over the name and the text of every tracked file:
 *
 *  1. letter: no code point beyond ASCII whose Script_Extensions are none
 *     of Latin, Common and Inherited, and no Latin letter beyond ASCII that
 *     French does not use (a compatibility form of an ASCII letter aside),
 *     literal or written as an escape (`\uXXXX`,
 *     an escaped surrogate pair, `\u{X}`, `\x{X}`, `\UXXXXXXXX`, `&#xX;`,
 *     `&#N;`, a run of UTF-8 bytes as `\xHH`, `%HH` or `\ooo`). Unassigned
 *     and private-use code points are no letter;
 *  2. naming: no name of a language or a script (its English name, its
 *     four-letter code, a word such as the one for a family of scripts),
 *     whole word or camel-case hump, in any case. The names are held here
 *     as digests (the first twelve hex digits of the SHA-256 of the
 *     lower-cased name), so this file names none. "English" and "Latin"
 *     pass everywhere; "French" passes under `tests/` and in the section
 *     of `CLAUDE.md` that states the law, nowhere else;
 *  3. tag: no language tag other than `en` and `fr` used as an example:
 *     quoted with a region or script subtag, bare with a region subtag,
 *     after a language key (`lang`, `language`, `locale`, ...), or quoted
 *     alone on a line about a language. The tags are digests too.
 *
 * A file the guard cannot read as text fails it, unless its type is on
 * {@link BINARY_TYPES} (its name is still read). Out of scope are only the
 * history the owner keeps as written: the archived change documents under
 * {@link ARCHIVED}, the released sections of `CHANGELOG.md`, and the dated
 * plans and brainstorm records of released work on {@link HISTORY}, each
 * with the most hits it may hold. A product rule that still treats some
 * scripts apart, because no Unicode property covers what it needs, stays
 * on {@link ALLOWED} with its count and the reason, for the owner to
 * decide.
 */

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, readlinkSync } from "node:fs";
import { extname, join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");

/** The first twelve hex digits of the SHA-256 of `word`. */
const digest = (word: string): string =>
  createHash("sha256").update(word).digest("hex").slice(0, 12);

/** Names of languages and scripts, lower-cased, as digests. */
const NAMES: ReadonlySet<string> = new Set([
  "01b9fd1243f2",
  "022a3af5cb7a",
  "048e2df0c040",
  "05836fc7aea2",
  "093ef25fc1db",
  "097bc681487b",
  "0c0902428f07",
  "0dfc42b0cb9e",
  "0ff69ab01fcb",
  "10100498111f",
  "1014d02f1ee5",
  "1203efd5f74c",
  "124d19b9c915",
  "14722ac5d168",
  "147e50b25929",
  "15afa7fb9c80",
  "15caca1468bb",
  "15d2d2a4edf0",
  "160090fa9908",
  "1620f9160956",
  "16a4e0796be3",
  "16c1eebda61b",
  "1706c9cb93a2",
  "1762db360621",
  "186b3a7b8941",
  "188effcc3d02",
  "1b1093bc30b2",
  "1b97dd69428f",
  "1dd8f31446f8",
  "1e67037bc5e9",
  "20f5feb14918",
  "22df165f2736",
  "23cebc9ffe05",
  "23e5047fcb17",
  "24dd5c4f2705",
  "2534c692bf87",
  "2565ad9ab61a",
  "28561c6b68fc",
  "2abc0c53db64",
  "2acf21544202",
  "2b9996f1e591",
  "2cbd23b38b69",
  "2dc82b5d349b",
  "2dd4a63a8a13",
  "3048cbe7acac",
  "3148f6a77fa5",
  "323e6ee6b1f4",
  "32ad1aca2ef1",
  "347f85e7bebd",
  "34bdc261fc0b",
  "34eb8131c759",
  "3582ea097a77",
  "358993be7c7d",
  "35b26e842cd3",
  "36ca6f163e8f",
  "3712126fe674",
  "37504dda5ac9",
  "391746749f34",
  "3bf6c99f678f",
  "3ca25593a369",
  "3d32c2a676f3",
  "3f6aa53c1c63",
  "3fe52df0c21f",
  "4044b5d102eb",
  "40483593a133",
  "40ca14065a55",
  "40f2d5de4a44",
  "4178db5cbdb7",
  "426a03b880ee",
  "42e1eb95ac3e",
  "437521a0a592",
  "44418d3c3dfc",
  "44816991d2ec",
  "4629c24d25aa",
  "46e6cc34b2ea",
  "48297127a961",
  "48514628eadf",
  "487b01bf06ca",
  "4882be8f90e5",
  "4a000495db30",
  "4a0bb36a023e",
  "4aeaf0c480c0",
  "4b918d589849",
  "4c3280c17f9d",
  "4c3f36697199",
  "4cb5f1e458dd",
  "4d6d9a0739a1",
  "4d8a58610cad",
  "4e0488a8dfd4",
  "4f435046a870",
  "504a6c94c1c5",
  "51327fc94ac7",
  "51539a91a5b2",
  "516382d040a9",
  "51c03a38fe86",
  "543ab4cf9dc7",
  "544fc8545c8d",
  "551d4a217533",
  "5785720ba5a4",
  "58a8e70769f3",
  "5ac9d62ed716",
  "5b372d01b4cc",
  "5f1c268d985e",
  "60282ac91635",
  "61103f1601b5",
  "62020377169d",
  "63f0d130293d",
  "64377acae819",
  "64d2036b6e35",
  "652035b9198b",
  "653e9207abc3",
  "65624ba9ab0b",
  "662549d2ed33",
  "669748e3bca7",
  "68990b444f21",
  "69e2e6bbf2d3",
  "69f169685121",
  "6a8b610f9689",
  "6bbc60be70f5",
  "751d4ddb204b",
  "773c8b10ff56",
  "78493465ddbe",
  "7886248bc483",
  "78b02fd471a2",
  "78c62d52c3bc",
  "7a256a74c191",
  "7e58f990c2f1",
  "7ea4b5bc2191",
  "7faabe854be7",
  "80a871681e2d",
  "8123dc58be03",
  "818ee5666708",
  "83ba553cdbd3",
  "857689a99bb1",
  "86109e91363a",
  "864af0daf9d4",
  "8658ba46f18d",
  "87ad89913882",
  "87d8ab25d296",
  "8ca78d38662f",
  "8fb33961175e",
  "90a6d53df47e",
  "90c5c164863c",
  "925181ce8f8b",
  "925dae4ac100",
  "92ae5b42b470",
  "933a421881cf",
  "93a8a94a15ae",
  "9409d68826fd",
  "9734621f6f5b",
  "9b0121a1c583",
  "9b07d5d021ad",
  "9b9b99e108c3",
  "9c6aaa5508b7",
  "9c9b13446cd9",
  "9d7c0dafad30",
  "9dd198e5fff6",
  "9e905905859d",
  "9ec2045f841e",
  "9f7c2d146d17",
  "a59d211b45a7",
  "a5f5b3dd4a34",
  "a7dfd819ed4e",
  "a875bed89364",
  "a935043f2033",
  "a975c10f4867",
  "a99252febc5d",
  "a9b8c98eeccb",
  "a9e0ec7add64",
  "aa304b5d1d72",
  "abee605de71d",
  "abff6793d8a6",
  "ac636c2d5ebe",
  "acbe5c969ec9",
  "b303c2281295",
  "b378e1ea7491",
  "b39c553b2b51",
  "b3a66184288d",
  "bb7ef102ce27",
  "bd4f4418c574",
  "bd875c1bcfcb",
  "bd9ada6e2e9f",
  "bda049669ecd",
  "be109f96bc39",
  "be5b50dba5a6",
  "be75bcf122a5",
  "c10688a28512",
  "c30cacddf796",
  "c36aee3093b2",
  "c3fd02fdcb2f",
  "c606b393fbc4",
  "c67b8e9588f9",
  "c6c914629d9b",
  "c6f23675e519",
  "c734072821db",
  "c76c5afe90c9",
  "ca5057b55e7c",
  "ca82185edcf2",
  "cb6b0140a169",
  "cc2061044a89",
  "cc4b86819668",
  "ccb36736d872",
  "cce10b46cd1f",
  "ce9c99fd9d70",
  "cf60f751d03d",
  "d19c2d595d58",
  "d36060552177",
  "d54eb6333964",
  "d768b53a920a",
  "d840a2feefd0",
  "d8c9d9edab28",
  "d9614030c34f",
  "d977c0935006",
  "dddc2540655a",
  "de5f639f6995",
  "df0cdb26ff55",
  "dffafceae0d1",
  "e1394b07afab",
  "e28d24e95780",
  "e2d3b41db956",
  "e35242c809c8",
  "e35fbb1a86bc",
  "e3899ccf45b0",
  "e71a1f45427e",
  "e75b3bc2b9c5",
  "e886998c5b19",
  "e88a8c5f14de",
  "e9c62aece0b4",
  "ef67b1440c3d",
  "f0931270a961",
  "f111ea3af855",
  "f12e168583b5",
  "f258dc3eca3c",
  "f32aa92a60f3",
  "f33d6075511d",
  "f5b6dc0e3bed",
  "f5bc99b45197",
  "f648bde8f999",
  "f6671ffc98ed",
  "f71a59e61939",
  "f7763d958be3",
  "f7bab6b255bf",
  "f901f41bb42f",
  "f93e685f6c89",
  "fb7808485f75",
  "fbc74b90ea82",
  "fbcf393ff9d8",
  "fbec97e237d3",
  "fd4953e76f43",
  "fd891e403508",
  "fd93dff34900",
]);

/** Two-letter language codes other than `en` and `fr`, as digests. */
const TAGS: ReadonlySet<string> = new Set([
  "00a9e4255a5b",
  "0117834bf60d",
  "02b9fee20b66",
  "03042cf8100d",
  "038468518ad8",
  "03f115c82c19",
  "051603900bc7",
  "05a9bf223fed",
  "0a64ce10853f",
  "0e07cf830957",
  "0e6ba33f8bc8",
  "0f2ac5649668",
  "103c54b6c5b1",
  "131ed734290d",
  "184365349680",
  "193d984cc43c",
  "1b0316ed1cfe",
  "1b06e2003f84",
  "1b52f3a2e151",
  "1ec22d56dbbc",
  "1f34503f65b4",
  "1f44a356aacc",
  "1fdbc74ccfd6",
  "2076584e3f08",
  "26138d8a757d",
  "26a3482d50cf",
  "27a26bca625b",
  "27a84712e4b2",
  "292c1980ba28",
  "29cdee48e28d",
  "2a92270185a5",
  "2ad8a7049d7c",
  "2b6bdfb2a0c3",
  "2b84b2a9020f",
  "2b8814431183",
  "2d6c9a90dd38",
  "2e23f8b81d15",
  "3097e26b7f3c",
  "32b56ed53348",
  "343677762813",
  "3485639faf15",
  "3702fc186663",
  "372f7e2fd2d0",
  "379f1b10a1c7",
  "3b8b91c75627",
  "3c42d9ac9807",
  "3d099d0f13df",
  "3d30f595070e",
  "3d9fc4bde7ce",
  "3ebb1c99b12b",
  "3f14db6ed200",
  "3f98114b0f77",
  "4021fadf187f",
  "44ad63f60af0",
  "46599c5bb5c3",
  "46874106f9ac",
  "4bd2c412ba70",
  "4c3b3284e206",
  "4cd8cf8e48cf",
  "4cf6829aa937",
  "4d0282941aaf",
  "4f9db7f8e506",
  "503126878d17",
  "53423cb9661c",
  "55e1ebd3ebe4",
  "56af4bde70a4",
  "58466ebdd352",
  "584b5edc3da0",
  "59548661e252",
  "5a6509b77b9a",
  "5af308bec132",
  "5d58d41913d9",
  "5d61caeedf54",
  "5d7f49449ab2",
  "5f751e08c9cb",
  "60cae1d01739",
  "6152d43caa49",
  "6194e73eb259",
  "626cf6d4f7ea",
  "6527c9361a2f",
  "663ea1bfffe5",
  "665077f5ca5d",
  "67d4143062b5",
  "6959097001d1",
  "69d61997a241",
  "6bde0b830d8b",
  "712dd58e22b0",
  "7175517a370b",
  "7292b55d8cfc",
  "72a7ab318788",
  "76592b9de6d3",
  "7817bb812e82",
  "7865b7e6b9d2",
  "79032b8a8566",
  "7ee0a6aea916",
  "7ef9ec0cf2c4",
  "7f093592aebb",
  "80c0fcbbfa9d",
  "8185d5e4c340",
  "82cefa8283d3",
  "83116acf18e4",
  "8320afe4786b",
  "840a8dcfeae9",
  "85b42e170287",
  "8693873cd8f8",
  "87b810070b7c",
  "88069f4e45ea",
  "881952832201",
  "885036a0da3d",
  "88d178d728e8",
  "8dd42f9fc74c",
  "8f434346648f",
  "90f9fcd38b2e",
  "9294ab38039f",
  "9390298f3fb0",
  "9513229d4359",
  "959a45d44e6f",
  "961b6dd3ede3",
  "970f519c2cad",
  "97a62ad21d79",
  "9c0ada37bf74",
  "9c3aee7110b7",
  "a05572586232",
  "a082f17cf976",
  "a1d9890884c1",
  "a27154809ada",
  "a303517c07f1",
  "a31fe9656fc8",
  "a56145270ce6",
  "a5f5bb0f06ef",
  "a821c62e8104",
  "aa58b21b01d6",
  "ab5b62081b1d",
  "ab6db599234d",
  "ad370ed99b18",
  "ad9a67fefa84",
  "afac70e63187",
  "b3c51f8a64fa",
  "b4bdc8481097",
  "b6399cc26f4d",
  "b737ca7ee563",
  "c0bc1e08f974",
  "c0ff93ea8927",
  "c330ec504d82",
  "c81b02133134",
  "cb58e4600bf0",
  "cc8844298c08",
  "cfccfcdeb2a5",
  "d3f3fa689249",
  "d5647005d31d",
  "d59ce33d91a8",
  "d65c3e892354",
  "d9065d6da185",
  "e0b9a8799f32",
  "e545c2c24e64",
  "e64c826b6b33",
  "e66016570cfa",
  "e67be7955066",
  "e75b11da693d",
  "e9058ab198f6",
  "e91347915e81",
  "e9949d904d43",
  "e9ed69a6ea08",
  "ea325d761f98",
  "ea43de53dc94",
  "ecd5f5008d5d",
  "ed5ad332c106",
  "eee1c1ade652",
  "f056b8cae37d",
  "f4bf9f7fcbed",
  "f52d63231eb0",
  "f785c3ce1d58",
  "f8f26225fd1d",
  "f9a00f43e97e",
  "fa4b905a71a4",
  "fa51fd49abf6",
  "fab66aa01347",
  "fb8e20fc2e4c",
  "fd26db45a8b5",
  "fe7f7ccc3fc1",
  "fe9e123b30d7",
  "ffd3d21b4846",
]);

/**
 * The codes that are also English words (`is`, `it`, `no`, ...), as
 * digests: after a language key or quoted alone they read as words, so
 * only the subtag forms of rule 3 find them.
 */
const WORD_TAGS: ReadonlySet<string> = new Set([
  "038468518ad8",
  "2ad8a7049d7c",
  "372f7e2fd2d0",
  "46599c5bb5c3",
  "663ea1bfffe5",
  "7175517a370b",
  "8f434346648f",
  "9390298f3fb0",
  "a1d9890884c1",
  "a56145270ce6",
  "ea325d761f98",
  "f4bf9f7fcbed",
  "fa51fd49abf6",
]);

/** The one code that is far more often a field name than a tag, as a digest: quoted alone, it is the field. */
const FIELD_TAG = "a56145270ce6";

/** The one word of a language the tests may use, and where else it may stand. */
const TEST_LANGUAGE_DIGEST = "21bb36ad0638";

/** The archived change documents: history the owner keeps as written. */
const ARCHIVED = "openspec/changes/archive/";

/**
 * Dated plans and brainstorm records of released work: history the owner
 * keeps as written. Each may hold at most its listed hits per rule,
 * `[letter, naming, tag]`, so a new hit still fails; an entry whose file
 * no longer holds a hit is stale and fails until it is dropped. Nothing
 * outside `docs/plans/` and `docs/brainstorm/` may be listed.
 */
const HISTORY: Readonly<Record<string, readonly [number, number, number]>> = {
  "docs/brainstorm/agent-surface-suite/cli-output/prompt.md": [0, 2, 0],
  "docs/brainstorm/auto-migrate-on-upgrade/design.md": [0, 1, 0],
  "docs/brainstorm/brain-integrity-safety-hardening/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/brain-safety-governance-suite/cli-output/prompt.md": [0, 2, 0],
  "docs/brainstorm/codegraph-mcp-operational-readability/cli-output/prompt.md": [2274, 10, 0],
  "docs/brainstorm/context-continuity-receipts-suite/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/continuity-hygiene-freshness/design.md": [0, 2, 0],
  "docs/brainstorm/continuity-hygiene-freshness/plan.md": [0, 1, 0],
  "docs/brainstorm/dense-script-schema-lifecycle-recovery/cli-output/claude.md": [0, 5, 0],
  "docs/brainstorm/dense-script-schema-lifecycle-recovery/cli-output/prompt.md": [0, 16, 0],
  "docs/brainstorm/dense-script-schema-lifecycle-recovery/design.md": [0, 19, 0],
  "docs/brainstorm/dense-script-schema-lifecycle-recovery/plan.md": [0, 11, 0],
  "docs/brainstorm/dense-script-schema-lifecycle-recovery/variants.md": [0, 6, 0],
  "docs/brainstorm/distilled-provenance/cli-output/prompt.md": [0, 2, 0],
  "docs/brainstorm/distilled-provenance/design.md": [4, 1, 0],
  "docs/brainstorm/distilled-provenance/plan.md": [0, 3, 0],
  "docs/brainstorm/honest-query-embed-and-safe-upgrades/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/honest-query-embed-and-safe-upgrades/plan.md": [0, 1, 0],
  "docs/brainstorm/indexer-durability/cli-output/prompt.md": [0, 0, 1],
  "docs/brainstorm/indexer-durability/plan.md": [0, 0, 1],
  "docs/brainstorm/integrity-control-agent-memory-surface/cli-output/prompt.md": [0, 1, 1],
  "docs/brainstorm/language-agnostic-fact-extraction/variants.md": [0, 2, 0],
  "docs/brainstorm/link-recall-intelligence/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/mcp-error-codes/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/near-duplicate-defense/plan.md": [0, 2, 0],
  "docs/brainstorm/p4-silent-failure-hardening/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/path-safe-vault-writes/cli-output/prompt.md": [879, 4, 0],
  "docs/brainstorm/pr121-hardening-correctness/cli-output/claude.md": [0, 2, 0],
  "docs/brainstorm/pr121-hardening-correctness/cli-output/prompt.md": [16, 19, 0],
  "docs/brainstorm/pr121-hardening-correctness/design.md": [12, 14, 0],
  "docs/brainstorm/pr121-hardening-correctness/plan.md": [13, 9, 0],
  "docs/brainstorm/pr121-hardening-correctness/variants.md": [0, 3, 0],
  "docs/brainstorm/recall-control-trust-suite/cli-output/prompt.md": [0, 5, 2],
  "docs/brainstorm/recall-control-trust-suite/design.md": [0, 1, 0],
  "docs/brainstorm/recall-quality/cli-output/prompt.md": [0, 2, 0],
  "docs/brainstorm/recall-quality/design.md": [0, 3, 0],
  "docs/brainstorm/recall-trust-suite/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/retrieval-ranking-quality/design.md": [0, 2, 0],
  "docs/brainstorm/retrieval-ranking-quality/plan.md": [0, 2, 0],
  "docs/brainstorm/retrieval-ranking-quality/variants.md": [0, 1, 0],
  "docs/brainstorm/salience-lifecycle-enrichment/cli-output/claude.md": [0, 0, 1],
  "docs/brainstorm/salience-lifecycle-enrichment/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/salience-lifecycle-enrichment/variants.md": [0, 0, 1],
  "docs/brainstorm/scope-resolution/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/scope-resolution/design.md": [23, 0, 0],
  "docs/brainstorm/scope-resolution/plan.md": [28, 0, 0],
  "docs/brainstorm/search-diagnostics-vault-hygiene/design.md": [0, 4, 0],
  "docs/brainstorm/search-diagnostics-vault-hygiene/plan.md": [0, 1, 0],
  "docs/brainstorm/search-diagnostics-vault-hygiene/variants.md": [0, 3, 0],
  "docs/brainstorm/self-learning-skill-proposals/cli-output/prompt.md": [0, 2, 0],
  "docs/brainstorm/self-learning-skill-proposals/plan.md": [0, 1, 0],
  "docs/brainstorm/session-knowledge-synthesis/cli-output/prompt.md": [0, 0, 1],
  "docs/brainstorm/source-pipeline-integrity/cli-output/prompt.md": [0, 1, 0],
  "docs/brainstorm/source-pipeline-integrity/design.md": [0, 1, 0],
  "docs/brainstorm/source-pipeline-integrity/plan.md": [0, 1, 0],
  "docs/brainstorm/trust-operator-surfaces/cli-output/prompt.md": [0, 2, 0],
  "docs/brainstorm/vault-care-bundle/cli-output/prompt.md": [0, 2, 0],
  "docs/brainstorm/vault-care-bundle/design.md": [0, 2, 0],
  "docs/brainstorm/vault-care-bundle/plan.md": [3, 1, 0],
  "docs/brainstorm/write-side-trust/design.md": [0, 2, 0],
  "docs/brainstorm/write-side-trust/plan.md": [0, 1, 0],
  "docs/plans/2026-05-16-brain-search-design.md": [0, 8, 0],
  "docs/plans/2026-05-17-brain-onboarding-quality-design.md": [0, 4, 1],
  "docs/plans/2026-05-17-brain-onboarding-quality-impl.md": [0, 4, 0],
  "docs/plans/2026-05-18-agent-discipline-tail-impl.md": [0, 2, 0],
  "docs/plans/2026-05-18-brain-maturity-impl.md": [36, 0, 0],
  "docs/plans/2026-05-18-v0.10.6-design.md": [0, 2, 0],
  "docs/plans/2026-05-18-v0.10.6-impl.md": [0, 2, 0],
  "docs/plans/2026-05-19-v0.10.8-design.md": [0, 8, 0],
  "docs/plans/2026-05-19-v0.10.8-impl.md": [0, 19, 0],
  "docs/plans/2026-05-20-multi-runtime-install-design.md": [0, 1, 0],
};

/** File types read as binary: their names are checked, their bytes are not. */
const BINARY_TYPES: ReadonlySet<string> = new Set([".png"]);

type Rule = "letter" | "naming" | "tag";

/**
 * Product rules that still treat some scripts apart, because no Unicode
 * property a regular expression can read covers what they need, and the
 * fixtures that measure one of them. Each is the owner's to decide; until
 * then a file may hold exactly its count, so a new hit still fails.
 */
const ALLOWED: ReadonlyArray<{
  readonly path: string;
  readonly rule: Rule;
  readonly count: number;
  readonly why: string;
}> = [
  {
    path: "src/core/claims/entities/canonical.ts",
    rule: "naming",
    count: 7,
    why: "NO_SPACE_SCRIPT_RE: a leading neighbour of a script written without word spaces does not block an entity mention; no Unicode property a regular expression can read names those scripts, and without the list every mention inside such text is lost",
  },
  {
    path: "src/core/claims/entities/person-variants.ts",
    rule: "naming",
    count: 7,
    why: "the same list as canonical.ts: a name of a script written without word spaces gets no initial or word-order variant, since its tokens are not words",
  },
  {
    path: "src/core/brain/policy/stance.ts",
    rule: "naming",
    count: 32,
    why: "STANCE_SCRIPTS: Unicode script values a caller's negation markers can be written in; a stance is judged only for text mostly in the markers' scripts, and no property tells that two letters share a script without naming it",
  },
  {
    path: "src/core/search/chunker.ts",
    rule: "letter",
    count: 8,
    why: "the sentence ends and closers of the ideographic punctuation block: text in scripts a tokenizer reads close to one token per character is cut at its own sentence ends; changing them changes every chunk and its stamp",
  },
  {
    path: "src/core/search/dense-script-tokenizer.ts",
    rule: "naming",
    count: 21,
    why: "the full-text expansion of text written without word spaces, by script value, with dictionary segmenters made for particular languages; replacing it changes every search index and what those users find",
  },
  {
    path: "src/core/search/trigram-prefilter.ts",
    rule: "letter",
    count: 12,
    why: "DENSE_SCRIPT_RE: code point ranges whose queries the dense-script expansion already covers, so the trigram prefilter skips them; it follows the tokenizer above",
  },
  {
    path: "src/core/text/chunk-tokens.ts",
    rule: "letter",
    count: 1,
    why: "UNSPACED_RE, the chunker's token counter: scripts a tokenizer reads close to one token per character are counted per character; changing it changes every chunk and its stamp",
  },
  {
    path: "src/core/text/chunk-tokens.ts",
    rule: "naming",
    count: 8,
    why: "UNSPACED_RE, the chunker's token counter: scripts a tokenizer reads close to one token per character are counted per character; changing it changes every chunk and its stamp",
  },
  {
    path: "tests/core/search/recall-benchmark-zh.test.ts",
    rule: "naming",
    count: 6,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/core/search/recall-benchmark-zh.test.ts",
    rule: "tag",
    count: 1,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/dataset.json",
    rule: "letter",
    count: 204,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/dataset.json",
    rule: "tag",
    count: 22,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-auth-oauth.md",
    rule: "letter",
    count: 58,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-auth-passwords.md",
    rule: "letter",
    count: 58,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-db-backups.md",
    rule: "letter",
    count: 61,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-db-indexing.md",
    rule: "letter",
    count: 62,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-deploy-bluegreen.md",
    rule: "letter",
    count: 56,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-deploy-canary.md",
    rule: "letter",
    count: 60,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-embeddings.md",
    rule: "letter",
    count: 60,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-incident-0803.md",
    rule: "letter",
    count: 64,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-project-aurora.md",
    rule: "letter",
    count: 47,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-search-tuning.md",
    rule: "letter",
    count: 57,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-standup.md",
    rule: "letter",
    count: 52,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
  {
    path: "tests/fixtures/recall-benchmark-zh/vault/zh-style-guide.md",
    rule: "letter",
    count: 52,
    why: "the real-language retrieval benchmark of the dense-script tokenizer, held with it for the owner",
  },
];

interface Hit {
  readonly path: string;
  readonly rule: Rule;
  readonly at: string;
}

/** The part of the changelog still in scope: the `## [Unreleased]` section alone. */
function unreleasedSection(text: string): string {
  const start = text.indexOf("## [Unreleased]");
  if (start < 0)
    throw new Error("CHANGELOG.md has no `## [Unreleased]` heading to scope the guard");
  const next = text.indexOf("\n## [", start + 1);
  return next < 0 ? text.slice(start) : text.slice(start, next);
}

/** The lines of `CLAUDE.md` that state the law: its `## Languages` section. */
function lawSection(text: string): ReadonlySet<number> {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === "## Languages");
  const out = new Set<number>();
  if (start < 0) return out;
  for (let i = start; i < lines.length; i++) {
    if (i > start && lines[i]!.startsWith("## ")) break;
    out.add(i + 1);
  }
  return out;
}

/** How a tracked file reads: as text, as a binary of a listed type, or not at all. */
type Read =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "binary" }
  | { readonly kind: "unreadable"; readonly why: string };

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** The control characters a text file holds raw: tab, line feed, form feed, carriage return. */
const TEXT_CONTROLS: ReadonlySet<number> = new Set([0x09, 0x0a, 0x0c, 0x0d]);

const hexByte = (b: number): string => `0x${b.toString(16).padStart(2, "0")}`;

/** Reads `bytes` of `path` as text, or says why it cannot. Fails closed: no file is skipped silently. */
function readAs(path: string, bytes: Uint8Array): Read {
  if (BINARY_TYPES.has(extname(path).toLowerCase())) return { kind: "binary" };
  const bom = bytes.length >= 2 ? (bytes[0]! << 8) | bytes[1]! : -1;
  if (bom === 0xfffe || bom === 0xfeff) {
    const encoding = bom === 0xfffe ? "utf-16le" : "utf-16be";
    try {
      return { kind: "text", text: new TextDecoder(encoding, { fatal: true }).decode(bytes) };
    } catch {
      return { kind: "unreadable", why: `not ${encoding}` };
    }
  }
  // A text file writes a control character as an escape. A raw one (a NUL,
  // a 0x04) is how text in another encoding reads as UTF-8: UTF-16 without
  // a mark puts a NUL beside every ASCII letter and a small byte beside
  // every letter of a script outside Latin.
  const control = bytes.findIndex((b) => (b < 0x20 && !TEXT_CONTROLS.has(b)) || b === 0x7f);
  if (control >= 0) return { kind: "unreadable", why: `control byte ${hexByte(bytes[control]!)}` };
  try {
    return { kind: "text", text: UTF8.decode(bytes) };
  } catch {
    return { kind: "unreadable", why: "not UTF-8" };
  }
}

interface Tracked {
  readonly path: string;
  readonly read: Read;
  /** Lines where the test language may be named outside `tests/`. */
  readonly lawLines?: ReadonlySet<number>;
}

function trackedFiles(): Tracked[] {
  const listed = Bun.spawnSync(["git", "ls-files", "-s", "-z"], { cwd: ROOT });
  if (listed.exitCode !== 0) throw new Error(`git ls-files failed: ${listed.stderr.toString()}`);
  const out: Tracked[] = [];
  for (const entry of listed.stdout.toString().split("\0")) {
    if (entry === "") continue;
    const tab = entry.indexOf("\t");
    const mode = entry.slice(0, entry.indexOf(" "));
    const path = entry.slice(tab + 1);
    if (path.startsWith(ARCHIVED)) continue;
    if (mode === "120000") {
      // A symbolic link: its blob is the target path, which is its text.
      out.push({ path, read: { kind: "text", text: readlinkSync(join(ROOT, path)) } });
      continue;
    }
    if (mode !== "100644" && mode !== "100755") {
      out.push({ path, read: { kind: "unreadable", why: `git mode ${mode}` } });
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(join(ROOT, path));
    } catch (error) {
      // Deleted in the working tree and not yet committed; any other error fails.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const read = readAs(path, bytes);
    if (path === "CHANGELOG.md" && read.kind === "text") {
      // Only the changelog's unreleased section is in scope; a missing heading throws.
      out.push({ path, read: { kind: "text", text: unreleasedSection(read.text) } });
    } else if (path === "CLAUDE.md" && read.kind === "text") {
      out.push({ path, read, lawLines: lawSection(read.text) });
    } else {
      out.push({ path, read });
    }
  }
  return out;
}

const hex = (cp: number): string => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;

/** A code point every script shares, or one of the Latin script. */
const NEUTRAL = /[\p{scx=Latin}\p{scx=Common}\p{scx=Inherited}]/u;
/** No letter at all: unassigned, private use, a surrogate. */
const NO_LETTER = /[\p{Cn}\p{Co}\p{Cs}]/u;
/** The Latin letters French writes beyond ASCII, lower and upper case. */
const FRENCH_LETTERS: ReadonlySet<number> = new Set(
  [
    0xe0, 0xe2, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xee, 0xef, 0xf4, 0xf9, 0xfb, 0xfc, 0xff, 0x153,
  ].flatMap((cp) => {
    const lower = String.fromCodePoint(cp);
    return [cp, lower.toUpperCase().codePointAt(0)!];
  }),
);

/** Whether `ch` breaks rule 1: a letter of another script, or a Latin letter French does not use. */
function foreign(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  if (cp < 0x80 || NO_LETTER.test(ch)) return false;
  if (!NEUTRAL.test(ch)) return true;
  if (!/\p{Script=Latin}/u.test(ch) || !/\p{L}/u.test(ch)) return false;
  if (FRENCH_LETTERS.has(cp)) return false;
  // A compatibility form of ASCII letters (a fullwidth letter, a ligature, an ordinal) reads as ASCII.
  return !/^[A-Za-z]+$/u.test(ch.normalize("NFKC"));
}

/** A code point written as an escape or a character reference. */
const ESCAPE =
  /\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})|\\x\{([0-9a-fA-F]{1,6})\}|\\U([0-9a-fA-F]{8})|&#[xX]([0-9a-fA-F]{1,6});|&#([0-9]{1,7});/g;

/** A run of bytes written one by one: `\xHH`, `%HH` or `\ooo`, read together as UTF-8. */
const BYTE_RUN = /(?:\\x[0-9a-fA-F]{2}|%[0-9a-fA-F]{2}|\\[0-3][0-7]{2})+/g;

/** The code point an escape match spells, an escaped surrogate pair read as one. */
function escapes(line: string): Array<{ readonly cp: number; readonly text: string }> {
  const found = [...line.matchAll(ESCAPE)].map((m) => ({
    at: m.index,
    end: m.index + m[0].length,
    text: m[0],
    cp: Number.parseInt(
      m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6]!,
      m[6] === undefined ? 16 : 10,
    ),
  }));
  const out: Array<{ cp: number; text: string }> = [];
  for (let k = 0; k < found.length; k++) {
    const one = found[k]!;
    const next = found[k + 1];
    if (
      one.cp >= 0xd800 &&
      one.cp <= 0xdbff &&
      next !== undefined &&
      next.at === one.end &&
      next.cp >= 0xdc00 &&
      next.cp <= 0xdfff
    ) {
      out.push({
        cp: 0x10000 + (one.cp - 0xd800) * 0x400 + (next.cp - 0xdc00),
        text: one.text + next.text,
      });
      k++;
      continue;
    }
    out.push({ cp: one.cp, text: one.text });
  }
  return out;
}

/** The bytes a byte run spells. */
function runBytes(run: string): Uint8Array {
  const bytes: number[] = [];
  for (const m of run.matchAll(/\\x([0-9a-fA-F]{2})|%([0-9a-fA-F]{2})|\\([0-3][0-7]{2})/g)) {
    bytes.push(m[3] === undefined ? Number.parseInt(m[1] ?? m[2]!, 16) : Number.parseInt(m[3], 8));
  }
  return Uint8Array.from(bytes);
}

const LENIENT_UTF8 = new TextDecoder("utf-8");

/** The words of a line, lower-cased: letter runs, split at camel-case humps. */
function words(line: string): string[] {
  return line
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(/[^\p{L}]+/u)
    .filter((w) => w !== "")
    .map((w) => w.toLowerCase());
}

const nameCache = new Map<string, boolean>();

/** Whether `word` (lower-cased) is a name, alone or as a plural. */
function isName(word: string): boolean {
  let known = nameCache.get(word);
  if (known === undefined) {
    known = NAMES.has(digest(word)) || (word.endsWith("s") && NAMES.has(digest(word.slice(0, -1))));
    nameCache.set(word, known);
  }
  return known;
}

const tagCache = new Map<string, "tag" | "word" | "none">();

/** Whether a two-letter code (any case) is a tag of rule 3, a tag that is also an English word, or neither. */
function tagKind(code: string): "tag" | "word" | "none" {
  const lower = code.toLowerCase();
  let kind = tagCache.get(lower);
  if (kind === undefined) {
    const d = digest(lower);
    kind = !TAGS.has(d) ? "none" : WORD_TAGS.has(d) ? "word" : "tag";
    tagCache.set(lower, kind);
  }
  return kind;
}

/** A tag with a region, script or area subtag, quoted: `"xx-YY"`, `'xx_Yyyy'`, `"xx-001"`. */
const QUOTED_SUBTAGGED =
  /(["'`])([a-z]{2}|[A-Z]{2})[-_](?:[A-Z]{2}|[A-Z][a-z]{3}|[0-9]{3})(?:[-_][A-Za-z0-9]{1,8})*\1/g;
/** A tag with an upper-case region or a title-case script subtag, bare: `xx-YY`, `xx_YY.UTF-8`. */
const BARE_SUBTAGGED =
  /(?<![\p{L}\p{N}_-])([a-z]{2})[-_](?:[A-Z]{2}|[A-Z][a-z]{3})(?![\p{L}\p{N}])/gu;
/** A code after a language key: `language: "xx"`, `locale=xx`, `--lang xx`, `lang("xx")`. */
const AFTER_KEY =
  /(?<![\p{L}\p{N}])(?:lang|language|languages|locale|locales|owner_language|languageTag|language_tag|writing_language|LANG)\s*(?:[:=(]|=>)?\s*(["'`]?)([A-Za-z]{2})\1(?![\p{L}\p{N}])/gu;
/** A code quoted alone. */
const QUOTED_ALONE = /(["'`])([A-Za-z]{2})\1/g;
/** A line about a language: the only lines where a code quoted alone is read as a tag. */
const ABOUT_LANGUAGE = /(?<![\p{L}])(?:lang|language|languages|locale|locales|bcp)(?![\p{L}])/iu;

/** Every hit of the three rules in `text`, as `line: what`. */
function hitsIn(
  path: string,
  text: string,
  lawLines: ReadonlySet<number> = new Set(),
): Array<{ readonly rule: Rule; readonly at: string }> {
  const out: Array<{ rule: Rule; at: string }> = [];
  const inTests = path.startsWith("tests/");
  text.split("\n").forEach((line, i) => {
    const n = i + 1;
    for (const ch of line) {
      if (foreign(ch)) out.push({ rule: "letter", at: `${n}: ${hex(ch.codePointAt(0)!)}` });
    }
    for (const { cp, text: written } of escapes(line)) {
      if (cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) && foreign(String.fromCodePoint(cp))) {
        out.push({ rule: "letter", at: `${n}: ${written}` });
      }
    }
    for (const match of line.matchAll(BYTE_RUN)) {
      if ([...LENIENT_UTF8.decode(runBytes(match[0]))].some(foreign)) {
        out.push({ rule: "letter", at: `${n}: ${match[0]}` });
      }
    }
    for (const word of words(line)) {
      if (isName(word)) out.push({ rule: "naming", at: `${n}: ${word}` });
      else if (digest(word) === TEST_LANGUAGE_DIGEST && !inTests && !lawLines.has(n)) {
        out.push({ rule: "naming", at: `${n}: ${word}` });
      }
    }
    // A tag found by two forms is one hit: keyed by where its code starts.
    const tags = new Map<number, string>();
    for (const m of line.matchAll(QUOTED_SUBTAGGED)) {
      if (tagKind(m[2]!) !== "none") tags.set(m.index + 1, m[0]);
    }
    for (const m of line.matchAll(BARE_SUBTAGGED)) {
      if (tagKind(m[1]!) !== "none") tags.set(m.index, m[0]);
    }
    for (const m of line.matchAll(AFTER_KEY)) {
      // Quoted after the key, a code is a tag even when it is also an English word.
      const kind = tagKind(m[2]!);
      const at = m.index + m[0].length - m[1]!.length - 2;
      if (kind === "tag" || (kind === "word" && m[1] !== "")) tags.set(at, m[0]);
    }
    if (ABOUT_LANGUAGE.test(line)) {
      for (const m of line.matchAll(QUOTED_ALONE)) {
        const kind = tagKind(m[2]!);
        if (
          kind !== "none" &&
          digest(m[2]!.toLowerCase()) !== FIELD_TAG &&
          !tags.has(m.index + 1)
        ) {
          tags.set(m.index + 1, m[0]);
        }
      }
    }
    for (const tag of tags.values()) out.push({ rule: "tag", at: `${n}: ${tag}` });
  });
  return out;
}

/** The hits of a file: its name, then its text when it reads as text. */
function hitsOf(file: Tracked): Hit[] {
  const named = hitsIn(file.path, file.path).map((h) => ({
    path: file.path,
    rule: h.rule,
    at: `name ${h.at.slice(h.at.indexOf(" ") + 1)}`,
  }));
  if (file.read.kind !== "text") return named;
  return [
    ...named,
    ...hitsIn(file.path, file.read.text, file.lawLines).map((h) => ({ path: file.path, ...h })),
  ];
}

const RULES: readonly Rule[] = ["letter", "naming", "tag"];

describe("no language but English and the user's language, in any tracked file", () => {
  const files = trackedFiles();
  const hits: Hit[] = files.flatMap(hitsOf);
  const inScope = (h: Hit): boolean => !Object.hasOwn(HISTORY, h.path);

  test("the walk reads the tests, the source, the documents, the plans and the changelog", () => {
    const paths = new Set(files.map((f) => f.path));
    for (const path of [
      "src/core/pulse/i18n.ts",
      "docs/mcp.md",
      "CHANGELOG.md",
      "CLAUDE.md",
      "README.md",
      "docs/brand/banner-open-second-brain-apb.svg",
      "tests/helpers/unicode-samples.ts",
    ]) {
      expect(paths.has(path)).toBe(true);
    }
    expect(files.some((f) => f.path.startsWith("docs/plans/"))).toBe(true);
    expect(files.some((f) => f.path.startsWith("docs/brainstorm/"))).toBe(true);
    expect(files.some((f) => f.path.startsWith("openspec/specs/"))).toBe(true);
    expect(files.some((f) => f.path.startsWith(ARCHIVED))).toBe(false);
    expect(files.length).toBeGreaterThan(4000);
  });

  test("every tracked file reads as text, or is a binary of a listed type", () => {
    const unread = files.flatMap((f) =>
      f.read.kind === "unreadable" ? [`${f.path}: ${f.read.why}`] : [],
    );
    expect(unread).toEqual([]);
  });

  test("no file holds a letter of another language, names one or uses its tag, beyond the allowed", () => {
    const found = hits
      .filter(inScope)
      .filter((h) => !ALLOWED.some((a) => a.path === h.path && a.rule === h.rule))
      .map((h) => `${h.path}:${h.at} (${h.rule})`);
    expect(found).toEqual([]);
  });

  test.each(ALLOWED.map((a) => [a.path, a.rule, a.count] as const))(
    "%s holds exactly the allowed %s hits (%d)",
    (path, rule, count) => {
      expect(hits.filter((h) => h.path === path && h.rule === rule)).toHaveLength(count);
    },
  );

  test("only dated plans and brainstorm records are history", () => {
    expect(
      Object.keys(HISTORY).filter(
        (path) => !path.startsWith("docs/plans/") && !path.startsWith("docs/brainstorm/"),
      ),
    ).toEqual([]);
  });

  test.each(Object.entries(HISTORY))(
    "the history record %s holds no more hits than listed, and some",
    (path, ceiling) => {
      const counts = RULES.map(
        (rule) => hits.filter((h) => h.path === path && h.rule === rule).length,
      );
      expect(counts.map((count, i) => count <= ceiling[i]!)).toEqual([true, true, true]);
      expect(counts.some((count) => count > 0)).toBe(true);
    },
  );
});

describe("the rules themselves", () => {
  const cp = (...codes: number[]): string => String.fromCodePoint(...codes);
  /** An escape built from parts, so this file holds none of them whole. */
  const esc = (...parts: string[]): string => parts.join("");
  const rules = (path: string, text: string, lawLines?: ReadonlySet<number>): Rule[] =>
    hitsIn(path, text, lawLines).map((h) => h.rule);
  /** A name of the list, built from its code points so this file names none. */
  const NAME = cp(0x63, 0x79, 0x72, 0x69, 0x6c, 0x6c, 0x69, 0x63);
  /** A tag of the list, built the same way. */
  const TAG = cp(0x72, 0x75);
  /** The test language's name. */
  const TEST_LANGUAGE = cp(0x46, 0x72, 0x65, 0x6e, 0x63, 0x68);

  test("the built samples are what the lists hold", () => {
    expect(NAMES.has(digest(NAME.toLowerCase()))).toBe(true);
    expect(TAGS.has(digest(TAG))).toBe(true);
    expect(digest(TEST_LANGUAGE.toLowerCase())).toBe(TEST_LANGUAGE_DIGEST);
    for (const word of ["english", "latin", "en", "fr"]) {
      expect(NAMES.has(digest(word)) || TAGS.has(digest(word))).toBe(false);
    }
  });

  test("a synthetic file with a letter outside the Latin script fails, in every written form", () => {
    const letter = cp(0x3bd);
    expect(rules("a.ts", `const a = "${letter}";`)).toEqual(["letter"]);
    for (const written of [
      esc("\\u", "03bd"),
      esc("\\u{", "3bd}"),
      esc("\\x{", "3bd}"),
      esc("\\U", "000003bd"),
      esc("&#x", "3bd;"),
      esc("&#", "957;"),
      // An astral letter, as an escaped surrogate pair.
      esc("\\u", "D840", "\\u", "DC00"),
      // The letter's UTF-8 bytes written one by one, as `\x`, as percent-encoding, as octal.
      esc("\\x", "ce", "\\x", "bd"),
      esc("%", "CE", "%", "BD"),
      esc("\\", "316", "\\", "275"),
    ]) {
      expect(rules("a.ts", `const a = "${written}";`)).toEqual(["letter"]);
    }
    // A decomposed letter keeps its base letter; a script-bound sentence end counts too.
    expect(rules("a.md", cp(0x3ac).normalize("NFD"))).toEqual(["letter"]);
    expect(rules("a.md", `Done${cp(0x3002)}`)).toEqual(["letter"]);
  });

  test("a synthetic file with a Latin letter French does not use fails; French, ASCII forms and symbols pass", () => {
    expect(rules("tests/a.test.ts", `const a = "${cp(0xf1)}";`)).toEqual(["letter"]);
    expect(rules("tests/a.test.ts", `const a = "${esc("\\u", "00df")}";`)).toEqual(["letter"]);
    expect(
      rules("tests/a.test.ts", 'const a = "Écris les notes avant vendredi, déjà prêtes.";'),
    ).toEqual([]);
    // A fullwidth ASCII letter, a ligature, an em dash, an arrow, an emoji, a control escape.
    expect(
      rules("a.md", `${cp(0xff21)} ${cp(0xfb01)} ${cp(0x2014)} ${cp(0x2192)} ${cp(0x1f600)}`),
    ).toEqual([]);
    expect(rules("a.ts", String.raw`const c = /[\u0000-\u001f\u007f-\u009f\u200b]/;`)).toEqual([]);
    // Unassigned and private-use code points are no letter.
    expect(rules("a.ts", String.raw`const r = /[\uffef\ue000]/;`)).toEqual([]);
  });

  test("a synthetic file naming a language or a script fails, in any case and at a hump", () => {
    for (const text of [
      `A ${NAME.toUpperCase()} sample`,
      `a ${NAME} sample`,
      `const is${NAME[0]!.toUpperCase()}${NAME.slice(1)} = true;`,
      `const ${NAME}_RE = 1;`,
      `${NAME}s`,
    ]) {
      expect(rules("a.ts", text)).toEqual(["naming"]);
    }
    // A longer word holding the name inside it is another word; English and Latin pass.
    expect(rules("a.ts", `${NAME}ally pre${NAME} English Latin`)).toEqual([]);
  });

  test("the test language may be named under tests and in the law's section of CLAUDE.md only", () => {
    expect(rules("tests/a.test.ts", `// ${TEST_LANGUAGE} text`)).toEqual([]);
    expect(rules("docs/a.md", `${TEST_LANGUAGE} text`)).toEqual(["naming"]);
    expect(rules("src/a.ts", `// ${TEST_LANGUAGE.toLowerCase()} text`)).toEqual(["naming"]);
    const claude = `# Guide\n\n## Languages\n\nTests use ${TEST_LANGUAGE}.\n\n## Other\n\n${TEST_LANGUAGE}.\n`;
    expect(hitsIn("CLAUDE.md", claude, lawSection(claude)).map((h) => h.at)).toEqual([
      `9: ${TEST_LANGUAGE.toLowerCase()}`,
    ]);
  });

  test("a synthetic file using a tag other than en and fr fails, in every form", () => {
    const up = TAG.toUpperCase();
    for (const text of [
      `language: "${TAG}"`,
      `owner_language: '${TAG}'`,
      `lang: '${TAG}-${up}'`,
      `"${TAG}-001"`,
      `"${TAG}_Latn"`,
      `a tag such as ${TAG}-${up}`,
      `LANG=${TAG}_${up}.UTF-8`,
      `locale=${TAG}`,
      `--language ${TAG}`,
      `the board language tag \`${TAG}\``,
      // A code that is also an English word is a tag when it is quoted after the key or alone.
      `language: "${cp(0x68, 0x65)}"`,
      `the view language is \`${cp(0x68, 0x65)}\``,
    ]) {
      expect(rules("tests/a.test.ts", text)).toEqual(["tag"]);
    }
    for (const text of [
      'language: "en"',
      'lang: "fr-CA"',
      'a tag such as "en-GB"',
      "the language is not set",
      `the language ${cp(0x68, 0x65)} wrote`,
      "the field `id` of the language record",
      `"${TAG}"`,
      `a run-${TAG} rule`,
      "re-OK",
      '"no-work"',
      '"as_of" of the language record',
      '"PI_HOME"',
    ]) {
      expect(rules("tests/a.test.ts", text)).toEqual([]);
    }
  });

  test("a file's name is read like its text", () => {
    const named = { path: `docs/${NAME}-notes.md`, read: { kind: "text", text: "" } } as const;
    expect(hitsOf(named).map((h) => h.at)).toEqual([`name ${NAME}`]);
    const lettered = { path: `tests/${cp(0x3bd)}.md`, read: { kind: "binary" } } as const;
    expect(hitsOf(lettered).map((h) => h.at)).toEqual(["name U+03BD"]);
  });

  test("a file that is no text fails closed; a listed binary type and marked UTF-16 do not", () => {
    const bytes = (...b: number[]): Uint8Array => Uint8Array.from(b);
    expect(readAs("a.ts", bytes(0x61, 0x00, 0x62))).toEqual({
      kind: "unreadable",
      why: "control byte 0x00",
    });
    expect(readAs("a.md", bytes(0x61, 0xff, 0x62))).toEqual({
      kind: "unreadable",
      why: "not UTF-8",
    });
    // UTF-16 without a byte order mark: a NUL beside an ASCII letter, a small byte beside a letter outside Latin.
    expect(readAs("a.md", bytes(0x61, 0x00)).kind).toBe("unreadable");
    expect(readAs("a.md", bytes(0xbd, 0x03))).toEqual({
      kind: "unreadable",
      why: "control byte 0x03",
    });
    expect(readAs("a.md", bytes(0x61, 0x09, 0x0d, 0x0a, 0x0c)).kind).toBe("text");
    expect(readAs("icon.png", bytes(0x89, 0x50, 0x00))).toEqual({ kind: "binary" });
    const marked = readAs("a.md", bytes(0xff, 0xfe, 0xbd, 0x03));
    expect(marked.kind).toBe("text");
    expect(rules("a.md", (marked as { text: string }).text)).toEqual(["letter"]);
  });

  test("only the unreleased section of the changelog is in scope, and a changelog without it fails", () => {
    const log = `# Changelog\n\n## [Unreleased]\n\nNew.\n\n## [1.0.0] - 2026-01-01\n\nOld ${NAME}.\n`;
    expect(unreleasedSection(log)).toBe("## [Unreleased]\n\nNew.\n");
    expect(hitsIn("CHANGELOG.md", unreleasedSection(log))).toEqual([]);
    expect(() => unreleasedSection(`# Changelog\n\n## [1.0.0]\n\nOld ${NAME}.\n`)).toThrow(
      /no `## \[Unreleased\]` heading/u,
    );
  });
});
