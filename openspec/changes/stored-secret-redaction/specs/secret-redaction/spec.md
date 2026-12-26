## ADDED Requirements

### Requirement: Rules only hide more

A change to the redaction rules SHALL hide everything the rules before it hid, and SHALL read a text in time proportional to its length.

#### Scenario: Comparison with an earlier release

- **WHEN** a generated text is redacted by the present rules and by the frozen earlier ones, with any combination of the switches
- **THEN** no word the earlier rules hid is shown

#### Scenario: Large hostile input

- **WHEN** a text of 1 MB repeats the start of a pattern without ever completing it
- **THEN** the scan takes about twice the time of the same text of 512 KB

### Requirement: Settings in a table are read with their names

The system SHALL store a row of a CSV or TSV source with its value cell hidden when another cell of the row names a credential, in a table with a value column and in a table of two columns, both in the rendered note and in the archived copy of the source.

#### Scenario: Two columns

- **WHEN** a table with the columns `key` and `value` holds a row `api_key` and a row `colour`
- **THEN** the value of `api_key` is hidden, the value `blue` of `colour` stays, and the archived copy differs from the source only in the hidden cells

#### Scenario: Table without a header

- **WHEN** the first record of a table of two columns names a credential
- **THEN** its second cell is hidden

#### Scenario: Second column of another kind

- **WHEN** the second heading of a table of two columns is `status`, `type` or `note`
- **THEN** the table is read as no list of settings, and its cells stay

#### Scenario: Plain value beside a credential name

- **WHEN** the value beside a credential name is a switch, an empty word or a decimal number
- **THEN** it stays, unless its own column is headed by a credential name

#### Scenario: Task list

- **WHEN** a table of two columns holds a sentence about a password beside a status
- **THEN** the status stays

#### Scenario: Private region across rows

- **WHEN** a private region starts in a value cell and ends some rows later
- **THEN** no text of the region is stored

#### Scenario: Data dictionary

- **WHEN** a table with the columns `column`, `type` and `nullable` holds a row for a column named `password`
- **THEN** the type and the flag of that row stay

### Requirement: Stored activity rows hide named credentials

The system SHALL write an activity row with the whole value hidden under a field whose name declares a credential, whatever the type or look of the value, and SHALL mark the row as redacted.

#### Scenario: Ordinary word as a password

- **WHEN** a payload holds `password: plainword` and `note: plainword`
- **THEN** the stored row holds the placeholder under `password` and `plainword` under `note`

#### Scenario: Flag, path and working directory

- **WHEN** a number, a switch or a list stands under a flag such as `has_password` or under a name with a slash, `pwd` holds an absolute path, or a field with a credential name holds null
- **THEN** the value is stored unchanged

#### Scenario: Private value under a credential name

- **WHEN** the value under `password` holds a private region
- **THEN** the row is stored hidden and marked private

#### Scenario: Fields that carry references and counts

- **WHEN** a payload holds `dedupe_key`, `arg_keys` and `input_tokens`, or counts by page and session
- **THEN** their values are stored unchanged

### Requirement: Token redaction keeps the value of a label hidden

The system SHALL hide the value of an assignment that stands by itself with token redaction on whenever it hides that value with token redaction off, also when the label looks like a token.

#### Scenario: Label of a key pair

- **WHEN** the same assignment is redacted with token redaction off and on
- **THEN** a value hidden in the first case is hidden in the second

### Requirement: Colour codes do not shield a credential

The system SHALL treat a credential that follows a terminal colour code directly as it treats the same credential after a space, for the escape byte and for its written forms, and SHALL leave a text with colour codes and no credential unchanged.

#### Scenario: Token after a colour code

- **WHEN** a stored tool result holds a colour code and a token directly after it
- **THEN** the token is hidden

#### Scenario: Coloured word

- **WHEN** a text holds a colour code and the word `hello` directly after it
- **THEN** the text stays as it was

### Requirement: Password share links lose their key

The system SHALL replace the fragment of a share link of 1Password, Bitwarden Send, Proton Pass, Keeper One-Time Share and Yopass, and SHALL keep the scheme, the host and the path. The fragment of any other link SHALL stay.

#### Scenario: Bitwarden Send

- **WHEN** a text holds a Bitwarden Send link
- **THEN** its address stays and the part after `#` is the placeholder

#### Scenario: Documentation link

- **WHEN** a text holds a link that ends in `#install`
- **THEN** the link stays as it was

### Requirement: Received text is stored without sign-in secrets

The system SHALL remove one-time codes and login links from received text before it is stored or mined: a captured message, a turn of a session transcript with everything made from it, and an ingested source with its page and its archived copy. Filters and capture boundaries SHALL judge the original text. The system SHALL NOT change the source file.

#### Scenario: One-time code

- **WHEN** a captured message says `your sign-in code is 482913`
- **THEN** the stored capture holds the placeholder in place of the number

#### Scenario: Login link

- **WHEN** an imported turn holds a link whose path names a password reset and that carries an opaque value, or a shorter one in a field such as `token` or `code`
- **THEN** the stored turn, its summaries and every signal taken from it hold only the scheme and the host of the link

#### Scenario: Ignored message

- **WHEN** a capture boundary ignores messages that hold a certain code
- **THEN** such a message is still ignored

#### Scenario: Ordinary number and link

- **WHEN** a message says `invoice 482913 is paid`, names an error code, a postal code or a standard, or links to a guide about resetting a password
- **THEN** the text is stored unchanged

### Requirement: Login cookies in names, layouts and trees

The system SHALL hide a login cookie under a name that holds the word, in a header laid out by a document or a browser, and in a tree of values wherever the text of that tree hides it. Text about cookies that holds no cookie SHALL stay.

#### Scenario: Raw header list

- **WHEN** a stored row or an export holds a list with the header name `Cookie` followed by its value
- **THEN** the value is hidden and the other headers stay

#### Scenario: Name of a cookie

- **WHEN** a setting names a cookie, as in `SESSION_COOKIE=laravel_session`
- **THEN** the text stays as it is

### Requirement: One redactor for command output

The system SHALL hide credentials in the `--json` envelope of a command without a JSON form of its own by the common redactor. Identifiers and file names in it SHALL stay.

#### Scenario: Token in the output

- **WHEN** such a command prints a labelled credential or a token with a vendor's prefix
- **THEN** the envelope holds the placeholder instead
