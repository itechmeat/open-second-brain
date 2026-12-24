# Design

## What holds for every rule here

A rule may only hide more than before. The frozen earlier redactor in the tests stays the floor. Each rule has examples of ordinary text it leaves alone, and each scan is linear: a hostile input of 1 MB is measured against one of 512 KB.

Private regions are taken out before any reading below replaces text, so a replacement never removes the tag that opens or closes a region. A row, a turn or a capture is judged private by its original text.

No new source file is added. Every place that needs a rule already loads the redactor, so no command, tool or hook loads more files. No write to disk and no reader of private pages is added.

## Decision 1: one test for a name that declares a credential

The audit trail judges a field name by its last words: `api_key`, `githubToken` and `secret_access_key` declare a credential, `dedupe_key`, `input_tokens` and `key` do not. That test moves into the redactor as `keyHidesValue`, and the audit trail, the stored rows and the tables share it.

## Decision 2: stored activity rows

`safeContinuityPayload` hides the whole value under a name that declares a credential: a text, a number, a flag, a list or an object. Null stays, because absence is no secret. The sibling and argument shapes the export reads (the item after a credential flag, the `value` beside a `name` that declares a credential, cookie pairs) are read here through the same functions, with `keyHidesValue` as the judge of a name. The value is walked for private regions before it is replaced, so the row keeps its private mark. The row is marked `redacted`. Field names stay as they are, and everything else goes through the same text pass as before.

`by_source` and `verdicts` at the top of a payload are maps whose keys are references to pages and sessions, not field names. Their keys are not judged; their values go through the text pass.

## Decision 3: settings tables

A row is read as a setting and its value in two layouts:

1. A column header has the word `value`, `values` or `val` in it (`default_value`, `Value (prod)`). The cells of such columns are hidden in a row where another cell names a credential, and so are cells past the header, which an unquoted delimiter split off the value.
2. The table has exactly two columns and no such header. The second cell is hidden when the first names a credential. This is the reading a line `password: text` gets already. The first record counts as a row, because an export without a header starts with data; a header such as `token,count` loses its second word by that, which is accepted.

A cell names a credential when it is a name, not a sentence (at most three words, no sentence punctuation), and `keyHidesValue` says so, or when it is one identifier of several words whose last is `key` (`openai_key`). Names of keys that are no secret stay: `primary`, `foreign`, `public`, `sort`, `partition`, `cache`, `dedupe`, `idempotency` and `hot` before `key`.

The names are read from the source cells, before anything is hidden in them. A data dictionary (`column,type,nullable`) is no list of settings, and its cells stay.

The archived copy of a table source passes through the same reading, the columns headed by a credential name included, before the text pass. Only the cells concerned are replaced; every other byte, quoting and line ends included, stays. A table whose quoting never closes is read line by line.

## Decision 4: labels and token redaction

With token redaction on, a mark is set before each value whose label ends in a suffix such as `_KEY`, and the token pass runs over the marked text. The value is then found by its mark even when its label is gone, whatever token shape took it, so a shape added later needs no change here. Where a base64 run holds the end of the label, the sign and the start of the value, all of it is replaced at once.

## Decision 5: terminal colour codes

A colour code is the escape byte or one of its written forms, then `[`, any number of digits, `;` and `:`, then a letter. The passes run over the text as before. When the text holds a code, a mark is set after each one, the passes run once more over that result, and the marks are taken out. The mark is a character that is no word character and that the text does not hold. The scan window is applied once, to the text without marks. The codes stay in the stored text unless they are part of a hidden value.

Two laws follow: what is hidden after a space is hidden after a code, and what was hidden before is hidden now.

## Decision 6: password share links

The rule knows the host, the path and the form of the fragment of each service, and is always on. The fragment is replaced whole; scheme, host and path stay.

| Service | Address | Fragment |
| --- | --- | --- |
| 1Password | `share.1password.com`, `.eu`, `.ca`, path `/s` | the key |
| Bitwarden Send | `send.bitwarden.com`; `vault.bitwarden.com`, `vault.bitwarden.eu`, `vault.bitwarden-gov.com` with `#/send/` | id and key |
| Proton Pass | `pass.proton.me`, path `/s/` or `/secure-link/` | the key |
| Keeper | `keepersecurity.com`, `.eu`, `.com.au`, `.ca`, `.jp`, `govcloud.keepersecurity.us`, path `/vault/share` | the token |
| Yopass | `yopass.se`, `share.yopass.se` | `/s/`, `/f/` or `/r/`, then id and key |

Any other link keeps its fragment, one to another page of the same service included.

## Decision 7: one-time codes and login links

The rule is a function of its own, `stripSignInSecrets`, and is no part of the general text pass: a tool result or an audit row may hold a number beside such a word for good reason. It runs where the product stores text it received.

A code is 4 to 8 digits, two groups of 3 or 4 digits, or 6 to 10 capitals and digits with both in it. It is hidden when a sentence binds it to a sign-in:

- a phrase that names such a code (`verification code`, `sign-in code`, `login code`, `security code`, `authentication code`, `2FA code`, `one-time password`, `one-time PIN`, `OTP`, `passcode`), with up to five words after `for`, `to` or `from`, then `is`, `:`, `=` or `-`, then the code; the code right behind the phrase when it has six characters or more; or the code alone on the next line that is not empty;
- the code, then `is your`, then up to three words, then `code`, `OTP`, `passcode` or `PIN`;
- `your code is`, then the code;
- `enter` or `use`, the code, then `to sign in`, `to log in` or `to verify`;
- a last line that binds a code to a site (`@example.com #482913`), which needs no words.

`code` alone binds nothing, so an error code, a discount code and a postal code stay. A year, the name of a standard or an algorithm (`RFC6238`, `SHA256`) and a number after `line` or `PR` are no codes.

A login link has a path segment that names the action (`magic-link`, `login`, `reset-password`, `verify-email`, `confirm`, `invite`) and an opaque value in a later segment or a query field: at least 16 characters of letters, digits, `-`, `_` or `.` with a letter and a digit in it. Scheme and host stay. A link ends at white space, a quote, a closing bracket or `<`.

Where it runs:

| Text | Place |
| --- | --- |
| A capture, body and guidance | before its id is computed |
| A turn of a session transcript, its text and the inputs of its tool calls | after the filters and capture boundaries judged the original turn, before anything is taken from it: import with its resumed part, the recall rows, the session hooks, and the handoff note, whoever writes it |
| An activity row, a stored session payload | with the text pass; this includes compaction extracts, host memory writes and session summaries |
| An ingested source | the summary, the derived section and the archived copy |

Digests of a text (`text_hash`, the id of a capture) are computed after the strip.

What stays as it is: a file of the user in the vault, which the search reads as it stands; a quote on the task board and in a distilled source, which has to match its original; the address a source is known by.

## Decision 8: login cookies in names, layouts and trees

These readings stand beside the cookie rules and run on what those left.

1. **Names.** A name whose words hold `cookie`, followed at most by `header`, `string`, `value` or `jar`, is read like the header: `SESSION_COOKIE`, `cookie_header`, `requestCookie`, a `cookieJar` list. Its value is hidden when it holds a `name=` pair or is a random value. `SESSION_COOKIE=laravel_session`, `cookie_name` and `COOKIE_DOMAIN` stay.
2. **Layouts.** The name in bold or code marks, in the cell of a table before the value, on a line of its own before the value (a copied header list, a YAML block), and the lines a folded header goes on with. curl's `-H` with the header glued to it.
3. **Trees.** `redactStructured` and the stored rows read a pair and a flat list of headers, the cookie glued to curl's `-b`, and the entries of a cookie list named by `key`. Both use one function for an item that is a value by the item before it.

XML, url-encoded text, printed objects of programs, a map of names to values and the lines of a cookie file are not read, and the documentation says so.

## Decision 9: one redactor for the `--json` envelope

The envelope around the output of a command without a JSON form of its own used a list of words of its own. It now uses the common redactor, with URL credentials and the vendor token shapes, but without the pass for long mixed runs, since a caller reads ids and file names from that output. A new option of the redactor, `redactVendorTokens`, selects that. The words of the common list are also read at the end of a longer word there, as the envelope did before. The redactor is loaded only when such output is written, so no start loads more. The script `o2b completions` prints is made from the command manifest alone and passes unread: its list of flag names would read as a credential flag with its value.

## Modules

All files belong to units without a declaration, apart from `core/brain/sessions`, whose `module.json` gains the import of `core/redactor.ts` as an exception until that file has its owner.

## Verification

| Behaviour | Level | Source |
| --- | --- | --- |
| A table row whose key cell names a credential is stored with its value cell hidden, in the note and in the archived copy. | law | `docs/architecture.md`, security rules |
| A row whose key cell names no credential keeps its value unchanged. | law | decision 3 |
| A stored payload field whose name declares a credential is written with its value hidden, whatever the value looks like. | law | `docs/architecture.md`, security rules |
| A field whose name declares no credential and whose text holds none is stored unchanged. | law | decision 1 |
| The stored payload, read back without the export path, holds no supplied synthetic secret. | law | `docs/architecture.md`, security rules |
| A value hidden with token redaction off is hidden with it on. | law | decision 4 |
| A label that names no credential keeps its value in both modes. | law | decision 4 |
| A credential that is hidden after a space is hidden after a colour code. | law | decision 5 |
| Text with colour codes and no credential stays byte for byte. | law | decision 5 |
| A share link of the five services keeps scheme, host and path and loses its fragment. | law | decision 6 |
| Any other link keeps its fragment. | law | decision 6 |
| A login cookie is hidden in every named form, and in a tree as in the text of that tree. | law | decision 8 |
| Text about cookies that holds none stays. | law | decision 8 |
| Received text is stored, mined and recalled without a recognised one-time code or login link. | law | decision 7 |
| Text with no such code or link is left unchanged by the strip. | law | decision 7 |

| Pair | Hidden | Kept | Defect the check must catch | Test |
| --- | --- | --- | --- | --- |
| table row | `api_key,<synthetic>` | `colour,blue`; `primary_key,id`; a two-column task list | the name cell is not consulted | `tests/core/brain/ingest/table-credential-rows.test.ts` |
| stored field | `password: plainword`, and a number, a flag, a list, an object | `note: plainword`, `dedupe_key`, `input_tokens`, `cache_key`, a reference in `by_source` | the name of a field is lost on the way to its value | `tests/core/brain/continuity/redaction-keys.test.ts` |
| token mode | labels from every token prefix, credential word, suffix and sign | the same with a word that names no credential | the label is replaced before its value is read | `tests/core/redactor-token-labels.test.ts` |
| colour code | code, then every credential shape; code, token and a glued tail | code, then `hello` | the passes run in the other order, or on one form of the code | `tests/core/redactor-colour-codes.test.ts` |
| cookie | each name, layout and tree with one cookie | `SESSION_COOKIE=laravel_session`, `\| Cookie \| 12 g \|`, `tar -bsize=20` | a tree is read by its keys alone, or a name by the word alone | `tests/core/redactor-cookie-forms.test.ts` |
| share link | one link per service | `#install` on another host, and an ordinary page of the same host | the rule reads the host only, or no host | `tests/core/redactor-share-links.test.ts` |
| sign-in text | `your sign-in code is 482913` | `invoice 482913 is paid`, `OTP per RFC6238`, `verification code fix in PR 4821` | the strip runs at recall instead of before storage | `tests/core/redactor-sign-in.test.ts`, `tests/core/brain/sign-in-storage.test.ts` |

Every law is a generated-input property with the defect seeded once to see it fail. The storage check searches every file of a scratch vault and store for the synthetic code. Each new rule has a time check in `tests/core/redactor-forms-linear.test.ts`: many codes without a credential, many phrases without a code, a table on one line, repeated starts of a link, cookie names that run on. The hostile inputs of the cookie rules stay in `tests/core/redactor-cookies-linear.test.ts`. No modelled protocol changes: the model of secret custody promises that a protected result returns no supplied secret, and these rules only hide more.
