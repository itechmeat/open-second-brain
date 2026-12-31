"""Vendored static schemas for the curated Hermes memory-tool surface.

Hermes builds its memory-tool routing table from ``get_tool_schemas()`` at
provider registration time, BEFORE ``initialize()`` starts the ``o2b mcp``
bridge. These vendored copies let the provider advertise its curated tools
while the bridge is not available yet; once the bridge is up, live schemas
from ``tools/list`` win.

Each entry is a verbatim (name, description, inputSchema) projection of the
live server's ``tools/list`` output. ``tests/python/test_static_schemas.py``
compares these copies against the live server (anti-drift), so edits here
that diverge from the TS core fail CI. To re-vendor after a schema change in
the TS core, copy the projection from a live ``o2b mcp`` ``tools/list``.

The copies mirror the live server exactly. Do not "fix" a field here because
the provider disagrees with it: the server is the source of truth, it does not
coerce, and a payload whose type diverges is rejected with ``-32602`` before
the tool body runs. Provider-built payloads are checked against these copies
by ``ProviderPayloadConformanceTests`` in the same suite.
"""

from __future__ import annotations

import copy
from typing import Any

STATIC_TOOL_SCHEMAS: tuple[dict[str, Any], ...] = (   {   'name': 'brain_feedback',
        'description': 'Record a rule the owner states that should outlive the task; look for '
                       'an existing one first and prefer evidence. `about` says whom it is '
                       'about: About me is who the owner is, so `person` only for what holds '
                       "of the owner in any project. `force_confirmed` only on the owner's own "
                       'words.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'topic': {   'type': 'string',
                                                          'description': 'Stable kebab-slug '
                                                                         'for the rule, e.g. '
                                                                         '`no-internal-abbrev`.'},
                                             'signal': {   'type': 'string',
                                                           'enum': ['positive', 'negative'],
                                                           'description': '`positive` when the '
                                                                          'principle is the '
                                                                          'rule to follow, '
                                                                          '`negative` when '
                                                                          "it's what to "
                                                                          'avoid.'},
                                             'principle': {   'type': 'string',
                                                              'description': 'One-line, '
                                                                             'agent-readable '
                                                                             'formulation of '
                                                                             'the rule '
                                                                             '(imperative '
                                                                             'voice).'},
                                             'scope': {   'type': 'string',
                                                          'description': 'Optional soft '
                                                                         'category for later '
                                                                         'application-scope '
                                                                         'matching, e.g. '
                                                                         '`writing`, '
                                                                         '`coding`.'},
                                             'about': {   'type': 'string',
                                                          'enum': [   'person',
                                                                      'project',
                                                                      'environment'],
                                                          'description': '`person`: the owner, '
                                                                         'true in any project '
                                                                         '(About me). '
                                                                         '`project`: a '
                                                                         'project, repo, '
                                                                         'product or client '
                                                                         '(name it in '
                                                                         '`project`). '
                                                                         '`environment`: a '
                                                                         'tool, model or '
                                                                         'account.'},
                                             'facet': {   'type': 'string',
                                                          'enum': [   'identity',
                                                                      'tone',
                                                                      'working-style',
                                                                      'personal-project'],
                                                          'description': 'With about person: '
                                                                         'the section of About '
                                                                         'me.'},
                                             'project': {   'type': 'string',
                                                            'description': 'With about '
                                                                           'project: the '
                                                                           "project's name."},
                                             'source': {   'type': 'array',
                                                           'items': {'type': 'string'},
                                                           'description': 'Optional wikilinks '
                                                                          'to the artifacts or '
                                                                          'notes that '
                                                                          'triggered the '
                                                                          'signal.'},
                                             'agent': {   'type': 'string',
                                                          'description': 'Optional agent '
                                                                         'identity override; '
                                                                         'defaults to the '
                                                                         'server-resolved '
                                                                         'name.'},
                                             'raw': {   'type': 'string',
                                                        'description': 'Optional free-form raw '
                                                                       'quote (rendered under '
                                                                       '`## Raw` in the signal '
                                                                       'file).'},
                                             'force_confirmed': {   'type': 'boolean',
                                                                    'description': 'Also '
                                                                                   'create a '
                                                                                   'confirmed '
                                                                                   '`pref-*` '
                                                                                   'alongside '
                                                                                   'the '
                                                                                   'signal, '
                                                                                   'skipping '
                                                                                   'the trial '
                                                                                   'window. '
                                                                                   'Only when '
                                                                                   'the owner '
                                                                                   'asks in '
                                                                                   'their own '
                                                                                   'words to '
                                                                                   'keep it as '
                                                                                   'a rule.'},
                                             'event_time': {   'type': 'string',
                                                               'description': 'Optional '
                                                                              'ISO-8601 '
                                                                              'event-time for '
                                                                              'a backfilled '
                                                                              'signal (when it '
                                                                              'actually '
                                                                              'happened). '
                                                                              'Stamps '
                                                                              '`created_at`/`valid_from`/`recorded_at`; '
                                                                              'absent uses '
                                                                              'wall-clock.'},
                                             'idempotency_key': {   'type': 'string',
                                                                    'description': 'Optional '
                                                                                   'client key '
                                                                                   'that '
                                                                                   'dedupes '
                                                                                   'retried '
                                                                                   'calls: '
                                                                                   'same key + '
                                                                                   'same '
                                                                                   'payload is '
                                                                                   'a no-op; '
                                                                                   'same key + '
                                                                                   'different '
                                                                                   'payload is '
                                                                                   'rejected.'},
                                             'expires': {   'type': 'string',
                                                            'description': 'Optional '
                                                                           'YYYY-MM-DD or '
                                                                           'ISO-8601 lifetime. '
                                                                           'Past it the signal '
                                                                           '(and any '
                                                                           'force-confirmed '
                                                                           'preference) drops '
                                                                           'out of default '
                                                                           'reads; the file is '
                                                                           'never deleted.'}},
                           'required': ['topic', 'signal', 'principle'],
                           'additionalProperties': False}},
    {   'name': 'brain_apply_evidence',
        'description': 'Record whether an active preference was applied, violated, or marked '
                       'outdated against a freshly-produced durable artifact. Appends one '
                       "event to today's brain log. A single `outdated` event triggers retire "
                       'on the next dream pass.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'pref_id': {   'type': 'string',
                                                            'description': 'Preference id '
                                                                           '(`pref-<slug>` or '
                                                                           'bare `<slug>`).'},
                                             'artifact': {   'type': 'string',
                                                             'description': 'Wikilink '
                                                                            'identifying the '
                                                                            'artifact; '
                                                                            'optional '
                                                                            'inclusive '
                                                                            'line-range '
                                                                            'suffix, e.g. '
                                                                            '`[[src/cli/main.ts:120-145]]`.'},
                                             'result': {   'type': 'string',
                                                           'enum': [   'applied',
                                                                       'violated',
                                                                       'outdated'],
                                                           'description': '`applied` if the '
                                                                          'rule held, '
                                                                          '`violated` if '
                                                                          'broken, `outdated` '
                                                                          'if the artifact '
                                                                          'shows the rule '
                                                                          'itself is '
                                                                          'obsolete.'},
                                             'agent': {   'type': 'string',
                                                          'description': 'Optional agent '
                                                                         'identity override; '
                                                                         'defaults to the '
                                                                         'server-resolved '
                                                                         'name.'},
                                             'outcome': {   'type': 'string',
                                                            'enum': [   'success',
                                                                        'failure',
                                                                        'unknown'],
                                                            'description': 'Optional '
                                                                           'downstream outcome '
                                                                           'of the artifact '
                                                                           '(t_d478df53): did '
                                                                           'the work the rule '
                                                                           'was applied to '
                                                                           'actually succeed? '
                                                                           '`unknown` is '
                                                                           'treated like an '
                                                                           'absent outcome.'},
                                             'note': {   'type': 'string',
                                                         'description': 'Optional one-line '
                                                                        'context.'}},
                           'required': ['pref_id', 'artifact', 'result'],
                           'additionalProperties': False}},
    {   'name': 'brain_note',
        'description': 'Append one narrative-milestone line (release shipped, PR merged, fact '
                       "discovered) to today's Brain log: private memory the owner does not "
                       'read on the pulse board. An outcome the owner should see is raised as '
                       'a notice with brain_pulse. Use when neither brain_feedback nor '
                       'brain_apply_evidence fits.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'text': {   'type': 'string',
                                                         'description': 'One-line narrative '
                                                                        'description. Newlines '
                                                                        'collapse to single '
                                                                        'spaces; the shared '
                                                                        'redactor strips '
                                                                        'secret-shaped '
                                                                        'tokens.'},
                                             'agent': {   'type': 'string',
                                                          'description': 'Optional agent '
                                                                         'identity override; '
                                                                         'defaults to the '
                                                                         'server-resolved '
                                                                         'name.'},
                                             'topic': {   'type': 'string',
                                                          'description': 'Optional open topic '
                                                                         'of your project '
                                                                         '(name, title or id) '
                                                                         'this note advances; '
                                                                         'it joins at once. An '
                                                                         'unknown name writes '
                                                                         'nothing, lists the '
                                                                         'open topics, creates '
                                                                         'none.'}},
                           'required': ['text'],
                           'additionalProperties': False}},
    {   'name': 'brain_pinned_context',
        'description': 'Read, write, append, or clear the current-task note (pinned context) '
                       'of your project. Use for facts that should survive context rotation '
                       'but should not become permanent preferences. It ends after 14 days; a '
                       'write starts them anew. Pass `operations` to apply an ordered batch '
                       'atomically.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'operation': {   'type': 'string',
                                                              'enum': [   'read',
                                                                          'write',
                                                                          'append',
                                                                          'clear'],
                                                              'description': 'Single operation '
                                                                             'to perform. '
                                                                             'Defaults to '
                                                                             'read. Ignored '
                                                                             'when '
                                                                             '`operations` is '
                                                                             'given.'},
                                             'content': {   'type': 'string',
                                                            'description': 'Pinned context '
                                                                           'body for '
                                                                           'write/append '
                                                                           'operations.'},
                                             'expires_in_days': {   'type': 'integer',
                                                                    'minimum': 1,
                                                                    'maximum': 90,
                                                                    'description': 'After how '
                                                                                   'many days '
                                                                                   'a written '
                                                                                   'note ends '
                                                                                   '(default '
                                                                                   '14).'},
                                             'operations': {   'type': 'array',
                                                               'description': 'Ordered batch '
                                                                              'applied '
                                                                              'atomically; any '
                                                                              'invalid op '
                                                                              'aborts the '
                                                                              'whole batch '
                                                                              'with no write.',
                                                               'items': {   'type': 'object',
                                                                            'properties': {   'op': {   'type': 'string',
                                                                                                        'enum': [   'write',
                                                                                                                    'append',
                                                                                                                    'clear',
                                                                                                                    'replace'],
                                                                                                        'description': 'What '
                                                                                                                       'this '
                                                                                                                       'step '
                                                                                                                       'does '
                                                                                                                       'to '
                                                                                                                       'the '
                                                                                                                       'pinned '
                                                                                                                       'body.'},
                                                                                              'content': {   'type': 'string',
                                                                                                             'description': 'Body '
                                                                                                                            'for '
                                                                                                                            'write/append '
                                                                                                                            'ops.'},
                                                                                              'find': {   'type': 'string',
                                                                                                          'description': 'Exact '
                                                                                                                         'segment '
                                                                                                                         'to '
                                                                                                                         'locate '
                                                                                                                         'for '
                                                                                                                         'a '
                                                                                                                         'replace '
                                                                                                                         'op.'},
                                                                                              'replace': {   'type': 'string',
                                                                                                             'description': 'Replacement '
                                                                                                                            'text '
                                                                                                                            'for '
                                                                                                                            'a '
                                                                                                                            'replace '
                                                                                                                            'op.'}},
                                                                            'required': ['op'],
                                                                            'additionalProperties': False}}},
                           'additionalProperties': False}},
    {   'name': 'brain_context',
        'description': "Pull the active-preferences digest of the caller's project, its pinned "
                       'note, and preference counts. Use at session start when no digest '
                       'opened the context: no SessionStart hook (Cursor, Aider, raw Claude '
                       'API), or untrusted ones (codex exec). Regenerates the digest when '
                       'absent or stale.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'scope': {   'type': 'string',
                                                          'enum': ['project', 'all'],
                                                          'description': 'Whose rules: '
                                                                         '`project` (default), '
                                                                         'those for the '
                                                                         'project of the '
                                                                         "caller's folder; "
                                                                         '`all`, those of '
                                                                         'every project.'}},
                           'additionalProperties': False}},
    {   'name': 'brain_context_pack',
        'description': 'Return the highest-tier, most recent vault slice under `max_tokens` - '
                       'derived from the model context window when omitted, refused when '
                       'nothing resolves. Ordered core → supporting → peripheral, newest '
                       'first; stops when the next page would exceed the budget. Read-only.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'max_tokens': {   'type': 'integer',
                                                               'minimum': 1,
                                                               'description': 'Token cap for '
                                                                              'the slice. '
                                                                              'Omitted: '
                                                                              'derives from '
                                                                              'the resolved '
                                                                              'window (channel '
                                                                              'in '
                                                                              '`max_tokens_source`; '
                                                                              '`default` '
                                                                              'defers to the '
                                                                              'preset hint). '
                                                                              'Nothing '
                                                                              'resolvable is '
                                                                              'refused.'},
                                             'model': {   'type': 'string',
                                                          'description': 'Model id. '
                                                                         '`max_tokens` '
                                                                         'omitted: the context '
                                                                         'window resolves '
                                                                         '(config, env, table, '
                                                                         '`1m` suffix); an '
                                                                         'unplaced id is '
                                                                         'refused (pass '
                                                                         'max_tokens or set '
                                                                         'context.window_tokens).'},
                                             'query': {   'type': 'string',
                                                          'maxLength': 2000,
                                                          'description': 'Optional query. Read '
                                                                         'as a '
                                                                         'case/Unicode-insensitive '
                                                                         'substring filter on '
                                                                         'topic + principle '
                                                                         'unless `query_mode` '
                                                                         'says otherwise.'},
                                             'query_mode': {   'type': 'string',
                                                               'enum': [   'substring',
                                                                           'ranked',
                                                                           'semantic'],
                                                               'description': 'How `query` is '
                                                                              'read: '
                                                                              '`substring` '
                                                                              '(default) drops '
                                                                              'misses; '
                                                                              '`ranked` orders '
                                                                              'by token '
                                                                              'overlap; '
                                                                              '`semantic` '
                                                                              'orders by '
                                                                              'stored belief '
                                                                              'vectors, '
                                                                              'embedding the '
                                                                              'query once.'},
                                             'packing_policy': {   'type': 'string',
                                                                   'enum': [   'facts_first',
                                                                               'retired_first'],
                                                                   'description': 'Budget '
                                                                                  'claim '
                                                                                  'order: '
                                                                                  '`facts_first` '
                                                                                  'or '
                                                                                  '`retired_first`. '
                                                                                  'Neither is '
                                                                                  'the omitted '
                                                                                  'default; a '
                                                                                  'vault where '
                                                                                  'one lane '
                                                                                  'has no '
                                                                                  'candidate '
                                                                                  'is refused. '
                                                                                  'Requires '
                                                                                  '`query`.'},
                                             'focus_session': {   'type': 'string',
                                                                  'minLength': 1,
                                                                  'maxLength': 128,
                                                                  'description': 'Session id '
                                                                                 'whose bound '
                                                                                 'search focus '
                                                                                 'boosts '
                                                                                 'matching '
                                                                                 'memories '
                                                                                 '(requires '
                                                                                 'search_focus_context_pack).'},
                                             'max_chars_per_memory': {   'type': 'integer',
                                                                         'minimum': 1,
                                                                         'description': 'Optional '
                                                                                        'per-page '
                                                                                        'character '
                                                                                        'cap '
                                                                                        'so '
                                                                                        'one '
                                                                                        'huge '
                                                                                        'page '
                                                                                        'cannot '
                                                                                        'crowd '
                                                                                        'out '
                                                                                        'the '
                                                                                        'rest; '
                                                                                        'trimmed '
                                                                                        'pages '
                                                                                        'carry '
                                                                                        '`trimmed: '
                                                                                        'true`.'},
                                             'max_total_chars': {   'type': 'integer',
                                                                    'minimum': 1,
                                                                    'description': 'Optional '
                                                                                   'second '
                                                                                   'ceiling '
                                                                                   '(code '
                                                                                   'points) on '
                                                                                   'the '
                                                                                   'cumulative '
                                                                                   'size of '
                                                                                   'the '
                                                                                   'returned '
                                                                                   'slice. '
                                                                                   'Lowest-priority '
                                                                                   'overflow '
                                                                                   'is dropped '
                                                                                   'with an '
                                                                                   '`over-char-budget` '
                                                                                   'skip '
                                                                                   'reason.'},
                                             'lanes': {   'type': 'boolean',
                                                          'description': 'When true, also '
                                                                         'return '
                                                                         'polarity-aware '
                                                                         'directives, '
                                                                         'constraints, and '
                                                                         'consider lanes. '
                                                                         'Legacy flat `items` '
                                                                         'remains present.'},
                                             'cache_stable': {   'type': 'boolean',
                                                                 'description': 'When true, '
                                                                                'reorder the '
                                                                                'selected '
                                                                                'items by '
                                                                                'stable id and '
                                                                                'annotate '
                                                                                'their '
                                                                                'original '
                                                                                'rank.'},
                                             'dedup_repeated': {   'type': 'boolean',
                                                                   'description': 'When true, '
                                                                                  'replace '
                                                                                  'repeated '
                                                                                  'context '
                                                                                  'bodies with '
                                                                                  'reference '
                                                                                  'hints to an '
                                                                                  'earlier '
                                                                                  'emitted '
                                                                                  'item.'},
                                             'attention_flow_ids': {   'type': 'array',
                                                                       'items': {   'type': 'string'},
                                                                       'description': 'Optional '
                                                                                      'declarative '
                                                                                      'attention '
                                                                                      'flow '
                                                                                      'ids to '
                                                                                      'inject '
                                                                                      'as a '
                                                                                      'synthetic '
                                                                                      'context '
                                                                                      'block.'},
                                             'receipt': {   'type': 'boolean',
                                                            'description': 'When true, emit an '
                                                                           'opt-in context '
                                                                           'receipt for this '
                                                                           'context-pack run.'},
                                             'receipt_host': {   'type': 'string',
                                                                 'description': 'Optional '
                                                                                'host/runtime '
                                                                                'name for '
                                                                                'emitted '
                                                                                'receipts; '
                                                                                'defaults to '
                                                                                '`mcp`.'},
                                             'recall_scores': {   'type': 'array',
                                                                  'maxItems': 200,
                                                                  'items': {'type': 'number'},
                                                                  'description': 'Optional '
                                                                                 'top-k recall '
                                                                                 'scores; '
                                                                                 'requires '
                                                                                 '`match_quality`. '
                                                                                 'Together '
                                                                                 'they add an '
                                                                                 'adequacy '
                                                                                 'verdict: '
                                                                                 'sufficient/proceed, '
                                                                                 'weak/re_recall, '
                                                                                 'insufficient/abstain.'},
                                             'match_quality': {   'type': 'number',
                                                                  'minimum': 0,
                                                                  'maximum': 1,
                                                                  'description': 'Absolute '
                                                                                 'match '
                                                                                 'quality in '
                                                                                 '[0,1]: a '
                                                                                 'search '
                                                                                 "outcome's "
                                                                                 '`idf_weighted_coverage`. '
                                                                                 'Required '
                                                                                 'with '
                                                                                 '`recall_scores`; '
                                                                                 'the adequacy '
                                                                                 'level reads '
                                                                                 'this, never '
                                                                                 'a score.'},
                                             'decision_answerable': {   'type': 'number',
                                                                        'minimum': 0,
                                                                        'maximum': 1,
                                                                        'description': 'Advisory '
                                                                                       '[0,1] '
                                                                                       'probability '
                                                                                       'from a '
                                                                                       "search's "
                                                                                       '`decision_model.answerable`. '
                                                                                       'Needs '
                                                                                       '`recall_scores` '
                                                                                       'and '
                                                                                       '`match_quality`; '
                                                                                       'never '
                                                                                       'changes '
                                                                                       'the '
                                                                                       'level.'},
                                             'telemetry': {   'type': 'boolean',
                                                              'description': 'When true, emit '
                                                                             'an opt-in recall '
                                                                             'telemetry record '
                                                                             'for this '
                                                                             'context-pack '
                                                                             'run.'},
                                             'telemetry_host': {   'type': 'string',
                                                                   'description': 'Optional '
                                                                                  'host/runtime '
                                                                                  'name for '
                                                                                  'emitted '
                                                                                  'telemetry; '
                                                                                  'defaults to '
                                                                                  '`mcp`.'},
                                             'session_id': {   'type': 'string',
                                                               'description': 'Optional '
                                                                              'session id '
                                                                              'recorded on '
                                                                              'emitted '
                                                                              'telemetry.'},
                                             'turn_id': {   'type': 'string',
                                                            'description': 'Optional turn id '
                                                                           'recorded on '
                                                                           'emitted '
                                                                           'telemetry.'},
                                             'agent_scope': {   'type': 'string',
                                                                'description': 'Optional '
                                                                               'agent-ownership '
                                                                               'scope; shared '
                                                                               '(ownerless) '
                                                                               'memories '
                                                                               'always match, '
                                                                               'owner-tagged '
                                                                               'memories only '
                                                                               'their owner. '
                                                                               'Absent = no '
                                                                               'ownership '
                                                                               'filtering.'}},
                           'dependentRequired': {   'recall_scores': ['match_quality'],
                                                    'match_quality': ['recall_scores'],
                                                    'decision_answerable': [   'recall_scores',
                                                                               'match_quality'],
                                                    'query_mode': ['query'],
                                                    'packing_policy': ['query']},
                           'additionalProperties': False}},
    {   'name': 'brain_pre_compact_extract',
        'description': 'Extract typed Decision/Commitment/Outcome/Rule/Open question records '
                       'from bounded text into continuity storage.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'session_id': {   'type': 'string',
                                                               'description': 'Session '
                                                                              'identifier used '
                                                                              'for idempotency '
                                                                              'and source '
                                                                              'refs.'},
                                             'turn_start': {   'type': 'string',
                                                               'description': 'First source '
                                                                              'turn id in the '
                                                                              'extracted '
                                                                              'segment.'},
                                             'turn_end': {   'type': 'string',
                                                             'description': 'Last source turn '
                                                                            'id in the '
                                                                            'extracted '
                                                                            'segment.'},
                                             'text': {   'type': 'string',
                                                         'description': 'Bounded text segment '
                                                                        'to scan for labeled '
                                                                        'extraction lines.'},
                                             'host': {   'type': 'string',
                                                         'description': 'Optional host/client '
                                                                        'label.'},
                                             'max_chars': {   'type': 'integer',
                                                              'minimum': 1,
                                                              'description': 'Optional maximum '
                                                                             'input characters '
                                                                             'to scan before '
                                                                             'extracting.'},
                                             'interrupted': {   'type': 'boolean',
                                                                'description': 'When true, '
                                                                               'mark the '
                                                                               'extracted '
                                                                               'records as '
                                                                               'flushed by an '
                                                                               'interrupted '
                                                                               'close '
                                                                               '(SIGHUP/SIGTERM/force-quit/restart-drain). '
                                                                               'Absent by '
                                                                               'default.'},
                                             'dry_run': {   'type': 'boolean',
                                                            'description': 'Preview the '
                                                                           'candidate records '
                                                                           'extraction would '
                                                                           'append WITHOUT '
                                                                           'writing to the '
                                                                           'vault (no '
                                                                           'continuity record, '
                                                                           'no dream/retire '
                                                                           'trigger). Absent '
                                                                           'by default.'}},
                           'required': ['session_id', 'turn_start', 'turn_end', 'text'],
                           'additionalProperties': False}},
    {   'name': 'brain_query',
        'description': 'Read-only lookup by one selector: `preference` (with its evidence), '
                       '`ids` (up to 20 memories), `topic` (all under it) or `since` (log '
                       'events). Of several, the first in that order that finds something is '
                       'applied; `selector` in the answer names the ignored ones.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'preference': {   'type': 'string',
                                                               'description': 'Preference id '
                                                                              '(`pref-...` or '
                                                                              '`ret-...`) to '
                                                                              'look up with '
                                                                              'its evidence '
                                                                              'trail.'},
                                             'ids': {   'type': 'array',
                                                        'items': {'type': 'string'},
                                                        'maxItems': 20,
                                                        'description': 'Up to 20 ids '
                                                                       '(`pref-...`, '
                                                                       '`ret-...`, `sig-...`), '
                                                                       'one row each in order; '
                                                                       'a missing one is '
                                                                       '`found: false`.'},
                                             'topic': {   'type': 'string',
                                                          'description': 'Topic slug to '
                                                                         'aggregate signals + '
                                                                         'active/retired '
                                                                         'preference + log '
                                                                         'events.'},
                                             'show_expired': {   'type': 'boolean',
                                                                 'description': 'Topic mode '
                                                                                'only: include '
                                                                                'memories past '
                                                                                'their '
                                                                                '`expiration_date`. '
                                                                                'Default false '
                                                                                '(expired '
                                                                                'memories are '
                                                                                'silently '
                                                                                'dropped from '
                                                                                'the result).'},
                                             'at': {   'type': 'string',
                                                       'description': 'Topic mode only: '
                                                                      'evaluate '
                                                                      '`expiration_date` as of '
                                                                      'this instant, so a '
                                                                      'memory that lapsed '
                                                                      'after it comes back. '
                                                                      'ISO-8601 instant or '
                                                                      'YYYY-MM-DD. Default '
                                                                      'now.'},
                                             'since': {   'type': 'string',
                                                          'description': 'ISO-8601 timestamp; '
                                                                         'returns every Brain '
                                                                         'log event with '
                                                                         'timestamp >= since.'},
                                             'format': {   'type': 'string',
                                                           'enum': ['markdown', 'json'],
                                                           'description': 'Reserved for '
                                                                          'forward-compat; the '
                                                                          'structured response '
                                                                          'is the same '
                                                                          'regardless.'},
                                             'telemetry': {   'type': 'boolean',
                                                              'description': 'Opt-in recall '
                                                                             'telemetry: emit '
                                                                             'one continuity '
                                                                             'record (mode '
                                                                             "'query', "
                                                                             'kind-only '
                                                                             'payload) for '
                                                                             'this call.'},
                                             'telemetry_host': {   'type': 'string',
                                                                   'maxLength': 200,
                                                                   'description': 'Optional '
                                                                                  'host/client '
                                                                                  'label '
                                                                                  'recorded on '
                                                                                  'the '
                                                                                  'telemetry '
                                                                                  'record.'},
                                             'session_id': {   'type': 'string',
                                                               'maxLength': 512,
                                                               'description': 'Optional '
                                                                              'session '
                                                                              'correlation id '
                                                                              'recorded on the '
                                                                              'telemetry '
                                                                              'record.'},
                                             'turn_id': {   'type': 'string',
                                                            'maxLength': 512,
                                                            'description': 'Optional turn '
                                                                           'correlation id '
                                                                           'recorded on the '
                                                                           'telemetry record.'},
                                             'agent_scope': {   'type': 'string',
                                                                'description': 'Optional owner '
                                                                               'scope: with '
                                                                               'owner_scoped_facts '
                                                                               'on, an '
                                                                               'owner-tagged '
                                                                               'fact returns '
                                                                               'only to its '
                                                                               'own scope; '
                                                                               'ownerless '
                                                                               'facts always '
                                                                               'match. Absent '
                                                                               '= no '
                                                                               'filtering.'}},
                           'additionalProperties': False}},
    {   'name': 'brain_context_pack_outcome',
        'description': 'Context-pack outcome loop. `post` records an outcome row for a carried '
                       'sample id — first-pass/repair/retry counters plus three SEPARATE token '
                       'signals (exact, modeled, observed) — calibrates the token-impact '
                       "ledger, and records the kernel's on-disk evidence. `list`/`summary` "
                       'read rows. Gated.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'operation': {   'type': 'string',
                                                              'enum': [   'post',
                                                                          'list',
                                                                          'summary'],
                                                              'description': 'post writes one '
                                                                             'opt-in outcome '
                                                                             'row; '
                                                                             'list/summary '
                                                                             'read the durable '
                                                                             'ledger.'},
                                             'sample_id': {   'type': 'string',
                                                              'description': 'post: the '
                                                                             'carried '
                                                                             'recall/context-pack '
                                                                             'quality-sample '
                                                                             'id (a '
                                                                             'context-receipt '
                                                                             'id or opaque '
                                                                             'request hash) — '
                                                                             'never a raw '
                                                                             'prompt. Also a '
                                                                             'list/summary '
                                                                             'filter.'},
                                             'first_pass_success': {   'type': 'boolean',
                                                                       'description': 'post: '
                                                                                      'whether '
                                                                                      'the '
                                                                                      'packed '
                                                                                      'context '
                                                                                      'led to '
                                                                                      'a '
                                                                                      'first-pass '
                                                                                      'success.'},
                                             'repair_required': {   'type': 'boolean',
                                                                    'description': 'post '
                                                                                   '(optional): '
                                                                                   'whether '
                                                                                   'the agent '
                                                                                   'had to '
                                                                                   'repair the '
                                                                                   'first '
                                                                                   'completion.'},
                                             'retry_count': {   'type': 'integer',
                                                                'minimum': 0,
                                                                'description': 'post '
                                                                               '(optional): '
                                                                               'how many '
                                                                               'retries the '
                                                                               'completion '
                                                                               'needed.'},
                                             'follow_up_tokens': {   'type': 'integer',
                                                                     'minimum': 0,
                                                                     'description': 'post '
                                                                                    '(optional): '
                                                                                    'tokens '
                                                                                    'spent on '
                                                                                    'follow-up '
                                                                                    'turns '
                                                                                    'after the '
                                                                                    'first '
                                                                                    'pass.'},
                                             'exact_prompt_token_savings': {   'type': 'number',
                                                                               'minimum': 0,
                                                                               'description': 'post '
                                                                                              '(optional): '
                                                                                              'EXACT '
                                                                                              'tokenizer-aware '
                                                                                              'prompt-token '
                                                                                              'savings '
                                                                                              '(a '
                                                                                              'measurement). '
                                                                                              'Kept '
                                                                                              'separate '
                                                                                              'from '
                                                                                              'the '
                                                                                              'modeled '
                                                                                              'and '
                                                                                              'observed '
                                                                                              'signals.'},
                                             'modeled_inference_avoidance': {   'type': 'number',
                                                                                'minimum': 0,
                                                                                'description': 'post '
                                                                                               '(optional): '
                                                                                               'MODELED '
                                                                                               'confidence-banded '
                                                                                               'inference-avoidance '
                                                                                               'estimate '
                                                                                               '(a '
                                                                                               'model). '
                                                                                               'Kept '
                                                                                               'separate '
                                                                                               'from '
                                                                                               'the '
                                                                                               'exact '
                                                                                               'and '
                                                                                               'observed '
                                                                                               'signals.'},
                                             'observed_provider_tokens': {   'type': 'number',
                                                                             'minimum': 0,
                                                                             'description': 'post '
                                                                                            '(optional): '
                                                                                            'OBSERVED '
                                                                                            'provider-reported '
                                                                                            'token '
                                                                                            'usage. '
                                                                                            'Kept '
                                                                                            'separate '
                                                                                            'from '
                                                                                            'the '
                                                                                            'exact '
                                                                                            'and '
                                                                                            'modeled '
                                                                                            'signals; '
                                                                                            'also '
                                                                                            'calibrates '
                                                                                            'the '
                                                                                            'token-impact '
                                                                                            'ledger.'},
                                             'evidence_claim': {   'type': 'object',
                                                                   'description': 'post '
                                                                                  '(optional): '
                                                                                  'what you '
                                                                                  'assert '
                                                                                  'about this '
                                                                                  'sample; '
                                                                                  'kernel '
                                                                                  'reads its '
                                                                                  'receipt off '
                                                                                  'disk, '
                                                                                  'records '
                                                                                  'match|mismatch|unclaimed|unresolved. '
                                                                                  'Malformed = '
                                                                                  'INVALID_PARAMS.',
                                                                   'properties': {   'final_text_hash': {   'type': 'string',
                                                                                                            'description': 'Claimed '
                                                                                                                           'SHA-256 '
                                                                                                                           'of '
                                                                                                                           'the '
                                                                                                                           'assembled '
                                                                                                                           'pack '
                                                                                                                           'text.'},
                                                                                     'item_count': {   'type': 'integer',
                                                                                                       'minimum': 0,
                                                                                                       'description': 'Claimed '
                                                                                                                      'number '
                                                                                                                      'of '
                                                                                                                      'artifacts '
                                                                                                                      'the '
                                                                                                                      'pack '
                                                                                                                      'injected.'},
                                                                                     'final_text_chars': {   'type': 'integer',
                                                                                                             'minimum': 0,
                                                                                                             'description': 'Claimed '
                                                                                                                            'codepoint '
                                                                                                                            'length '
                                                                                                                            'of '
                                                                                                                            'the '
                                                                                                                            'assembled '
                                                                                                                            'pack '
                                                                                                                            'text.'}},
                                                                   'additionalProperties': False},
                                             'host': {   'type': 'string',
                                                         'description': 'Optional host/runtime '
                                                                        'label; also a '
                                                                        'filter.'},
                                             'session_id': {   'type': 'string',
                                                               'description': 'Optional '
                                                                              'session id '
                                                                              'recorded on the '
                                                                              'row.'},
                                             'turn_id': {   'type': 'string',
                                                            'description': 'Optional turn id '
                                                                           'recorded on the '
                                                                           'row.'},
                                             'agent_id': {   'type': 'string',
                                                             'description': 'post (optional): '
                                                                            'the ACTING agent, '
                                                                            'recorded on all '
                                                                            'three rows this '
                                                                            'post lands. '
                                                                            'Self-asserted, '
                                                                            'never a verifier; '
                                                                            'omitted records '
                                                                            'no actor rather '
                                                                            'than a guess.'},
                                             'since': {   'type': 'string',
                                                          'description': 'Optional inclusive '
                                                                         'lower timestamp '
                                                                         'bound.'},
                                             'until': {   'type': 'string',
                                                          'description': 'Optional inclusive '
                                                                         'upper timestamp '
                                                                         'bound.'},
                                             'limit': {   'type': 'integer',
                                                          'minimum': 1,
                                                          'description': 'Optional maximum '
                                                                         'record count for '
                                                                         'list.'},
                                             'max_samples': {   'type': 'integer',
                                                                'minimum': 1,
                                                                'description': 'Optional cap '
                                                                               'on the '
                                                                               'most-recent '
                                                                               'rows '
                                                                               'aggregated by '
                                                                               'summary.'}},
                           'required': ['operation'],
                           'additionalProperties': False}},
    {   'name': 'brain_board',
        'description': "This machine's private task board, at local reach only: show, open, "
                       'why, export, check; capture; accept, dismiss, move, close, reopen, '
                       'defer, edit, merge, claim, release, note, ack, undo. Writes are yours '
                       '(agent). Pass workspace, your working directory. Claim a card before '
                       'work; note progress.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'action': {   'type': 'string',
                                                           'enum': [   'show',
                                                                       'open',
                                                                       'why',
                                                                       'export',
                                                                       'check',
                                                                       'capture',
                                                                       'accept',
                                                                       'dismiss',
                                                                       'move',
                                                                       'close',
                                                                       'reopen',
                                                                       'defer',
                                                                       'edit',
                                                                       'merge',
                                                                       'claim',
                                                                       'release',
                                                                       'note',
                                                                       'ack',
                                                                       'undo'],
                                                           'description': 'Action to perform.'},
                                             'id': {   'type': 'string',
                                                       'description': 'An item: a card (c-…, '
                                                                      'or a short prefix), '
                                                                      'pledge:…, '
                                                                      'obligation:…@<date> or '
                                                                      'milestone:<topic>/<item>.'},
                                             'into': {   'type': 'string',
                                                         'description': 'merge, and close as '
                                                                        'superseded or merged: '
                                                                        'the card it goes '
                                                                        'into.'},
                                             'board': {   'type': 'string',
                                                          'description': 'show, open, export: '
                                                                         'common, '
                                                                         'project:<name>, '
                                                                         'no-project or '
                                                                         'topic:<id>.'},
                                             'slice': {   'type': 'string',
                                                          'enum': [   'board',
                                                                      'next',
                                                                      'owed',
                                                                      'waiting-on-me',
                                                                      'stuck',
                                                                      'changed',
                                                                      'done'],
                                                          'description': 'show, open, export: '
                                                                         'a slice.'},
                                             'view': {   'type': 'string',
                                                         'enum': [   'board',
                                                                     'project',
                                                                     'portfolio'],
                                                         'description': 'show: project groups '
                                                                        'by topic; portfolio '
                                                                        'counts per project.'},
                                             'layout': {   'type': 'string',
                                                           'enum': ['lists', 'table'],
                                                           'description': 'show, open: lists '
                                                                          '(default) or one '
                                                                          'table.'},
                                             'surface': {   'type': 'string',
                                                            'enum': [   'auto',
                                                                        'vault',
                                                                        'html',
                                                                        'text'],
                                                            'description': 'open: where to '
                                                                           'show the board.'},
                                             'new': {   'type': 'boolean',
                                                        'description': 'open: ask for a new '
                                                                       'tab; honoured for a '
                                                                       'person at the command '
                                                                       "line only, an agent's "
                                                                       'request opens at most '
                                                                       'once per reuse '
                                                                       'window.'},
                                             'format': {   'type': 'string',
                                                           'enum': ['text', 'json', 'csv'],
                                                           'description': 'export: the format; '
                                                                          'the export is '
                                                                          'returned in the '
                                                                          'answer.'},
                                             'items': {   'type': 'array',
                                                          'description': 'capture: the items, '
                                                                         'each with kind, '
                                                                         'title and the quote '
                                                                         'that grounds it.',
                                                          'items': {   'type': 'object',
                                                                       'properties': {   'kind': {   'type': 'string',
                                                                                                     'enum': [   'next-step',
                                                                                                                 'request',
                                                                                                                 'promise',
                                                                                                                 'discovered',
                                                                                                                 'finding',
                                                                                                                 'waiting'],
                                                                                                     'description': 'The '
                                                                                                                    'kind '
                                                                                                                    'of '
                                                                                                                    'item.'},
                                                                                         'title': {   'type': 'string',
                                                                                                      'description': 'A '
                                                                                                                     'short '
                                                                                                                     'title.'},
                                                                                         'quote': {   'type': 'string',
                                                                                                      'description': 'The '
                                                                                                                     'words '
                                                                                                                     'in '
                                                                                                                     'the '
                                                                                                                     'conversation '
                                                                                                                     'that '
                                                                                                                     'ground '
                                                                                                                     'it.'},
                                                                                         'due': {   'type': 'string',
                                                                                                    'description': 'The '
                                                                                                                   'due '
                                                                                                                   'date '
                                                                                                                   'YYYY-MM-DD, '
                                                                                                                   'when '
                                                                                                                   'one '
                                                                                                                   'was '
                                                                                                                   'said.'},
                                                                                         'waiting_for': {   'type': 'string',
                                                                                                            'description': 'waiting: '
                                                                                                                           'what '
                                                                                                                           'it '
                                                                                                                           'waits '
                                                                                                                           'for.'},
                                                                                         'waiting_on': {   'type': 'string',
                                                                                                           'enum': [   'user',
                                                                                                                       'agent',
                                                                                                                       'other'],
                                                                                                           'description': 'waiting: '
                                                                                                                          'who '
                                                                                                                          'has '
                                                                                                                          'the '
                                                                                                                          'ball.'},
                                                                                         'discovered_from': {   'type': 'string',
                                                                                                                'description': 'discovered: '
                                                                                                                               'the '
                                                                                                                               'card '
                                                                                                                               'the '
                                                                                                                               'work '
                                                                                                                               'came '
                                                                                                                               'from.'},
                                                                                         'ref': {   'type': 'string',
                                                                                                    'description': 'The '
                                                                                                                   'pledge:, '
                                                                                                                   'obligation: '
                                                                                                                   'or '
                                                                                                                   'milestone: '
                                                                                                                   'identity '
                                                                                                                   'this '
                                                                                                                   'item '
                                                                                                                   'restates.'}},
                                                                       'required': [   'kind',
                                                                                       'title',
                                                                                       'quote'],
                                                                       'additionalProperties': False}},
                                             'project': {   'type': 'string',
                                                            'description': 'capture, edit: a '
                                                                           'project name, or '
                                                                           'empty for no '
                                                                           'project; absent: '
                                                                           'resolved from '
                                                                           'workspace.'},
                                             'workspace': {   'type': 'string',
                                                              'description': 'The absolute '
                                                                             'path of the '
                                                                             'directory you '
                                                                             'work in; the '
                                                                             'board resolves '
                                                                             'its project.'},
                                             'session': {   'type': 'string',
                                                            'description': 'capture, check: '
                                                                           'your session id; '
                                                                           'it also keeps your '
                                                                           'workspace.'},
                                             'column': {   'type': 'string',
                                                           'enum': ['todo', 'doing', 'waiting'],
                                                           'description': 'move: the column.'},
                                             'reason': {   'type': 'string',
                                                           'enum': [   'done',
                                                                       'cancelled',
                                                                       'dismissed',
                                                                       'superseded',
                                                                       'merged'],
                                                           'description': 'close: why (done by '
                                                                          'default).'},
                                             'relay': {   'type': 'string',
                                                          'description': "The user's own "
                                                                         'words, for a write '
                                                                         'that needs them.'},
                                             'evidence': {   'type': 'string',
                                                             'description': 'close as done: '
                                                                            'what shows it is '
                                                                            'done.'},
                                             'until': {   'type': 'string',
                                                          'description': 'defer: the date '
                                                                         'YYYY-MM-DD.'},
                                             'condition': {   'type': 'string',
                                                              'description': 'defer: the '
                                                                             'condition that '
                                                                             'brings it back.'},
                                             'waiting_for': {   'type': 'string',
                                                                'description': 'move to '
                                                                               'waiting, edit: '
                                                                               'what it waits '
                                                                               'for.'},
                                             'waiting_on': {   'type': 'string',
                                                               'enum': [   'user',
                                                                           'agent',
                                                                           'other'],
                                                               'description': 'move to '
                                                                              'waiting, edit: '
                                                                              'who has the '
                                                                              'ball.'},
                                             'title': {   'type': 'string',
                                                          'description': 'edit: the new '
                                                                         'title.'},
                                             'due': {   'type': 'string',
                                                        'description': 'edit: the due date '
                                                                       'YYYY-MM-DD, or empty '
                                                                       'to clear it.'},
                                             'topic': {   'type': 'string',
                                                          'description': 'edit: the topic id.'},
                                             'parent': {   'type': 'string',
                                                           'description': 'edit: the parent '
                                                                          'card.'},
                                             'progress': {   'type': 'string',
                                                             'description': 'note: what is '
                                                                            'done.'},
                                             'remainder': {   'type': 'string',
                                                              'description': 'note: what is '
                                                                             'left.'},
                                             'agent': {   'type': 'string',
                                                          'description': 'Your agent name; the '
                                                                         "server's when "
                                                                         'absent.'}},
                           'required': ['action'],
                           'additionalProperties': False}},
    {   'name': 'brain_recall_gate',
        'description': 'Classify whether recall should run. Diagnostics only; does not search. '
                       'Pass `scores` AND `match_quality` together for an adequacy verdict; '
                       'either alone is INVALID_PARAMS (see `dependentRequired`). A '
                       'measurement decides the verdict: below-floor quality answers retrieve '
                       'false. `admit` echoes it.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'prompt': {   'type': 'string',
                                                           'minLength': 1,
                                                           'maxLength': 4000,
                                                           'description': "The turn's prompt, "
                                                                          'scored to decide '
                                                                          'whether recall is '
                                                                          'worth running at '
                                                                          'all.'},
                                             'previous_prompt': {   'type': 'string',
                                                                    'maxLength': 4000,
                                                                    'description': 'The '
                                                                                   'preceding '
                                                                                   "turn's "
                                                                                   'prompt, so '
                                                                                   'a '
                                                                                   'follow-up '
                                                                                   'is judged '
                                                                                   'in context '
                                                                                   'rather '
                                                                                   'than on '
                                                                                   'its own.'},
                                             'explicit': {   'type': 'boolean',
                                                             'description': 'The user asked '
                                                                            'for memory in so '
                                                                            'many words; the '
                                                                            'gate then '
                                                                            'retrieves '
                                                                            'regardless of '
                                                                            'score. Default '
                                                                            'false.'},
                                             'telemetry_host': {   'type': 'string',
                                                                   'maxLength': 200,
                                                                   'description': 'Optional '
                                                                                  'host/client '
                                                                                  'label '
                                                                                  'recorded on '
                                                                                  'the '
                                                                                  'telemetry '
                                                                                  'record.'},
                                             'session_id': {   'type': 'string',
                                                               'maxLength': 512,
                                                               'description': 'Optional '
                                                                              'session '
                                                                              'correlation id '
                                                                              'recorded on the '
                                                                              'telemetry '
                                                                              'record.'},
                                             'turn_id': {   'type': 'string',
                                                            'maxLength': 512,
                                                            'description': 'Optional turn '
                                                                           'correlation id '
                                                                           'recorded on the '
                                                                           'telemetry record.'},
                                             'scores': {   'type': 'array',
                                                           'maxItems': 200,
                                                           'items': {'type': 'number'},
                                                           'description': 'Optional top-k '
                                                                          'recall scores; '
                                                                          'requires '
                                                                          '`match_quality`. '
                                                                          'Together they add '
                                                                          'an adequacy '
                                                                          'verdict: '
                                                                          'sufficient/proceed, '
                                                                          'weak/re_recall, '
                                                                          'insufficient/abstain.'},
                                             'match_quality': {   'type': 'number',
                                                                  'minimum': 0,
                                                                  'maximum': 1,
                                                                  'description': 'Absolute '
                                                                                 'match '
                                                                                 'quality in '
                                                                                 '[0,1]: a '
                                                                                 'search '
                                                                                 "outcome's "
                                                                                 '`idf_weighted_coverage`. '
                                                                                 'Required '
                                                                                 'with '
                                                                                 '`scores`; '
                                                                                 'the adequacy '
                                                                                 'level reads '
                                                                                 'this, never '
                                                                                 'a score.'},
                                             'decision_answerable': {   'type': 'number',
                                                                        'minimum': 0,
                                                                        'maximum': 1,
                                                                        'description': 'Advisory '
                                                                                       '[0,1] '
                                                                                       'probability '
                                                                                       'from a '
                                                                                       "search's "
                                                                                       '`decision_model.answerable`. '
                                                                                       'Needs '
                                                                                       '`scores` '
                                                                                       'and '
                                                                                       '`match_quality`; '
                                                                                       'never '
                                                                                       'changes '
                                                                                       'the '
                                                                                       'level.'}},
                           'required': ['prompt'],
                           'dependentRequired': {   'scores': ['match_quality'],
                                                    'match_quality': ['scores'],
                                                    'decision_answerable': [   'scores',
                                                                               'match_quality']},
                           'additionalProperties': False}},
    {   'name': 'brain_search',
        'description': 'Full-text search across the vault. Optional semantic layer when '
                       'configured. Persists access events and the opt-in reinforce and '
                       'telemetry ledgers. When a query misses, consult brain_recall_gate '
                       'before widening recall: it classifies whether widening is warranted.',
        'inputSchema': {   'type': 'object',
                           'properties': {   'query': {   'type': 'string',
                                                          'minLength': 1,
                                                          'maxLength': 2000,
                                                          'description': 'What to recall from '
                                                                         'the vault. Matched '
                                                                         'against the index by '
                                                                         'keyword, semantics, '
                                                                         'or both.'},
                                             'query_document': {   'type': 'string',
                                                                   'minLength': 1,
                                                                   'maxLength': 4000,
                                                                   'description': 'Line-oriented '
                                                                                  'query '
                                                                                  'program '
                                                                                  'with '
                                                                                  'intent:, '
                                                                                  'lex:, vec: '
                                                                                  'and hyde: '
                                                                                  'lanes, '
                                                                                  'steering '
                                                                                  'each '
                                                                                  'retrieval '
                                                                                  'layer '
                                                                                  'separately. '
                                                                                  'Absent '
                                                                                  'means '
                                                                                  "'query' "
                                                                                  'drives '
                                                                                  'every '
                                                                                  'lane.'},
                                             'focus_query': {   'type': 'string',
                                                                'minLength': 1,
                                                                'maxLength': 1000,
                                                                'description': 'Steer this one '
                                                                               'call towards a '
                                                                               'working-set '
                                                                               'topic without '
                                                                               'persisting a '
                                                                               'session '
                                                                               'focus.'},
                                             'focus_path_prefix': {   'type': 'string',
                                                                      'minLength': 1,
                                                                      'maxLength': 256,
                                                                      'description': 'Steer '
                                                                                     'this one '
                                                                                     'call '
                                                                                     'towards '
                                                                                     'a vault '
                                                                                     'subtree, '
                                                                                     'paired '
                                                                                     'with '
                                                                                     'focus_query '
                                                                                     'as a '
                                                                                     'transient '
                                                                                     'focus.'},
                                             'focus_session': {   'type': 'string',
                                                                  'minLength': 1,
                                                                  'maxLength': 128,
                                                                  'description': 'Session id '
                                                                                 'whose bound '
                                                                                 'focus '
                                                                                 'applies '
                                                                                 '(falls back '
                                                                                 'to the '
                                                                                 'global '
                                                                                 'focus).'},
                                             'evidence_pack': {   'type': 'boolean',
                                                                  'description': 'Return the '
                                                                                 'evidence '
                                                                                 'pack: '
                                                                                 'matched/missing '
                                                                                 'terms, '
                                                                                 'coverage, '
                                                                                 'abstention '
                                                                                 'text and the '
                                                                                 'false-absence '
                                                                                 'guard. '
                                                                                 'Default '
                                                                                 'false.'},
                                             'include_superseded': {   'type': 'boolean',
                                                                       'description': 'History '
                                                                                      'mode '
                                                                                      'for '
                                                                                      'relation '
                                                                                      'polarity: '
                                                                                      'keep '
                                                                                      'matched '
                                                                                      'superseded '
                                                                                      'predecessors '
                                                                                      'undemoted '
                                                                                      'and '
                                                                                      'skip '
                                                                                      'successor '
                                                                                      'pull-in. '
                                                                                      'Default '
                                                                                      'false.'},
                                             'since': {   'type': 'string',
                                                          'maxLength': 64,
                                                          'description': 'Hard filter on event '
                                                                         'time (validity, body '
                                                                         'anchor, mtime last): '
                                                                         'at/after this point. '
                                                                         'ISO date/datetime, '
                                                                         'today, yesterday, '
                                                                         'last week, last '
                                                                         'month, '
                                                                         '<n>h/<n>d/<n>w.'},
                                             'until': {   'type': 'string',
                                                          'maxLength': 64,
                                                          'description': 'Hard filter on event '
                                                                         'time (validity, body '
                                                                         'anchor, mtime last): '
                                                                         'at/before this '
                                                                         'point. Same forms as '
                                                                         "'since'."},
                                             'limit': {   'type': 'integer',
                                                          'minimum': 1,
                                                          'maximum': 50,
                                                          'description': 'How many ranked '
                                                                         'results to return. '
                                                                         'Default 10.'},
                                             'semantic': {   'type': 'boolean',
                                                             'description': 'Force the '
                                                                            'semantic lane on '
                                                                            'or off. Absent '
                                                                            'lets the '
                                                                            'configured hybrid '
                                                                            'strategy decide.'},
                                             'keyword_only': {   'type': 'boolean',
                                                                 'description': 'Skip the '
                                                                                'semantic lane '
                                                                                'entirely, so '
                                                                                'no embedding '
                                                                                'is needed. '
                                                                                'Default '
                                                                                'false.'},
                                             'match_mode': {   'type': 'string',
                                                               'enum': ['all', 'any'],
                                                               'description': 'FTS match '
                                                                              "breadth: 'all' "
                                                                              '(default) '
                                                                              'requires every '
                                                                              "term; 'any' "
                                                                              'matches a '
                                                                              'document '
                                                                              'carrying any '
                                                                              'one term. '
                                                                              'Absent leaves '
                                                                              'the implicit '
                                                                              'AND.'},
                                             'disclosure': {   'type': 'string',
                                                               'enum': ['full', 'cards'],
                                                               'description': 'Result depth: '
                                                                              "'full' "
                                                                              '(default) '
                                                                              'returns full '
                                                                              'chunk content; '
                                                                              "'cards' returns "
                                                                              'token-cheap '
                                                                              'layer-1 cards — '
                                                                              'drill a hit '
                                                                              'with '
                                                                              'brain_search_expand.'},
                                             'profile': {   'type': 'string',
                                                            'enum': [   'fast',
                                                                        'balanced',
                                                                        'thorough'],
                                                            'description': 'Named recall '
                                                                           'profile '
                                                                           '(fast|balanced|thorough): '
                                                                           'a fixed knob '
                                                                           'preset, preferred '
                                                                           'over persisted '
                                                                           'self-tuning. '
                                                                           'Absent leaves '
                                                                           'ranking '
                                                                           'unchanged.'},
                                             'explain': {   'type': 'boolean',
                                                            'description': 'Add a per-result '
                                                                           'score_breakdown '
                                                                           'plus the '
                                                                           'retrieval_decision_trace '
                                                                           'and '
                                                                           'memory_trust_assessment '
                                                                           'receipts. Default '
                                                                           'false.'},
                                             'trust': {   'type': 'boolean',
                                                          'description': 'Stamp each result '
                                                                         'with inline trust '
                                                                         'metadata (age_days, '
                                                                         'superseded, '
                                                                         'conflict), computed '
                                                                         'at read time. '
                                                                         'Default false.'},
                                             'threshold': {   'type': 'number',
                                                              'minimum': 0,
                                                              'maximum': 1,
                                                              'description': 'Relevance floor '
                                                                             'in [0,1] on the '
                                                                             'final score; '
                                                                             'drops weaker '
                                                                             'hits so an '
                                                                             'irrelevant query '
                                                                             'returns no '
                                                                             'match. Default 0 '
                                                                             '(disabled).'},
                                             'rerank': {   'type': 'boolean',
                                                           'description': 'Re-order the '
                                                                          'threshold-qualified '
                                                                          'results by core '
                                                                          'textual relevance '
                                                                          '(keyword + '
                                                                          'semantic). Default '
                                                                          'false.'},
                                             'reinforce': {   'type': 'array',
                                                              'maxItems': 50,
                                                              'items': {   'type': 'string',
                                                                           'minLength': 1,
                                                                           'maxLength': 512},
                                                              'description': 'Paths proven '
                                                                             'useful: recorded '
                                                                             'to the reinforce '
                                                                             'ledger and '
                                                                             'lifted (bounded) '
                                                                             'before the top_k '
                                                                             'cut. Default '
                                                                             'absent.'},
                                             'record_access': {   'type': 'boolean',
                                                                  'description': 'Record the '
                                                                                 'surfaced '
                                                                                 'paths as one '
                                                                                 'activation '
                                                                                 'access event '
                                                                                 '(feeds the '
                                                                                 'usage-aware '
                                                                                 'ranking '
                                                                                 'layer). '
                                                                                 'Default '
                                                                                 'true; never '
                                                                                 'recorded for '
                                                                                 'global '
                                                                                 'searches.'},
                                             'global': {   'type': 'boolean',
                                                           'description': 'Cross-vault union: '
                                                                          'search profile '
                                                                          'vaults and '
                                                                          'read-only recall '
                                                                          'sources too, '
                                                                          'merging results '
                                                                          'with origin labels. '
                                                                          'Default false '
                                                                          '(active vault '
                                                                          'only).'},
                                             'path_prefix': {   'type': 'string',
                                                                'maxLength': 256,
                                                                'description': 'Restrict '
                                                                               'results to '
                                                                               'this vault '
                                                                               'subtree. '
                                                                               'Absent '
                                                                               'searches the '
                                                                               'whole vault.'},
                                             'telemetry': {   'type': 'boolean',
                                                              'description': 'Emit one '
                                                                             'recall-telemetry '
                                                                             'continuity '
                                                                             'record for this '
                                                                             'call. Default '
                                                                             'false.'},
                                             'telemetry_host': {   'type': 'string',
                                                                   'maxLength': 200,
                                                                   'description': 'Optional '
                                                                                  'host/client '
                                                                                  'label '
                                                                                  'recorded on '
                                                                                  'the '
                                                                                  'telemetry '
                                                                                  'record.'},
                                             'session_id': {   'type': 'string',
                                                               'maxLength': 512,
                                                               'description': 'Optional '
                                                                              'session '
                                                                              'correlation id '
                                                                              'recorded on the '
                                                                              'telemetry '
                                                                              'record.'},
                                             'turn_id': {   'type': 'string',
                                                            'maxLength': 512,
                                                            'description': 'Optional turn '
                                                                           'correlation id '
                                                                           'recorded on the '
                                                                           'telemetry record.'},
                                             'properties': {   'type': 'object',
                                                               'description': 'Optional '
                                                                              'frontmatter '
                                                                              'filter; values '
                                                                              'within a key '
                                                                              'OR, keys AND. '
                                                                              'type, pinned, '
                                                                              'visibility as '
                                                                              'indexed; other '
                                                                              'keys narrow on '
                                                                              'the attribute '
                                                                              'snapshot, '
                                                                              'judged live.',
                                                               'additionalProperties': {   'type': 'array',
                                                                                           'items': {   'type': 'string'}}},
                                             'kind': {   'type': 'string',
                                                         'enum': ['page', 'section'],
                                                         'description': 'Restrict candidates '
                                                                        "by chunk kind: 'page' "
                                                                        'matches each '
                                                                        "document's "
                                                                        'frontmatter/head '
                                                                        'chunk (chunk 0), '
                                                                        "'section' everything "
                                                                        'after it. Absent '
                                                                        'searches all chunks.'},
                                             'degree': {   'type': 'array',
                                                           'description': 'Graph-degree '
                                                                          'predicates over '
                                                                          'backlink/outlink '
                                                                          'counts, e.g. '
                                                                          "'backlinks=0' "
                                                                          '(orphans) or '
                                                                          "'outlinks>=5' "
                                                                          '(hubs); ANDed. '
                                                                          'Absent = no filter.',
                                                           'items': {'type': 'string'}},
                                             'visibility': {   'type': 'array',
                                                               'description': 'Optional '
                                                                              'content-visibility '
                                                                              'scope; untagged '
                                                                              'pages always '
                                                                              'match, tagged '
                                                                              'pages only when '
                                                                              'this scope '
                                                                              'includes one of '
                                                                              'their values.',
                                                               'items': {'type': 'string'}},
                                             'agent_scope': {   'type': 'string',
                                                                'description': 'Optional '
                                                                               'agent-ownership '
                                                                               'scope; shared '
                                                                               '(ownerless) '
                                                                               'pages always '
                                                                               'match, '
                                                                               'owner-tagged '
                                                                               'pages only '
                                                                               'their owner. '
                                                                               'Absent = no '
                                                                               'ownership '
                                                                               'filtering.'},
                                             'session_scope': {   'type': 'string',
                                                                  'description': 'Optional '
                                                                                 'session-scope '
                                                                                 'filter; '
                                                                                 'pages with '
                                                                                 'no session '
                                                                                 'always '
                                                                                 'match, '
                                                                                 'session-tagged '
                                                                                 'pages only '
                                                                                 'this '
                                                                                 'session. '
                                                                                 'Absent = no '
                                                                                 'session '
                                                                                 'filtering.'},
                                             'project_scope': {   'type': 'string',
                                                                  'description': 'Optional '
                                                                                 'project-scope '
                                                                                 'filter; '
                                                                                 'pages with '
                                                                                 'no project '
                                                                                 'always '
                                                                                 'match, '
                                                                                 'project-tagged '
                                                                                 'pages only '
                                                                                 'this '
                                                                                 'project. '
                                                                                 'Absent = no '
                                                                                 'project '
                                                                                 'filtering.'},
                                             'iterative': {   'type': 'boolean',
                                                              'description': 'Opt in to the '
                                                                             'bounded '
                                                                             'iterative recall '
                                                                             'loop (default '
                                                                             'off). Surviving '
                                                                             'gaps pause with '
                                                                             'a plan; resume '
                                                                             'via '
                                                                             'iterative_payload. '
                                                                             'Inert unless the '
                                                                             'knob is on.'},
                                             'iterative_token': {   'type': 'string',
                                                                    'maxLength': 128,
                                                                    'description': 'The round '
                                                                                   'token from '
                                                                                   'a '
                                                                                   'plan-phase '
                                                                                   'response, '
                                                                                   'submitted '
                                                                                   'beside '
                                                                                   'iterative_payload. '
                                                                                   'Requires '
                                                                                   'iterative: '
                                                                                   'true; '
                                                                                   'single use '
                                                                                   '- a '
                                                                                   'replayed '
                                                                                   'token is '
                                                                                   'refused by '
                                                                                   'name.'},
                                             'iterative_payload': {   'type': 'object',
                                                                      'description': 'Decider '
                                                                                     'payload '
                                                                                     'answering '
                                                                                     'a '
                                                                                     'plan-phase '
                                                                                     'envelope: '
                                                                                     '{ '
                                                                                     'evidence: '
                                                                                     '[chunkId, '
                                                                                     '...], '
                                                                                     'subQueries: '
                                                                                     '[...] }, '
                                                                                     'validated '
                                                                                     'before '
                                                                                     'any pull '
                                                                                     'runs. '
                                                                                     'Requires '
                                                                                     'iterative_token.'}},
                           'required': ['query'],
                           'additionalProperties': False}})


def static_tool_schemas() -> list[dict[str, Any]]:
    """Deep copies of the vendored schemas; callers may mutate freely.

    Converts MCP ``inputSchema`` to ``parameters`` so Hermes adapters
    (Anthropic, OpenAI, Bedrock) can see the tool's expected arguments.
    """
    schemas = [copy.deepcopy(schema) for schema in STATIC_TOOL_SCHEMAS]
    for s in schemas:
        if "inputSchema" in s and "parameters" not in s:
            s["parameters"] = s.pop("inputSchema")
    return schemas
