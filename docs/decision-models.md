# Decision models (optional)

A decision model is a typed judgment model. Given a text `state` and a set of
questions, it returns one typed answer per question with probabilities and
never generates text. Three question types exist: `noul` (probability of yes),
`choice` (one of 1-255 options) and `score` (a position on 2-10 ordered
levels). All questions in one request share one read of the state.

Open Second Brain can use such a model to select more precisely among
candidates its own code produced. The first model of this class is Jev by
TypeSafe; its wire format, `POST <base>/v1/systemone`, is also served by
OpenRouter, the Vercel AI Gateway compatible route, OpenCode Zen and
self-hosted compatible servers.

For dream, a decision model is an **optional accelerator**. Dream's closed
questions are answered by the decision model when one is configured for
their use in `enforce` mode (in `shadow` mode its answer is only recorded
and the question keeps waiting), and otherwise by your own dream agent
([dream.md](dream.md)).
With neither, they wait in the dream work queue; no fixed rule answers in
their place. Every other use (rerank, filters, agent context) keeps its own
failure policy: the deterministic result is returned when the model does
not answer.

The feature is **off by default** and stays off unless you turn it on
explicitly **and** provide a key. Without that, Open Second Brain behaves
exactly as it does without the feature: no network request, no record, and no
change in any tool, hook or CLI output. The only exceptions are the explicit
diagnostics that exist to describe the feature: `o2b decision-model check` and
the `decision_model` line of `o2b doctor --readiness`, which reports `skipped`
while the feature is off.

## Quick start

1. **Get a key** from a supported provider (see the presets below) and export
   it as an environment variable in the environment that runs Open Second
   Brain, for example `TYPESAFE_API_KEY`. The config holds only the
   variable's name.
2. **Add the minimal config** to the machine config
   (`~/.config/open-second-brain/config.yaml`), outside the vault:

   ```yaml
   decision_model_enabled: "true"
   decision_model_provider: typesafe
   decision_model_env_key: TYPESAFE_API_KEY   # the variable's name, not the key
   decision_model_uses: "rerank:shadow"
   search_rerank_enabled: "true"
   search_rerank_kind: decision-model
   search_rerank_top_k: "30"
   ```

3. **Verify** with `o2b decision-model check --ping`: it shows the status,
   the key variable (never the value), the modes and the processor, and
   sends one synthetic request that names the answering model.
4. **Measure in shadow.** `rerank:shadow` sends and records each request but
   returns today's order. After some use, `o2b decision-model report` shows
   how often the decision order agrees with the heuristic one, and
   `o2b search rerank-eval --dataset queries.json --kind decision-model
   --compare-local` compares rerank off, the decision model and the local
   reranker over labelled queries (see "Measuring before enforcing").
5. **Enforce** only when the numbers justify it: change the use to
   `decision_model_uses: "rerank:enforce"`.

It pays off only with a semantic lane (`embedding_provider` set, `local` is
enough); see "When it pays off". Each request sends the query and the top
candidates, masked, clipped and redacted, never private pages or `<private>`
regions ("Privacy" below). It costs about $0.0003 per query at top_k 30, and
`decision_model_cost_gate_usd` (default `0.50` per UTC day) stops sending once
the day's spend reaches it ("Accounting"). A vault opts out with
`decision_model: { enabled: false }` in `Brain/_brain.yaml` ("Vault opt-out").

## How it fits "Open Second Brain never calls an LLM"

- **Judgment, not generation.** Every answer is an index into a list Open
  Second Brain built, or a probability. No text is accepted from a decision
  model; the worst failure is a worse selection, never invented content.
- **The deterministic result stays canonical** and is the fallback on every
  failure: timeout, network error, HTTP error (401, 402, 422, 429, 529 and so
  on), an invalid reply, an over-budget state, the daily cost gate, or the
  vault opt-out. A failed request is recorded in the accounting record and
  is otherwise silent: the output is the deterministic one. Inactive paths
  (a use set to `off`, a missing key, the vault opt-out, an invalid config)
  send no request and write no record at all. The seven closed questions of
  dream are the exception: they have no deterministic result, and a question
  with no accepted answer waits (see "Without a model: the closed questions
  wait").
- **Decisions never write to the vault.** They filter or reorder what is
  returned. Only an accounting record (identifiers and numbers, never text) is
  persisted. The topic uses in `enforce` do write to the brain store -
  `topic_route`, `event_kind`, `human_readable`, `topic_new`,
  `question_resolved` and `milestone_done` store their effect as records so
  every machine folds the same result - always with `authority: "model"`,
  which a person's or an agent's record always beats, and never a delete,
  merge, split, close or completion on its own.
- **No training on recorded answers.** Nothing in Open Second Brain trains,
  fine-tunes or distils a model on decision records, and the main hosted
  vendor's terms forbid training a model that imitates its outputs. Do not
  build that on the records either.

## When it is active

The feature is active only when **both** of these hold:

1. `decision_model_enabled: "true"` is set in your machine config (or
   `OPEN_SECOND_BRAIN_DECISION_MODEL_ENABLED=true`), and
2. the environment variable named by `decision_model_env_key` (or the preset's
   default name) is set to a non-empty value. The one exception is a
   self-hosted `laya` or `openjev` server on a loopback address, which needs
   no key because nothing leaves the machine
   ([providers](decision-models/providers.md)).

Everything else is off. A missing key is a normal state, not an error: it is
reported only by `o2b decision-model check` and the `o2b doctor --readiness`
line, together with how to set it. An invalid value (an unknown use, a bad
number) is also treated as off everywhere else; `check` names the key and
exits 1.

The key is never stored by Open Second Brain. The config holds only the
**name** of the environment variable, as with the embedding and rerank keys.

## Configuration

All keys live in the machine config file outside the vault. Each has an
`OPEN_SECOND_BRAIN_DECISION_MODEL_*` environment override (the key name after
`decision_model_`, upper-cased), which wins over the file.

| Key | Meaning | Default |
|---|---|---|
| `decision_model_enabled` | master switch | `false` |
| `decision_model_provider` | one preset name (the one-element form) | none |
| `decision_model_providers` | ordered preset names, tried in order (see "Ordered providers" below) | none |
| `decision_model_providers_<preset>_base_url` | base URL override for one chain entry | from preset |
| `decision_model_providers_<preset>_id` | pinned model id override for one chain entry | from preset |
| `decision_model_providers_<preset>_env_key` | key variable name override for one chain entry | from preset |
| `decision_model_base_url` | overrides the preset's base URL (the first provider's; a chain entry overrides with its own key above) | from preset |
| `decision_model_id` | pinned model id; overrides the preset. A moving alias such as `jev-latest` is refused. It plays the part `search_rerank_model` and `embedding_model` play for those features; the key is named `_id` because the value must pin a version | from preset |
| `decision_model_env_key` | **name** of the env var holding the key (`A-Z`, `0-9`, `_`); anything else, such as the key itself, makes the config invalid and is never printed | from preset |
| `decision_model_allow_insecure_http` | allow plain `http://` to a non-loopback host; config or env only | `false` |
| `decision_model_timeout_ms` | per-request timeout for MCP and CLI paths, shared by the whole provider chain | `3000` |
| `decision_model_hook_budget_ms` | sub-budget for the `recall_inject` hook use: the request gets `min(this, remaining retrieval budget)` and never extends the hook's 2,500 ms total (see [the recall-inject hook filter](decision-models/recall-inject.md)) | `700` |
| `decision_model_max_state_tokens` | client-side state cap, clamped to the preset maximum | preset, at most `32000` |
| `decision_model_uses` | `use:mode` comma list, mode `off`, `shadow` or `enforce` | every use `off`, but `pulse_ask` `enforce` where an enabled decision model may enforce (a calibrated provider, or an uncalibrated one with `decision_model_allow_uncalibrated`) |
| `decision_model_cost_gate_usd` | stop sending once today's (UTC) spend reaches this; `0` turns the gate off. Named like `embedding_cost_gate_usd` | `0.50` |
| `decision_model_input_price_usd_per_mtok` | price for routes that do not report cost | from preset |
| `decision_model_output_price_usd_per_mtok` | output price, read only for the chat-shaped routes (`llm-emulation`, `converse`), whose cost is `unknown` unless both prices are set | none |
| `decision_model_allow_uncalibrated` | allow an uncalibrated provider in `enforce` | `false` |
| `decision_model_threshold_profile` | the built-in model family a `compatible` server serves (`jev-1.13` is the only one), so its uses may enforce on the shipped thresholds; every other model is tuned through the local thresholds store instead (see "Thresholds") | from preset |
| `decision_model_private_uses` | comma list of the nine topic and agent-context uses whose private records may go to a hosted provider on this machine; an unknown use makes the config invalid; the vault can only narrow the feature, never set this key | empty |

Uses: `rerank`, `answerable`, `skills`, `extract_prefilter`, `dedup`,
`tension`, `labels`, `recall_inject`, `topic_route`, `event_kind`,
`human_readable`, `topic_new`, `topic_same`, `question_resolved`,
`milestone_done`, `head_select`, `neighbour_relevant`, `pulse_ask`. Every
use is implemented and has its own page (see "Uses" below). Each one is
`off` until you set it, except `pulse_ask`: it is `enforce` where an
enabled decision model may enforce and the setting leaves it out (a
calibrated provider; an uncalibrated one such as `llm-emulation` or
`converse` only with `decision_model_allow_uncalibrated`, else it stays
`off`), and it never enables a model by itself. `pulse_ask:off` turns off
the model path of the end-of-turn ask check alone; `pulse_ask_check_enabled:
"false"` turns off the whole check.

Modes:

- `off`: no state is built and nothing is sent.
- `shadow`: the request **is sent** and recorded, and the deterministic result
  is returned unchanged. Shadow mode sends data. For a closed question of
  dream the item keeps waiting and is not asked again for the same input.
- `enforce`: the use applies the answer within its own limits.

Presets (the hosted and `compatible` ones speak `POST <base>/v1/systemone`
and are calibrated; `vercel-evaluate`, the self-hosted `laya` and `openjev`,
and the two uncalibrated chat-shaped routes `llm-emulation` and `converse`
are described with every route's limits,
licence and data handling in [providers](decision-models/providers.md)):

| Preset | Base URL | Model id | Default key variable | Input price (USD / M tokens) |
|---|---|---|---|---|
| `typesafe` | `https://api.typesafe.ai` | `jev-1.13.0` | `TYPESAFE_API_KEY` | 0.042 |
| `openrouter` | `https://openrouter.ai/api` | `typesafe/jev-1.13` | `OPENROUTER_API_KEY` | 0.042 |
| `vercel` | `https://ai-gateway.vercel.sh/typesafe` | `typesafe-ai/jev` | `AI_GATEWAY_API_KEY` | 0.042 (estimate) |
| `opencode-zen` | `https://opencode.ai/zen` | `jev-1.13` | `OPENCODE_API_KEY` | 0.042 |
| `compatible` | must be set | must be set | must be set | unknown |
| `vercel-evaluate` | `https://ai-gateway.vercel.sh` (`/v1/evaluate`) | `typesafe-ai/jev` | `AI_GATEWAY_API_KEY` | 0.042 (estimate) |
| `laya` | `http://127.0.0.1:8000` | `english` | none needed on loopback | 0 |
| `openjev` | `http://127.0.0.1:3000` | `openjev` | none needed on loopback | 0 |
| `llm-emulation` | must be set | must be set | must be set | unknown |
| `converse` | must be set | must be set | must be set | unknown |

`decision_model_base_url` must not carry `user:password@` credentials: the key
travels in a header, and a URL with credentials is an invalid config.

## Ordered providers

`decision_model_providers` names an ordered chain, tried per call from the
front:

```yaml
decision_model_enabled: "true"
decision_model_providers: compatible,typesafe
decision_model_base_url: http://127.0.0.1:8080
decision_model_id: my-local-decision-model
decision_model_env_key: LOCAL_DECISION_KEY
decision_model_uses: "rerank:shadow"
```

With the server up, every call goes local; with the server down, the call
falls through to the hosted preset with no failed hook. The rules:

- The first entry that is **configured** (its key variable set, or its
  preset needs none) **and answers** wins. An entry without its key is
  skipped, and the feature is off only when no entry is configured.
- A connection error or timeout falls through to the next entry. Any other
  failure (an HTTP status, an invalid reply) is the endpoint's answer about
  this request and ends the chain; retrying it elsewhere would multiply the
  same refusal.
- The whole chain shares the one budget: `decision_model_timeout_ms`, or
  `decision_model_hook_budget_ms` for the hook use. Each attempt gets an
  even slice of what remains, so a dead first server can never stretch a
  call past the budget.
- Every attempt writes its own `decision_model_call` record naming the
  provider and the model that attempted or answered it, so reports never
  pool two models.
- `enforce` is held to thresholds per entry (see "Thresholds"): a use may
  enforce on the answering model only when that model is tuned, whatever
  the other entries can do.

`decision_model_provider` stays as the one-element form and keeps working
unchanged; when both keys are set the list decides the order and a note in
`check` says so. Each entry runs on its preset's defaults. The first entry
additionally reads the global endpoint keys (`decision_model_base_url`,
`decision_model_id`, `decision_model_env_key`); any entry can override its
own endpoint with `decision_model_providers_<preset>_base_url`,
`_id` and `_env_key` (config only, no environment override):

```yaml
decision_model_providers: laya,typesafe
decision_model_providers_laya_base_url: http://127.0.0.1:8100
```

`o2b decision-model check` lists the order and each entry's key state;
`check --ping` sends one synthetic request per configured entry and shows
which answer. It exits 1 only when no configured entry answers - a dead
first entry with a live second is exactly the situation the chain exists
for.

Example, a hosted route with the reranker in shadow:

```yaml
decision_model_enabled: "true"
decision_model_provider: openrouter
decision_model_env_key: OPENROUTER_API_KEY   # the variable's name, not the key
decision_model_uses: "rerank:shadow"
decision_model_cost_gate_usd: "0.50"
search_rerank_enabled: "true"
search_rerank_kind: decision-model
search_rerank_top_k: "30"
```

A self-hosted compatible server on loopback (plain `http` is accepted on
`localhost`, `127.0.0.1` and `::1`):

```yaml
decision_model_enabled: "true"
decision_model_provider: compatible
decision_model_base_url: http://127.0.0.1:8080
decision_model_id: my-local-decision-model
decision_model_env_key: LOCAL_DECISION_KEY
decision_model_max_state_tokens: "4000"
decision_model_uses: "rerank:shadow"
```

## Thresholds: the local store

Thresholds are a property of the installation, not of the code. Every
threshold Open Second Brain ships was tuned against the hosted Jev 1.13
family, and those built-in values stay as the fallback for that family
only. Every other model takes its thresholds from a local store,
`decision-thresholds.json`, next to `config.yaml` in the user config
directory:

```json
{
  "version": 1,
  "models": {
    "my-local-decision-model": {
      "dedup": {
        "values": { "low_priority_min": 0.9 },
        "source": "fit",
        "target": 0.05,
        "samples": 96,
        "updated_at": "2026-10-22T09:00:00.000Z",
        "history": [{ "value": 0.8, "source": "set", "updated_at": "2026-10-21T09:00:00.000Z" }]
      }
    }
  },
  "vaults": {}
}
```

- Entries are keyed by `(model id, use)`, and the model id is the one the
  server reports, never the provider preset: a self-hosted server that
  swaps models inherits nothing, and the store file can tell the two
  apart.
- A use may run `enforce` on a model exactly when the store carries an
  entry for `(model, use)` - or when the model answers on the built-in
  `jev-1.13` baseline, or carries a valid machine-side eval mark. A model
  with no entry for a use runs that use as `shadow`, and `check` and
  `report` say so explicitly and name the tuning command. Before this
  store existed, such a use simply ran as shadow with no way to tune it
  short of a release.
- Entries are never deleted. Switching to another model leaves every
  existing entry in place, so switching back restores `enforce` without
  re-tuning; rewriting an entry keeps the previous value in the entry's
  `history`.
- A `vaults` section overrides the global entry for one vault, keyed by
  the vault's absolute path.
- The threshold `values` are named per use (`low_priority_min` for `dedup`
  and `tension`, `drop_below` for `extract_prefilter`, `suggest_min` for
  `labels`, and so on; `o2b decision-model thresholds set` names the
  valid ones). The nine topic and agent-context uses compare their
  answers against these stored values, keyed by the model that answered;
  for the original eight uses they are what a later tune converges
  against. The enforce gate reads the entry's presence.

### Tuning a model

```sh
o2b decision-model thresholds fit --use dedup
```

`fit` reads the use's labelled report data from the vault's records -
`dedup` and `tension` verdicts joined to the operator's later status,
`label` suggestions joined to later acceptance, `extract_prefilter` plans
joined to later citations - sweeps the threshold, and keeps the value that
acts on the most samples while holding the share of false actions at or
under `--target` (default 0.05). It writes the entry for the model that
answered, refuses to pool several models into one threshold, and writes
nothing when too few samples decide or no threshold meets the target -
the refusal names the closest the data came. Only the four uses with
labelled reports fit: `dedup`, `tension`, `labels`, `extract_prefilter`.

`thresholds set` writes a value by hand for a model and use; `thresholds
list` prints everything stored, per model and per vault, with the kept
history. All three are local operations: no request is sent.

```sh
o2b decision-model thresholds list
o2b decision-model thresholds set --model my-local-decision-model --use dedup --value 0.9
```

The other tuning path stays: the preregistered eval gate (below) measures
a use and, on a promote verdict, writes a machine-side mark that arms
`enforce` for the measured endpoint.

## Uses

Each use has its own mode in `decision_model_uses`, its own failure policy
and its own evaluation metric in `o2b decision-model report --use <use>`.
Context uses change what the host receives in `enforce` and fall back to
the deterministic result on any failure. Advisory uses only add a field
next to a deterministic proposal and omit it on any failure. No use ever
blocks a write or an answer, and no use writes to the vault; the topic uses'
store records are covered in "Decisions never write to the vault" above.

| Use | Surface | Kind | What `enforce` changes | On failure | Page |
|---|---|---|---|---|---|
| `rerank` | search rerank stage (`search_rerank_kind: decision-model`) | context | reorders the head by relevance; unsent and invalid candidates keep their position | the heuristic order | below |
| `answerable` | `brain_search`, `brain_recall_gate`, `brain_context_pack` | advisory | nothing is reordered: the signal is surfaced and the verdict gains `decision_answerable`; the level and action never change | the field is absent | [answerable](decision-models/answerable.md) |
| `skills` | `skills_attach` | context | offers the decision subset or reorder of the BM25 shortlist | the BM25 offer | [skills](decision-models/skills.md) |
| `extract_prefilter` | `brain_extract_signals` and `o2b brain extract-signals` plan phase | context | leaves turns below the threshold out of the envelope; no envelope when every turn is below it | every turn is sent | [extract pre-filter](decision-models/extract-prefilter.md) |
| `dedup` | `brain_hygiene scan` dedup findings, doctor entity alias candidates | advisory | adds a verdict; a confident `different` is listed last, never hidden | the field is absent | [dedup and tension](decision-models/dedup-tension.md) |
| `tension` | `brain_tension verify`, `o2b brain tension verify` | advisory | adds a verdict; a confident `compatible` or `unrelated` is listed last | the field is absent | [dedup and tension](decision-models/dedup-tension.md) |
| `labels` | `brain_labels suggest`, `o2b brain label --suggest` | advisory | returns a suggestion per dimension; never assigns | `available: false` with the reason | [labels](decision-models/labels.md) |
| `recall_inject` | the prompt-time recall-inject hook | context | drops notes that would not help, or withholds the brief; never adds material | today's brief | [recall-inject hook filter](decision-models/recall-inject.md) |
| `topic_route` | the dream work queue, applied by topic planning | context | routes an unassigned record to the topic the model chose (an `assign` with `authority: "model"`); `none` leaves the record free | the record stays unassigned and its item waits | [topics and agent context](decision-models/topics-and-agent-context.md) |
| `event_kind` | the dream work queue, applied by topic planning | context | derives one item record from a held record (decision, open question or log entry) | no page item; the item waits | [topics and agent context](decision-models/topics-and-agent-context.md) |
| `human_readable` | the dream work queue, applied by topic planning, read by the weekly history | context | hides a note from the weekly history page through a `history-verdict` record, or stores it as kept | every note is shown; the item waits | [topics and agent context](decision-models/topics-and-agent-context.md) |
| `topic_new` | the dream work queue, applied by topic planning | context | approves the creation of a qualifying group (the approval rides the create record) or vetoes it while the group keeps its members | the group is not created; the item waits | [topics and agent context](decision-models/topics-and-agent-context.md) |
| `topic_same` | the dream work queue, shown in the dream report and the topic review | advisory | adds merge proposals with confidence, or annotates a Jaccard proposal; never merges | the Jaccard proposals alone; the item waits | [topics and agent context](decision-models/topics-and-agent-context.md) |
| `question_resolved` | the dream work queue, applied by topic planning | advisory | proposes a question-resolved record ("looks answered") | no proposal; the item waits | [topics and agent context](decision-models/topics-and-agent-context.md) |
| `milestone_done` | the dream work queue, applied by topic planning | advisory | proposes a milestone-done record ("looks done, confirm") | no proposal; the item waits | [topics and agent context](decision-models/topics-and-agent-context.md) |
| `head_select` | the SessionStart digest | context | reorders the topic heads by relevance and leaves the ones below the threshold out | recency and scope order | [topics and agent context](decision-models/topics-and-agent-context.md) |
| `neighbour_relevant` | the neighbour-updates hook before a turn | context | injects the neighbour records the model marks relevant, at most five lines | the deterministic gate | [topics and agent context](decision-models/topics-and-agent-context.md) |
| `pulse_ask` | the Stop hook's end-of-turn ask check of the pulse board | guard | continues the turn once with a reminder when the closing prose waits for the owner's word and names no item (`pulse_ask_check_enabled`); a text whose structure the preparer cannot vouch for, or a configured vault that cannot be examined, sends nothing | the question-mark rule alone | [the pulse board](mcp.md) |

In `shadow` every use sends and records its request and returns today's
result; for `labels` the suggestions are null and for `dedup` and `tension`
the listings are unchanged. `enforce` on a model without tuned thresholds
for the use runs as `shadow` (see "Thresholds" above and
[providers](decision-models/providers.md#thresholds)).

Moving a use to `enforce` needs evidence from that use's report: a gain
against the deterministic baseline without a regression, and for
`extract_prefilter` zero regret. The `decision-model-setup` skill walks an
agent through setup, shadow measurement and turning a use off.


## Without a model: the closed questions wait

Dream asks seven closed questions (`topic_route`, `topic_new`,
`topic_same`, `event_kind`, `question_resolved`, `milestone_done`,
`human_readable`). Each is an item of the dream work queue, one per
subject, produced by every live pass on the dream owner's device, oldest
first, with no age limit and no limit per pass; the eligibility
thresholds are unchanged. No fixed rule answers in place of a model: a
record is routed only by a `topic_route` answer, a group becomes a topic
only on a `topic_new` approval, and so on. Until its item is answered the
subject stays as it is.

The decision model chain is the executor of these items. Before a live
pass it takes ready items in queue order and asks one item per request,
within `dream.model_budget_ms` (default 20 000 ms, production first); the
chain's privacy and egress checks, its daily cost gate and its fallback
between entries apply unchanged. Per use:

- `off`: the items are not taken; they wait for another executor.
- `shadow`: each item is asked once for its input and the answer is
  recorded for tuning; the item keeps waiting and nothing is applied.
- `enforce`: the answer is accepted and topic planning applies it through
  the writes listed above, once, with the answering provider and model
  named. An answer below its use's threshold (or a choice with no
  confidence, or `none` or routine where that means nothing) finishes the
  item as abstained: nothing is written and the subject is asked again
  only when its input changes. `topic_new` and `human_readable` always
  decide and never abstain.

An item built from private evidence is private as a whole. A hosted chain
may receive it when the use is allowed by `decision_model_private_uses`;
when the egress check refuses it, the item is released without a failed
attempt and waits for a local executor. A timeout or another failure is a
failed attempt with backoff. `o2b dream queue`, `o2b dream owner` and doctor
(`dream-questions-waiting`, `dream-queue-no-executor`) show per question
how many items wait, the age of the oldest, and why: `no-model`,
`shadow`, `needs-local-executor`, `retry-at` or `not-reached`, each with
the action that changes it (`dream.model_budget_ms` for a question the
decision model did not reach). With no decision model in force, the
dream agent answers these questions when a verified command is set on the
owner's machine; with neither, no record is routed and no topic is created
until one of them answers. A brain with no dream owner bound decides no
closed question.

## Vault opt-out

A vault can turn the feature off for itself in `Brain/_brain.yaml`:

```yaml
decision_model:
  enabled: false
```

A vault can only narrow. `enabled: true`, a use list, a mode or an endpoint in
that block is ignored with a warning; the machine config alone decides whether
the feature runs. A `_brain.yaml` that cannot be read keeps the feature off
for that vault.

## Privacy: what leaves the machine

Only while the feature is active and a use is in `shadow` or `enforce`:

- **Private pages never leave.** A candidate whose page carries the reserved
  `visibility: private` token, or whose visibility cannot be resolved, is not
  put into the request. For a hosted model that includes a page whose
  visibility cannot be told and a page that repeats a private one, as listed
  under [Private text and
  embeddings](cli-reference.md#private-text-and-embeddings). A skill whose
  own file is marked that way is not offered to a hosted model.
- **`<private>` regions never leave.** They are stripped from every text. A
  rerank candidate is a search chunk, and a long region can be split across
  chunks, so a chunk may hold private text without either tag. The page's own
  regions are read, and a chunk that still shares a line with one of them
  after stripping is withheld, as is a chunk whose page cannot be read.
- **Ids and paths are masked.** Candidates travel as `P0..Pn`; the mapping
  stays in memory.
- **Text is clipped** to a per-use limit (900 characters per rerank
  candidate). A rerank candidate also carries its note title (clipped to 160
  characters) and, when the note declares them, its `status` and `updated`
  frontmatter values (40 characters each); no other frontmatter field is
  sent, and these fields pass the same private-region checks as the text.
- **Redaction.** The whole request body passes the shared egress guard
  (`redactForEgress`, registry id `decision-model-systemone`). Secret-shaped
  strings are redacted, and so are the words you declared with
  `o2b brain redaction add`, for a model on this machine too; an answer that
  names a hidden option is read back as the option it stands for. A body the
  guard refuses is not sent at all. Nothing else is rewritten: e-mail
  addresses, home paths and names inside a non-private note are sent as they
  are. Declare such a word, mark the text `<private>` or the page
  `visibility: private` if it must stay on the machine.
- **Retention depends on the processor.** TypeSafe states it does not train on
  requests or responses, keeps data "as long as reasonably necessary" on
  standard accounts, and offers zero retention only by enterprise
  arrangement. Gateways (OpenRouter, Vercel, OpenCode Zen) add their own
  logging and retention terms. `o2b decision-model check` names the processor
  for the configured preset. The terms: TypeSafe
  <https://typesafe.ai/legal/privacy-policy>; OpenRouter
  <https://openrouter.ai/privacy> and its provider logging page
  <https://openrouter.ai/docs/guides/privacy/provider-logging>; Vercel AI
  Gateway <https://vercel.com/docs/ai-gateway/security-and-compliance/zdr>;
  OpenCode Zen <https://opencode.ai/legal/privacy-policy>. A self-hosted
  server on loopback keeps every request on the machine, unless a proxy
  variable applies to it; it then counts as hosted, for the pages above and
  for the private records below.
- **Shadow mode sends data.** A use in `shadow` sends exactly what it would
  send in `enforce`; only the returned result differs.
- **Non-English vaults.** Hosted decision models are strongest in English,
  while principles and notes are often written in the operator's own
  language. Evaluate each vault on its own shadow data, consider a
  multilingual self-hosted model, or keep the uses in `shadow`.
- Vault text may try to steer an answer. That is acceptable only because no
  decision authorises a write.

### Privacy defaults of the topic and agent-context uses

The nine topic and agent-context uses carry one guard more than the original
eight: a private record - one in the `private` partition, a private topic, a
private head field or a private item - may leave the machine only when the
provider chain is local end to end (every entry's base URL is a loopback
URL that no proxy variable applies to), or when you opted the use in through `decision_model_private_uses` on
this machine. A chain that mixes a local and a hosted entry counts as
hosted: a fallthrough must not carry private text to the hosted entry. A
withheld record gets no verdict and keeps the deterministic result, and a
request whose every candidate is withheld is not sent at all. `<private>`
regions never leave the machine, opt-in or not: they are stripped from every
text a request carries, the topic titles, descriptions, goals, question and
milestone texts beside the records included. A loopback provider keeps
everything on the machine, private records included, while no proxy variable
applies to it: name its host in `NO_PROXY` when a proxy is set.

### Shadow first, then enforce

Start every new use in `shadow`, read `o2b decision-model report --use <use>`
over a few days, and switch to `enforce` only with evidence. The nine topic
and agent-context uses have no per-use report yet: for them `report --use`
prints the generic summary (calls, outcomes, latency, tokens, cost), and the
evidence is in their shadow records, the `decision_model_call` records whose
details carry what the use would have done. Those records are written to the
vault's continuity log, so a store-only machine (no vault) records none:
measure such a use on a machine with a vault. The nine uses are not covered by the shipped `jev-1.13` baseline,
so `enforce` for them needs a thresholds-store entry for the answering model
first (`o2b decision-model thresholds set --model <id> --use <use> --value
<n>`); without one the resolver holds the use to `shadow` and
`o2b decision-model check` names it. The value you set is the threshold the
use applies to that model's answers, not only the key that unlocks
`enforce`.

## Rerank kind `decision-model`

`search_rerank_kind: decision-model` reranks the top `search_rerank_top_k`
search candidates with one request: one relevance `noul` per candidate, in
`enforce` one injection `noul` per candidate (the passage contains
instructions addressed to an AI assistant), and, only while the `answerable`
use is not `off`, one `answerable` noul over all passages (see
[answerable](decision-models/answerable.md)). Each passage carries the note
`title`, its `status` and `updated` when declared, and the chunk `text`, so
an archived or older copy can be told from the current one. A chunk that
holds only a page's frontmatter has no body to judge: it is not sent and
keeps its position. The injection questions cost roughly 15-20 percent of a
request's input tokens; `shadow` does not ask them, because only an
enforced order surfaces the tag. It reuses the `decision_model_*` config;
`search_rerank_base_url`, `search_rerank_model` and `search_rerank_env_key`
are ignored for this kind, and `check` says so.

- `rerank:off`, or any configuration that is not active: the rerank stage is
  disabled, byte-identical to rerank off.
- `rerank:shadow`: the request is sent and recorded with both orders; the
  search result is the heuristic one, and the candidate pool is not widened.
- `rerank:enforce`: the head is reordered by relevance probability. Candidates
  that were not sent (private, unresolvable, part of a private region,
  frontmatter only, dropped for budget) and candidates with an invalid relevance answer keep
  their exact position. Nothing is added or removed; the tail is untouched.
- A candidate whose injection probability is 0.8 or more gets
  `decision_model_injection_suspected` in its `reasons`, also when its
  relevance answer is invalid. The flag is **advisory**: it never moves the
  candidate. Notes that discuss prompt injection are flagged about as often
  as real injection attempts, and real attempts already get a low relevance,
  so demoting flagged candidates made the ranking worse in measurement. The
  flag is per chunk, not per page.
- `search_rerank_min_score` applies to the relevance probability (0 to 1)
  for this kind, a different scale from the cross-encoder's score. Candidates
  below it keep their relative order under the ones above it.
- Any failure: the heuristic order, exactly as with rerank off. The failure
  is recorded; no warning and no `rerank_degraded` line is added to the
  search output. A search whose decision rerank degraded is not written to
  the query cache (`search_cache_enabled`), so the next search asks again
  instead of being served the heuristic order as the enforced one.

### When it pays off

The reranker can only reorder what search found. With a semantic lane
(`embedding_provider` set, `local` is enough) the candidate pool is wide and
the gain is large: on a 233-note test vault with 70 labelled queries, hybrid
search with the local embedder and `search_rerank_top_k: 30` went from MRR
0.500 to 0.887 and hit@1 0.357 to 0.871 (the bundled local reranker: 0.613
and 0.471), with p50 latency about 290 ms and about $0.0003 per query. With
keyword-only search the pool is usually 1 to 7 candidates and the gain is
near zero. `search_rerank_top_k: 30` is the recommended setting; 50 cost 66%
more with no gain, 5 was markedly weaker.

### Hooks

The recall-inject hook never runs the decision-model rerank kind; its own
use, `recall_inject`, with the sub-budget `decision_model_hook_budget_ms`, is
described in [the recall-inject hook filter](decision-models/recall-inject.md).

### Measuring before enforcing

Keep `rerank:shadow` for a while, then compare with `o2b decision-model report`
(shadow agreement) and the eval gate over a labelled dataset:

```sh
o2b search rerank-eval --dataset queries.json --kind decision-model --compare-local
```

The dataset is a `RecallBenchmarkDataset` (`{"queries": [{"id", "query",
"expected": ["path.md"]}]}`). The command reports hit@1, 3, 5 and 10 (up to
`--k`), hit@k and MRR for rerank off and for the chosen kind, with deltas,
per-query wins, losses and ties against off, and the gate's recommendation
(enable only on lift without a hit@k regression). For the decision-model kind
it also reports the run's `decision_model_call` records by outcome, their
cost and p50/p95 latency, so an arm whose requests all failed (and so equals
off) shows as failing. The decision-model arm always runs in `enforce`, so
every query sends its top candidates to the endpoint. Nothing
is enabled by default whatever the numbers are; switching to `enforce` is your
decision. The nine topic and agent-context uses have no eval harness yet:
measure them through their shadow records and set a threshold with
`o2b decision-model thresholds set` before `enforce` acts (see "Shadow
first, then enforce" above).

## Accounting

While active, each request writes one `decision_model_call` continuity record
(see `docs/observability.md`): use, mode, provider, answering model,
calibration, question and candidate counts, token counts, cost and its source
(`reported`, `estimated` or `unknown`), latency, outcome (`ok` or a degrade
reason) and a sha-256 of the redacted state, plus each use's evaluation
identifiers. For a rerank in `shadow` those are the heuristic and decision
orders as paths (the report's agreement needs them; a private page is named
`(withheld)`); in `enforce` only the permutation of head positions, so an
enforce record stays a few hundred bytes. Both carry `head_size`,
`withheld_count` (withheld by the privacy rules), `budget_dropped_count`
(dropped to fit `decision_model_max_state_tokens`) and `injection_suspected`.
A shadow record with `search_rerank_top_k: 30` is about 2 KB. A record never
carries the state, a passage or a question text.

Requests made by the eval gate carry `origin: "eval"` and the `--ping`
request is recorded as use `ping` with `origin: "ping"`. Both count toward
the daily cost gate (they are real spend) and toward the report's call and
cost totals, but never toward the shadow agreement.

The daily cost gate sums today's recorded `cost_usd` plus the estimated cost
of requests still in flight in the same process, so concurrent requests in
one process cannot all pass against the same spend. The day's total is read
from the log once and then kept current by the process's own records; it is
read again after a minute, so other processes' spend shows up with that
delay. Separate processes share only the recorded spend, so the gate is a
soft limit that the requests in flight elsewhere can pass by a few requests.
If the log cannot be read, the gate treats the spend as over the limit and
sends nothing. On the brain store that also holds when one file of the ledger
cannot be read, or was read on this machine before and is gone: `check` then
shows today's spend as `unknown`. A file of a retired device
(`o2b store device retire`) or one that a compaction replaced is not missed.
If a record cannot be written, the request still returns and
that spend is missing from the total.

A request only has a cost when the route reports one or a price is known.
With the `compatible` preset and no `decision_model_input_price_usd_per_mtok`,
a route that reports no `cost` never adds to the total, so the gate never
fires; `check` warns about it.

Degrade reasons: `cost_gate`, `budget`, `egress_refused`, `timeout`,
`network`, `invalid_reply`, `http_<status>`. An inactive configuration (no
key, the vault opt-out, an invalid value) is not a degrade: it sends nothing
and writes no record.

A retry happens at most once, on 408, 409, 429 or any 5xx, within the
timeout. A reply body larger than 1 MiB is an `invalid_reply`.

## Operator commands

- `o2b decision-model check [--ping] [--json]`: enabled state, the provider
  chain in order (with `--ping`, each configured entry's live answer), base
  URL, pinned model, the key variable's name and whether it is set (never
  the value), per-use modes as configured (with a warning when the feature
  is disabled, since every use then runs `off`), vault opt-out and any
  ignored `decision_model:` field in the vault's `_brain.yaml`, cost gate
  and today's spend, the processor. An `enforce` use that runs as `shadow`
  for want of tuned thresholds is warned about once, naming the model and
  the tuning command. The hint names only what is missing. `--ping` sends
  one request per configured provider over a synthetic state with no vault
  content, prints the answering model and latency per entry, and records
  each request. Exit 1 only for a broken configured provider (invalid
  config, or no configured entry answering the ping).
- `o2b decision-model report [--since <date>] [--use <use>] [--json]`: per
  use, calls, outcome mix, p50/p95 latency, input tokens, cost, and for the
  reranker the shadow agreement (top-1 agreement and top-5 overlap between the
  decision and heuristic orders, over ordinary `shadow` records only). With
  `--use`, the use's own evaluation report follows (JSON: `use_report`):
  offer-hit and needless-offer rates for `skills`, regret, drop and skip
  shares for `extract_prefilter`, verdict bands against the operator's later
  decisions for `dedup` and `tension`, acceptance for `labels`, level against
  advisory band and outcomes for `answerable`, and added latency and hook
  timeouts for `recall_inject`. Each use's page describes its metric. When a
  use configured `enforce` runs as `shadow` for want of tuned thresholds,
  the report says so and names the tuning command.
- `o2b decision-model thresholds fit --use <use> [--target <n>] [--json]`:
  derive the use's threshold from its labelled report data against the
  false-action target and write it for the answering model (see
  "Thresholds"). Writes nothing and says why when the data cannot decide.
- `o2b decision-model thresholds list [--json]`: the stored thresholds by
  model and use, with per-vault overrides and kept history.
- `o2b decision-model thresholds set --model <id> --use <use> --value <n>
  [--name <name>] [--vault <path>] [--json]`: write one threshold by hand;
  a `--vault` scopes it to that vault as an override. Nothing is ever
  deleted by these commands.
- `o2b doctor --readiness` has a `decision_model` line for every install:
  `skipped` when off, without a key, or opted out (with how to proceed),
  `fail` for an invalid config, `pass` when active. It also names an ignored
  `decision_model:` field in the vault's `_brain.yaml`.

## Turning it off

Remove the use from `decision_model_uses`, set `decision_model_enabled:
"false"`, unset the key variable (a keyless loopback `laya` or `openjev`
server needs one of the other ways), or add the vault opt-out above.
